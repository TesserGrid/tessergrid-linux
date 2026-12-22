import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import St from "gi://St";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import {
  ALL_DRAG_TRIGGERS,
  ALL_SHORTCUT_ACTIONS,
  type CompositorAdapter,
  type DisplayInfo,
  type ManagedWindowInfo,
  type ModifierState,
  type Rect,
  SHORTCUT_ACTION_METADATA,
  TesserGridController,
  type WorkspaceInfo,
  type WorkspaceState,
  createCellSpan,
  dragTriggerDisplayName,
  getColumnCount,
  getLayoutSummaryLabel,
  getLeafIDs,
  getRowCount,
  hasWorkspaceAssignment,
  initialDefaultWorkspaceState,
  isMosaicLayout,
  mosaicTarget,
  parseWorkspaceStateJson,
  regularTarget,
  serializeWorkspaceStateJson,
  singleCellSpan,
} from "@tessergrid/grid-core";
import { GnomeGridEditorController } from "./gridEditor.js";
import { GnomeOverlayController } from "./overlay.js";

function modifiersFromMask(mask: number): ModifierState {
  return {
    shift: (mask & Clutter.ModifierType.SHIFT_MASK) !== 0,
    control: (mask & Clutter.ModifierType.CONTROL_MASK) !== 0,
    alt: (mask & Clutter.ModifierType.MOD1_MASK) !== 0,
    super:
      (mask & Clutter.ModifierType.SUPER_MASK) !== 0 ||
      (mask & Clutter.ModifierType.MOD4_MASK) !== 0,
  };
}

function isResizeGrabOp(op: number): boolean {
  // Mutter directional resize flags occupy bits 0xF000 (W=4096, E=8192, S=16384, N=32768),
  // and KEYBOARD_RESIZING_UNKNOWN (Alt+F8 before an edge is picked) sets bit 0x200 (0x301).
  return (op & 0xf200) !== 0;
}

function isMoveGrabOp(op: number): boolean {
  if (op === Meta.GrabOp.NONE || isResizeGrabOp(op)) return false;
  return (
    op === Meta.GrabOp.MOVING ||
    op === Meta.GrabOp.KEYBOARD_MOVING ||
    (Meta.GrabOp.MOVING_UNCONSTRAINED !== undefined && op === Meta.GrabOp.MOVING_UNCONSTRAINED) ||
    ((op & 1) !== 0 && (op & 0x200) === 0)
  );
}

function unmaximizeWindow(win: Meta.MetaWindow): void {
  const isMax =
    typeof win.is_maximized === "function"
      ? win.is_maximized()
      : typeof win.get_maximized === "function"
        ? win.get_maximized() !== 0
        : Boolean(win.maximized_horizontally?.() || win.maximized_vertically?.());
  if (!isMax) return;
  if (win.unmaximize.length === 0) {
    win.unmaximize();
  } else {
    win.unmaximize(Meta.MaximizeFlags.BOTH);
  }
}

export default class TesserGridExtension extends Extension {
  private settings: Gio.GioSettings | null = null;
  private controller: TesserGridController | null = null;
  private overlay: GnomeOverlayController | null = null;
  private editor: GnomeGridEditorController | null = null;
  private indicator: PanelMenu.Button | null = null;

  private readonly windowRefs = new Map<string, Meta.MetaWindow>();
  private lastFocusedWindow: Meta.MetaWindow | null = null;
  private focusWindowSignalID: number | null = null;
  private grabBeginSignalID: number | null = null;
  private grabEndSignalID: number | null = null;
  private settingsChangedSignalID: number | null = null;
  private dragPollTimerID: number | null = null;
  private readonly settleTimerIDs = new Set<number>();
  private activeGrabMode: "move" | "resize" | null = null;
  private activeGrabWindow: Meta.MetaWindow | null = null;
  private isPersistingSelf = false;

  enable(): void {
    this.settings = this.getSettings();
    this.overlay = new GnomeOverlayController();
    this.editor = new GnomeGridEditorController();

    const initialState = this.loadStateFromSettings();
    const adapter = this.createAdapter();
    this.controller = new TesserGridController(initialState, adapter);

    this.registerKeybindings();
    this.connectGrabSignals();
    this.installPanelIndicator();

    const currentFocus = global.display.get_focus_window();
    if (currentFocus) {
      this.lastFocusedWindow = currentFocus;
    }
    this.focusWindowSignalID = global.display.connect("notify::focus-window", () => {
      const focused = global.display.get_focus_window();
      if (focused) {
        this.lastFocusedWindow = focused;
      }
    });

    this.settingsChangedSignalID = this.settings.connect("changed::workspace-state", () => {
      if (this.isPersistingSelf || !this.controller) return;
      this.controller.replaceState(this.loadStateFromSettings(), false);
    });
  }

  disable(): void {
    this.stopDragPoll();
    for (const timerID of this.settleTimerIDs) {
      GLib.Source.remove(timerID);
    }
    this.settleTimerIDs.clear();

    if (this.settingsChangedSignalID !== null && this.settings) {
      this.settings.disconnect(this.settingsChangedSignalID);
      this.settingsChangedSignalID = null;
    }
    if (this.focusWindowSignalID !== null) {
      global.display.disconnect(this.focusWindowSignalID);
      this.focusWindowSignalID = null;
    }
    if (this.grabBeginSignalID !== null) {
      global.display.disconnect(this.grabBeginSignalID);
      this.grabBeginSignalID = null;
    }
    if (this.grabEndSignalID !== null) {
      global.display.disconnect(this.grabEndSignalID);
      this.grabEndSignalID = null;
    }

    for (const action of ALL_SHORTCUT_ACTIONS) {
      Main.wm.removeKeybinding(SHORTCUT_ACTION_METADATA[action].schemaKey);
    }

    this.editor?.close();
    this.editor = null;
    this.overlay?.destroy();
    this.overlay = null;
    this.indicator?.destroy();
    this.indicator = null;

    this.windowRefs.clear();
    this.lastFocusedWindow = null;
    this.activeGrabWindow = null;
    this.activeGrabMode = null;
    this.controller = null;
    this.settings = null;
  }

  // MARK: - Compositor Adapter

  private createAdapter(): CompositorAdapter {
    return {
      getDisplays: () => this.readDisplays(),
      getActiveWorkspace: () => this.readActiveWorkspace(),
      getWorkspaces: () => this.readAllWorkspaces(),
      getFocusedWindow: () => {
        const win = global.display.get_focus_window() ?? this.lastFocusedWindow;
        return win ? this.toManagedWindow(win) : null;
      },
      getWindowFrame: (windowID) => {
        const win = this.windowRefs.get(windowID);
        if (!win) return null;
        const r = win.get_frame_rect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      },
      setWindowFrame: (windowID, frame) => {
        const win = this.windowRefs.get(windowID);
        if (!win) return false;
        unmaximizeWindow(win);
        const x = Math.round(frame.x);
        const y = Math.round(frame.y);
        const w = Math.max(1, Math.round(frame.width));
        const h = Math.max(1, Math.round(frame.height));
        win.move_resize_frame(true, x, y, w, h);
        // Re-apply once on the next tick for post-drop/keyboard snaps so Mutter's
        // grab-op-end commit never reverts a drop-snap (skip during active drag/resize polls).
        if (!this.activeGrabWindow) {
          const timerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => {
            this.settleTimerIDs.delete(timerID);
            const current = this.windowRefs.get(windowID);
            if (current && !this.activeGrabWindow) {
              const cur = current.get_frame_rect();
              if (Math.abs(cur.x - x) > 2 || Math.abs(cur.y - y) > 2) {
                current.move_resize_frame(true, x, y, w, h);
              }
            }
            return GLib.SOURCE_REMOVE;
          });
          this.settleTimerIDs.add(timerID);
        }
        return true;
      },
      persistState: (state) => this.persistStateToSettings(state),
      showDragOverlay: (overlayState) => this.overlay?.showDragOverlay(overlayState),
      hideOverlay: () => this.overlay?.hide(),
      flashSnapFeedback: (display, layout, target) =>
        this.overlay?.flashSnapFeedback(display, layout, target),
      flashToast: (display, title, subtitle) =>
        this.overlay?.flashToast(display, title, subtitle),
      toggleGridEditor: (display, spaceID) => {
        if (!this.editor || !this.controller) return;
        if (this.editor.isOpen) {
          this.editor.close();
          return;
        }
        this.overlay?.hide();
        const layout = this.controller.activeLayoutForDisplay(display.id);
        this.editor.open(display, spaceID, layout, {
          onSave: (saved, targetDisplay, targetSpaceID) => {
            this.controller?.saveLayout(saved, targetDisplay.id, targetSpaceID);
            this.rebuildMenu();
          },
          onClose: () => {},
        });
      },
    };
  }

  private readDisplays(): DisplayInfo[] {
    const activeWorkspace = global.workspace_manager.get_active_workspace();
    const primaryIndex = Main.layoutManager.primaryIndex;
    return Main.layoutManager.monitors.map((monitor, idx) => {
      const wa = activeWorkspace.get_work_area_for_monitor(idx);
      return {
        id: `monitor-${monitor.index ?? idx}`,
        name: idx === primaryIndex ? `Display ${idx + 1} (Primary)` : `Display ${idx + 1}`,
        isPrimary: idx === primaryIndex,
        frame: {
          x: monitor.x,
          y: monitor.y,
          width: monitor.width,
          height: monitor.height,
        },
        workArea: {
          x: wa.x,
          y: wa.y,
          width: wa.width,
          height: wa.height,
        },
      };
    });
  }

  private readActiveWorkspace(): WorkspaceInfo {
    const idx = global.workspace_manager.get_active_workspace_index();
    return {
      id: `workspace-${idx}`,
      index: idx,
      name: `Workspace ${idx + 1}`,
      isCurrent: true,
    };
  }

  private readAllWorkspaces(): WorkspaceInfo[] {
    const count = global.workspace_manager.get_n_workspaces();
    const activeIdx = global.workspace_manager.get_active_workspace_index();
    const result: WorkspaceInfo[] = [];
    for (let i = 0; i < count; i += 1) {
      result.push({
        id: `workspace-${i}`,
        index: i,
        name: `Workspace ${i + 1}`,
        isCurrent: i === activeIdx,
      });
    }
    return result;
  }

  private toManagedWindow(win: Meta.MetaWindow): ManagedWindowInfo | null {
    const type = win.get_window_type();
    if (
      type !== Meta.WindowType.NORMAL &&
      type !== Meta.WindowType.DIALOG &&
      type !== Meta.WindowType.UTILITY
    ) {
      return null;
    }
    const id = String(win.get_id());
    this.windowRefs.set(id, win);
    const r = win.get_frame_rect();
    return {
      id,
      appID: win.get_gtk_application_id() || win.get_wm_class() || "",
      title: win.get_title() || "",
      frame: { x: r.x, y: r.y, width: r.width, height: r.height },
      isMovable: win.allows_move(),
      isResizable: win.allows_resize(),
    };
  }

  // MARK: - Grab Signals (Drag-to-Snap & Linked Window Resizing)

  private connectGrabSignals(): void {
    this.grabBeginSignalID = global.display.connect(
      "grab-op-begin",
      (_display: unknown, metaWindow: unknown, grabOp: unknown) => {
        if (!this.controller || this.editor?.isOpen) return;
        const win = metaWindow as Meta.MetaWindow | null;
        const op = grabOp as number;
        if (!win) return;

        const managed = this.toManagedWindow(win);
        if (!managed) return;

        if (isMoveGrabOp(op)) {
          if (this.controller.beginMoveDrag(managed)) {
            this.stopDragPoll();
            this.activeGrabMode = "move";
            this.activeGrabWindow = win;
            const [px, py, modMask] = global.get_pointer();
            this.controller.updateMoveDrag({ x: px, y: py }, modifiersFromMask(modMask));
            this.startDragPollTimer();
          }
        } else if (isResizeGrabOp(op)) {
          // Keyboard resize (Alt+F8) arrives while Alt is still pressed; ignore the trigger
          // modifier on begin so Alt+F8 linked resizing works with default Shift/Alt settings.
          const isKeyboardResize = (op & 0x100) !== 0;
          const initialMods: ModifierState = isKeyboardResize
            ? { shift: false, control: false, alt: false, super: false }
            : modifiersFromMask(global.get_pointer()[2]);
          if (this.controller.beginResizeDrag(managed, initialMods)) {
            this.stopDragPoll();
            this.activeGrabMode = "resize";
            this.activeGrabWindow = win;
            this.startDragPollTimer();
          }
        }
      },
    );

    this.grabEndSignalID = global.display.connect("grab-op-end", () => {
      if (!this.controller || !this.activeGrabMode) return;
      const mode = this.activeGrabMode;
      const win = this.activeGrabWindow;
      this.stopDragPoll();

      const [, , modMask] = global.get_pointer();
      const mods = modifiersFromMask(modMask);

      if (mode === "move") {
        this.controller.endMoveDrag(mods);
      } else if (mode === "resize" && win) {
        const r = win.get_frame_rect();
        const frame: Rect = { x: r.x, y: r.y, width: r.width, height: r.height };
        this.controller.endResizeDrag(frame, mods);
      }
    });
  }

  private startDragPollTimer(): void {
    if (this.dragPollTimerID !== null) {
      GLib.Source.remove(this.dragPollTimerID);
      this.dragPollTimerID = null;
    }
    this.dragPollTimerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
      if (!this.controller || !this.activeGrabMode || !this.activeGrabWindow) {
        this.dragPollTimerID = null;
        return GLib.SOURCE_REMOVE;
      }
      const [px, py, modMask] = global.get_pointer();
      const mods = modifiersFromMask(modMask);

      if (this.activeGrabMode === "move") {
        this.controller.updateMoveDrag({ x: px, y: py }, mods);
      } else {
        const r = this.activeGrabWindow.get_frame_rect();
        this.controller.updateResizeDrag(
          { x: r.x, y: r.y, width: r.width, height: r.height },
          mods,
        );
      }
      return GLib.SOURCE_CONTINUE;
    });
  }

  private stopDragPoll(): void {
    if (this.dragPollTimerID !== null) {
      GLib.Source.remove(this.dragPollTimerID);
      this.dragPollTimerID = null;
    }
    this.activeGrabMode = null;
    this.activeGrabWindow = null;
  }

  // MARK: - Keybindings & Panel Menu

  private registerKeybindings(): void {
    if (!this.settings) return;
    for (const action of ALL_SHORTCUT_ACTIONS) {
      const key = SHORTCUT_ACTION_METADATA[action].schemaKey;
      Main.wm.addKeybinding(
        key,
        this.settings,
        Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
        Shell.ActionMode.NORMAL,
        () => {
          this.controller?.handleShortcutAction(action);
        },
      );
    }
  }

  private installPanelIndicator(): void {
    const indicator = new PanelMenu.Button(0.0, "TesserGrid", false);
    const iconFile = Gio.File.new_for_path(`${this.path}/icons/tessergrid-symbolic.svg`);
    const icon = new St.Icon({
      gicon: new Gio.FileIcon({ file: iconFile }),
      style_class: "system-status-icon",
    });
    indicator.add_child(icon);
    indicator.menu.connect("open-state-changed", (_menu?: unknown, isOpen?: unknown) => {
      if (isOpen) {
        this.rebuildMenu();
      }
    });
    Main.panel.addToStatusArea(this.metadata.uuid, indicator);
    this.indicator = indicator;
    this.rebuildMenu();
  }

  private rebuildMenu(): void {
    if (!this.indicator || !this.controller) return;
    const menu = this.indicator.menu;
    menu.removeAll();

    const displays = this.readDisplays();
    const activeDisplay = displays.find((d) => d.isPrimary) ?? displays[0];
    const activeWS = this.readActiveWorkspace();
    const displayID = activeDisplay?.id ?? "monitor-0";
    const active = this.controller.activeLayoutForDisplay(displayID);
    const settings = this.controller.state.settings;

    const header = new PopupMenu.PopupMenuItem(
      `${active.name} (${getLayoutSummaryLabel(active)}) — ${activeWS.name}`,
      { reactive: false },
    );
    menu.addMenuItem(header);

    const editItem = new PopupMenu.PopupMenuItem("Edit Grid Layout…");
    editItem.connect("activate", () => {
      this.controller?.handleShortcutAction("toggleGridEditor");
    });
    menu.addMenuItem(editItem);

    // Switch Layout submenu
    const switchMenu = new PopupMenu.PopupSubMenuMenuItem("Switch Layout");
    for (const layout of this.controller.state.layouts) {
      const item = new PopupMenu.PopupMenuItem(
        `${layout.name} (${getLayoutSummaryLabel(layout)})`,
      );
      if (layout.id === active.id) {
        item.setOrnament(PopupMenu.Ornament.CHECK);
      }
      item.connect("activate", () => {
        this.controller?.selectLayout(layout.id, displayID, activeWS.id);
      });
      switchMenu.menu.addMenuItem(item);
    }
    switchMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    const setMonitorDefault = new PopupMenu.PopupMenuItem("Set Current Layout as Monitor Default");
    setMonitorDefault.connect("activate", () => {
      this.controller?.selectLayout(active.id, displayID, null);
    });
    switchMenu.menu.addMenuItem(setMonitorDefault);
    if (hasWorkspaceAssignment(this.controller.state, displayID, activeWS.id)) {
      const clearOverride = new PopupMenu.PopupMenuItem(
        `Use Monitor Default on ${activeWS.name}`,
      );
      clearOverride.connect("activate", () => {
        this.controller?.clearWorkspaceOverride(displayID, activeWS.id);
      });
      switchMenu.menu.addMenuItem(clearOverride);
    }
    menu.addMenuItem(switchMenu);

    // Window Gap & Screen Margin submenus
    const gapMenu = new PopupMenu.PopupSubMenuMenuItem(`Window Gap: ${Math.round(active.cellGap)} px`);
    for (const gap of [0, 4, 8, 12, 16, 24, 32]) {
      const item = new PopupMenu.PopupMenuItem(gap === 0 ? "0 px (No Gap)" : `${gap} px`);
      if (Math.round(active.cellGap) === gap) item.setOrnament(PopupMenu.Ornament.CHECK);
      item.connect("activate", () => this.controller?.setActiveWindowGap(gap));
      gapMenu.menu.addMenuItem(item);
    }
    menu.addMenuItem(gapMenu);

    const marginMenu = new PopupMenu.PopupSubMenuMenuItem(
      `Screen Margin: ${Math.round(active.outerMargin)} px`,
    );
    for (const margin of [0, 4, 8, 12, 16, 24]) {
      const item = new PopupMenu.PopupMenuItem(margin === 0 ? "0 px (Flush)" : `${margin} px`);
      if (Math.round(active.outerMargin) === margin) item.setOrnament(PopupMenu.Ornament.CHECK);
      item.connect("activate", () => this.controller?.setActiveOuterMargin(margin));
      marginMenu.menu.addMenuItem(item);
    }
    menu.addMenuItem(marginMenu);

    if (isMosaicLayout(active)) {
      const eqItem = new PopupMenu.PopupMenuItem("Equalize Dynamic Splits");
      eqItem.connect("activate", () => this.controller?.equalizeActiveLayout());
      menu.addMenuItem(eqItem);
    } else {
      const tracksMenu = new PopupMenu.PopupSubMenuMenuItem("Adjust Rows & Columns");
      const addCol = new PopupMenu.PopupMenuItem(
        `Add Column (${getColumnCount(active)} → ${getColumnCount(active) + 1})`,
      );
      addCol.connect("activate", () => this.controller?.addTrackToActiveLayout("column"));
      tracksMenu.menu.addMenuItem(addCol);

      const remCol = new PopupMenu.PopupMenuItem("Remove Column");
      remCol.setSensitive(getColumnCount(active) > 1);
      remCol.connect("activate", () => this.controller?.removeTrackFromActiveLayout("column"));
      tracksMenu.menu.addMenuItem(remCol);

      const addRow = new PopupMenu.PopupMenuItem(
        `Add Row (${getRowCount(active)} → ${getRowCount(active) + 1})`,
      );
      addRow.connect("activate", () => this.controller?.addTrackToActiveLayout("row"));
      tracksMenu.menu.addMenuItem(addRow);

      const remRow = new PopupMenu.PopupMenuItem("Remove Row");
      remRow.setSensitive(getRowCount(active) > 1);
      remRow.connect("activate", () => this.controller?.removeTrackFromActiveLayout("row"));
      tracksMenu.menu.addMenuItem(remRow);

      const eqItem = new PopupMenu.PopupMenuItem("Equalize Columns & Rows");
      eqItem.connect("activate", () => this.controller?.equalizeActiveLayout());
      tracksMenu.menu.addMenuItem(eqItem);
      menu.addMenuItem(tracksMenu);
    }

    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    // Snap Front Window submenu
    const snapMenu = new PopupMenu.PopupSubMenuMenuItem("Snap Front Window");
    const fullItem = new PopupMenu.PopupMenuItem("Full Grid");
    fullItem.connect("activate", () => this.controller?.snapFrontWindowFullGrid(true));
    snapMenu.menu.addMenuItem(fullItem);

    if (isMosaicLayout(active) && active.mosaicRoot) {
      getLeafIDs(active.mosaicRoot).forEach((leafID, idx) => {
        const tileItem = new PopupMenu.PopupMenuItem(`Tile ${idx + 1}`);
        tileItem.connect("activate", () =>
          this.controller?.snapFrontWindow(mosaicTarget([leafID]), true),
        );
        snapMenu.menu.addMenuItem(tileItem);
      });
    } else {
      const cols = getColumnCount(active);
      const rows = getRowCount(active);
      if (cols >= 2) {
        const mid = Math.floor(cols / 2) - 1;
        const leftHalf = new PopupMenu.PopupMenuItem("Left Half");
        leftHalf.connect("activate", () =>
          this.controller?.snapFrontWindow(regularTarget(createCellSpan(0, rows - 1, 0, mid)), true),
        );
        snapMenu.menu.addMenuItem(leftHalf);

        const rightHalf = new PopupMenu.PopupMenuItem("Right Half");
        rightHalf.connect("activate", () =>
          this.controller?.snapFrontWindow(
            regularTarget(createCellSpan(0, rows - 1, mid + 1, cols - 1)),
            true,
          ),
        );
        snapMenu.menu.addMenuItem(rightHalf);
      }
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const cellItem = new PopupMenu.PopupMenuItem(`Row ${r + 1}, Col ${c + 1}`);
          cellItem.connect("activate", () =>
            this.controller?.snapFrontWindow(regularTarget(singleCellSpan(r, c)), true),
          );
          snapMenu.menu.addMenuItem(cellItem);
        }
      }
    }
    menu.addMenuItem(snapMenu);

    const undoItem = new PopupMenu.PopupMenuItem("Undo Last Snap");
    undoItem.connect("activate", () => this.controller?.undoLastSnap(true));
    menu.addMenuItem(undoItem);

    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    // Toggles
    const dragToggle = new PopupMenu.PopupSwitchMenuItem(
      "Drag-to-Snap Overlay",
      settings.enableDragToSnap,
    );
    dragToggle.connect("toggled", (_item, checked) => {
      if (!this.controller) return;
      this.controller.replaceState({
        ...this.controller.state,
        settings: { ...this.controller.state.settings, enableDragToSnap: checked },
      });
    });
    menu.addMenuItem(dragToggle);

    const linkedToggle = new PopupMenu.PopupSwitchMenuItem(
      "Linked Window Resizing",
      settings.enableLinkedWindowResizing,
    );
    linkedToggle.setSensitive(!settings.lockGridLayout);
    linkedToggle.connect("toggled", (_item, checked) => {
      if (!this.controller) return;
      this.controller.replaceState({
        ...this.controller.state,
        settings: { ...this.controller.state.settings, enableLinkedWindowResizing: checked },
      });
    });
    menu.addMenuItem(linkedToggle);

    const lockToggle = new PopupMenu.PopupSwitchMenuItem(
      "Lock Grid Layout",
      settings.lockGridLayout,
    );
    lockToggle.connect("toggled", (_item, checked) => {
      if (!this.controller) return;
      this.controller.replaceState({
        ...this.controller.state,
        settings: { ...this.controller.state.settings, lockGridLayout: checked },
      });
    });
    menu.addMenuItem(lockToggle);

    const triggerMenu = new PopupMenu.PopupSubMenuMenuItem(
      `Drag Trigger: ${dragTriggerDisplayName(settings.dragTrigger)}`,
    );
    for (const trigger of ALL_DRAG_TRIGGERS) {
      const item = new PopupMenu.PopupMenuItem(dragTriggerDisplayName(trigger));
      if (trigger === settings.dragTrigger) item.setOrnament(PopupMenu.Ornament.CHECK);
      item.connect("activate", () => {
        if (!this.controller) return;
        this.controller.replaceState({
          ...this.controller.state,
          settings: { ...this.controller.state.settings, dragTrigger: trigger },
        });
      });
      triggerMenu.menu.addMenuItem(item);
    }
    menu.addMenuItem(triggerMenu);

    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    const prefsItem = new PopupMenu.PopupMenuItem("Settings…");
    prefsItem.connect("activate", () => this.openPreferences());
    menu.addMenuItem(prefsItem);
  }

  // MARK: - Persistence via GSettings

  private loadStateFromSettings(): WorkspaceState {
    const raw = this.settings?.get_string("workspace-state") ?? "";
    if (!raw.trim()) {
      const initial = initialDefaultWorkspaceState();
      this.persistStateToSettings(initial);
      return initial;
    }
    try {
      return parseWorkspaceStateJson(raw);
    } catch {
      return initialDefaultWorkspaceState();
    }
  }

  private persistStateToSettings(state: WorkspaceState): void {
    if (!this.settings) return;
    this.isPersistingSelf = true;
    try {
      this.settings.set_string("workspace-state", serializeWorkspaceStateJson(state));
    } finally {
      this.isPersistingSelf = false;
    }
  }
}

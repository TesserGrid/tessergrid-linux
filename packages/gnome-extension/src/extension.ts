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
  type GridLayout,
  type ManagedWindowInfo,
  type ModifierState,
  type Rect,
  SHORTCUT_ACTION_METADATA,
  TesserGridController,
  type WorkspaceInfo,
  type WorkspaceState,
  createCellSpan,
  dragTriggerDisplayName,
  formatShortcutDisplay,
  getColumnCount,
  getCustomLayouts,
  getDefaultLayouts,
  getLayoutSummaryLabel,
  getLeafIDs,
  getRowCount,
  hasWorkspaceAssignment,
  initialDefaultWorkspaceState,
  isMosaicLayout,
  logicalWorkspaceDisplayName,
  mosaicTarget,
  parseWorkspaceStateJson,
  regularTarget,
  resolveLayoutForWorkspace,
  serializeWorkspaceStateJson,
  singleCellSpan,
  t,
  toGtkAccelerator,
} from "@tessergrid/grid-core";
import { GnomeGridEditorController } from "./gridEditor.js";
import { GnomeOverlayController } from "./overlay.js";

const DYNAMIC_SHORTCUT_SLOTS = 12;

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
  private panelWorkspaceLabel: St.Label | null = null;

  private readonly windowRefs = new Map<string, Meta.MetaWindow>();
  private readonly windowUnmanagedSignals = new Map<string, number>();
  private readonly windowMinimizedSignals = new Map<string, number>();
  private readonly activeDynamicBindingSpecs = new Map<string, string>();
  private lastPublishedRuntimeContext = "";
  private isMenuOpen = false;
  private lastFocusedWindow: Meta.MetaWindow | null = null;
  private focusWindowSignalID: number | null = null;
  private windowCreatedSignalID: number | null = null;
  private grabBeginSignalID: number | null = null;
  private grabEndSignalID: number | null = null;
  private settingsChangedSignalID: number | null = null;
  private openEditorRequestSignalID: number | null = null;
  private activateWorkspaceRequestSignalID: number | null = null;
  private monitorsChangedSignalID: number | null = null;
  private workspaceAddedSignalID: number | null = null;
  private workspaceRemovedSignalID: number | null = null;
  private activeWorkspaceSignalID: number | null = null;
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
    this.syncDynamicKeybindings();
    this.connectGrabSignals();
    this.installPanelIndicator();
    this.updatePanelWorkspaceLabel();
    this.publishRuntimeContext();

    this.monitorsChangedSignalID = Main.layoutManager.connect("monitors-changed", () => {
      this.controller?.onDisplaysChanged();
      this.updatePanelWorkspaceLabel();
      this.publishRuntimeContext();
    });
    this.windowCreatedSignalID = global.display.connect(
      "window-created",
      (_display: unknown, metaWindow: unknown) => {
        const win = metaWindow as Meta.MetaWindow | null;
        if (!win || !this.controller) return;
        this.toManagedWindow(win);
        const timerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
          this.settleTimerIDs.delete(timerID);
          if (!this.controller) return GLib.SOURCE_REMOVE;
          try {
            if (win.minimized || win.is_fullscreen?.()) return GLib.SOURCE_REMOVE;
            const managed = this.toManagedWindow(win);
            if (managed) {
              this.controller.applyMatchingRuleToWindow(managed);
              if (managed.isStandardWindow !== false) {
                this.controller.notifyWindowMembershipChanged();
              }
            }
          } catch {
            // Window closed before settle
          }
          return GLib.SOURCE_REMOVE;
        });
        this.settleTimerIDs.add(timerID);
      },
    );
    // Attach lifecycle listeners (unmanaged + minimized) to already-open windows.
    for (const actor of global.get_window_actors()) {
      const win = actor.meta_window;
      if (win) {
        try {
          this.toManagedWindow(win);
        } catch {
          // Ignore closing windows
        }
      }
    }
    this.workspaceAddedSignalID = global.workspace_manager.connect("workspace-added", () => {
      this.publishRuntimeContext();
    });
    this.workspaceRemovedSignalID = global.workspace_manager.connect("workspace-removed", () => {
      this.publishRuntimeContext();
    });
    this.activeWorkspaceSignalID = global.workspace_manager.connect(
      "active-workspace-changed",
      () => {
        this.controller?.onActiveWorkspaceChanged();
        this.updatePanelWorkspaceLabel();
        this.publishRuntimeContext();
      },
    );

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
      const reloaded = this.loadStateFromSettings();
      this.controller.replaceState(reloaded, false);
      this.syncDynamicKeybindings();
      this.updatePanelWorkspaceLabel();
      if (this.editor?.isOpen) {
        const displays = this.readDisplays();
        const activeDisplay = displays.find((d) => d.isPrimary) ?? displays[0];
        if (activeDisplay) {
          this.editor.syncExternalLayoutSelection(
            this.controller.activeLayoutForDisplay(activeDisplay.id),
            activeDisplay.id,
            reloaded.layouts,
          );
        }
      }
    });

    this.activateWorkspaceRequestSignalID = this.settings.connect(
      "changed::activate-workspace-request",
      () => {
        if (!this.settings || !this.controller) return;
        const raw = this.settings.get_string("activate-workspace-request").trim();
        if (!raw) return;
        try {
          const req = JSON.parse(raw) as {
            kind?: "logical" | "desktop" | "clear";
            id?: string;
            spaceID?: string;
          };
          if (req.kind === "logical" && req.id) {
            this.controller.activateLogicalWorkspace(req.id, true);
          } else if (req.kind === "desktop" && req.spaceID) {
            this.controller.switchToDesktopWorkspace(req.spaceID, true);
          } else if (req.kind === "clear") {
            this.controller.clearActiveLogicalWorkspace();
          }
          this.updatePanelWorkspaceLabel();
        } catch {
          // Ignore malformed request
        }
      },
    );

    this.openEditorRequestSignalID = this.settings.connect("changed::open-editor-request", () => {
      if (!this.settings || !this.controller) return;
      const raw = this.settings.get_string("open-editor-request").trim();
      if (!raw) return;
      try {
        const req = JSON.parse(raw) as { displayID?: string; spaceID?: string | null };
        const displays = this.readDisplays();
        const target =
          (req.displayID ? displays.find((d) => d.id === req.displayID) : null) ??
          displays.find((d) => d.isPrimary) ??
          displays[0];
        if (target) {
          const resolvedSpace =
            req.spaceID !== undefined ? req.spaceID : this.readActiveWorkspace().id;
          this.openEditorForTarget(target, resolvedSpace);
        }
      } catch {
        // Ignore malformed request
      }
    });
  }

  disable(): void {
    this.controller?.dispose();
    this.stopDragPoll();
    for (const timerID of this.settleTimerIDs) {
      GLib.Source.remove(timerID);
    }
    this.settleTimerIDs.clear();

    if (this.settingsChangedSignalID !== null && this.settings) {
      this.settings.disconnect(this.settingsChangedSignalID);
      this.settingsChangedSignalID = null;
    }
    if (this.openEditorRequestSignalID !== null && this.settings) {
      this.settings.disconnect(this.openEditorRequestSignalID);
      this.openEditorRequestSignalID = null;
    }
    if (this.activateWorkspaceRequestSignalID !== null && this.settings) {
      this.settings.disconnect(this.activateWorkspaceRequestSignalID);
      this.activateWorkspaceRequestSignalID = null;
    }
    if (this.monitorsChangedSignalID !== null) {
      Main.layoutManager.disconnect(this.monitorsChangedSignalID);
      this.monitorsChangedSignalID = null;
    }
    if (this.workspaceAddedSignalID !== null) {
      global.workspace_manager.disconnect(this.workspaceAddedSignalID);
      this.workspaceAddedSignalID = null;
    }
    if (this.workspaceRemovedSignalID !== null) {
      global.workspace_manager.disconnect(this.workspaceRemovedSignalID);
      this.workspaceRemovedSignalID = null;
    }
    if (this.activeWorkspaceSignalID !== null) {
      global.workspace_manager.disconnect(this.activeWorkspaceSignalID);
      this.activeWorkspaceSignalID = null;
    }
    if (this.focusWindowSignalID !== null) {
      global.display.disconnect(this.focusWindowSignalID);
      this.focusWindowSignalID = null;
    }
    if (this.windowCreatedSignalID !== null) {
      global.display.disconnect(this.windowCreatedSignalID);
      this.windowCreatedSignalID = null;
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
    this.clearDynamicKeybindings();

    this.editor?.close();
    this.editor = null;
    this.overlay?.destroy();
    this.overlay = null;
    this.indicator?.destroy();
    this.indicator = null;
    this.panelWorkspaceLabel = null;
    this.isMenuOpen = false;
    this.lastPublishedRuntimeContext = "";

    for (const [id, sigID] of this.windowUnmanagedSignals.entries()) {
      const win = this.windowRefs.get(id);
      if (win) {
        try {
          win.disconnect(sigID);
        } catch {
          // Window already finalized
        }
      }
    }
    this.windowUnmanagedSignals.clear();
    for (const [id, sigID] of this.windowMinimizedSignals.entries()) {
      const win = this.windowRefs.get(id);
      if (win) {
        try {
          win.disconnect(sigID);
        } catch {
          // Window already finalized
        }
      }
    }
    this.windowMinimizedSignals.clear();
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
      getVisibleWindows: (displayID) => this.readVisibleWindowsOnDisplay(displayID),
      focusWindow: (windowID) => this.focusGnomeWindow(windowID),
      scheduleTimer: (delayMs, callback) => {
        const timerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
          this.settleTimerIDs.delete(timerID);
          callback();
          return GLib.SOURCE_REMOVE;
        });
        this.settleTimerIDs.add(timerID);
        return timerID;
      },
      cancelTimer: (handle) => {
        if (typeof handle === "number" && this.settleTimerIDs.delete(handle)) {
          GLib.Source.remove(handle);
        }
      },
      isPointerDragActive: () => this.activeGrabMode !== null,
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
      showQuickSnapOverlay: (overlayState) =>
        this.overlay?.showQuickSnapOverlay(
          overlayState,
          (target) => {
            this.controller?.commitQuickSnapTarget(target, true);
          },
          () => {
            this.controller?.dismissQuickSnapOverlay();
          },
        ),
      hideQuickSnapOverlay: () => this.overlay?.hideQuickSnapOverlay(),
      flashSnapFeedback: (display, layout, target) =>
        this.overlay?.flashSnapFeedback(display, layout, target),
      flashToast: (display, title, subtitle) =>
        this.overlay?.flashToast(display, title, subtitle),
      toggleGridEditor: (display, spaceID) => {
        if (!this.editor || !this.controller) return;
        if (this.editor.isOpen) {
          this.editor.requestCancel();
          return;
        }
        this.openEditorForTarget(display, spaceID);
      },
      switchToWorkspace: (spaceID) => this.switchToGnomeWorkspace(spaceID),
      moveWindowToWorkspace: (windowID, spaceID, follow) =>
        this.moveGnomeWindowToWorkspace(windowID, spaceID, follow),
      applyWorkspaceAppVisibility: (assignedAppIDs, hideOtherApps, excludedAppIDs) =>
        this.applyGnomeWorkspaceAppVisibility(assignedAppIDs, hideOtherApps, excludedAppIDs),
    };
  }

  private focusGnomeWindow(windowID: string): Promise<boolean> {
    const win = this.windowRefs.get(windowID);
    if (!win) return Promise.resolve(false);
    const targetID = win.get_id();
    try {
      if (win.minimized) {
        win.unminimize();
      }
      win.activate(global.get_current_time());
      if (global.display.get_focus_window()?.get_id() === targetID) {
        this.lastFocusedWindow = win;
        return Promise.resolve(true);
      }
    } catch {
      return Promise.resolve(false);
    }

    return new Promise<boolean>((resolve) => {
      let attempt = 0;
      const poll = () => {
        attempt += 1;
        try {
          const current = this.windowRefs.get(windowID);
          if (!current) {
            resolve(false);
            return;
          }
          if (global.display.get_focus_window()?.get_id() === targetID) {
            this.lastFocusedWindow = current;
            resolve(true);
            return;
          }
          if (attempt >= 8) {
            resolve(false);
            return;
          }
          const timerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
            this.settleTimerIDs.delete(timerID);
            poll();
            return GLib.SOURCE_REMOVE;
          });
          this.settleTimerIDs.add(timerID);
        } catch {
          resolve(false);
        }
      };
      const firstTimerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
        this.settleTimerIDs.delete(firstTimerID);
        poll();
        return GLib.SOURCE_REMOVE;
      });
      this.settleTimerIDs.add(firstTimerID);
    });
  }

  private readVisibleWindowsOnDisplay(displayID: string): ManagedWindowInfo[] {
    const displays = this.readDisplays();
    const targetDisplay = displays.find((d) => d.id === displayID);
    const activeWSIndex = global.workspace_manager.get_active_workspace_index();
    const monitorMatch = /^monitor-(\d+)$/.exec(displayID);
    const targetMonitorIdx = monitorMatch ? Number.parseInt(monitorMatch[1]!, 10) : -1;

    const results: ManagedWindowInfo[] = [];
    // Reverse window actors so frontmost windows come first
    const actors = [...global.get_window_actors()].reverse();
    for (const actor of actors) {
      const win = actor.meta_window;
      if (!win) continue;
      try {
        if (win.get_window_type() !== Meta.WindowType.NORMAL) continue;
        if (win.minimized || win.is_fullscreen?.()) continue;
        const winWS = win.get_workspace?.();
        if (winWS && winWS.index() !== activeWSIndex) continue;

        if (targetMonitorIdx >= 0 && typeof win.get_monitor === "function") {
          if (win.get_monitor() !== targetMonitorIdx) continue;
        } else if (targetDisplay) {
          const r = win.get_frame_rect();
          const cx = r.x + r.width / 2;
          const cy = r.y + r.height / 2;
          const f = targetDisplay.frame;
          if (cx < f.x || cx > f.x + f.width || cy < f.y || cy > f.y + f.height) continue;
        }

        const managed = this.toManagedWindow(win);
        if (managed && managed.isResizable !== false) {
          results.push(managed);
        }
      } catch {
        // Ignore closing windows
      }
    }
    return results;
  }

  private moveGnomeWindowToWorkspace(
    windowID: string,
    spaceID: string,
    follow: boolean,
  ): boolean {
    const win = this.windowRefs.get(windowID);
    const match = /^workspace-(\d+)$/.exec(spaceID);
    if (!win || !match) return false;
    const index = Number.parseInt(match[1]!, 10);
    const count = global.workspace_manager.get_n_workspaces();
    if (!Number.isInteger(index) || index < 0 || index >= count) return false;

    try {
      if (typeof win.change_workspace_by_index === "function") {
        win.change_workspace_by_index(index, false);
      } else {
        return false;
      }
      if (follow) {
        const ws = global.workspace_manager.get_workspace_by_index(index);
        if (ws) {
          const now = global.get_current_time();
          ws.activate(now);
          win.activate(now);
        }
      }
      this.updatePanelWorkspaceLabel();
      return true;
    } catch {
      return false;
    }
  }

  private switchToGnomeWorkspace(spaceID: string): boolean {
    const match = /^workspace-(\d+)$/.exec(spaceID);
    if (!match) return false;
    const index = Number.parseInt(match[1]!, 10);
    if (!Number.isInteger(index) || index < 0) return false;
    const count = global.workspace_manager.get_n_workspaces();
    if (index >= count) return false;
    const ws = global.workspace_manager.get_workspace_by_index(index);
    if (!ws) return false;
    ws.activate(global.get_current_time());
    this.updatePanelWorkspaceLabel();
    return true;
  }

  private applyGnomeWorkspaceAppVisibility(
    assignedAppIDs: ReadonlySet<string>,
    hideOtherApps: boolean,
    excludedAppIDs: ReadonlySet<string>,
  ): void {
    const assignedLower = new Set(
      Array.from(assignedAppIDs, (id) => id.trim().toLowerCase()).filter(Boolean),
    );
    const excludedLower = new Set(
      Array.from(excludedAppIDs, (id) => id.trim().toLowerCase()).filter(Boolean),
    );
    if (assignedLower.size === 0) return;

    const assignedWindows: Meta.MetaWindow[] = [];
    const otherWindows: Meta.MetaWindow[] = [];

    for (const actor of global.get_window_actors()) {
      const win = actor.meta_window;
      if (!win) continue;
      if (win.get_window_type() !== Meta.WindowType.NORMAL) continue;

      const candidates = [win.get_gtk_application_id(), win.get_wm_class()]
        .map((value) => (value ?? "").trim().toLowerCase())
        .filter(Boolean);
      if (candidates.length === 0) continue;

      if (candidates.some((id) => assignedLower.has(id))) {
        assignedWindows.push(win);
      } else if (hideOtherApps && !candidates.some((id) => excludedLower.has(id))) {
        otherWindows.push(win);
      }
    }

    // Never minimize every window on screen if none of the workspace's assigned apps are running.
    if (assignedWindows.length === 0) return;

    const now = global.get_current_time();
    for (let i = 0; i < assignedWindows.length; i += 1) {
      const win = assignedWindows[i]!;
      try {
        win.unminimize();
        if (i === 0) {
          win.activate(now);
        }
      } catch {
        // Ignore protected/closing window
      }
    }

    for (const win of otherWindows) {
      try {
        win.minimize();
      } catch {
        // Ignore protected/closing window
      }
    }
  }

  private openEditorForTarget(display: DisplayInfo, spaceID: string | null): void {
    if (!this.editor || !this.controller) return;
    this.overlay?.hide();
    const displays = this.readDisplays();
    const allWS = this.readAllWorkspaces();
    const matchedWS = spaceID ? allWS.find((w) => w.id === spaceID) : null;
    const workspaceLabel = spaceID
      ? matchedWS
        ? this.controller.displayNameForWorkspace(matchedWS)
        : (this.controller.state.spaceNames[spaceID] ?? spaceID)
      : "All Workspaces";
    const layout = resolveLayoutForWorkspace(this.controller.state, display.id, spaceID);
    this.controller.setGridEditorOpen(true);
    this.editor.open({
      displays,
      targetDisplay: display,
      spaceID,
      workspaceLabel,
      allLayouts: this.controller.state.layouts,
      initialLayout: layout,
      layoutForDisplay: (nextDisplay) => {
        const ws = this.readActiveWorkspace();
        const resolvedSpaceID = spaceID === null ? null : ws.id;
        const resolvedLayout = resolveLayoutForWorkspace(
          this.controller!.state,
          nextDisplay.id,
          resolvedSpaceID,
        );
        return {
          layout: resolvedLayout,
          spaceID: resolvedSpaceID,
          workspaceLabel:
            resolvedSpaceID === null
              ? "All Workspaces"
              : this.controller!.displayNameForWorkspace(ws),
        };
      },
      onSaveAndApply: (saved, targetDisplay, targetSpaceID) => {
        this.controller?.saveLayout(saved, targetDisplay.id, targetSpaceID);
        this.rebuildMenu();
      },
      onSaveLayoutOnly: (saved, targetDisplay, targetSpaceID) => {
        this.controller?.saveLayoutOnly(saved, targetDisplay.id, targetSpaceID);
        this.rebuildMenu();
      },
      onCreateLayout: (created, targetDisplay, targetSpaceID) => {
        this.controller?.saveLayout(created, targetDisplay.id, targetSpaceID);
        this.rebuildMenu();
      },
      onDeleteLayout: (layoutID) => {
        const deleted = this.controller?.removeLayout(layoutID) ?? false;
        if (deleted) this.rebuildMenu();
        return deleted;
      },
      onResetAllLayouts: () => {
        const fresh = this.controller?.resetAllLayoutsToDefaults() ?? [];
        this.rebuildMenu();
        return fresh;
      },
      onClose: () => {
        this.controller?.setGridEditorOpen(false);
      },
    });
  }

  private publishRuntimeContext(): void {
    if (!this.settings) return;
    try {
      const displays = this.readDisplays().map((d) => ({
        id: d.id,
        name: d.name,
        isPrimary: d.isPrimary,
      }));
      const workspaces = this.readAllWorkspaces().map((w) => ({
        id: w.id,
        name: w.name,
        isCurrent: w.isCurrent,
      }));
      const runningAppSet = new Set<string>();
      for (const actor of global.get_window_actors()) {
        const win = actor.meta_window;
        if (!win) continue;
        try {
          if (win.get_window_type() !== Meta.WindowType.NORMAL) continue;
          const appID = win.get_gtk_application_id() || win.get_wm_class() || "";
          if (appID.trim()) runningAppSet.add(appID.trim());
        } catch {
          // Ignore closed window references
        }
      }
      for (const win of this.windowRefs.values()) {
        try {
          const appID = win.get_gtk_application_id() || win.get_wm_class() || "";
          if (appID.trim()) runningAppSet.add(appID.trim());
        } catch {
          // Ignore closed window references
        }
      }
      const payload = JSON.stringify({
        displays,
        workspaces,
        runningApps: Array.from(runningAppSet).sort((a, b) => a.localeCompare(b)),
      });
      if (payload === this.lastPublishedRuntimeContext) return;
      this.lastPublishedRuntimeContext = payload;
      this.settings.set_string("runtime-context", payload);
    } catch {
      // Non-fatal if schema hasn't been recompiled yet
    }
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
    const isStandard = type === Meta.WindowType.NORMAL;
    if (!this.windowRefs.has(id)) {
      this.windowRefs.set(id, win);
      try {
        const sigID = win.connect("unmanaged", () => {
          const minSig = this.windowMinimizedSignals.get(id);
          if (minSig !== undefined) {
            try {
              win.disconnect(minSig);
            } catch {
              // Window already finalized
            }
            this.windowMinimizedSignals.delete(id);
          }
          this.windowRefs.delete(id);
          this.windowUnmanagedSignals.delete(id);
          if (this.lastFocusedWindow === win) {
            this.lastFocusedWindow = null;
          }
          this.controller?.onWindowClosed(id);
        });
        this.windowUnmanagedSignals.set(id, sigID);
        if (isStandard) {
          const minSigID = win.connect("notify::minimized", () => {
            this.controller?.notifyWindowMembershipChanged();
          });
          this.windowMinimizedSignals.set(id, minSigID);
        }
      } catch {
        // Ignore if window already unmanaged
      }
    }
    const r = win.get_frame_rect();
    return {
      id,
      appID: win.get_gtk_application_id() || win.get_wm_class() || "",
      title: win.get_title() || "",
      frame: { x: r.x, y: r.y, width: r.width, height: r.height },
      isMovable: win.allows_move(),
      isResizable: win.allows_resize(),
      isStandardWindow: isStandard,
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

      const [px, py, modMask] = global.get_pointer();
      const mods = modifiersFromMask(modMask);

      if (mode === "move") {
        this.controller.endMoveDrag(mods, { x: px, y: py });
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

  private clearDynamicKeybindings(): void {
    for (const key of this.activeDynamicBindingSpecs.keys()) {
      try {
        Main.wm.removeKeybinding(key);
      } catch {
        // Ignore already removed
      }
    }
    this.activeDynamicBindingSpecs.clear();
  }

  private syncDynamicKeybindings(): void {
    if (!this.settings || !this.controller) return;

    const state = this.controller.state;
    const workspaceEntries = state.logicalWorkspaces
      .filter((ws) => ws.shortcut !== null)
      .slice(0, DYNAMIC_SHORTCUT_SLOTS);
    const workspaceMoveEntries = state.logicalWorkspaces
      .filter((ws) => ws.moveWindowShortcut !== null)
      .slice(0, DYNAMIC_SHORTCUT_SLOTS);
    const spaceEntries = Object.entries(state.spaceShortcuts).slice(0, DYNAMIC_SHORTCUT_SLOTS);
    const spaceMoveEntries = Object.entries(state.spaceMoveShortcuts).slice(
      0,
      DYNAMIC_SHORTCUT_SLOTS,
    );

    const desired = new Map<
      string,
      { spec: string; accel: string; handler: () => void }
    >();
    for (let i = 0; i < DYNAMIC_SHORTCUT_SLOTS; i += 1) {
      const ws = workspaceEntries[i];
      if (ws?.shortcut) {
        const accel = toGtkAccelerator(ws.shortcut);
        const targetID = ws.id;
        desired.set(`workspace-shortcut-${i}`, {
          spec: `ws:${targetID}|${accel}`,
          accel,
          handler: () => {
            if (this.controller?.isPaused) return;
            this.controller?.activateLogicalWorkspace(targetID, true);
            this.updatePanelWorkspaceLabel();
          },
        });
      }

      const wsMove = workspaceMoveEntries[i];
      if (wsMove?.moveWindowShortcut) {
        const accel = toGtkAccelerator(wsMove.moveWindowShortcut);
        const targetID = wsMove.id;
        desired.set(`workspace-move-shortcut-${i}`, {
          spec: `wsmove:${targetID}|${accel}`,
          accel,
          handler: () => {
            this.controller?.sendFrontWindowAppToLogicalWorkspace(targetID, true);
            this.updatePanelWorkspaceLabel();
          },
        });
      }

      const sp = spaceEntries[i];
      if (sp) {
        const [spaceID, binding] = sp;
        const accel = toGtkAccelerator(binding);
        desired.set(`desktop-shortcut-${i}`, {
          spec: `sp:${spaceID}|${accel}`,
          accel,
          handler: () => {
            if (this.controller?.isPaused) return;
            this.controller?.switchToDesktopWorkspace(spaceID, true);
            this.updatePanelWorkspaceLabel();
          },
        });
      }

      const spMove = spaceMoveEntries[i];
      if (spMove) {
        const [spaceID, binding] = spMove;
        const accel = toGtkAccelerator(binding);
        desired.set(`desktop-move-shortcut-${i}`, {
          spec: `spmove:${spaceID}|${accel}`,
          accel,
          handler: () => {
            this.controller?.moveFrontWindowToDesktop(spaceID, true);
            this.updatePanelWorkspaceLabel();
          },
        });
      }
    }

    this.isPersistingSelf = true;
    try {
      for (let i = 0; i < DYNAMIC_SHORTCUT_SLOTS; i += 1) {
        for (const slotKey of [
          `workspace-shortcut-${i}`,
          `workspace-move-shortcut-${i}`,
          `desktop-shortcut-${i}`,
          `desktop-move-shortcut-${i}`,
        ]) {
          const next = desired.get(slotKey);
          const prevSpec = this.activeDynamicBindingSpecs.get(slotKey);
          if (next?.spec === prevSpec) continue;

          try {
            if (prevSpec !== undefined) {
              Main.wm.removeKeybinding(slotKey);
              this.activeDynamicBindingSpecs.delete(slotKey);
            }
            if (next) {
              this.settings.set_strv(slotKey, [next.accel]);
              Main.wm.addKeybinding(
                slotKey,
                this.settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL,
                next.handler,
              );
              this.activeDynamicBindingSpecs.set(slotKey, next.spec);
            } else if (this.settings.get_strv(slotKey).length > 0) {
              this.settings.set_strv(slotKey, []);
            }
          } catch {
            // Schema might not be recompiled yet
          }
        }
      }
    } finally {
      this.isPersistingSelf = false;
    }
  }

  private installPanelIndicator(): void {
    const indicator = new PanelMenu.Button(0.0, "TesserGrid", false);
    const box = new St.BoxLayout({
      style_class: "panel-status-menu-box tessergrid-panel-box",
    });
    const iconFile = Gio.File.new_for_path(`${this.path}/icons/tessergrid-symbolic.svg`);
    const icon = new St.Icon({
      gicon: new Gio.FileIcon({ file: iconFile }),
      style_class: "system-status-icon",
    });
    const label = new St.Label({
      text: "",
      style_class: "tessergrid-panel-label",
      y_align: Clutter.ActorAlign.CENTER,
    });
    label.visible = false;
    box.add_child(icon);
    box.add_child(label);
    indicator.add_child(box);

    indicator.menu.connect("open-state-changed", (_menu?: unknown, isOpen?: unknown) => {
      this.isMenuOpen = Boolean(isOpen);
      if (this.isMenuOpen) {
        this.publishRuntimeContext();
        this.rebuildMenu(true);
      }
    });
    Main.panel.addToStatusArea(this.metadata.uuid, indicator);
    this.indicator = indicator;
    this.panelWorkspaceLabel = label;
    this.updatePanelWorkspaceLabel();
  }

  private updatePanelWorkspaceLabel(): void {
    if (!this.panelWorkspaceLabel || !this.controller) return;
    if (this.controller.isPaused) {
      this.panelWorkspaceLabel.text = t("TesserGrid Paused");
      this.panelWorkspaceLabel.visible = true;
      if (this.indicator) {
        this.indicator.accessible_name = `TesserGrid — ${t("TesserGrid Paused")}`;
      }
      return;
    }
    if (!this.controller.state.settings.showWorkspaceNameInMenuBar) {
      this.panelWorkspaceLabel.text = "";
      this.panelWorkspaceLabel.visible = false;
      if (this.indicator) {
        this.indicator.accessible_name = "TesserGrid";
      }
      return;
    }
    const text = this.controller.menuBarWorkspaceLabel();
    const trimmed = text?.trim() ?? "";
    if (trimmed.length > 0) {
      const display = trimmed.length > 42 ? `${trimmed.slice(0, 41)}…` : trimmed;
      this.panelWorkspaceLabel.text = display;
      this.panelWorkspaceLabel.visible = true;
      if (this.indicator) {
        this.indicator.accessible_name = `TesserGrid — ${display}`;
      }
    } else {
      this.panelWorkspaceLabel.text = "";
      this.panelWorkspaceLabel.visible = false;
      if (this.indicator) {
        this.indicator.accessible_name = "TesserGrid";
      }
    }
  }

  private rebuildMenu(force = false): void {
    if (!this.indicator || !this.controller) return;
    if (!force && !this.isMenuOpen) return;
    const menu = this.indicator.menu;
    menu.removeAll();

    const displays = this.readDisplays();
    const activeDisplay = displays.find((d) => d.isPrimary) ?? displays[0];
    const activeWS = this.readActiveWorkspace();
    const displayID = activeDisplay?.id ?? "monitor-0";
    const active = this.controller.activeLayoutForDisplay(displayID);
    const settings = this.controller.state.settings;
    const activeWorkspaceLabel =
      this.controller.activeWorkspaceDisplayName(displayID) ?? activeWS.name;
    const customDesktopName = this.controller.displayNameForWorkspace(activeWS);
    const logicalWorkspaces = this.controller.logicalWorkspaces;
    const activeLogical = this.controller.activeLogicalWorkspace;

    if (logicalWorkspaces.length > 0) {
      const wsMenuTitle = activeLogical
        ? `Workspace: ${logicalWorkspaceDisplayName(activeLogical)}`
        : "Workspaces";
      const wsMenu = new PopupMenu.PopupSubMenuMenuItem(wsMenuTitle);
      for (const workspace of logicalWorkspaces) {
        const isActive = activeLogical?.id === workspace.id;
        const shortcutSuffix = workspace.shortcut
          ? `  ${formatShortcutDisplay(workspace.shortcut)}`
          : "";
        const item = new PopupMenu.PopupMenuItem(
          `${logicalWorkspaceDisplayName(workspace)}${shortcutSuffix}`,
        );
        if (isActive) {
          item.setOrnament(PopupMenu.Ornament.CHECK);
        }
        item.connect("activate", () => {
          this.controller?.activateLogicalWorkspace(workspace.id, true);
          this.updatePanelWorkspaceLabel();
          this.rebuildMenu();
        });
        wsMenu.menu.addMenuItem(item);
      }

      if (activeLogical) {
        wsMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const clearItem = new PopupMenu.PopupMenuItem("Clear Active App Workspace");
        clearItem.connect("activate", () => {
          this.controller?.clearActiveLogicalWorkspace();
          this.updatePanelWorkspaceLabel();
          this.rebuildMenu();
        });
        wsMenu.menu.addMenuItem(clearItem);
      }

      wsMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      const manageItem = new PopupMenu.PopupMenuItem("Manage Workspaces…");
      manageItem.connect("activate", () => this.openPreferences());
      wsMenu.menu.addMenuItem(manageItem);
      menu.addMenuItem(wsMenu);
      menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    const header = new PopupMenu.PopupMenuItem(
      `${active.name} (${getLayoutSummaryLabel(active)}) — ${activeWorkspaceLabel}`,
      { reactive: false },
    );
    menu.addMenuItem(header);

    const editItem = new PopupMenu.PopupMenuItem("Edit Grid Layout…");
    editItem.connect("activate", () => {
      this.controller?.handleShortcutAction("toggleGridEditor");
    });
    menu.addMenuItem(editItem);

    const quickSnapItem = new PopupMenu.PopupMenuItem(t("Quick Snap Overlay"));
    quickSnapItem.setSensitive(!settings.isPaused);
    quickSnapItem.connect("activate", () => {
      this.controller?.toggleQuickSnapOverlay();
    });
    menu.addMenuItem(quickSnapItem);

    const tileAllItem = new PopupMenu.PopupMenuItem(t("Tile All Open Windows"));
    tileAllItem.setSensitive(!settings.isPaused);
    tileAllItem.connect("activate", () => {
      this.controller?.tileAllOpenWindows(true);
    });
    menu.addMenuItem(tileAllItem);

    const tileDwindleItem = new PopupMenu.PopupMenuItem(t("Tile Windows with Dwindle"));
    tileDwindleItem.setSensitive(!settings.isPaused);
    tileDwindleItem.connect("activate", () => {
      this.controller?.tileAllOpenWindows(true, true);
    });
    menu.addMenuItem(tileDwindleItem);

    // Focus Window submenu
    const focusMenu = new PopupMenu.PopupSubMenuMenuItem(t("Focus Window"));
    const focusDirs: ReadonlyArray<[string, "left" | "right" | "up" | "down"]> = [
      [t("Focus Left"), "left"],
      [t("Focus Right"), "right"],
      [t("Focus Up"), "up"],
      [t("Focus Down"), "down"],
    ];
    for (const [label, dir] of focusDirs) {
      const fi = new PopupMenu.PopupMenuItem(label);
      fi.setSensitive(!settings.isPaused);
      fi.connect("activate", () => {
        void this.controller?.focusNeighbor(dir, true);
      });
      focusMenu.menu.addMenuItem(fi);
    }
    menu.addMenuItem(focusMenu);

    // Swap Window submenu
    const swapMenu = new PopupMenu.PopupSubMenuMenuItem(t("Swap Window"));
    const swapDirs: ReadonlyArray<[string, "left" | "right" | "up" | "down"]> = [
      [t("Swap Window Left"), "left"],
      [t("Swap Window Right"), "right"],
      [t("Swap Window Up"), "up"],
      [t("Swap Window Down"), "down"],
    ];
    for (const [label, dir] of swapDirs) {
      const si = new PopupMenu.PopupMenuItem(label);
      si.setSensitive(!settings.isPaused);
      si.connect("activate", () => this.controller?.swapFrontWindow(dir, true));
      swapMenu.menu.addMenuItem(si);
    }
    menu.addMenuItem(swapMenu);

    // Move to Desktop / Workspace submenu
    const allWorkspaces = this.readAllWorkspaces();
    const moveDestMenu = new PopupMenu.PopupSubMenuMenuItem(t("Move to Desktop / Workspace"));
    const prevDeskItem = new PopupMenu.PopupMenuItem(t("Move Window to Previous Desktop"));
    prevDeskItem.setSensitive(!settings.isPaused && allWorkspaces.length >= 2);
    prevDeskItem.connect("activate", () =>
      this.controller?.moveFrontWindowToAdjacentDesktop(-1, true),
    );
    moveDestMenu.menu.addMenuItem(prevDeskItem);

    const nextDeskItem = new PopupMenu.PopupMenuItem(t("Move Window to Next Desktop"));
    nextDeskItem.setSensitive(!settings.isPaused && allWorkspaces.length >= 2);
    nextDeskItem.connect("activate", () =>
      this.controller?.moveFrontWindowToAdjacentDesktop(1, true),
    );
    moveDestMenu.menu.addMenuItem(nextDeskItem);

    if (allWorkspaces.length > 0) {
      moveDestMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Desktops"));
      for (const ws of allWorkspaces) {
        const wsItem = new PopupMenu.PopupMenuItem(this.controller.displayNameForWorkspace(ws));
        wsItem.setSensitive(!settings.isPaused && !ws.isCurrent);
        wsItem.connect("activate", () =>
          this.controller?.moveFrontWindowToDesktop(ws.id, true),
        );
        moveDestMenu.menu.addMenuItem(wsItem);
      }
    }
    if (logicalWorkspaces.length > 0) {
      moveDestMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("App Workspaces"));
      for (const ws of logicalWorkspaces) {
        const lItem = new PopupMenu.PopupMenuItem(logicalWorkspaceDisplayName(ws));
        lItem.setSensitive(!settings.isPaused);
        lItem.connect("activate", () =>
          this.controller?.sendFrontWindowAppToLogicalWorkspace(ws.id, true),
        );
        moveDestMenu.menu.addMenuItem(lItem);
      }
    }
    menu.addMenuItem(moveDestMenu);

    if (logicalWorkspaces.length === 0) {
      const configureWSItem = new PopupMenu.PopupMenuItem("Configure Workspaces…");
      configureWSItem.connect("activate", () => this.openPreferences());
      menu.addMenuItem(configureWSItem);
    }

    // Switch Layout submenu (grouped into Default and Custom sections)
    const switchMenu = new PopupMenu.PopupSubMenuMenuItem("Switch Layout");
    const defaultLayouts = getDefaultLayouts(this.controller.state.layouts);
    const customLayouts = getCustomLayouts(this.controller.state.layouts);

    const addLayoutMenuItem = (layout: GridLayout) => {
      const item = new PopupMenu.PopupMenuItem(
        `${layout.name} (${getLayoutSummaryLabel(layout)})`,
      );
      if (layout.id === active.id) {
        item.setOrnament(PopupMenu.Ornament.CHECK);
      }
      item.connect("activate", () => {
        const applyLayout = () => {
          if (!this.controller) return;
          this.controller.selectLayout(layout.id, displayID, activeWS.id);
          if (this.editor?.isOpen) {
            this.editor.syncExternalLayoutSelection(
              layout,
              displayID,
              this.controller.state.layouts,
            );
          }
          this.rebuildMenu();
        };
        if (this.editor?.hasUnsavedChanges) {
          this.editor.requestExternalLayoutApply(layout, applyLayout);
        } else {
          applyLayout();
        }
      });
      switchMenu.menu.addMenuItem(item);
    };

    if (defaultLayouts.length > 0) {
      switchMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Default"));
      for (const layout of defaultLayouts) {
        addLayoutMenuItem(layout);
      }
    }
    if (customLayouts.length > 0) {
      switchMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Custom"));
      for (const layout of customLayouts) {
        addLayoutMenuItem(layout);
      }
    }
    switchMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    const setMonitorDefault = new PopupMenu.PopupMenuItem("Set Current Layout as Monitor Default");
    setMonitorDefault.connect("activate", () => {
      this.controller?.selectLayout(active.id, displayID, null);
    });
    switchMenu.menu.addMenuItem(setMonitorDefault);
    if (hasWorkspaceAssignment(this.controller.state, displayID, activeWS.id)) {
      const clearOverride = new PopupMenu.PopupMenuItem(
        `Use Monitor Default on ${customDesktopName}`,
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
    gapMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    const incGap = new PopupMenu.PopupMenuItem("Increase Gap (+2 px)");
    incGap.connect("activate", () => this.controller?.setActiveWindowGap(active.cellGap + 2));
    gapMenu.menu.addMenuItem(incGap);
    const decGap = new PopupMenu.PopupMenuItem("Decrease Gap (−2 px)");
    decGap.setSensitive(active.cellGap > 0);
    decGap.connect("activate", () => this.controller?.setActiveWindowGap(active.cellGap - 2));
    gapMenu.menu.addMenuItem(decGap);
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
    fullItem.setSensitive(!settings.isPaused);
    fullItem.connect("activate", () => this.controller?.snapFrontWindowFullGrid(true));
    snapMenu.menu.addMenuItem(fullItem);

    const centerItem = new PopupMenu.PopupMenuItem(t("Center Window"));
    centerItem.setSensitive(!settings.isPaused);
    centerItem.connect("activate", () => this.controller?.centerFrontWindow(true));
    snapMenu.menu.addMenuItem(centerItem);

    const halvesQuartersMenu = new PopupMenu.PopupSubMenuMenuItem(t("Halves & Quarters"));
    const halfEntries: ReadonlyArray<[string, "left" | "right" | "up" | "down"]> = [
      [t("Left Half"), "left"],
      [t("Right Half"), "right"],
      [t("Top Half"), "up"],
      [t("Bottom Half"), "down"],
    ];
    for (const [label, dir] of halfEntries) {
      const hi = new PopupMenu.PopupMenuItem(label);
      hi.setSensitive(!settings.isPaused);
      hi.connect("activate", () => this.controller?.snapFrontWindowHalf(dir, true));
      halvesQuartersMenu.menu.addMenuItem(hi);
    }
    halvesQuartersMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    const quarterEntries: ReadonlyArray<[string, "left" | "right", "up" | "down"]> = [
      [t("Top-Left Quarter"), "left", "up"],
      [t("Top-Right Quarter"), "right", "up"],
      [t("Bottom-Left Quarter"), "left", "down"],
      [t("Bottom-Right Quarter"), "right", "down"],
    ];
    for (const [label, h, v] of quarterEntries) {
      const qi = new PopupMenu.PopupMenuItem(label);
      qi.setSensitive(!settings.isPaused);
      qi.connect("activate", () => this.controller?.snapFrontWindowQuarter(h, v, true));
      halvesQuartersMenu.menu.addMenuItem(qi);
    }
    snapMenu.menu.addMenuItem(halvesQuartersMenu);

    if (isMosaicLayout(active) && active.mosaicRoot) {
      snapMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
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
      if (cols >= 2 || rows >= 2) {
        snapMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Quick Spans"));
      }
      if (cols >= 2) {
        const mid = Math.floor(cols / 2) - 1;
        const leftHalf = new PopupMenu.PopupMenuItem(`Left Half (Cols 1–${mid + 1})`);
        leftHalf.connect("activate", () =>
          this.controller?.snapFrontWindow(regularTarget(createCellSpan(0, rows - 1, 0, mid)), true),
        );
        snapMenu.menu.addMenuItem(leftHalf);

        const rightHalf = new PopupMenu.PopupMenuItem(`Right Half (Cols ${mid + 2}–${cols})`);
        rightHalf.connect("activate", () =>
          this.controller?.snapFrontWindow(
            regularTarget(createCellSpan(0, rows - 1, mid + 1, cols - 1)),
            true,
          ),
        );
        snapMenu.menu.addMenuItem(rightHalf);
      }
      if (rows >= 2) {
        const topRow = new PopupMenu.PopupMenuItem("Top Row");
        topRow.connect("activate", () =>
          this.controller?.snapFrontWindow(
            regularTarget(createCellSpan(0, 0, 0, cols - 1)),
            true,
          ),
        );
        snapMenu.menu.addMenuItem(topRow);

        const bottomRow = new PopupMenu.PopupMenuItem("Bottom Row");
        bottomRow.connect("activate", () =>
          this.controller?.snapFrontWindow(
            regularTarget(createCellSpan(rows - 1, rows - 1, 0, cols - 1)),
            true,
          ),
        );
        snapMenu.menu.addMenuItem(bottomRow);
      }

      snapMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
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

    // Move / Expand / Shrink actions (matching macOS menu bar)
    snapMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Move & Resize"));
    const moveDirs: ReadonlyArray<[string, "left" | "right" | "up" | "down"]> = [
      ["Move Left", "left"],
      ["Move Right", "right"],
      ["Move Up", "up"],
      ["Move Down", "down"],
    ];
    for (const [label, dir] of moveDirs) {
      const mi = new PopupMenu.PopupMenuItem(label);
      mi.connect("activate", () => this.controller?.moveFrontWindow(dir, true));
      snapMenu.menu.addMenuItem(mi);
    }
    const nextDispItem = new PopupMenu.PopupMenuItem("Move to Next Display");
    nextDispItem.setSensitive(displays.length >= 2);
    nextDispItem.connect("activate", () =>
      this.controller?.moveFrontWindowToAdjacentDisplay(1, true),
    );
    snapMenu.menu.addMenuItem(nextDispItem);

    const prevDispItem = new PopupMenu.PopupMenuItem("Move to Previous Display");
    prevDispItem.setSensitive(displays.length >= 2);
    prevDispItem.connect("activate", () =>
      this.controller?.moveFrontWindowToAdjacentDisplay(-1, true),
    );
    snapMenu.menu.addMenuItem(prevDispItem);

    snapMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Expand & Shrink"));
    const expandDirs: ReadonlyArray<[string, "left" | "right" | "up" | "down"]> = [
      ["Expand Left", "left"],
      ["Expand Right", "right"],
      ["Expand Up", "up"],
      ["Expand Down", "down"],
    ];
    for (const [label, dir] of expandDirs) {
      const ei = new PopupMenu.PopupMenuItem(label);
      ei.connect("activate", () => this.controller?.expandFrontWindow(dir, true));
      snapMenu.menu.addMenuItem(ei);
    }
    const shrinkDirs: ReadonlyArray<[string, "left" | "right" | "up" | "down"]> = [
      ["Shrink from Right", "left"],
      ["Shrink from Left", "right"],
      ["Shrink from Bottom", "up"],
      ["Shrink from Top", "down"],
    ];
    for (const [label, dir] of shrinkDirs) {
      const si = new PopupMenu.PopupMenuItem(label);
      si.connect("activate", () => this.controller?.shrinkFrontWindow(dir, true));
      snapMenu.menu.addMenuItem(si);
    }

    menu.addMenuItem(snapMenu);

    const undoItem = new PopupMenu.PopupMenuItem("Undo Last Snap");
    undoItem.connect("activate", () => this.controller?.undoLastSnap(true));
    menu.addMenuItem(undoItem);

    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    // Toggles
    const pauseToggle = new PopupMenu.PopupSwitchMenuItem(
      settings.isPaused ? t("Resume TesserGrid") : t("Pause TesserGrid"),
      settings.isPaused,
    );
    pauseToggle.connect("toggled", () => {
      this.controller?.togglePause(true);
      this.updatePanelWorkspaceLabel();
      this.rebuildMenu(true);
    });
    menu.addMenuItem(pauseToggle);

    const dragToggle = new PopupMenu.PopupSwitchMenuItem(
      "Drag-to-Snap Overlay",
      settings.enableDragToSnap,
    );
    dragToggle.setSensitive(!settings.isPaused);
    dragToggle.connect("toggled", (_item, checked) => {
      if (!this.controller) return;
      this.controller.replaceState({
        ...this.controller.state,
        settings: { ...this.controller.state.settings, enableDragToSnap: checked },
      });
    });
    menu.addMenuItem(dragToggle);

    const autoTileToggle = new PopupMenu.PopupSwitchMenuItem(
      t("Automatically Tile Windows"),
      settings.automaticTiling,
    );
    autoTileToggle.setSensitive(!settings.isPaused);
    autoTileToggle.connect("toggled", (_item, checked) => {
      this.controller?.setAutomaticTiling(checked);
    });
    menu.addMenuItem(autoTileToggle);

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

    const updatesItem = new PopupMenu.PopupMenuItem("Check for Updates…");
    updatesItem.connect("activate", () => this.openPreferences());
    menu.addMenuItem(updatesItem);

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
    this.updatePanelWorkspaceLabel();
  }
}

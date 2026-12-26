import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import {
  ALL_DRAG_TRIGGERS,
  ALL_SHORTCUT_ACTIONS,
  ALL_SWEEP_MODIFIERS,
  type ExternalShortcutEntry,
  type GridLayout,
  SHORTCUT_ACTION_METADATA,
  SHORTCUT_CATEGORY_LABELS,
  type ShortcutAction,
  type ShortcutBinding,
  type ShortcutCategory,
  type WorkspaceState,
  assignLayout,
  clearWorkspaceAssignment,
  defaultLinuxShortcuts,
  deleteLayout,
  dragTriggerDisplayName,
  exportLayoutsJson,
  findShortcutConflicts,
  getCustomLayouts,
  getDefaultLayouts,
  getLayoutSummaryLabel,
  hasWorkspaceAssignment,
  importLayoutsJson,
  initialDefaultWorkspaceState,
  parseGtkAccelerator,
  parseWorkspaceStateJson,
  pruneWorkspaceAssignments,
  resetLayoutsToDefaults,
  resetSettingsToDefaults,
  resolveLayoutForWorkspace,
  resolveTiles,
  serializeWorkspaceStateJson,
  sweepModifierDisplayName,
  toGtkAccelerator,
  unusedWorkspaceAssignmentCount,
  upsertLayout,
} from "@tessergrid/grid-core";

const SYSTEM_KEYBINDING_SCHEMAS: ReadonlyArray<{ schemaId: string; sourceLabel: string }> = [
  { schemaId: "org.gnome.desktop.wm.keybindings", sourceLabel: "GNOME Window Manager" },
  { schemaId: "org.gnome.shell.keybindings", sourceLabel: "GNOME Shell" },
  { schemaId: "org.gnome.mutter.keybindings", sourceLabel: "Mutter" },
  { schemaId: "org.gnome.settings-daemon.plugins.media-keys", sourceLabel: "GNOME Media Keys" },
];

interface RuntimeDisplaySnapshot {
  readonly id: string;
  readonly name: string;
  readonly isPrimary: boolean;
}

interface RuntimeWorkspaceSnapshot {
  readonly id: string;
  readonly name: string;
  readonly isCurrent: boolean;
}

interface RuntimeContextSnapshot {
  readonly displays: RuntimeDisplaySnapshot[];
  readonly workspaces: RuntimeWorkspaceSnapshot[];
  readonly runningApps: string[];
}

function collectSystemGnomeShortcuts(): ExternalShortcutEntry[] {
  const source = Gio.SettingsSchemaSource.get_default();
  if (!source) return [];
  const entries: ExternalShortcutEntry[] = [];

  for (const { schemaId, sourceLabel } of SYSTEM_KEYBINDING_SCHEMAS) {
    const schema = source.lookup(schemaId, true);
    if (!schema) continue;
    try {
      const gs = new Gio.Settings({ schema_id: schemaId });
      for (const key of schema.list_keys()) {
        try {
          const accels = gs.get_strv(key);
          for (const raw of accels) {
            const binding = parseGtkAccelerator(raw);
            if (binding) {
              entries.push({ label: `${sourceLabel} (${key})`, binding });
            }
          }
        } catch {
          // Skip non-strv keys
        }
      }
    } catch {
      // Ignore unavailable schema
    }
  }
  return entries;
}

function drawRoundedRect(
  cr: Gtk.CairoContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  cr.newSubPath();
  cr.arc(x + w - radius, y + radius, radius, -Math.PI / 2, 0);
  cr.arc(x + w - radius, y + h - radius, radius, 0, Math.PI / 2);
  cr.arc(x + radius, y + h - radius, radius, Math.PI / 2, Math.PI);
  cr.arc(x + radius, y + radius, radius, Math.PI, (3 * Math.PI) / 2);
  cr.closePath();
}

function disambiguateRuntimeDisplayName(
  display: RuntimeDisplaySnapshot,
  all: readonly RuntimeDisplaySnapshot[],
): string {
  const matching = all.filter((d) => d.name === display.name);
  if (matching.length <= 1) return display.name;
  const idx = matching.findIndex((d) => d.id === display.id);
  return idx >= 0 ? `${display.name} (${idx + 1})` : display.name;
}

export default class TesserGridPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window: Adw.AdwPreferencesWindow): void {
    const settings = this.getSettings();
    let state = this.loadState(settings);
    const runtimeCtx = this.loadRuntimeContext(settings);
    let suppressSignals = false;

    const saveState = (next: WorkspaceState) => {
      state = next;
      settings.set_string("workspace-state", serializeWorkspaceStateJson(next));
    };

    const confirmDestructive = (
      message: string,
      detail: string,
      confirmLabel: string,
      onConfirm: () => void,
    ) => {
      const dialog = new Gtk.AlertDialog({
        message,
        detail,
        buttons: ["Cancel", confirmLabel],
        cancel_button: 0,
        default_button: 0,
        modal: true,
      });
      dialog.choose(window, null, (_src, res) => {
        try {
          const choice = dialog.choose_finish(res);
          if (choice === 1) {
            onConfirm();
          }
        } catch {
          // Dismissed
        }
      });
    };

    // MARK: - General Page
    const generalPage = new Adw.PreferencesPage({
      title: "General",
      icon_name: "preferences-system-symbolic",
    });

    const dragGroup = new Adw.PreferencesGroup({
      title: "Drag-to-Snap &amp; Resizing",
      description: "Configure how TesserGrid reacts when dragging or resizing windows.",
    });

    const enableDragRow = new Adw.SwitchRow({
      title: "Enable Drag-to-Snap Overlay",
      active: state.settings.enableDragToSnap,
    });
    enableDragRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, enableDragToSnap: enableDragRow.active },
      });
    });
    dragGroup.add(enableDragRow);

    const triggerRow = new Adw.ComboRow({
      title: "Activation Key",
      subtitle: "Key held while dragging a window to show the snap overlay.",
      model: Gtk.StringList.new(ALL_DRAG_TRIGGERS.map(dragTriggerDisplayName)),
      selected: Math.max(0, ALL_DRAG_TRIGGERS.indexOf(state.settings.dragTrigger)),
    });
    triggerRow.connect("notify::selected", () => {
      if (suppressSignals) return;
      const chosen = ALL_DRAG_TRIGGERS[triggerRow.selected] ?? "shift";
      saveState({
        ...state,
        settings: { ...state.settings, dragTrigger: chosen },
      });
    });
    dragGroup.add(triggerRow);

    const sweepRow = new Adw.ComboRow({
      title: "Sweep-Span Key",
      subtitle: "Secondary key held while dragging to span multiple tiles.",
      model: Gtk.StringList.new(ALL_SWEEP_MODIFIERS.map(sweepModifierDisplayName)),
      selected: Math.max(0, ALL_SWEEP_MODIFIERS.indexOf(state.settings.sweepModifier)),
    });
    sweepRow.connect("notify::selected", () => {
      if (suppressSignals) return;
      const chosen = ALL_SWEEP_MODIFIERS[sweepRow.selected] ?? "automatic";
      saveState({
        ...state,
        settings: { ...state.settings, sweepModifier: chosen },
      });
    });
    dragGroup.add(sweepRow);

    const thresholdRow = new Adw.SpinRow({
      title: "Divider Span Sensitivity (px)",
      sensitive: state.settings.enableDividerAutoSpan,
      adjustment: new Gtk.Adjustment({
        value: state.settings.dividerSpanThreshold,
        lower: 0,
        upper: 48,
        step_increment: 2,
      }),
    });

    const autoSpanRow = new Adw.SwitchRow({
      title: "Auto-Span Across Dividers &amp; Corners",
      active: state.settings.enableDividerAutoSpan,
    });
    autoSpanRow.connect("notify::active", () => {
      thresholdRow.sensitive = autoSpanRow.active;
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, enableDividerAutoSpan: autoSpanRow.active },
      });
    });
    dragGroup.add(autoSpanRow);

    thresholdRow.connect("notify::value", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, dividerSpanThreshold: thresholdRow.value },
      });
    });
    dragGroup.add(thresholdRow);

    const linkedRow = new Adw.SwitchRow({
      title: "Linked Window Resizing",
      subtitle: state.settings.lockGridLayout
        ? "Paused while Lock Grid Layout is enabled."
        : "Resizing an interior edge realigns adjacent snapped windows in real time.",
      active: state.settings.enableLinkedWindowResizing,
      sensitive: !state.settings.lockGridLayout,
    });
    linkedRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, enableLinkedWindowResizing: linkedRow.active },
      });
    });
    dragGroup.add(linkedRow);

    const lockRow = new Adw.SwitchRow({
      title: "Lock Grid Layout",
      subtitle: "Freeze grid dividers outside the interactive Grid Editor.",
      active: state.settings.lockGridLayout,
    });
    lockRow.connect("notify::active", () => {
      linkedRow.sensitive = !lockRow.active;
      linkedRow.subtitle = lockRow.active
        ? "Paused while Lock Grid Layout is enabled."
        : "Resizing an interior edge realigns adjacent snapped windows in real time.";
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, lockGridLayout: lockRow.active },
      });
    });
    dragGroup.add(lockRow);

    generalPage.add(dragGroup);

    // Reset Options Group
    const generalResetGroup = new Adw.PreferencesGroup({ title: "Reset" });
    const resetOptionsRow = new Adw.ActionRow({
      title: "Reset All Options to Defaults",
      subtitle:
        "Restore General preferences, Drag-to-Snap options, shortcuts, and excluded apps. Your custom grids are kept.",
    });
    const resetOptionsBtn = new Gtk.Button({
      label: "Reset Options…",
      valign: Gtk.Align.CENTER,
      css_classes: ["destructive-action"],
    });
    resetOptionsRow.add_suffix(resetOptionsBtn);
    generalResetGroup.add(resetOptionsRow);
    generalPage.add(generalResetGroup);
    window.add(generalPage);

    // MARK: - Shortcuts Page (with Live Conflict Indicators)
    const shortcutsPage = new Adw.PreferencesPage({
      title: "Shortcuts",
      icon_name: "input-keyboard-symbolic",
    });

    const systemShortcuts = collectSystemGnomeShortcuts();
    const conflictBannerGroup = new Adw.PreferencesGroup({ visible: false });
    const conflictBannerRow = new Adw.ActionRow({
      title: "Shortcut Conflicts Detected",
      subtitle:
        "Some shortcuts conflict with another TesserGrid action or a GNOME system keybinding. Edit the highlighted shortcuts below to resolve conflicts.",
    });
    const bannerIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
    bannerIcon.add_css_class("warning");
    conflictBannerRow.add_prefix(bannerIcon);
    conflictBannerGroup.add(conflictBannerRow);
    shortcutsPage.add(conflictBannerGroup);

    const shortcutEntries = new Map<ShortcutAction, Adw.EntryRow>();
    const shortcutWarningIcons = new Map<ShortcutAction, Gtk.Image>();

    const refreshShortcutConflicts = () => {
      const currentBindings: Partial<Record<ShortcutAction, ShortcutBinding>> = {};
      for (const action of ALL_SHORTCUT_ACTIONS) {
        const entry = shortcutEntries.get(action);
        const parsed = entry ? parseGtkAccelerator(entry.text) : null;
        if (parsed) {
          currentBindings[action] = parsed;
        }
      }
      const conflicts = findShortcutConflicts(currentBindings, systemShortcuts);
      conflictBannerGroup.visible = conflicts.size > 0;
      for (const action of ALL_SHORTCUT_ACTIONS) {
        const icon = shortcutWarningIcons.get(action);
        if (!icon) continue;
        const reasons = conflicts.get(action);
        if (reasons && reasons.length > 0) {
          icon.visible = true;
          icon.tooltip_text = reasons.join(" • ");
        } else {
          icon.visible = false;
          icon.tooltip_text = "";
        }
      }
    };

    const categories: ShortcutCategory[] = ["move", "expand", "shrink", "workspace"];
    for (const category of categories) {
      const group = new Adw.PreferencesGroup({
        title: SHORTCUT_CATEGORY_LABELS[category].replaceAll("&", "&amp;"),
        description: "Use GTK accelerator syntax, e.g. &lt;Control&gt;&lt;Super&gt;Left.",
      });
      for (const action of ALL_SHORTCUT_ACTIONS) {
        const meta = SHORTCUT_ACTION_METADATA[action];
        if (meta.category !== category) continue;
        const currentAccels = settings.get_strv(meta.schemaKey);
        const entryRow = new Adw.EntryRow({
          title: meta.title,
          text: currentAccels[0] ?? "",
        });
        const warnIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
        warnIcon.add_css_class("warning");
        warnIcon.visible = false;
        entryRow.add_suffix(warnIcon);

        const commitShortcut = () => {
          if (suppressSignals) return;
          const val = entryRow.text.trim();
          settings.set_strv(meta.schemaKey, val ? [val] : []);
          refreshShortcutConflicts();
        };
        entryRow.connect("apply", commitShortcut);
        entryRow.connect("changed", commitShortcut);

        shortcutEntries.set(action, entryRow);
        shortcutWarningIcons.set(action, warnIcon);
        group.add(entryRow);
      }
      shortcutsPage.add(group);
    }

    const applyDefaultShortcuts = () => {
      const defaults = defaultLinuxShortcuts();
      suppressSignals = true;
      try {
        for (const action of ALL_SHORTCUT_ACTIONS) {
          const meta = SHORTCUT_ACTION_METADATA[action];
          const accel = toGtkAccelerator(defaults[action]);
          settings.set_strv(meta.schemaKey, [accel]);
          const row = shortcutEntries.get(action);
          if (row) row.text = accel;
        }
      } finally {
        suppressSignals = false;
      }
      refreshShortcutConflicts();
    };

    const resetShortcutsGroup = new Adw.PreferencesGroup({ title: "Defaults" });
    const resetShortcutsRow = new Adw.ActionRow({
      title: "Reset All Shortcuts to Defaults",
    });
    const resetShortcutsBtn = new Gtk.Button({ label: "Reset", valign: Gtk.Align.CENTER });
    resetShortcutsBtn.connect("clicked", () => {
      applyDefaultShortcuts();
      window.add_toast(new Adw.Toast({ title: "Shortcuts reset to defaults" }));
    });
    resetShortcutsRow.add_suffix(resetShortcutsBtn);
    resetShortcutsGroup.add(resetShortcutsRow);
    shortcutsPage.add(resetShortcutsGroup);
    refreshShortcutConflicts();
    window.add(shortcutsPage);

    // MARK: - Grid & Spacing Page (Display/Workspace Assignment + Live Preview + Default/Custom + Spacing + Reset)
    const layoutsPage = new Adw.PreferencesPage({
      title: "Grid & Spacing",
      icon_name: "view-grid-symbolic",
    });

    const displays: RuntimeDisplaySnapshot[] =
      runtimeCtx.displays.length > 0
        ? runtimeCtx.displays
        : [{ id: "monitor-0", name: "Display 1 (Primary)", isPrimary: true }];
    const workspaces: RuntimeWorkspaceSnapshot[] = runtimeCtx.workspaces;
    let selectedDisplayID = (displays.find((d) => d.isPrimary) ?? displays[0]!).id;
    let selectedSpaceID: string | null = workspaces.find((w) => w.isCurrent)?.id ?? null;

    const assignmentGroup = new Adw.PreferencesGroup({
      title: "Display, Workspace &amp; Preset",
      description: "Assign Default or Custom grids per monitor and per workspace.",
    });

    let orderedPresets: GridLayout[] = [...getDefaultLayouts(state.layouts), ...getCustomLayouts(state.layouts)];
    const presetLabels = (list: readonly GridLayout[]) =>
      list.map(
        (l) => `${l.isDefault ? "[Default]" : "[Custom]"} ${l.name} (${getLayoutSummaryLabel(l)})`,
      );

    const monitorRow = new Adw.ComboRow({
      title: "Monitor",
      model: Gtk.StringList.new(displays.map((d) => disambiguateRuntimeDisplayName(d, displays))),
      selected: Math.max(0, displays.findIndex((d) => d.id === selectedDisplayID)),
    });
    if (displays.length > 1) {
      assignmentGroup.add(monitorRow);
    } else {
      assignmentGroup.add(
        new Adw.ActionRow({
          title: "Monitor",
          subtitle: displays[0]!.name,
        }),
      );
    }

    const buildWorkspaceLabels = () => [
      "All Workspaces (Monitor Default)",
      ...workspaces.map((ws) => {
        const flags: string[] = [];
        if (ws.isCurrent) flags.push("Active");
        if (hasWorkspaceAssignment(state, selectedDisplayID, ws.id)) flags.push("Custom");
        return flags.length > 0 ? `${ws.name} (${flags.join(" • ")})` : ws.name;
      }),
    ];

    const workspaceRow = new Adw.ComboRow({
      title: "Workspace",
      model: Gtk.StringList.new(buildWorkspaceLabels()),
      selected: selectedSpaceID
        ? Math.max(0, workspaces.findIndex((w) => w.id === selectedSpaceID) + 1)
        : 0,
    });
    if (workspaces.length > 0) {
      assignmentGroup.add(workspaceRow);
    }

    const assignedGridRow = new Adw.ComboRow({
      title: "Assigned Grid",
      model: Gtk.StringList.new(presetLabels(orderedPresets)),
      selected: 0,
    });
    assignmentGroup.add(assignedGridRow);

    const workspaceOverrideRow = new Adw.ActionRow({
      title: "Workspace Assignment",
      subtitle: "Inheriting this monitor's default grid.",
    });
    const useMonitorDefaultBtn = new Gtk.Button({
      label: "Use Monitor Default",
      valign: Gtk.Align.CENTER,
    });
    workspaceOverrideRow.add_suffix(useMonitorDefaultBtn);
    if (workspaces.length > 0) {
      assignmentGroup.add(workspaceOverrideRow);
    }

    const unusedOverridesRow = new Adw.ActionRow({
      title: "Unused Workspace Overrides",
      subtitle: "",
    });
    const clearUnusedBtn = new Gtk.Button({
      label: "Clear Unused Overrides",
      valign: Gtk.Align.CENTER,
    });
    unusedOverridesRow.add_suffix(clearUnusedBtn);
    assignmentGroup.add(unusedOverridesRow);

    // Live Miniature Grid Preview
    const previewArea = new Gtk.DrawingArea({
      content_height: 128,
      hexpand: true,
    });
    const currentAssignedLayout = (): GridLayout =>
      resolveLayoutForWorkspace(state, selectedDisplayID, selectedSpaceID);

    previewArea.set_draw_func((_area, cr, width, height) => {
      const layout = currentAssignedLayout();
      const previewLayout: GridLayout = {
        ...layout,
        outerMargin: Math.min(10, layout.outerMargin * 0.35),
        cellGap: Math.min(8, layout.cellGap * 0.35),
      };
      const pad = 6;
      const bounds = {
        x: pad,
        y: pad,
        width: Math.max(1, width - pad * 2),
        height: Math.max(1, height - pad * 2),
      };

      // Background frame
      drawRoundedRect(cr, bounds.x, bounds.y, bounds.width, bounds.height, 10);
      cr.setSourceRGBA(0.5, 0.55, 0.65, 0.12);
      cr.fillPreserve();
      cr.setSourceRGBA(0.5, 0.55, 0.65, 0.3);
      cr.setLineWidth(1);
      cr.stroke();

      const tiles = resolveTiles(previewLayout, bounds);
      for (const tile of tiles) {
        const isFirst = tile.displayIndex === 1;
        drawRoundedRect(cr, tile.rect.x, tile.rect.y, tile.rect.width, tile.rect.height, 5);
        cr.setSourceRGBA(0.21, 0.52, 0.89, isFirst ? 0.32 : 0.14);
        cr.fillPreserve();
        cr.setSourceRGBA(0.38, 0.63, 0.92, isFirst ? 0.95 : 0.52);
        cr.setLineWidth(isFirst ? 1.5 : 1);
        cr.stroke();
      }
    });

    const previewGroup = new Adw.PreferencesGroup();
    const openEditorRow = new Adw.ActionRow({
      title: "Interactive Grid Editor",
      subtitle: "Visually drag dividers, split mosaic tiles, undo/redo, and manage presets.",
    });
    const openEditorBtn = new Gtk.Button({
      label: "Open Interactive Grid Editor…",
      valign: Gtk.Align.CENTER,
      css_classes: ["suggested-action"],
    });
    openEditorBtn.connect("clicked", () => {
      try {
        settings.set_string(
          "open-editor-request",
          JSON.stringify({
            displayID: selectedDisplayID,
            spaceID: selectedSpaceID,
            nonce: Date.now(),
          }),
        );
      } catch {
        // Ignore if schema not compiled yet
      }
    });
    openEditorRow.add_suffix(openEditorBtn);
    assignmentGroup.add(openEditorRow);
    previewGroup.add(previewArea);

    // Per-Preset Spacing Group
    const spacingGroup = new Adw.PreferencesGroup({
      title: "Spacing",
      description:
        "Window Gap and Screen Margin are saved per grid preset and apply to every monitor or workspace using it.",
    });

    const gapSpinRow = new Adw.SpinRow({
      title: "Window Gap (px)",
      adjustment: new Gtk.Adjustment({
        value: currentAssignedLayout().cellGap,
        lower: 0,
        upper: 48,
        step_increment: 2,
      }),
    });
    const marginSpinRow = new Adw.SpinRow({
      title: "Screen Margin (px)",
      adjustment: new Gtk.Adjustment({
        value: currentAssignedLayout().outerMargin,
        lower: 0,
        upper: 48,
        step_increment: 2,
      }),
    });
    spacingGroup.add(gapSpinRow);
    spacingGroup.add(marginSpinRow);

    const defaultGroup = new Adw.PreferencesGroup({
      title: "Default Grids",
      description: "Built-in starter presets. Editing one in the Grid Editor forks a Custom copy.",
    });
    const customGroup = new Adw.PreferencesGroup({
      title: "Custom Grids",
      description: "Your customized regular and dynamic mosaic grids.",
    });

    let renderedDefaultRows: Adw.ActionRow[] = [];
    let renderedCustomRows: Adw.ActionRow[] = [];

    const syncGridAssignmentUI = () => {
      const defaults = getDefaultLayouts(state.layouts);
      const customs = getCustomLayouts(state.layouts);
      orderedPresets = [...defaults, ...customs];
      const activeLayout = currentAssignedLayout();

      suppressSignals = true;
      try {
        if (workspaces.length > 0) {
          workspaceRow.model = Gtk.StringList.new(buildWorkspaceLabels());
          workspaceRow.selected = selectedSpaceID
            ? Math.max(0, workspaces.findIndex((w) => w.id === selectedSpaceID) + 1)
            : 0;
        }
        assignedGridRow.model = Gtk.StringList.new(presetLabels(orderedPresets));
        assignedGridRow.selected = Math.max(
          0,
          orderedPresets.findIndex((l) => l.id === activeLayout.id),
        );

        gapSpinRow.value = activeLayout.cellGap;
        marginSpinRow.value = activeLayout.outerMargin;
        spacingGroup.set_description(
          `Window Gap and Screen Margin are saved per grid preset (“${activeLayout.name}”) and apply to every monitor or workspace using it.`,
        );

        if (selectedSpaceID) {
          const hasOverride = hasWorkspaceAssignment(state, selectedDisplayID, selectedSpaceID);
          workspaceOverrideRow.visible = true;
          workspaceOverrideRow.set_subtitle(
            hasOverride
              ? "Using a custom grid for this workspace."
              : "Inheriting this monitor's default grid.",
          );
          useMonitorDefaultBtn.sensitive = hasOverride;
        } else {
          workspaceOverrideRow.visible = false;
        }

        const knownSpaceIDs = new Set(workspaces.map((w) => w.id));
        const unusedCount = unusedWorkspaceAssignmentCount(state, knownSpaceIDs);
        unusedOverridesRow.visible = unusedCount > 0;
        if (unusedCount > 0) {
          unusedOverridesRow.set_subtitle(
            `${unusedCount} saved override(s) belong to removed workspaces.`,
          );
        }
      } finally {
        suppressSignals = false;
      }
      previewArea.queue_draw();
    };

    const rebuildLayoutGroups = () => {
      for (const row of renderedDefaultRows) defaultGroup.remove(row);
      for (const row of renderedCustomRows) customGroup.remove(row);
      renderedDefaultRows = [];
      renderedCustomRows = [];

      const defaults = getDefaultLayouts(state.layouts);
      const customs = getCustomLayouts(state.layouts);

      const makeLayoutRow = (layout: GridLayout): Adw.ActionRow => {
        const row = new Adw.ActionRow({
          title: layout.name,
          subtitle: `${getLayoutSummaryLabel(layout)} · Gap ${Math.round(layout.cellGap)}px · Margin ${Math.round(layout.outerMargin)}px`,
        });
        if (state.layouts.length > 1) {
          const delBtn = new Gtk.Button({
            icon_name: "user-trash-symbolic",
            tooltip_text: `Delete “${layout.name}”`,
            valign: Gtk.Align.CENTER,
            css_classes: ["flat"],
          });
          delBtn.connect("clicked", () => {
            confirmDestructive(
              `Delete “${layout.name}”?`,
              "This grid layout will be permanently deleted. Monitors or workspaces using it will revert to the default grid.",
              "Delete",
              () => {
                const updated = deleteLayout(state, layout.id);
                if (updated) {
                  saveState(updated);
                  rebuildLayoutGroups();
                  window.add_toast(new Adw.Toast({ title: `Deleted “${layout.name}”` }));
                }
              },
            );
          });
          row.add_suffix(delBtn);
        }
        return row;
      };

      for (const layout of defaults) {
        const row = makeLayoutRow(layout);
        defaultGroup.add(row);
        renderedDefaultRows.push(row);
      }

      if (customs.length === 0) {
        const emptyRow = new Adw.ActionRow({
          title: "No custom grids yet",
          subtitle: "Edit any grid in the Interactive Grid Editor or import a JSON bundle.",
        });
        customGroup.add(emptyRow);
        renderedCustomRows.push(emptyRow);
      } else {
        for (const layout of customs) {
          const row = makeLayoutRow(layout);
          customGroup.add(row);
          renderedCustomRows.push(row);
        }
      }

      syncGridAssignmentUI();
    };

    monitorRow.connect("notify::selected", () => {
      if (suppressSignals) return;
      const chosen = displays[monitorRow.selected];
      if (!chosen) return;
      selectedDisplayID = chosen.id;
      selectedSpaceID = workspaces.find((w) => w.isCurrent)?.id ?? null;
      syncGridAssignmentUI();
    });

    workspaceRow.connect("notify::selected", () => {
      if (suppressSignals) return;
      selectedSpaceID =
        workspaceRow.selected === 0
          ? null
          : (workspaces[workspaceRow.selected - 1]?.id ?? null);
      syncGridAssignmentUI();
    });

    assignedGridRow.connect("notify::selected", () => {
      if (suppressSignals) return;
      const chosen = orderedPresets[assignedGridRow.selected];
      if (!chosen) return;
      const updated = assignLayout(state, chosen.id, selectedDisplayID, selectedSpaceID);
      if (updated) {
        saveState(updated);
        syncGridAssignmentUI();
      }
    });

    useMonitorDefaultBtn.connect("clicked", () => {
      if (!selectedSpaceID) return;
      saveState(clearWorkspaceAssignment(state, selectedDisplayID, selectedSpaceID));
      syncGridAssignmentUI();
    });

    clearUnusedBtn.connect("clicked", () => {
      const knownSpaceIDs = new Set(workspaces.map((w) => w.id));
      const pruned = pruneWorkspaceAssignments(state, knownSpaceIDs);
      if (pruned.removed > 0) {
        saveState(pruned.state);
        syncGridAssignmentUI();
        window.add_toast(
          new Adw.Toast({ title: `Cleared ${pruned.removed} unused workspace override(s)` }),
        );
      }
    });

    gapSpinRow.connect("notify::value", () => {
      if (suppressSignals) return;
      const target = currentAssignedLayout();
      saveState(upsertLayout(state, { ...target, cellGap: gapSpinRow.value }));
      rebuildLayoutGroups();
    });

    marginSpinRow.connect("notify::value", () => {
      if (suppressSignals) return;
      const target = currentAssignedLayout();
      saveState(upsertLayout(state, { ...target, outerMargin: marginSpinRow.value }));
      rebuildLayoutGroups();
    });

    layoutsPage.add(assignmentGroup);
    layoutsPage.add(previewGroup);
    layoutsPage.add(spacingGroup);
    layoutsPage.add(defaultGroup);
    layoutsPage.add(customGroup);

    const transferGroup = new Adw.PreferencesGroup({
      title: "Backup, Sync &amp; Reset",
      description: "Compatible with TesserGrid for macOS JSON export bundles.",
    });

    const exportRow = new Adw.ActionRow({
      title: "Export Layouts as JSON",
      subtitle: "Share custom regular and dynamic mosaic layouts across machines.",
    });
    const exportBtn = new Gtk.Button({ label: "Export…", valign: Gtk.Align.CENTER });
    exportBtn.connect("clicked", () => {
      const dialog = new Gtk.FileDialog({ title: "Export TesserGrid Layouts" });
      dialog.save(window, null, (_src, res) => {
        try {
          const file = dialog.save_finish(res);
          const bytes = new TextEncoder().encode(exportLayoutsJson(state.layouts));
          file.replace_contents(
            bytes,
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION,
            null,
          );
          window.add_toast(new Adw.Toast({ title: `Exported ${state.layouts.length} layouts` }));
        } catch {
          // User cancelled dialog
        }
      });
    });
    exportRow.add_suffix(exportBtn);
    transferGroup.add(exportRow);

    const importRow = new Adw.ActionRow({
      title: "Import Layouts from JSON",
      subtitle: "Accepts TesserGrid macOS or Linux JSON exports.",
    });
    const importBtn = new Gtk.Button({ label: "Import…", valign: Gtk.Align.CENTER });
    importBtn.connect("clicked", () => {
      const dialog = new Gtk.FileDialog({ title: "Import TesserGrid Layouts" });
      dialog.open(window, null, (_src, res) => {
        try {
          const file = dialog.open_finish(res);
          const [, bytes] = file.load_contents(null);
          const jsonText = new TextDecoder().decode(bytes);
          const imported = importLayoutsJson(jsonText);
          let updated = state;
          for (const layout of imported) {
            updated = upsertLayout(updated, layout);
          }
          saveState(updated);
          rebuildLayoutGroups();
          window.add_toast(new Adw.Toast({ title: `Imported ${imported.length} layouts` }));
        } catch (err) {
          window.add_toast(
            new Adw.Toast({
              title: `Import failed: ${err instanceof Error ? err.message : String(err)}`,
            }),
          );
        }
      });
    });
    importRow.add_suffix(importBtn);
    transferGroup.add(importRow);

    const resetGridsRow = new Adw.ActionRow({
      title: "Reset All Grids to Defaults",
      subtitle:
        "Restore built-in starter presets and clear monitor/workspace assignments. Preferences are preserved.",
    });
    const resetGridsBtn = new Gtk.Button({
      label: "Reset Grids…",
      valign: Gtk.Align.CENTER,
      css_classes: ["destructive-action"],
    });
    resetGridsBtn.connect("clicked", () => {
      confirmDestructive(
        "Reset All Grids to Defaults?",
        "This will remove all custom grids, restore all default grids to their factory layouts, and reset monitor and workspace grid assignments. Your preferences will not be affected.",
        "Reset All Grids",
        () => {
          saveState(resetLayoutsToDefaults(state));
          rebuildLayoutGroups();
          window.add_toast(new Adw.Toast({ title: "All grids reset to factory defaults" }));
        },
      );
    });
    resetGridsRow.add_suffix(resetGridsBtn);
    transferGroup.add(resetGridsRow);

    layoutsPage.add(transferGroup);
    rebuildLayoutGroups();
    window.add(layoutsPage);

    // MARK: - Excluded Apps & About Page
    const aboutPage = new Adw.PreferencesPage({
      title: "Apps & About",
      icon_name: "help-about-symbolic",
    });

    const addExcludedGroup = new Adw.PreferencesGroup({
      title: "Ignore Applications",
      description:
        "Excluded apps are skipped by drag-to-snap, linked resizing, and global keyboard shortcuts.",
    });

    const manualExcludedEntry = new Adw.EntryRow({
      title: "Add WM_CLASS or Desktop App ID",
      text: "",
    });
    const addExcludedBtn = new Gtk.Button({
      label: "Add",
      valign: Gtk.Align.CENTER,
    });
    manualExcludedEntry.add_suffix(addExcludedBtn);
    addExcludedGroup.add(manualExcludedEntry);

    const excludedListGroup = new Adw.PreferencesGroup({
      title: "Excluded Applications",
    });
    let renderedExcludedRows: Adw.ActionRow[] = [];

    const addExcludedIdentifier = (raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      const existing = new Set(state.settings.excludedAppIdentifiers.map((s) => s.toLowerCase()));
      if (existing.has(cleaned.toLowerCase())) return;
      saveState({
        ...state,
        settings: {
          ...state.settings,
          excludedAppIdentifiers: [...state.settings.excludedAppIdentifiers, cleaned].sort((a, b) =>
            a.localeCompare(b),
          ),
        },
      });
      rebuildExcludedRows();
    };

    const removeExcludedIdentifier = (id: string) => {
      saveState({
        ...state,
        settings: {
          ...state.settings,
          excludedAppIdentifiers: state.settings.excludedAppIdentifiers.filter((s) => s !== id),
        },
      });
      rebuildExcludedRows();
    };

    const rebuildExcludedRows = () => {
      for (const row of renderedExcludedRows) excludedListGroup.remove(row);
      renderedExcludedRows = [];

      if (state.settings.excludedAppIdentifiers.length === 0) {
        const emptyRow = new Adw.ActionRow({
          title: "No excluded apps",
          subtitle: "Add a running app or enter a WM_CLASS / .desktop App ID above.",
        });
        excludedListGroup.add(emptyRow);
        renderedExcludedRows.push(emptyRow);
        return;
      }

      for (const appID of state.settings.excludedAppIdentifiers) {
        const row = new Adw.ActionRow({ title: appID });
        const removeBtn = new Gtk.Button({
          icon_name: "user-trash-symbolic",
          tooltip_text: `Remove ${appID}`,
          valign: Gtk.Align.CENTER,
          css_classes: ["flat"],
        });
        removeBtn.connect("clicked", () => removeExcludedIdentifier(appID));
        row.add_suffix(removeBtn);
        excludedListGroup.add(row);
        renderedExcludedRows.push(row);
      }
    };

    addExcludedBtn.connect("clicked", () => {
      addExcludedIdentifier(manualExcludedEntry.text);
      manualExcludedEntry.text = "";
    });
    manualExcludedEntry.connect("apply", () => {
      addExcludedIdentifier(manualExcludedEntry.text);
      manualExcludedEntry.text = "";
    });

    if (runtimeCtx.runningApps.length > 0) {
      const runningRow = new Adw.ComboRow({
        title: "Add Running App",
        model: Gtk.StringList.new(runtimeCtx.runningApps),
        selected: 0,
      });
      const addRunningBtn = new Gtk.Button({
        label: "Exclude",
        valign: Gtk.Align.CENTER,
      });
      addRunningBtn.connect("clicked", () => {
        const chosen = runtimeCtx.runningApps[runningRow.selected];
        if (chosen) addExcludedIdentifier(chosen);
      });
      runningRow.add_suffix(addRunningBtn);
      addExcludedGroup.add(runningRow);
    }

    rebuildExcludedRows();
    aboutPage.add(addExcludedGroup);
    aboutPage.add(excludedListGroup);

    // About & Links Section (matching macOS About tab)
    const aboutGroup = new Adw.PreferencesGroup({ title: "About TesserGrid" });
    const aboutRow = new Adw.ActionRow({
      title: "TesserGrid for GNOME",
      subtitle: `Version ${this.metadata["version-name"] ?? "0.1.0"} · Customizable regular and dynamic mosaic window tiling`,
    });
    const appIcon = Gtk.Image.new_from_file(`${this.path}/icons/tessergrid.svg`);
    appIcon.pixel_size = 40;
    aboutRow.add_prefix(appIcon);
    aboutGroup.add(aboutRow);

    aboutGroup.add(
      new Adw.ActionRow({
        title: "Compatibility",
        subtitle: "GNOME Shell 46–50+ • Wayland & X11",
      }),
    );

    const addLinkRow = (title: string, displayURL: string, url: string) => {
      const row = new Adw.ActionRow({ title, subtitle: displayURL });
      const openBtn = new Gtk.Button({
        label: "Open",
        valign: Gtk.Align.CENTER,
      });
      openBtn.connect("clicked", () => {
        try {
          Gio.AppInfo.launch_default_for_uri(url, null);
        } catch {
          // Ignore if no URI handler
        }
      });
      row.add_suffix(openBtn);
      aboutGroup.add(row);
    };

    addLinkRow("Website", "tessergrid.app", "https://tessergrid.app/");
    addLinkRow(
      "GitHub Repository",
      "TesserGrid/tessergrid-linux",
      "https://github.com/TesserGrid/tessergrid-linux",
    );
    addLinkRow(
      "Release Notes",
      "GitHub Releases",
      "https://github.com/TesserGrid/tessergrid-linux/releases",
    );
    addLinkRow(
      "Report an Issue",
      "GitHub Issues",
      "https://github.com/TesserGrid/tessergrid-linux/issues",
    );
    addLinkRow(
      "License",
      "GNU General Public License v3.0 (GPL-3.0)",
      "https://github.com/TesserGrid/tessergrid-linux/blob/main/LICENSE",
    );

    aboutPage.add(aboutGroup);
    window.add(aboutPage);

    // Wire Reset Options button now that all controls exist
    resetOptionsBtn.connect("clicked", () => {
      confirmDestructive(
        "Reset All Options to Defaults?",
        "This resets General preferences, Drag-to-Snap & Resizing options, keyboard shortcuts, and excluded apps to their defaults. Your custom grids will not be affected.",
        "Reset Options",
        () => {
          const resetState = resetSettingsToDefaults(state);
          saveState(resetState);
          applyDefaultShortcuts();
          suppressSignals = true;
          try {
            enableDragRow.active = resetState.settings.enableDragToSnap;
            triggerRow.selected = Math.max(
              0,
              ALL_DRAG_TRIGGERS.indexOf(resetState.settings.dragTrigger),
            );
            sweepRow.selected = Math.max(
              0,
              ALL_SWEEP_MODIFIERS.indexOf(resetState.settings.sweepModifier),
            );
            autoSpanRow.active = resetState.settings.enableDividerAutoSpan;
            thresholdRow.value = resetState.settings.dividerSpanThreshold;
            thresholdRow.sensitive = resetState.settings.enableDividerAutoSpan;
            linkedRow.active = resetState.settings.enableLinkedWindowResizing;
            linkedRow.sensitive = !resetState.settings.lockGridLayout;
            linkedRow.subtitle =
              "Resizing an interior edge realigns adjacent snapped windows in real time.";
            lockRow.active = resetState.settings.lockGridLayout;
            manualExcludedEntry.text = "";
          } finally {
            suppressSignals = false;
          }
          rebuildExcludedRows();
          window.add_toast(new Adw.Toast({ title: "All options reset to defaults" }));
        },
      );
    });
  }

  private loadState(settings: Gio.GioSettings): WorkspaceState {
    const raw = settings.get_string("workspace-state");
    if (!raw.trim()) return initialDefaultWorkspaceState();
    try {
      return parseWorkspaceStateJson(raw);
    } catch {
      return initialDefaultWorkspaceState();
    }
  }

  private loadRuntimeContext(settings: Gio.GioSettings): RuntimeContextSnapshot {
    try {
      const raw = settings.get_string("runtime-context").trim();
      if (!raw) return { displays: [], workspaces: [], runningApps: [] };
      const parsed = JSON.parse(raw) as Partial<RuntimeContextSnapshot>;
      return {
        displays: Array.isArray(parsed.displays) ? parsed.displays : [],
        workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
        runningApps: Array.isArray(parsed.runningApps) ? parsed.runningApps : [],
      };
    } catch {
      return { displays: [], workspaces: [], runningApps: [] };
    }
  }
}

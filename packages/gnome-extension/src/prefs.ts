import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import {
  ALL_DRAG_TRIGGERS,
  ALL_SHORTCUT_ACTIONS,
  ALL_SWEEP_MODIFIERS,
  SHORTCUT_ACTION_METADATA,
  SHORTCUT_CATEGORY_LABELS,
  type ShortcutCategory,
  type WorkspaceState,
  defaultLinuxShortcuts,
  dragTriggerDisplayName,
  exportLayoutsJson,
  getLayoutSummaryLabel,
  importLayoutsJson,
  initialDefaultWorkspaceState,
  parseWorkspaceStateJson,
  serializeWorkspaceStateJson,
  sweepModifierDisplayName,
  toGtkAccelerator,
  upsertLayout,
} from "@tessergrid/grid-core";

export default class TesserGridPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window: Adw.AdwPreferencesWindow): void {
    const settings = this.getSettings();
    let state = this.loadState(settings);

    const saveState = (next: WorkspaceState) => {
      state = next;
      settings.set_string("workspace-state", serializeWorkspaceStateJson(next));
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
      const chosen = ALL_SWEEP_MODIFIERS[sweepRow.selected] ?? "automatic";
      saveState({
        ...state,
        settings: { ...state.settings, sweepModifier: chosen },
      });
    });
    dragGroup.add(sweepRow);

    const autoSpanRow = new Adw.SwitchRow({
      title: "Auto-Span Across Dividers &amp; Corners",
      active: state.settings.enableDividerAutoSpan,
    });
    autoSpanRow.connect("notify::active", () => {
      saveState({
        ...state,
        settings: { ...state.settings, enableDividerAutoSpan: autoSpanRow.active },
      });
    });
    dragGroup.add(autoSpanRow);

    const thresholdRow = new Adw.SpinRow({
      title: "Divider Span Sensitivity (px)",
      adjustment: new Gtk.Adjustment({
        value: state.settings.dividerSpanThreshold,
        lower: 0,
        upper: 48,
        step_increment: 2,
      }),
    });
    thresholdRow.connect("notify::value", () => {
      saveState({
        ...state,
        settings: { ...state.settings, dividerSpanThreshold: thresholdRow.value },
      });
    });
    dragGroup.add(thresholdRow);

    const linkedRow = new Adw.SwitchRow({
      title: "Linked Window Resizing",
      subtitle: "Resizing an interior edge realigns adjacent snapped windows in real time.",
      active: state.settings.enableLinkedWindowResizing,
    });
    linkedRow.connect("notify::active", () => {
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
      saveState({
        ...state,
        settings: { ...state.settings, lockGridLayout: lockRow.active },
      });
    });
    dragGroup.add(lockRow);

    generalPage.add(dragGroup);
    window.add(generalPage);

    // MARK: - Shortcuts Page
    const shortcutsPage = new Adw.PreferencesPage({
      title: "Shortcuts",
      icon_name: "input-keyboard-symbolic",
    });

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
        entryRow.connect("apply", () => {
          const val = entryRow.text.trim();
          settings.set_strv(meta.schemaKey, val ? [val] : []);
        });
        entryRow.connect("changed", () => {
          const val = entryRow.text.trim();
          settings.set_strv(meta.schemaKey, val ? [val] : []);
        });
        group.add(entryRow);
      }
      shortcutsPage.add(group);
    }

    const resetGroup = new Adw.PreferencesGroup({ title: "Defaults" });
    const resetRow = new Adw.ActionRow({
      title: "Reset All Shortcuts to Defaults",
    });
    const resetBtn = new Gtk.Button({ label: "Reset", valign: Gtk.Align.CENTER });
    resetBtn.connect("clicked", () => {
      const defaults = defaultLinuxShortcuts();
      for (const action of ALL_SHORTCUT_ACTIONS) {
        const meta = SHORTCUT_ACTION_METADATA[action];
        settings.set_strv(meta.schemaKey, [toGtkAccelerator(defaults[action])]);
      }
      window.add_toast(new Adw.Toast({ title: "Shortcuts reset to defaults" }));
    });
    resetRow.add_suffix(resetBtn);
    resetGroup.add(resetRow);
    shortcutsPage.add(resetGroup);
    window.add(shortcutsPage);

    // MARK: - Layouts & Backup Page
    const layoutsPage = new Adw.PreferencesPage({
      title: "Layouts",
      icon_name: "view-grid-symbolic",
    });

    const presetGroup = new Adw.PreferencesGroup({
      title: "Saved Grid Layouts",
      description: "Compatible with TesserGrid for macOS JSON export bundles.",
    });
    for (const layout of state.layouts) {
      presetGroup.add(
        new Adw.ActionRow({
          title: layout.name,
          subtitle: `${getLayoutSummaryLabel(layout)} · Gap ${Math.round(layout.cellGap)}px · Margin ${Math.round(layout.outerMargin)}px`,
        }),
      );
    }
    layoutsPage.add(presetGroup);

    const transferGroup = new Adw.PreferencesGroup({
      title: "Import &amp; Export (macOS ↔ Linux)",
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

    layoutsPage.add(transferGroup);
    window.add(layoutsPage);

    // MARK: - Excluded Apps & About Page
    const aboutPage = new Adw.PreferencesPage({
      title: "Apps & About",
      icon_name: "help-about-symbolic",
    });

    const excludedGroup = new Adw.PreferencesGroup({
      title: "Excluded Applications",
      description: "Enter Linux WM_CLASS or Desktop App IDs (comma-separated) to ignore.",
    });
    const excludedRow = new Adw.EntryRow({
      title: "Excluded App IDs",
      text: state.settings.excludedAppIdentifiers.join(", "),
    });
    excludedRow.connect("changed", () => {
      const list = excludedRow.text
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      saveState({
        ...state,
        settings: { ...state.settings, excludedAppIdentifiers: list },
      });
    });
    excludedGroup.add(excludedRow);
    aboutPage.add(excludedGroup);

    const aboutGroup = new Adw.PreferencesGroup({ title: "About TesserGrid" });
    const aboutRow = new Adw.ActionRow({
      title: "TesserGrid for GNOME",
      subtitle: `Version ${this.metadata["version-name"] ?? "0.1.0"} · GNU GPL v3.0 · github.com/TesserGrid/tessergrid-linux`,
    });
    const appIcon = Gtk.Image.new_from_file(`${this.path}/icons/tessergrid.svg`);
    appIcon.pixel_size = 40;
    aboutRow.add_prefix(appIcon);
    aboutGroup.add(aboutRow);
    aboutPage.add(aboutGroup);
    window.add(aboutPage);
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
}

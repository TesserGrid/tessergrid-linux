import Adw from "gi://Adw";
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import Soup from "gi://Soup?version=3.0";
import { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import {
  ALL_DRAG_TRIGGERS,
  ALL_SHORTCUT_ACTIONS,
  ALL_SHORTCUT_CATEGORIES,
  ALL_SWEEP_MODIFIERS,
  type ExternalShortcutEntry,
  type GridLayout,
  LINUX_LATEST_RELEASE_API_URL,
  type LinuxReleaseInfo,
  MAX_UPDATE_DOWNLOAD_BYTES,
  type NamedShortcutEntry,
  SHORTCUT_ACTION_METADATA,
  SHORTCUT_CATEGORY_LABELS,
  type ShortcutAction,
  type ShortcutBinding,
  type UpdateProgressState,
  type WorkspaceState,
  assignLayout,
  clearWorkspaceAssignment,
  createLogicalWorkspace,
  createShortcutModifiers,
  createWindowRule,
  customNameForSpace,
  defaultLinuxShortcuts,
  deleteLayout,
  deleteLogicalWorkspace,
  deleteWindowRule,
  dragTriggerDisplayName,
  evaluateLinuxReleaseJson,
  exportLayoutsJson,
  findAllShortcutConflicts,
  formatUpdateProgressMessage,
  getCustomLayouts,
  getDefaultLayouts,
  getLayoutSummaryLabel,
  hasWorkspaceAssignment,
  importLayoutsJson,
  initialDefaultWorkspaceState,
  isAutomaticUpdateCheckDue,
  logicalWorkspaceDisplayName,
  mergeImportedLayouts,
  moveShortcutForSpace,
  parseGtkAccelerator,
  parseSha256SumsText,
  parseWorkspaceStateJson,
  pruneWorkspaceAssignments,
  removeDuplicateShortcuts,
  resetLayoutsToDefaults,
  resetSettingsToDefaults,
  resolveLayoutForWorkspace,
  resolveTiles,
  serializeWorkspaceStateJson,
  setActiveLogicalWorkspace,
  setCustomSpaceName,
  setSpaceMoveShortcut,
  setSpaceShortcut,
  shortcutForSpace,
  sweepModifierDisplayName,
  t,
  toGtkAccelerator,
  unusedWorkspaceAssignmentCount,
  upsertLayout,
  upsertLogicalWorkspace,
  upsertWindowRule,
} from "@tessergrid/grid-core";

const FALLBACK_VERSION = "0.3.0";
const DYNAMIC_SHORTCUT_SLOTS = 12;
const KEY_ESCAPE = 0xff1b;

function escapeMarkup(raw: string): string {
  return GLib.markup_escape_text(raw, -1);
}

function setAccessibleLabel(widget: { update_property?: (p: number[], v: unknown[]) => void }, label: string): void {
  try {
    widget.update_property?.([Gtk.AccessibleProperty.LABEL], [label]);
  } catch {
    // Ignore on older GTK4 bindings
  }
}

function setAccessibleDescription(
  widget: { update_property?: (p: number[], v: unknown[]) => void },
  description: string,
): void {
  try {
    widget.update_property?.([Gtk.AccessibleProperty.DESCRIPTION], [description]);
  } catch {
    // Ignore on older GTK4 bindings
  }
}

const WORKSPACE_SYMBOL_LABELS: ReadonlyArray<{ symbol: string; label: string }> = [
  { symbol: "briefcase.fill", label: "Briefcase (Work)" },
  { symbol: "bubble.left.and.bubble.right.fill", label: "Chat Bubbles (Comms)" },
  { symbol: "house.fill", label: "House (Personal)" },
  { symbol: "hammer.fill", label: "Hammer (Build)" },
  { symbol: "terminal.fill", label: "Terminal (Code)" },
  { symbol: "sparkles", label: "Sparkles (Focus)" },
  { symbol: "paintbrush.fill", label: "Paintbrush (Design)" },
  { symbol: "book.fill", label: "Book (Reading)" },
  { symbol: "music.note", label: "Music (Media)" },
  { symbol: "globe", label: "Globe (Web)" },
];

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
    let isSelfWrite = false;
    let windowClosed = false;
    const debounceTimers = new Map<string, number>();
    const cleanupCallbacks: Array<() => void> = [];

    const announceText = (message: string) => {
      try {
        if (typeof window.announce === "function") {
          window.announce(message, Gtk.AccessibleAnnouncementPriority?.MEDIUM ?? 1);
        }
      } catch {
        // Ignore on GTK < 4.14
      }
    };

    const scheduleDebounced = (key: string, delayMs: number, fn: () => void) => {
      const prev = debounceTimers.get(key);
      if (prev !== undefined) {
        GLib.Source.remove(prev);
      }
      const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
        debounceTimers.delete(key);
        if (!windowClosed) fn();
        return GLib.SOURCE_REMOVE;
      });
      debounceTimers.set(key, id);
    };

    const cancelDebounced = (key: string) => {
      const prev = debounceTimers.get(key);
      if (prev !== undefined) {
        GLib.Source.remove(prev);
        debounceTimers.delete(key);
      }
    };

    const saveState = (next: WorkspaceState) => {
      state = next;
      isSelfWrite = true;
      try {
        settings.set_string("workspace-state", serializeWorkspaceStateJson(next));
      } finally {
        isSelfWrite = false;
      }
    };

    const externalStateSignalID = settings.connect("changed::workspace-state", () => {
      if (isSelfWrite || windowClosed) return;
      state = this.loadState(settings);
    });

    window.connect("close-request", () => {
      windowClosed = true;
      settings.disconnect(externalStateSignalID);
      for (const id of debounceTimers.values()) {
        GLib.Source.remove(id);
      }
      debounceTimers.clear();
      for (const cleanup of cleanupCallbacks) {
        try {
          cleanup();
        } catch {
          // Ignore cleanup errors
        }
      }
      cleanupCallbacks.length = 0;
      return false;
    });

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

    const pauseRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Pause TesserGrid")),
      subtitle: escapeMarkup(t("Drag-to-snap, rules, and shortcuts suspended")),
      active: state.settings.isPaused,
    });
    pauseRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, isPaused: pauseRow.active },
      });
    });
    dragGroup.add(pauseRow);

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

    const unsnapRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Restore original window size on drag (unsnap)")),
      active: state.settings.restoreSizeOnUnsnap,
    });
    unsnapRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, restoreSizeOnUnsnap: unsnapRow.active },
      });
    });
    dragGroup.add(unsnapRow);

    const automaticTilingRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Automatically Tile Windows")),
      subtitle: escapeMarkup(
        t(
          "Keep the current arrangement until a window opens, closes, minimizes, or returns. Then use the current grid, leaving tiles occupied by app rules alone.",
        ),
      ),
      active: state.settings.automaticTiling,
    });
    automaticTilingRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, automaticTiling: automaticTilingRow.active },
      });
    });
    dragGroup.add(automaticTilingRow);

    const edgeSnapRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Drag-to-edge snapping (top = grid, sides = halves)")),
      active: state.settings.enableEdgeSnapping,
    });
    edgeSnapRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, enableEdgeSnapping: edgeSnapRow.active },
      });
    });
    dragGroup.add(edgeSnapRow);

    const delaySpinRow = new Adw.SpinRow({
      title: escapeMarkup(`${t("Overlay activation delay")} (ms)`),
      subtitle: "Applies when Activation Key is set to None (Always on Drag).",
      adjustment: new Gtk.Adjustment({
        value: state.settings.dragActivationDelayMs,
        lower: 0,
        upper: 500,
        step_increment: 25,
      }),
    });
    delaySpinRow.connect("notify::value", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, dragActivationDelayMs: Math.round(delaySpinRow.value) },
      });
    });
    dragGroup.add(delaySpinRow);

    const opacitySpinRow = new Adw.SpinRow({
      title: escapeMarkup(`${t("Overlay opacity")} (%)`),
      adjustment: new Gtk.Adjustment({
        value: Math.round(state.settings.overlayOpacity * 100),
        lower: 40,
        upper: 100,
        step_increment: 5,
      }),
    });
    opacitySpinRow.connect("notify::value", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: {
          ...state.settings,
          overlayOpacity: Math.min(1, Math.max(0.4, opacitySpinRow.value / 100)),
        },
      });
    });
    dragGroup.add(opacitySpinRow);

    const feedbackRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Show snap flash & toast feedback")),
      active: state.settings.showVisualFeedback,
    });
    feedbackRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, showVisualFeedback: feedbackRow.active },
      });
    });
    dragGroup.add(feedbackRow);

    const autoRealignRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Auto-realign snapped windows on display changes")),
      active: state.settings.autoRealignOnDisplayChange,
    });
    autoRealignRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, autoRealignOnDisplayChange: autoRealignRow.active },
      });
    });
    dragGroup.add(autoRealignRow);

    const autoUpdateRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Check for updates automatically (daily)")),
      subtitle: "Opt-in background check against GitHub Releases at most once every 24 hours.",
      active: state.settings.checkForUpdatesAutomatically,
    });
    autoUpdateRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, checkForUpdatesAutomatically: autoUpdateRow.active },
      });
    });
    dragGroup.add(autoUpdateRow);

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
    const workspaceShortcutEntries = new Map<string, Adw.EntryRow>();
    const workspaceShortcutWarningIcons = new Map<string, Gtk.Image>();
    const workspaceMoveShortcutEntries = new Map<string, Adw.EntryRow>();
    const workspaceMoveShortcutWarningIcons = new Map<string, Gtk.Image>();
    const desktopShortcutEntries = new Map<string, Adw.EntryRow>();
    const desktopShortcutWarningIcons = new Map<string, Gtk.Image>();
    const desktopMoveShortcutEntries = new Map<string, Adw.EntryRow>();
    const desktopMoveShortcutWarningIcons = new Map<string, Gtk.Image>();
    let workspaceConflictBannerGroup: Adw.PreferencesGroup | null = null;
    let workspaceConflictBannerRow: Adw.ActionRow | null = null;
    let workspaceSlotLimitBannerGroup: Adw.PreferencesGroup | null = null;
    let desktopConflictBannerGroup: Adw.PreferencesGroup | null = null;
    let desktopConflictBannerRow: Adw.ActionRow | null = null;

    const syncActionShortcutsFromState = (nextState: WorkspaceState) => {
      suppressSignals = true;
      try {
        for (const action of ALL_SHORTCUT_ACTIONS) {
          const meta = SHORTCUT_ACTION_METADATA[action];
          const binding = nextState.settings.shortcuts[action];
          const accel = binding ? toGtkAccelerator(binding) : "";
          const current = settings.get_strv(meta.schemaKey)[0] ?? "";
          if (current !== accel) {
            settings.set_strv(meta.schemaKey, accel ? [accel] : []);
          }
          const row = shortcutEntries.get(action);
          if (row && row.text !== accel) {
            row.text = accel;
          }
        }
      } finally {
        suppressSignals = false;
      }
    };

    const syncDynamicShortcutRowsFromState = (nextState: WorkspaceState) => {
      suppressSignals = true;
      try {
        for (const [wsID, row] of workspaceShortcutEntries.entries()) {
          const ws = nextState.logicalWorkspaces.find((w) => w.id === wsID);
          const accel = ws?.shortcut ? toGtkAccelerator(ws.shortcut) : "";
          if (row.text !== accel) row.text = accel;
        }
        for (const [wsID, row] of workspaceMoveShortcutEntries.entries()) {
          const ws = nextState.logicalWorkspaces.find((w) => w.id === wsID);
          const accel = ws?.moveWindowShortcut ? toGtkAccelerator(ws.moveWindowShortcut) : "";
          if (row.text !== accel) row.text = accel;
        }
        for (const [spaceID, row] of desktopShortcutEntries.entries()) {
          const binding = shortcutForSpace(nextState, spaceID);
          const accel = binding ? toGtkAccelerator(binding) : "";
          if (row.text !== accel) row.text = accel;
        }
        for (const [spaceID, row] of desktopMoveShortcutEntries.entries()) {
          const binding = moveShortcutForSpace(nextState, spaceID);
          const accel = binding ? toGtkAccelerator(binding) : "";
          if (row.text !== accel) row.text = accel;
        }
      } finally {
        suppressSignals = false;
      }
    };

    const refreshShortcutConflicts = () => {
      const entries: NamedShortcutEntry[] = [];
      for (const action of ALL_SHORTCUT_ACTIONS) {
        const entry = shortcutEntries.get(action);
        const parsed = entry ? parseGtkAccelerator(entry.text) : null;
        if (parsed) {
          entries.push({
            id: `action:${action}`,
            label: SHORTCUT_ACTION_METADATA[action].title,
            binding: parsed,
          });
        }
      }
      for (const ws of state.logicalWorkspaces) {
        if (ws.shortcut) {
          entries.push({
            id: `workspace:${ws.id}`,
            label: `Workspace "${logicalWorkspaceDisplayName(ws)}"`,
            binding: ws.shortcut,
          });
        }
        if (ws.moveWindowShortcut) {
          entries.push({
            id: `workspace-move:${ws.id}`,
            label: `Send App to "${logicalWorkspaceDisplayName(ws)}"`,
            binding: ws.moveWindowShortcut,
          });
        }
      }
      for (const [spaceID, binding] of Object.entries(state.spaceShortcuts)) {
        const label = customNameForSpace(state, spaceID) ?? spaceID;
        entries.push({
          id: `desktop:${spaceID}`,
          label: `Desktop "${label}"`,
          binding,
        });
      }
      for (const [spaceID, binding] of Object.entries(state.spaceMoveShortcuts)) {
        const label = customNameForSpace(state, spaceID) ?? spaceID;
        entries.push({
          id: `desktop-move:${spaceID}`,
          label: `Move Window to "${label}"`,
          binding,
        });
      }

      const conflicts = findAllShortcutConflicts(entries, systemShortcuts);
      const actionSummaries: string[] = [];
      for (const action of ALL_SHORTCUT_ACTIONS) {
        const icon = shortcutWarningIcons.get(action);
        const row = shortcutEntries.get(action);
        if (!icon) continue;
        const reasons = conflicts.get(`action:${action}`);
        if (reasons && reasons.length > 0) {
          const detail = reasons.join(" • ");
          actionSummaries.push(`${SHORTCUT_ACTION_METADATA[action].title}: ${detail}`);
          icon.visible = true;
          icon.tooltip_text = detail;
          if (row) setAccessibleDescription(row, `Shortcut conflict: ${detail}`);
        } else {
          icon.visible = false;
          icon.tooltip_text = "";
          if (row) setAccessibleDescription(row, "");
        }
      }
      conflictBannerGroup.visible = actionSummaries.length > 0;
      if (actionSummaries.length > 0) {
        conflictBannerRow.set_subtitle(escapeMarkup(actionSummaries.slice(0, 3).join("; ")));
      }

      const workspaceSummaries: string[] = [];
      for (const [wsID, icon] of workspaceShortcutWarningIcons.entries()) {
        const row = workspaceShortcutEntries.get(wsID);
        const reasons = conflicts.get(`workspace:${wsID}`);
        if (reasons && reasons.length > 0) {
          const detail = reasons.join(" • ");
          workspaceSummaries.push(detail);
          icon.visible = true;
          icon.tooltip_text = detail;
          if (row) setAccessibleDescription(row, `Shortcut conflict: ${detail}`);
        } else {
          icon.visible = false;
          icon.tooltip_text = "";
          if (row) setAccessibleDescription(row, "");
        }
      }
      for (const [wsID, icon] of workspaceMoveShortcutWarningIcons.entries()) {
        const row = workspaceMoveShortcutEntries.get(wsID);
        const reasons = conflicts.get(`workspace-move:${wsID}`);
        if (reasons && reasons.length > 0) {
          const detail = reasons.join(" • ");
          workspaceSummaries.push(detail);
          icon.visible = true;
          icon.tooltip_text = detail;
          if (row) setAccessibleDescription(row, `Shortcut conflict: ${detail}`);
        } else {
          icon.visible = false;
          icon.tooltip_text = "";
          if (row) setAccessibleDescription(row, "");
        }
      }
      if (workspaceConflictBannerGroup) {
        workspaceConflictBannerGroup.visible = workspaceSummaries.length > 0;
        if (workspaceConflictBannerRow && workspaceSummaries.length > 0) {
          workspaceConflictBannerRow.set_subtitle(
            escapeMarkup(workspaceSummaries.slice(0, 3).join("; ")),
          );
        }
      }

      const desktopSummaries: string[] = [];
      for (const [spaceID, icon] of desktopShortcutWarningIcons.entries()) {
        const row = desktopShortcutEntries.get(spaceID);
        const reasons = conflicts.get(`desktop:${spaceID}`);
        if (reasons && reasons.length > 0) {
          const detail = reasons.join(" • ");
          desktopSummaries.push(detail);
          icon.visible = true;
          icon.tooltip_text = detail;
          if (row) setAccessibleDescription(row, `Shortcut conflict: ${detail}`);
        } else {
          icon.visible = false;
          icon.tooltip_text = "";
          if (row) setAccessibleDescription(row, "");
        }
      }
      for (const [spaceID, icon] of desktopMoveShortcutWarningIcons.entries()) {
        const row = desktopMoveShortcutEntries.get(spaceID);
        const reasons = conflicts.get(`desktop-move:${spaceID}`);
        if (reasons && reasons.length > 0) {
          const detail = reasons.join(" • ");
          desktopSummaries.push(detail);
          icon.visible = true;
          icon.tooltip_text = detail;
          if (row) setAccessibleDescription(row, `Shortcut conflict: ${detail}`);
        } else {
          icon.visible = false;
          icon.tooltip_text = "";
          if (row) setAccessibleDescription(row, "");
        }
      }
      if (desktopConflictBannerGroup) {
        desktopConflictBannerGroup.visible = desktopSummaries.length > 0;
        if (desktopConflictBannerRow && desktopSummaries.length > 0) {
          desktopConflictBannerRow.set_subtitle(
            escapeMarkup(desktopSummaries.slice(0, 3).join("; ")),
          );
        }
      }

      if (workspaceSlotLimitBannerGroup) {
        const wsShortcutCount = state.logicalWorkspaces.filter((w) => w.shortcut !== null).length;
        const wsMoveCount = state.logicalWorkspaces.filter((w) => w.moveWindowShortcut !== null).length;
        const desktopShortcutCount = Object.keys(state.spaceShortcuts).length;
        const desktopMoveCount = Object.keys(state.spaceMoveShortcuts).length;
        workspaceSlotLimitBannerGroup.visible =
          wsShortcutCount > DYNAMIC_SHORTCUT_SLOTS ||
          wsMoveCount > DYNAMIC_SHORTCUT_SLOTS ||
          desktopShortcutCount > DYNAMIC_SHORTCUT_SLOTS ||
          desktopMoveCount > DYNAMIC_SHORTCUT_SLOTS;
      }
    };

    for (const category of ALL_SHORTCUT_CATEGORIES) {
      const group = new Adw.PreferencesGroup({
        title: escapeMarkup(SHORTCUT_CATEGORY_LABELS[category]),
        description:
          "Use GTK accelerator syntax, e.g. &lt;Control&gt;&lt;Super&gt;Left, then press Enter or click Apply.",
      });
      for (const action of ALL_SHORTCUT_ACTIONS) {
        const meta = SHORTCUT_ACTION_METADATA[action];
        if (meta.category !== category) continue;
        const currentAccels = settings.get_strv(meta.schemaKey);
        const entryRow = new Adw.EntryRow({
          title: escapeMarkup(meta.title),
          text: currentAccels[0] ?? "",
          show_apply_button: true,
        });
        const warnIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
        warnIcon.add_css_class("warning");
        warnIcon.visible = false;
        entryRow.add_suffix(warnIcon);

        const commitShortcut = () => {
          if (suppressSignals) return;
          const val = entryRow.text.trim();
          const parsed = val ? parseGtkAccelerator(val) : null;
          if (val && !parsed) {
            window.add_toast(
              new Adw.Toast({
                title: `Invalid GTK shortcut "${val}" (use e.g. <Super><Alt>Left)`,
              }),
            );
            return;
          }
          const canonical = parsed ? toGtkAccelerator(parsed) : "";
          settings.set_strv(meta.schemaKey, canonical ? [canonical] : []);
          let next = state;
          if (parsed) {
            next = removeDuplicateShortcuts(next, parsed, { action });
          }
          const nextShortcuts = { ...next.settings.shortcuts };
          const nextCleared = new Set<ShortcutAction>(next.settings.clearedShortcutActions);
          if (parsed) {
            nextShortcuts[action] = parsed;
            nextCleared.delete(action);
          } else {
            delete nextShortcuts[action];
            nextCleared.add(action);
          }
          next = {
            ...next,
            settings: {
              ...next.settings,
              shortcuts: nextShortcuts,
              clearedShortcutActions: Array.from(nextCleared),
            },
          };
          saveState(next);
          syncActionShortcutsFromState(next);
          syncDynamicShortcutRowsFromState(next);
          refreshShortcutConflicts();
        };
        entryRow.connect("apply", commitShortcut);

        shortcutEntries.set(action, entryRow);
        shortcutWarningIcons.set(action, warnIcon);
        group.add(entryRow);
      }
      shortcutsPage.add(group);
    }

    const applyDefaultShortcuts = () => {
      const defaults = defaultLinuxShortcuts();
      let next: WorkspaceState = {
        ...state,
        settings: { ...state.settings, shortcuts: defaults, clearedShortcutActions: [] },
      };
      for (const action of ALL_SHORTCUT_ACTIONS) {
        const binding = defaults[action];
        if (binding) {
          next = removeDuplicateShortcuts(next, binding, { action });
        }
      }
      saveState(next);
      syncActionShortcutsFromState(next);
      syncDynamicShortcutRowsFromState(next);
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
        const custom = customNameForSpace(state, ws.id);
        const labelName = custom ?? ws.name;
        const flags: string[] = [];
        if (custom && custom !== ws.name) flags.push(ws.name);
        if (ws.isCurrent) flags.push("Active");
        if (hasWorkspaceAssignment(state, selectedDisplayID, ws.id)) flags.push("Custom");
        return flags.length > 0 ? `${labelName} (${flags.join(" • ")})` : labelName;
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
          escapeMarkup(
            `Window Gap and Screen Margin are saved per grid preset (“${activeLayout.name}”) and apply to every monitor or workspace using it.`,
          ),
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
          title: escapeMarkup(layout.name),
          subtitle: escapeMarkup(
            `${getLayoutSummaryLabel(layout)} · Gap ${Math.round(layout.cellGap)}px · Margin ${Math.round(layout.outerMargin)}px`,
          ),
        });
        if (state.layouts.length > 1) {
          const delLabel = `Delete “${layout.name}”`;
          const delBtn = new Gtk.Button({
            icon_name: "user-trash-symbolic",
            tooltip_text: delLabel,
            valign: Gtk.Align.CENTER,
            css_classes: ["flat"],
          });
          setAccessibleLabel(delBtn, delLabel);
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
          const merged = mergeImportedLayouts(state, imported);
          saveState(merged.state);
          rebuildLayoutGroups();
          window.add_toast(new Adw.Toast({ title: `Imported ${merged.processedCount} layouts` }));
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

    // MARK: - Workspaces Page (App Workspaces + Desktops Custom Names & Shortcuts)
    const workspacesPage = new Adw.PreferencesPage({
      title: "Workspaces",
      icon_name: "view-paged-symbolic",
    });

    const sendWorkspaceAction = (payload: Record<string, unknown>) => {
      try {
        settings.set_string(
          "activate-workspace-request",
          JSON.stringify({ ...payload, nonce: Date.now() }),
        );
      } catch {
        // Ignore if schema not compiled yet
      }
    };

    const indicatorGroup = new Adw.PreferencesGroup({
      title: "Top Bar Indicator",
    });
    const showWorkspaceNameRow = new Adw.SwitchRow({
      title: "Show Active Workspace Name in Top Bar",
      subtitle:
        "Displays the active App Workspace or Desktop names (e.g. “Work · Docs” across multiple monitors) next to TesserGrid's top bar icon.",
      active: state.settings.showWorkspaceNameInMenuBar,
    });
    showWorkspaceNameRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: {
          ...state.settings,
          showWorkspaceNameInMenuBar: showWorkspaceNameRow.active,
        },
      });
    });
    indicatorGroup.add(showWorkspaceNameRow);

    const followWindowRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Follow window when moving to another Desktop")),
      active: state.settings.followWindowToDesktop,
    });
    followWindowRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: { ...state.settings, followWindowToDesktop: followWindowRow.active },
      });
    });
    indicatorGroup.add(followWindowRow);

    const realignOnDesktopMoveRow = new Adw.SwitchRow({
      title: escapeMarkup(t("Re-snap window to destination Desktop's grid")),
      active: state.settings.realignWindowOnDesktopMove,
    });
    realignOnDesktopMoveRow.connect("notify::active", () => {
      if (suppressSignals) return;
      saveState({
        ...state,
        settings: {
          ...state.settings,
          realignWindowOnDesktopMove: realignOnDesktopMoveRow.active,
        },
      });
    });
    indicatorGroup.add(realignOnDesktopMoveRow);
    workspacesPage.add(indicatorGroup);

    workspaceConflictBannerGroup = new Adw.PreferencesGroup({ visible: false });
    workspaceConflictBannerRow = new Adw.ActionRow({
      title: "App Workspace Shortcut Conflict",
      subtitle:
        "One or more App Workspace shortcuts conflict with another TesserGrid action or GNOME system keybinding.",
    });
    const wsConflictIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
    wsConflictIcon.add_css_class("warning");
    workspaceConflictBannerRow.add_prefix(wsConflictIcon);
    workspaceConflictBannerGroup.add(workspaceConflictBannerRow);
    workspacesPage.add(workspaceConflictBannerGroup);

    workspaceSlotLimitBannerGroup = new Adw.PreferencesGroup({ visible: false });
    const slotLimitRow = new Adw.ActionRow({
      title: "Dynamic Shortcut Slot Limit",
      subtitle: `GNOME supports up to ${DYNAMIC_SHORTCUT_SLOTS} App Workspace shortcuts and ${DYNAMIC_SHORTCUT_SLOTS} Desktop shortcuts simultaneously. Additional shortcuts will not be registered.`,
    });
    const slotLimitIcon = Gtk.Image.new_from_icon_name("dialog-information-symbolic");
    slotLimitRow.add_prefix(slotLimitIcon);
    workspaceSlotLimitBannerGroup.add(slotLimitRow);
    workspacesPage.add(workspaceSlotLimitBannerGroup);

    const appWorkspacesHeaderGroup = new Adw.PreferencesGroup({
      title: "App Workspaces",
      description:
        "Activating an App Workspace applies its grid layout and raises its assigned apps (optionally minimizing others) with zero workspace switch animation.",
    });
    workspacesPage.add(appWorkspacesHeaderGroup);

    let renderedAppWorkspaceHeaderRows: Adw.ActionRow[] = [];
    let renderedAppWorkspaceGroups: Adw.PreferencesGroup[] = [];

    const rebuildAppWorkspacesUI = () => {
      for (const row of renderedAppWorkspaceHeaderRows) appWorkspacesHeaderGroup.remove(row);
      for (const grp of renderedAppWorkspaceGroups) workspacesPage.remove(grp);
      renderedAppWorkspaceHeaderRows = [];
      renderedAppWorkspaceGroups = [];
      workspaceShortcutEntries.clear();
      workspaceShortcutWarningIcons.clear();
      workspaceMoveShortcutEntries.clear();
      workspaceMoveShortcutWarningIcons.clear();

      const createStarterWorkspace = (
        name: string,
        symbolName: string,
        shortcut: ShortcutBinding | null,
      ) => {
        const ws = createLogicalWorkspace({
          name,
          symbolName,
          layoutID: resolveLayoutForWorkspace(state, selectedDisplayID, selectedSpaceID).id,
          shortcut,
        });
        let next = state;
        if (ws.shortcut) {
          next = removeDuplicateShortcuts(next, ws.shortcut, { workspaceID: ws.id });
        }
        next = upsertLogicalWorkspace(next, ws);
        saveState(next);
        rebuildAppWorkspacesUI();
        rebuildDesktopsUI();
        refreshShortcutConflicts();
      };

      if (state.logicalWorkspaces.length === 0) {
        const starterRow = new Adw.ActionRow({
          title: "Quick Starter Templates",
          subtitle: "Create named contexts like Work, Comms, or a blank workspace.",
        });
        const workBtn = new Gtk.Button({
          label: "Add “Work” (Alt+W)",
          valign: Gtk.Align.CENTER,
          css_classes: ["suggested-action"],
        });
        workBtn.connect("clicked", () =>
          createStarterWorkspace("Work", "briefcase.fill", {
            key: "w",
            modifiers: createShortcutModifiers({ alt: true }),
          }),
        );
        const commsBtn = new Gtk.Button({
          label: "Add “Comms” (Alt+C)",
          valign: Gtk.Align.CENTER,
        });
        commsBtn.connect("clicked", () =>
          createStarterWorkspace("Comms", "bubble.left.and.bubble.right.fill", {
            key: "c",
            modifiers: createShortcutModifiers({ alt: true }),
          }),
        );
        const blankBtn = new Gtk.Button({
          label: "Blank",
          valign: Gtk.Align.CENTER,
        });
        blankBtn.connect("clicked", () =>
          createStarterWorkspace("New Workspace", "briefcase.fill", null),
        );
        starterRow.add_suffix(workBtn);
        starterRow.add_suffix(commsBtn);
        starterRow.add_suffix(blankBtn);
        appWorkspacesHeaderGroup.add(starterRow);
        renderedAppWorkspaceHeaderRows.push(starterRow);
      } else {
        const controlsRow = new Adw.ActionRow({
          title: `${state.logicalWorkspaces.length} App Workspace${state.logicalWorkspaces.length === 1 ? "" : "s"}`,
          subtitle: escapeMarkup(
            state.activeLogicalWorkspaceID
              ? `Active: ${logicalWorkspaceDisplayName(state.logicalWorkspaces.find((w) => w.id === state.activeLogicalWorkspaceID) ?? state.logicalWorkspaces[0]!)}`
              : "No active App Workspace (showing native Desktop)",
          ),
        });
        const addBtn = new Gtk.Button({
          label: "New App Workspace",
          valign: Gtk.Align.CENTER,
          css_classes: ["suggested-action"],
        });
        addBtn.connect("clicked", () =>
          createStarterWorkspace(
            `Workspace ${state.logicalWorkspaces.length + 1}`,
            "briefcase.fill",
            null,
          ),
        );
        controlsRow.add_suffix(addBtn);

        if (state.activeLogicalWorkspaceID) {
          const clearBtn = new Gtk.Button({
            label: "Clear Active",
            valign: Gtk.Align.CENTER,
          });
          clearBtn.connect("clicked", () => {
            saveState(setActiveLogicalWorkspace(state, null));
            sendWorkspaceAction({ kind: "clear" });
            rebuildAppWorkspacesUI();
          });
          controlsRow.add_suffix(clearBtn);
        }
        appWorkspacesHeaderGroup.add(controlsRow);
        renderedAppWorkspaceHeaderRows.push(controlsRow);

        for (const workspace of state.logicalWorkspaces) {
          const isActive = state.activeLogicalWorkspaceID === workspace.id;
          const wsDisplayName = logicalWorkspaceDisplayName(workspace);
          const wsGroup = new Adw.PreferencesGroup({
            title: escapeMarkup(`${wsDisplayName}${isActive ? " (Active)" : ""}`),
          });

          const nameRow = new Adw.EntryRow({
            title: "Workspace Name",
            text: workspace.name,
            show_apply_button: true,
          });
          const switchBtn = new Gtk.Button({
            label: isActive ? "Active" : "Switch",
            valign: Gtk.Align.CENTER,
            sensitive: !isActive,
          });
          setAccessibleLabel(
            switchBtn,
            isActive ? `${wsDisplayName} is active` : `Switch to ${wsDisplayName}`,
          );
          switchBtn.connect("clicked", () => {
            saveState(setActiveLogicalWorkspace(state, workspace.id));
            sendWorkspaceAction({ kind: "logical", id: workspace.id });
            rebuildAppWorkspacesUI();
          });
          const delWsLabel = `Delete workspace ${wsDisplayName}`;
          const delBtn = new Gtk.Button({
            icon_name: "user-trash-symbolic",
            tooltip_text: delWsLabel,
            valign: Gtk.Align.CENTER,
            css_classes: ["flat"],
          });
          setAccessibleLabel(delBtn, delWsLabel);
          delBtn.connect("clicked", () => {
            confirmDestructive(
              `Delete App Workspace “${wsDisplayName}”?`,
              "This removes the workspace configuration and its assigned shortcut. Your apps and grid layouts are kept.",
              "Delete",
              () => {
                cancelDebounced(`ws-name:${workspace.id}`);
                const updated = deleteLogicalWorkspace(state, workspace.id);
                if (updated) {
                  saveState(updated);
                  rebuildAppWorkspacesUI();
                  refreshShortcutConflicts();
                }
              },
            );
          });
          nameRow.add_suffix(switchBtn);
          nameRow.add_suffix(delBtn);

          const commitNameNow = () => {
            if (suppressSignals) return;
            cancelDebounced(`ws-name:${workspace.id}`);
            const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
            if (!current || current.name === nameRow.text) return;
            saveState(upsertLogicalWorkspace(state, { ...current, name: nameRow.text }));
          };
          nameRow.connect("apply", commitNameNow);
          nameRow.connect("changed", () => {
            if (suppressSignals) return;
            scheduleDebounced(`ws-name:${workspace.id}`, 250, commitNameNow);
          });
          wsGroup.add(nameRow);

          // Symbol picker
          const symbolIdx = Math.max(
            0,
            WORKSPACE_SYMBOL_LABELS.findIndex((item) => item.symbol === workspace.symbolName),
          );
          const symbolRow = new Adw.ComboRow({
            title: "Icon",
            model: Gtk.StringList.new(WORKSPACE_SYMBOL_LABELS.map((item) => item.label)),
            selected: symbolIdx,
          });
          symbolRow.connect("notify::selected", () => {
            if (suppressSignals) return;
            const chosen = WORKSPACE_SYMBOL_LABELS[symbolRow.selected];
            const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
            if (!chosen || !current) return;
            saveState(
              upsertLogicalWorkspace(state, { ...current, symbolName: chosen.symbol }),
            );
          });
          wsGroup.add(symbolRow);

          // Grid layout picker
          const layoutOptions: Array<{ id: string | null; label: string }> = [
            { id: null, label: "Keep Current Grid" },
            ...state.layouts.map((l) => ({
              id: l.id,
              label: `${l.name} (${getLayoutSummaryLabel(l)})`,
            })),
          ];
          const selectedLayoutIdx = Math.max(
            0,
            layoutOptions.findIndex((opt) => opt.id === workspace.layoutID),
          );
          const layoutRow = new Adw.ComboRow({
            title: "Grid Layout",
            model: Gtk.StringList.new(layoutOptions.map((opt) => opt.label)),
            selected: selectedLayoutIdx,
          });
          layoutRow.connect("notify::selected", () => {
            if (suppressSignals) return;
            const chosen = layoutOptions[layoutRow.selected];
            const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
            if (!chosen || !current) return;
            saveState(upsertLogicalWorkspace(state, { ...current, layoutID: chosen.id }));
          });
          wsGroup.add(layoutRow);

          // Global shortcut entry
          const wsShortcutRow = new Adw.EntryRow({
            title: escapeMarkup("Shortcut (GTK syntax, e.g. <Alt>w)"),
            text: workspace.shortcut ? toGtkAccelerator(workspace.shortcut) : "",
            show_apply_button: true,
          });
          const wsWarnIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
          wsWarnIcon.add_css_class("warning");
          wsWarnIcon.visible = false;
          wsShortcutRow.add_suffix(wsWarnIcon);
          workspaceShortcutEntries.set(workspace.id, wsShortcutRow);
          workspaceShortcutWarningIcons.set(workspace.id, wsWarnIcon);

          const clearWsLabel = `Clear shortcut for ${wsDisplayName}`;
          const clearWsShortcutBtn = new Gtk.Button({
            icon_name: "edit-clear-symbolic",
            tooltip_text: clearWsLabel,
            valign: Gtk.Align.CENTER,
            css_classes: ["flat"],
          });
          setAccessibleLabel(clearWsShortcutBtn, clearWsLabel);
          clearWsShortcutBtn.connect("clicked", () => {
            wsShortcutRow.text = "";
            const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
            if (current) {
              saveState(upsertLogicalWorkspace(state, { ...current, shortcut: null }));
              refreshShortcutConflicts();
            }
          });
          wsShortcutRow.add_suffix(clearWsShortcutBtn);

          const commitWsShortcut = () => {
            if (suppressSignals) return;
            const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
            if (!current) return;
            const raw = wsShortcutRow.text.trim();
            const parsed = raw ? parseGtkAccelerator(raw) : null;
            if (raw && !parsed) {
              window.add_toast(
                new Adw.Toast({
                  title: `Invalid GTK shortcut "${raw}" (use e.g. <Alt>w)`,
                }),
              );
              return;
            }
            let next = state;
            if (parsed) {
              next = removeDuplicateShortcuts(next, parsed, { workspaceID: workspace.id });
            }
            next = upsertLogicalWorkspace(next, { ...current, shortcut: parsed });
            saveState(next);
            syncActionShortcutsFromState(next);
            syncDynamicShortcutRowsFromState(next);
            refreshShortcutConflicts();
          };
          wsShortcutRow.connect("apply", commitWsShortcut);
          wsGroup.add(wsShortcutRow);

          // Send App to Workspace shortcut entry
          const wsMoveShortcutRow = new Adw.EntryRow({
            title: escapeMarkup(`${t("Send App Shortcut")} (e.g. <Shift><Alt>w)`),
            text: workspace.moveWindowShortcut
              ? toGtkAccelerator(workspace.moveWindowShortcut)
              : "",
            show_apply_button: true,
          });
          const wsMoveWarnIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
          wsMoveWarnIcon.add_css_class("warning");
          wsMoveWarnIcon.visible = false;
          wsMoveShortcutRow.add_suffix(wsMoveWarnIcon);
          workspaceMoveShortcutEntries.set(workspace.id, wsMoveShortcutRow);
          workspaceMoveShortcutWarningIcons.set(workspace.id, wsMoveWarnIcon);

          const clearWsMoveBtn = new Gtk.Button({
            icon_name: "edit-clear-symbolic",
            tooltip_text: `Clear send-app shortcut for ${wsDisplayName}`,
            valign: Gtk.Align.CENTER,
            css_classes: ["flat"],
          });
          clearWsMoveBtn.connect("clicked", () => {
            wsMoveShortcutRow.text = "";
            const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
            if (current) {
              saveState(
                upsertLogicalWorkspace(state, { ...current, moveWindowShortcut: null }),
              );
              refreshShortcutConflicts();
            }
          });
          wsMoveShortcutRow.add_suffix(clearWsMoveBtn);

          wsMoveShortcutRow.connect("apply", () => {
            if (suppressSignals) return;
            const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
            if (!current) return;
            const raw = wsMoveShortcutRow.text.trim();
            const parsed = raw ? parseGtkAccelerator(raw) : null;
            if (raw && !parsed) {
              window.add_toast(
                new Adw.Toast({
                  title: `Invalid GTK shortcut "${raw}" (use e.g. <Shift><Alt>w)`,
                }),
              );
              return;
            }
            let next = state;
            if (parsed) {
              next = removeDuplicateShortcuts(next, parsed, { workspaceMoveID: workspace.id });
            }
            next = upsertLogicalWorkspace(next, { ...current, moveWindowShortcut: parsed });
            saveState(next);
            syncActionShortcutsFromState(next);
            syncDynamicShortcutRowsFromState(next);
            refreshShortcutConflicts();
          });
          wsGroup.add(wsMoveShortcutRow);

          // Assign running app / manual app
          const availableApps = runtimeCtx.runningApps.filter(
            (a) => !workspace.assignedAppIdentifiers.includes(a),
          );
          if (availableApps.length > 0) {
            const assignRunningRow = new Adw.ComboRow({
              title: "Assign Running App",
              model: Gtk.StringList.new(availableApps),
              selected: 0,
            });
            const assignBtn = new Gtk.Button({
              label: "Assign",
              valign: Gtk.Align.CENTER,
            });
            assignBtn.connect("clicked", () => {
              const appID = availableApps[assignRunningRow.selected];
              const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
              if (!appID || !current) return;
              saveState(
                upsertLogicalWorkspace(state, {
                  ...current,
                  assignedAppIdentifiers: [...current.assignedAppIdentifiers, appID],
                }),
              );
              rebuildAppWorkspacesUI();
            });
            assignRunningRow.add_suffix(assignBtn);
            wsGroup.add(assignRunningRow);
          }

          const manualAppRow = new Adw.EntryRow({
            title: "Pin App by WM_CLASS / .desktop ID",
            text: "",
          });
          const addManualAppBtn = new Gtk.Button({
            label: "Pin",
            valign: Gtk.Align.CENTER,
          });
          const commitManualApp = () => {
            const appID = manualAppRow.text.trim();
            const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
            if (!appID || !current) return;
            saveState(
              upsertLogicalWorkspace(state, {
                ...current,
                assignedAppIdentifiers: [...current.assignedAppIdentifiers, appID],
              }),
            );
            rebuildAppWorkspacesUI();
          };
          addManualAppBtn.connect("clicked", commitManualApp);
          manualAppRow.connect("apply", commitManualApp);
          manualAppRow.add_suffix(addManualAppBtn);
          wsGroup.add(manualAppRow);

          if (workspace.assignedAppIdentifiers.length > 0) {
            const hideOthersRow = new Adw.SwitchRow({
              title: "Hide Other Apps on Switch",
              subtitle: "Minimize non-assigned windows when activating this workspace.",
              active: workspace.hideOtherApps,
            });
            hideOthersRow.connect("notify::active", () => {
              if (suppressSignals) return;
              const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
              if (!current) return;
              saveState(
                upsertLogicalWorkspace(state, {
                  ...current,
                  hideOtherApps: hideOthersRow.active,
                }),
              );
            });
            wsGroup.add(hideOthersRow);

            for (const appID of workspace.assignedAppIdentifiers) {
              const chipRow = new Adw.ActionRow({
                title: escapeMarkup(appID),
                subtitle: "Pinned app",
              });
              const removeAppLabel = `Remove ${appID} from ${wsDisplayName}`;
              const removeAppBtn = new Gtk.Button({
                icon_name: "user-trash-symbolic",
                tooltip_text: removeAppLabel,
                valign: Gtk.Align.CENTER,
                css_classes: ["flat"],
              });
              setAccessibleLabel(removeAppBtn, removeAppLabel);
              removeAppBtn.connect("clicked", () => {
                const current = state.logicalWorkspaces.find((w) => w.id === workspace.id);
                if (!current) return;
                saveState(
                  upsertLogicalWorkspace(state, {
                    ...current,
                    assignedAppIdentifiers: current.assignedAppIdentifiers.filter(
                      (id) => id !== appID,
                    ),
                  }),
                );
                rebuildAppWorkspacesUI();
              });
              chipRow.add_suffix(removeAppBtn);
              wsGroup.add(chipRow);
            }
          }

          workspacesPage.add(wsGroup);
          renderedAppWorkspaceGroups.push(wsGroup);
        }
      }

      // Keep Desktops group at the bottom of the page
      if (desktopsSectionGroup) {
        workspacesPage.remove(desktopsSectionGroup);
        workspacesPage.add(desktopsSectionGroup);
      }
      if (desktopConflictBannerGroup) {
        workspacesPage.remove(desktopConflictBannerGroup);
        workspacesPage.add(desktopConflictBannerGroup);
      }
    };

    desktopConflictBannerGroup = new Adw.PreferencesGroup({ visible: false });
    desktopConflictBannerRow = new Adw.ActionRow({
      title: "Desktop Shortcut Conflict",
      subtitle:
        "One or more Desktop shortcuts conflict with another TesserGrid action or GNOME system keybinding.",
    });
    const deskConflictIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
    deskConflictIcon.add_css_class("warning");
    desktopConflictBannerRow.add_prefix(deskConflictIcon);
    desktopConflictBannerGroup.add(desktopConflictBannerRow);
    workspacesPage.add(desktopConflictBannerGroup);

    const desktopsSectionGroup = new Adw.PreferencesGroup({
      title: "Desktops",
      description:
        "Rename your GNOME workspaces and assign optional shortcuts to jump straight to them. Custom names replace “Workspace 1 / Workspace 2” across the Top Bar, Drag-to-Snap HUD, Grid Editor, and Settings.",
    });
    workspacesPage.add(desktopsSectionGroup);

    let renderedDesktopRows: Array<Adw.ActionRow | Adw.EntryRow> = [];
    const rebuildDesktopsUI = () => {
      for (const row of renderedDesktopRows) desktopsSectionGroup.remove(row);
      renderedDesktopRows = [];
      desktopShortcutEntries.clear();
      desktopShortcutWarningIcons.clear();
      desktopMoveShortcutEntries.clear();
      desktopMoveShortcutWarningIcons.clear();

      if (workspaces.length === 0) {
        const emptyRow = new Adw.ActionRow({
          title: "No GNOME workspaces detected",
          subtitle: "Open TesserGrid's top bar menu once to refresh live workspace info.",
        });
        desktopsSectionGroup.add(emptyRow);
        renderedDesktopRows.push(emptyRow);
        return;
      }

      for (const ws of workspaces) {
        const currentCustom = customNameForSpace(state, ws.id) ?? "";
        const nameRow = new Adw.EntryRow({
          title: escapeMarkup(
            ws.isCurrent ? `${ws.name} (Active) — Custom Name` : `${ws.name} — Custom Name`,
          ),
          text: currentCustom,
          show_apply_button: true,
        });

        const jumpBtn = new Gtk.Button({
          label: "Switch",
          valign: Gtk.Align.CENTER,
          sensitive: !ws.isCurrent,
        });
        setAccessibleLabel(jumpBtn, `Switch to ${ws.name}`);
        jumpBtn.connect("clicked", () => {
          sendWorkspaceAction({ kind: "desktop", spaceID: ws.id });
        });
        nameRow.add_suffix(jumpBtn);

        const resetNameLabel = `Reset name for ${ws.name}`;
        const resetNameBtn = new Gtk.Button({
          icon_name: "edit-clear-symbolic",
          tooltip_text: resetNameLabel,
          valign: Gtk.Align.CENTER,
          css_classes: ["flat"],
        });
        setAccessibleLabel(resetNameBtn, resetNameLabel);
        resetNameBtn.connect("clicked", () => {
          cancelDebounced(`desk-name:${ws.id}`);
          nameRow.text = "";
          saveState(setCustomSpaceName(state, ws.id, ""));
          syncGridAssignmentUI();
        });
        nameRow.add_suffix(resetNameBtn);

        const commitDesktopNameNow = () => {
          if (suppressSignals) return;
          cancelDebounced(`desk-name:${ws.id}`);
          const next = setCustomSpaceName(state, ws.id, nameRow.text);
          if (next === state) return;
          saveState(next);
          syncGridAssignmentUI();
        };
        nameRow.connect("apply", commitDesktopNameNow);
        nameRow.connect("changed", () => {
          if (suppressSignals) return;
          scheduleDebounced(`desk-name:${ws.id}`, 250, commitDesktopNameNow);
        });
        desktopsSectionGroup.add(nameRow);
        renderedDesktopRows.push(nameRow);

        const existingShortcut = shortcutForSpace(state, ws.id);
        const scRow = new Adw.EntryRow({
          title: escapeMarkup(`${ws.name} — Shortcut (e.g. <Alt>1)`),
          text: existingShortcut ? toGtkAccelerator(existingShortcut) : "",
          show_apply_button: true,
        });
        const warnIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
        warnIcon.add_css_class("warning");
        warnIcon.visible = false;
        scRow.add_suffix(warnIcon);
        desktopShortcutEntries.set(ws.id, scRow);
        desktopShortcutWarningIcons.set(ws.id, warnIcon);

        const clearScLabel = `Clear shortcut for ${ws.name}`;
        const clearScBtn = new Gtk.Button({
          icon_name: "edit-clear-symbolic",
          tooltip_text: clearScLabel,
          valign: Gtk.Align.CENTER,
          css_classes: ["flat"],
        });
        setAccessibleLabel(clearScBtn, clearScLabel);
        clearScBtn.connect("clicked", () => {
          scRow.text = "";
          saveState(setSpaceShortcut(state, ws.id, null));
          refreshShortcutConflicts();
        });
        scRow.add_suffix(clearScBtn);

        const commitDesktopShortcut = () => {
          if (suppressSignals) return;
          const raw = scRow.text.trim();
          const parsed = raw ? parseGtkAccelerator(raw) : null;
          if (raw && !parsed) {
            window.add_toast(
              new Adw.Toast({
                title: `Invalid GTK shortcut "${raw}" (use e.g. <Alt>1)`,
              }),
            );
            return;
          }
          let next = state;
          if (parsed) {
            next = removeDuplicateShortcuts(next, parsed, { spaceID: ws.id });
          }
          next = setSpaceShortcut(next, ws.id, parsed);
          saveState(next);
          syncActionShortcutsFromState(next);
          syncDynamicShortcutRowsFromState(next);
          refreshShortcutConflicts();
        };
        scRow.connect("apply", commitDesktopShortcut);
        desktopsSectionGroup.add(scRow);
        renderedDesktopRows.push(scRow);

        const existingMoveShortcut = moveShortcutForSpace(state, ws.id);
        const moveScRow = new Adw.EntryRow({
          title: escapeMarkup(`${ws.name} — ${t("Move Window Shortcut")} (e.g. <Shift><Alt>1)`),
          text: existingMoveShortcut ? toGtkAccelerator(existingMoveShortcut) : "",
          show_apply_button: true,
        });
        const moveWarnIcon = Gtk.Image.new_from_icon_name("dialog-warning-symbolic");
        moveWarnIcon.add_css_class("warning");
        moveWarnIcon.visible = false;
        moveScRow.add_suffix(moveWarnIcon);
        desktopMoveShortcutEntries.set(ws.id, moveScRow);
        desktopMoveShortcutWarningIcons.set(ws.id, moveWarnIcon);

        const clearMoveScBtn = new Gtk.Button({
          icon_name: "edit-clear-symbolic",
          tooltip_text: `Clear move-window shortcut for ${ws.name}`,
          valign: Gtk.Align.CENTER,
          css_classes: ["flat"],
        });
        clearMoveScBtn.connect("clicked", () => {
          moveScRow.text = "";
          saveState(setSpaceMoveShortcut(state, ws.id, null));
          refreshShortcutConflicts();
        });
        moveScRow.add_suffix(clearMoveScBtn);

        moveScRow.connect("apply", () => {
          if (suppressSignals) return;
          const raw = moveScRow.text.trim();
          const parsed = raw ? parseGtkAccelerator(raw) : null;
          if (raw && !parsed) {
            window.add_toast(
              new Adw.Toast({
                title: `Invalid GTK shortcut "${raw}" (use e.g. <Shift><Alt>1)`,
              }),
            );
            return;
          }
          let next = state;
          if (parsed) {
            next = removeDuplicateShortcuts(next, parsed, { spaceMoveID: ws.id });
          }
          next = setSpaceMoveShortcut(next, ws.id, parsed);
          saveState(next);
          syncActionShortcutsFromState(next);
          syncDynamicShortcutRowsFromState(next);
          refreshShortcutConflicts();
        });
        desktopsSectionGroup.add(moveScRow);
        renderedDesktopRows.push(moveScRow);
      }
    };

    rebuildAppWorkspacesUI();
    rebuildDesktopsUI();
    refreshShortcutConflicts();
    window.add(workspacesPage);

    // MARK: - App Rules Page (Per-App Auto-Snap Rules)
    const rulesPage = new Adw.PreferencesPage({
      title: escapeMarkup(t("App Rules")),
      icon_name: "applications-system-symbolic",
    });

    const addRuleGroup = new Adw.PreferencesGroup({
      title: escapeMarkup(t("Add App Rule")),
      description:
        "Automatically snap newly opened windows of chosen apps to a preferred tile, optional grid layout, and optional monitor.",
    });

    const ruleAppEntry = new Adw.EntryRow({
      title: "App WM_CLASS / .desktop ID",
      text: runtimeCtx.runningApps[0] ?? "",
    });
    if (runtimeCtx.runningApps.length > 0) {
      const pickAppRow = new Adw.ComboRow({
        title: "Running Application",
        model: Gtk.StringList.new(runtimeCtx.runningApps),
        selected: 0,
      });
      pickAppRow.connect("notify::selected", () => {
        const chosen = runtimeCtx.runningApps[pickAppRow.selected];
        if (chosen) ruleAppEntry.text = chosen;
      });
      addRuleGroup.add(pickAppRow);
    }
    addRuleGroup.add(ruleAppEntry);

    const ruleTitleEntry = new Adw.EntryRow({
      title: "Window Title Contains (optional)",
      text: "",
    });
    addRuleGroup.add(ruleTitleEntry);

    const ruleTileSpin = new Adw.SpinRow({
      title: "Target Tile (1–36)",
      adjustment: new Gtk.Adjustment({
        value: 1,
        lower: 1,
        upper: 36,
        step_increment: 1,
      }),
    });
    addRuleGroup.add(ruleTileSpin);

    const ruleLayoutOptions: Array<{ id: string | null; label: string }> = [
      { id: null, label: "Active Grid" },
      ...state.layouts.map((l) => ({ id: l.id, label: l.name })),
    ];
    const ruleLayoutCombo = new Adw.ComboRow({
      title: "Grid Layout Override",
      model: Gtk.StringList.new(ruleLayoutOptions.map((o) => o.label)),
      selected: 0,
    });
    addRuleGroup.add(ruleLayoutCombo);

    const ruleDisplayOptions: Array<{ id: string | null; label: string }> = [
      { id: null, label: "Window's Monitor" },
      ...displays.map((d) => ({
        id: d.id,
        label: disambiguateRuntimeDisplayName(d, displays),
      })),
    ];
    const ruleDisplayCombo = new Adw.ComboRow({
      title: "Monitor Override",
      model: Gtk.StringList.new(ruleDisplayOptions.map((o) => o.label)),
      selected: 0,
    });
    addRuleGroup.add(ruleDisplayCombo);

    const addRuleActionRow = new Adw.ActionRow({
      title: "Create Auto-Snap Rule",
      subtitle: "Respects Excluded Apps and Pause mode without fighting manual window drags.",
    });
    const createRuleBtn = new Gtk.Button({
      label: "Add Rule",
      valign: Gtk.Align.CENTER,
      css_classes: ["suggested-action"],
    });
    addRuleActionRow.add_suffix(createRuleBtn);
    addRuleGroup.add(addRuleActionRow);
    rulesPage.add(addRuleGroup);

    const rulesListGroup = new Adw.PreferencesGroup({
      title: "Configured App Rules",
    });
    let renderedRuleRows: Array<Adw.ActionRow | Adw.SwitchRow> = [];

    const rebuildWindowRulesUI = () => {
      for (const row of renderedRuleRows) rulesListGroup.remove(row);
      renderedRuleRows = [];

      if (state.windowRules.length === 0) {
        const emptyRow = new Adw.ActionRow({
          title: escapeMarkup(t("No App Rules Yet")),
          subtitle: "Add a rule above to automatically snap new windows into a chosen tile.",
        });
        rulesListGroup.add(emptyRow);
        renderedRuleRows.push(emptyRow);
        return;
      }

      for (const rule of state.windowRules) {
        const parts: string[] = [`Tile ${rule.tileIndex}`];
        if (rule.windowTitleContains) parts.push(`Title contains “${rule.windowTitleContains}”`);
        if (rule.layoutID) {
          const matchedLayout = state.layouts.find((l) => l.id === rule.layoutID);
          if (matchedLayout) parts.push(matchedLayout.name);
        }
        if (rule.displayID) {
          const matchedDisp = displays.find((d) => d.id === rule.displayID);
          parts.push(matchedDisp ? disambiguateRuntimeDisplayName(matchedDisp, displays) : rule.displayID);
        }

        const ruleRow = new Adw.SwitchRow({
          title: escapeMarkup(rule.appIdentifier),
          subtitle: escapeMarkup(parts.join(" · ")),
          active: rule.isEnabled,
        });
        ruleRow.connect("notify::active", () => {
          if (suppressSignals) return;
          const current = state.windowRules.find((r) => r.id === rule.id);
          if (!current) return;
          saveState(upsertWindowRule(state, { ...current, isEnabled: ruleRow.active }));
        });
        const delRuleBtn = new Gtk.Button({
          icon_name: "user-trash-symbolic",
          tooltip_text: `Delete rule for ${rule.appIdentifier}`,
          valign: Gtk.Align.CENTER,
          css_classes: ["flat"],
        });
        delRuleBtn.connect("clicked", () => {
          const updated = deleteWindowRule(state, rule.id);
          if (updated) {
            saveState(updated);
            rebuildWindowRulesUI();
          }
        });
        ruleRow.add_suffix(delRuleBtn);
        rulesListGroup.add(ruleRow);
        renderedRuleRows.push(ruleRow);
      }
    };

    createRuleBtn.connect("clicked", () => {
      const appID = ruleAppEntry.text.trim();
      if (!appID) {
        window.add_toast(new Adw.Toast({ title: "Enter an application WM_CLASS or .desktop ID" }));
        return;
      }
      const layoutChoice = ruleLayoutOptions[ruleLayoutCombo.selected]?.id ?? null;
      const displayChoice = ruleDisplayOptions[ruleDisplayCombo.selected]?.id ?? null;
      const rule = createWindowRule({
        appIdentifier: appID,
        windowTitleContains: ruleTitleEntry.text.trim() || null,
        tileIndex: Math.round(ruleTileSpin.value),
        layoutID: layoutChoice,
        displayID: displayChoice,
        isEnabled: true,
      });
      saveState(upsertWindowRule(state, rule));
      ruleTitleEntry.text = "";
      rebuildWindowRulesUI();
      window.add_toast(new Adw.Toast({ title: `Added rule for ${appID}` }));
    });

    rebuildWindowRulesUI();
    rulesPage.add(rulesListGroup);
    window.add(rulesPage);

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
        const row = new Adw.ActionRow({ title: escapeMarkup(appID) });
        const removeLabel = `Remove ${appID} from excluded apps`;
        const removeBtn = new Gtk.Button({
          icon_name: "user-trash-symbolic",
          tooltip_text: removeLabel,
          valign: Gtk.Align.CENTER,
          css_classes: ["flat"],
        });
        setAccessibleLabel(removeBtn, removeLabel);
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
    const currentVersionStr = this.metadata["version-name"] ?? FALLBACK_VERSION;
    const aboutGroup = new Adw.PreferencesGroup({ title: "About TesserGrid" });
    const aboutRow = new Adw.ActionRow({
      title: "TesserGrid for GNOME",
      subtitle: escapeMarkup(
        `Version ${currentVersionStr} · Customizable regular and dynamic mosaic window tiling`,
      ),
    });
    const appIcon = Gtk.Image.new_from_file(`${this.path}/icons/tessergrid.svg`);
    appIcon.pixel_size = 40;
    aboutRow.add_prefix(appIcon);
    aboutGroup.add(aboutRow);

    aboutGroup.add(
      new Adw.ActionRow({
        title: "Compatibility",
        subtitle: "GNOME Shell 46–50+ • Wayland &amp; X11",
      }),
    );

    // Software Updates with dedicated Install & Relaunch Progress Popup
    let updateState: UpdateProgressState = { kind: "idle" };
    const soupSession = new Soup.Session();
    let activeCheckCancellable: Gio.Cancellable | null = null;
    let activeInstallCancellable: Gio.Cancellable | null = null;
    let activePulseTimerID: number | null = null;
    let activeRelaunchTimerID: number | null = null;

    cleanupCallbacks.push(() => {
      activeCheckCancellable?.cancel();
      activeCheckCancellable = null;
      activeInstallCancellable?.cancel();
      activeInstallCancellable = null;
      if (activePulseTimerID !== null) {
        GLib.Source.remove(activePulseTimerID);
        activePulseTimerID = null;
      }
      if (activeRelaunchTimerID !== null) {
        GLib.Source.remove(activeRelaunchTimerID);
        activeRelaunchTimerID = null;
      }
    });

    const updatesRow = new Adw.ActionRow({
      title: "Software Updates",
      subtitle: escapeMarkup(formatUpdateProgressMessage(updateState)),
    });
    const checkUpdatesBtn = new Gtk.Button({
      label: "Check for Updates…",
      valign: Gtk.Align.CENTER,
    });
    const installUpdateBtn = new Gtk.Button({
      label: "Install & Relaunch",
      valign: Gtk.Align.CENTER,
      css_classes: ["suggested-action"],
    });
    installUpdateBtn.sensitive = false;

    const updateProgressUI = (next: UpdateProgressState) => {
      updateState = next;
      if (windowClosed) return;
      updatesRow.set_subtitle(escapeMarkup(formatUpdateProgressMessage(next)));
      const busy =
        next.kind === "checking" ||
        next.kind === "downloading" ||
        next.kind === "installing" ||
        next.kind === "relaunching";
      checkUpdatesBtn.sensitive = !busy;
      installUpdateBtn.sensitive =
        next.kind === "available" && next.release.canInstallDirectly;
    };

    const resolveExpectedSha256 = (
      release: LinuxReleaseInfo,
      cancellable: Gio.Cancellable,
      onDone: (sha: string | null) => void,
    ) => {
      if (release.expectedSHA256) {
        onDone(release.expectedSHA256);
        return;
      }
      if (!release.sha256SumsURL || !release.assetName) {
        onDone(null);
        return;
      }
      const sumsMsg = Soup.Message.new("GET", release.sha256SumsURL);
      sumsMsg.request_headers.append("User-Agent", `TesserGrid-Linux/${currentVersionStr}`);
      soupSession.send_and_read_async(sumsMsg, GLib.PRIORITY_DEFAULT, cancellable, (_s, res) => {
        try {
          const bytes = soupSession.send_and_read_finish(res);
          if (sumsMsg.status_code < 200 || sumsMsg.status_code >= 300) {
            onDone(null);
            return;
          }
          const text = new TextDecoder().decode(bytes.toArray());
          onDone(parseSha256SumsText(text, release.assetName!));
        } catch {
          onDone(null);
        }
      });
    };

    const launchInstallAndRelaunch = (release: LinuxReleaseInfo) => {
      if (!release.downloadURL || activeInstallCancellable) return;

      const cancellable = new Gio.Cancellable();
      activeInstallCancellable = cancellable;

      const rootBox = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 16,
        margin_top: 20,
        margin_bottom: 20,
        margin_start: 20,
        margin_end: 20,
      });
      const popupIcon = Gtk.Image.new_from_file(`${this.path}/icons/tessergrid.svg`);
      popupIcon.pixel_size = 52;
      rootBox.append(popupIcon);

      const contentBox = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 8,
      });
      const headingLabel = new Gtk.Label({
        label: "Updating TesserGrid…",
        xalign: 0,
        css_classes: ["title-3"],
      });
      const versionLabel = new Gtk.Label({
        label: `TesserGrid ${release.tagName}`,
        xalign: 0,
        css_classes: ["dim-label"],
      });
      const progressBar = new Gtk.ProgressBar({ hexpand: true });
      setAccessibleLabel(progressBar, "Update download progress");
      const statusLabel = new Gtk.Label({
        label: `Downloading ${release.tagName}…`,
        xalign: 0,
        wrap: true,
        css_classes: ["caption"],
      });
      const cancelBtn = new Gtk.Button({
        label: "Cancel",
        halign: Gtk.Align.END,
      });
      contentBox.append(headingLabel);
      contentBox.append(versionLabel);
      contentBox.append(progressBar);
      contentBox.append(statusLabel);
      contentBox.append(cancelBtn);
      rootBox.append(contentBox);

      const progressPopup = new Gtk.Window({
        title: "Updating TesserGrid",
        transient_for: window,
        modal: true,
        resizable: false,
        deletable: false,
        default_width: 410,
        child: rootBox,
      });

      let popupDestroyed = false;
      let tmpZipPath: string | null = null;

      const stopPulse = () => {
        if (activePulseTimerID !== null) {
          GLib.Source.remove(activePulseTimerID);
          activePulseTimerID = null;
        }
      };
      const startPulse = () => {
        if (activePulseTimerID !== null || popupDestroyed || windowClosed) return;
        activePulseTimerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
          if (popupDestroyed || windowClosed) {
            activePulseTimerID = null;
            return GLib.SOURCE_REMOVE;
          }
          progressBar.pulse();
          return GLib.SOURCE_CONTINUE;
        });
      };

      const cleanupTempFile = () => {
        if (tmpZipPath) {
          try {
            GLib.unlink(tmpZipPath);
          } catch {
            // Ignore cleanup failure
          }
          tmpZipPath = null;
        }
      };

      const finishPopup = () => {
        stopPulse();
        activeInstallCancellable = null;
        if (!popupDestroyed) {
          popupDestroyed = true;
          progressPopup.destroy();
        }
      };

      const cancelDownload = () => {
        if (!cancelBtn.visible || !cancelBtn.sensitive) return;
        cancellable.cancel();
        cleanupTempFile();
        finishPopup();
        updateProgressUI({ kind: "available", release });
        announceText("Update download cancelled.");
      };

      cancelBtn.connect("clicked", cancelDownload);
      const keyCtrl = new Gtk.EventControllerKey();
      keyCtrl.connect("key-pressed", (_ctrl, keyval) => {
        if (keyval === KEY_ESCAPE && cancelBtn.visible && cancelBtn.sensitive) {
          cancelDownload();
          return true;
        }
        return false;
      });
      progressPopup.add_controller(keyCtrl);

      const closePopupWithError = (message: string) => {
        cleanupTempFile();
        finishPopup();
        if (cancellable.is_cancelled() || windowClosed) return;
        updateProgressUI({ kind: "failed", message });
        announceText(message);
        window.add_toast(new Adw.Toast({ title: message }));
      };

      progressPopup.present();
      updateProgressUI({
        kind: "downloading",
        release,
        progress: 0,
        downloadedBytes: 0,
        totalBytes: release.assetSizeBytes,
      });
      const initialMsg = formatUpdateProgressMessage(updateState);
      statusLabel.set_label(initialMsg);
      announceText(initialMsg);

      const cacheDir = `${GLib.get_user_cache_dir()}/tessergrid/updates`;
      GLib.mkdir_with_parents(cacheDir, 0o700);
      tmpZipPath = `${cacheDir}/tessergrid-update-${Date.now()}.shell-extension.zip`;
      let outStream: Gio.OutputStream;
      try {
        outStream = Gio.File.new_for_path(tmpZipPath).replace(
          null,
          false,
          Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
          cancellable,
        );
      } catch (err) {
        closePopupWithError(
          `Could not create temporary update file: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }

      const closeStreamsSafely = (inStream?: Gio.InputStream | null) => {
        try {
          inStream?.close(null);
        } catch {
          // Ignore close error
        }
        try {
          outStream.close(null);
        } catch {
          // Ignore close error
        }
      };

      const msg = Soup.Message.new("GET", release.downloadURL);
      msg.request_headers.append("User-Agent", `TesserGrid-Linux/${currentVersionStr}`);

      soupSession.send_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (_sess, sendRes) => {
        if (cancellable.is_cancelled() || windowClosed) {
          closeStreamsSafely(null);
          cleanupTempFile();
          return;
        }
        try {
          const stream = soupSession.send_finish(sendRes);
          if (msg.status_code < 200 || msg.status_code >= 300) {
            closeStreamsSafely(stream);
            closePopupWithError(`Download failed with HTTP ${msg.status_code}.`);
            return;
          }

          const contentLength = msg.response_headers.get_content_length();
          if (contentLength > MAX_UPDATE_DOWNLOAD_BYTES) {
            closeStreamsSafely(stream);
            closePopupWithError("Update download exceeded the 100 MB safety limit.");
            return;
          }

          const totalBytes = contentLength > 0 ? contentLength : release.assetSizeBytes;
          const checksum = GLib.Checksum.new(GLib.ChecksumType.SHA256);
          let downloaded = 0;
          let lastUiUpdateMs = 0;

          if (!totalBytes) startPulse();

          const readNextChunk = () => {
            stream.read_bytes_async(65536, GLib.PRIORITY_DEFAULT, cancellable, (_s, readRes) => {
              if (cancellable.is_cancelled() || windowClosed) {
                closeStreamsSafely(stream);
                cleanupTempFile();
                return;
              }
              try {
                const bytesObj = stream.read_bytes_finish(readRes);
                const size = bytesObj.get_size();
                if (size === 0) {
                  closeStreamsSafely(stream);
                  cancelBtn.visible = false;
                  headingLabel.set_label("Installing Update…");
                  updateProgressUI({ kind: "installing", release });
                  const installMsg = formatUpdateProgressMessage(updateState);
                  statusLabel.set_label(installMsg);
                  announceText(installMsg);
                  startPulse();

                  const actualSha = checksum.get_string().toLowerCase();
                  resolveExpectedSha256(release, cancellable, (expectedSha) => {
                    if (cancellable.is_cancelled() || windowClosed) {
                      cleanupTempFile();
                      return;
                    }
                    if (!expectedSha) {
                      closePopupWithError(
                        "Update SHA-256 checksum unavailable; aborting install for safety.",
                      );
                      return;
                    }
                    if (actualSha !== expectedSha.toLowerCase()) {
                      closePopupWithError("Downloaded update failed SHA-256 checksum verification.");
                      return;
                    }

                    const zipToInstall = tmpZipPath;
                    if (!zipToInstall) {
                      closePopupWithError("Temporary update file was removed.");
                      return;
                    }

                    const installProc = Gio.Subprocess.new(
                      ["gnome-extensions", "install", "--force", zipToInstall],
                      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
                    );
                    installProc.communicate_utf8_async(null, null, (_p, commRes) => {
                      if (windowClosed) {
                        cleanupTempFile();
                        return;
                      }
                      try {
                        const [, _stdout, stderrText] = installProc.communicate_utf8_finish(commRes);
                        if (!installProc.get_successful()) {
                          const detail = (stderrText ?? "").trim() || "gnome-extensions install failed.";
                          closePopupWithError(`Install failed: ${detail}`);
                          return;
                        }

                        headingLabel.set_label("Relaunching TesserGrid…");
                        updateProgressUI({ kind: "relaunching", release });
                        const relaunchMsg = formatUpdateProgressMessage(updateState);
                        statusLabel.set_label(relaunchMsg);
                        announceText(relaunchMsg);

                        const handedOffZip = zipToInstall;
                        tmpZipPath = null; // Handed off to reload command
                        activeRelaunchTimerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 650, () => {
                          activeRelaunchTimerID = null;
                          finishPopup();
                          try {
                            Gio.Subprocess.new(
                              [
                                "sh",
                                "-c",
                                'gnome-extensions disable "$1" || true; sleep 0.3; gnome-extensions enable "$1" || true; rm -f "$2"',
                                "--",
                                this.metadata.uuid,
                                handedOffZip,
                              ],
                              Gio.SubprocessFlags.NONE,
                            );
                          } catch {
                            try {
                              GLib.unlink(handedOffZip);
                            } catch {
                              // Ignore cleanup failure
                            }
                          }
                          return GLib.SOURCE_REMOVE;
                        });
                      } catch (err) {
                        closePopupWithError(
                          `Install failed: ${err instanceof Error ? err.message : String(err)}`,
                        );
                      }
                    });
                  });
                  return;
                }

                downloaded += size;
                if (downloaded > MAX_UPDATE_DOWNLOAD_BYTES) {
                  closeStreamsSafely(stream);
                  closePopupWithError("Update download exceeded the 100 MB safety limit.");
                  return;
                }

                checksum.update(bytesObj.toArray());
                outStream.write_bytes_async(
                  bytesObj,
                  GLib.PRIORITY_DEFAULT,
                  cancellable,
                  (_o, writeRes) => {
                    if (cancellable.is_cancelled() || windowClosed) {
                      closeStreamsSafely(stream);
                      cleanupTempFile();
                      return;
                    }
                    try {
                      outStream.write_bytes_finish(writeRes);
                      const now = Date.now();
                      if (now - lastUiUpdateMs >= 85 || (totalBytes && downloaded >= totalBytes)) {
                        lastUiUpdateMs = now;
                        const progress = totalBytes ? Math.min(1, downloaded / totalBytes) : null;
                        if (progress !== null) {
                          stopPulse();
                          progressBar.fraction = progress;
                        }
                        updateProgressUI({
                          kind: "downloading",
                          release,
                          progress,
                          downloadedBytes: downloaded,
                          totalBytes,
                        });
                        statusLabel.set_label(formatUpdateProgressMessage(updateState));
                      }
                      readNextChunk();
                    } catch (err) {
                      closeStreamsSafely(stream);
                      closePopupWithError(
                        `Could not write update file: ${err instanceof Error ? err.message : String(err)}`,
                      );
                    }
                  },
                );
              } catch (err) {
                closeStreamsSafely(stream);
                closePopupWithError(
                  `Download interrupted: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
            });
          };

          readNextChunk();
        } catch (err) {
          closeStreamsSafely(null);
          closePopupWithError(
            `Download failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      });
    };

    const runUpdateCheck = (silentOnFailure: boolean) => {
      if (activeInstallCancellable) return;
      activeCheckCancellable?.cancel();
      const cancellable = new Gio.Cancellable();
      activeCheckCancellable = cancellable;

      if (!silentOnFailure) {
        updateProgressUI({ kind: "checking" });
      }
      const msg = Soup.Message.new("GET", LINUX_LATEST_RELEASE_API_URL);
      msg.request_headers.append("Accept", "application/vnd.github+json");
      msg.request_headers.append("User-Agent", `TesserGrid-Linux/${currentVersionStr}`);
      soupSession.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (_sess, res) => {
        if (activeCheckCancellable === cancellable) {
          activeCheckCancellable = null;
        }
        if (cancellable.is_cancelled() || windowClosed) return;
        try {
          const bytes = soupSession.send_and_read_finish(res);
          if (msg.status_code < 200 || msg.status_code >= 300) {
            if (!silentOnFailure) {
              updateProgressUI({
                kind: "failed",
                message: `GitHub returned HTTP ${msg.status_code}.`,
              });
            }
            return;
          }
          const jsonText = new TextDecoder().decode(bytes.toArray());
          const evaluated = evaluateLinuxReleaseJson(jsonText, currentVersionStr, "gnome");
          if (evaluated.kind === "upToDate" || evaluated.kind === "available") {
            try {
              settings.set_string("last-auto-update-check", String(Date.now()));
            } catch {
              // Ignore if schema not compiled yet
            }
          }
          if (!silentOnFailure || evaluated.kind === "available") {
            updateProgressUI(evaluated);
          }
        } catch (err) {
          if (!silentOnFailure) {
            updateProgressUI({
              kind: "failed",
              message: `Update check failed: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
        }
      });
    };

    checkUpdatesBtn.connect("clicked", () => runUpdateCheck(false));

    // Opt-in daily automatic update check on Preferences open
    if (state.settings.checkForUpdatesAutomatically) {
      let lastCheckMs = 0;
      try {
        lastCheckMs = Number.parseInt(settings.get_string("last-auto-update-check"), 10) || 0;
      } catch {
        lastCheckMs = 0;
      }
      if (isAutomaticUpdateCheckDue(lastCheckMs)) {
        runUpdateCheck(true);
      }
    }

    installUpdateBtn.connect("clicked", () => {
      if (updateState.kind === "available" && updateState.release.canInstallDirectly) {
        launchInstallAndRelaunch(updateState.release);
      }
    });

    updatesRow.add_suffix(installUpdateBtn);
    updatesRow.add_suffix(checkUpdatesBtn);
    aboutGroup.add(updatesRow);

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
            pauseRow.active = resetState.settings.isPaused;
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
            unsnapRow.active = resetState.settings.restoreSizeOnUnsnap;
            automaticTilingRow.active = resetState.settings.automaticTiling;
            edgeSnapRow.active = resetState.settings.enableEdgeSnapping;
            delaySpinRow.value = resetState.settings.dragActivationDelayMs;
            opacitySpinRow.value = Math.round(resetState.settings.overlayOpacity * 100);
            feedbackRow.active = resetState.settings.showVisualFeedback;
            autoRealignRow.active = resetState.settings.autoRealignOnDisplayChange;
            autoUpdateRow.active = resetState.settings.checkForUpdatesAutomatically;
            showWorkspaceNameRow.active = resetState.settings.showWorkspaceNameInMenuBar;
            followWindowRow.active = resetState.settings.followWindowToDesktop;
            realignOnDesktopMoveRow.active = resetState.settings.realignWindowOnDesktopMove;
            manualExcludedEntry.text = "";
          } finally {
            suppressSignals = false;
          }
          rebuildExcludedRows();
          rebuildAppWorkspacesUI();
          rebuildDesktopsUI();
          refreshShortcutConflicts();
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

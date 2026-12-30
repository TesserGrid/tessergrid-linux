import {
  type ShortcutAction,
  type ShortcutBinding,
  ALL_SHORTCUT_ACTIONS,
  defaultLinuxShortcuts,
  parseGtkAccelerator,
} from "./shortcutBinding.js";

/**
 * Modifier key required while dragging a window to activate the snap overlay.
 * Note: `"super"` corresponds to macOS `"command"`, and `"alt"` corresponds to macOS `"option"`.
 */
export type DragTriggerModifier = "super" | "shift" | "alt" | "control" | "none";

export const ALL_DRAG_TRIGGERS: readonly DragTriggerModifier[] = [
  "super",
  "shift",
  "alt",
  "control",
  "none",
];

/** Secondary modifier key held while dragging to sweep across multiple grid tiles. */
export type SweepModifier = "automatic" | "alt" | "shift" | "control" | "super";

export const ALL_SWEEP_MODIFIERS: readonly SweepModifier[] = [
  "automatic",
  "alt",
  "shift",
  "control",
  "super",
];

export function dragTriggerDisplayName(trigger: DragTriggerModifier): string {
  switch (trigger) {
    case "super":
      return "Super (Meta)";
    case "shift":
      return "Shift";
    case "alt":
      return "Alt";
    case "control":
      return "Control (Ctrl)";
    case "none":
      return "None (Always on Drag)";
  }
}

export function sweepModifierDisplayName(modifier: SweepModifier): string {
  switch (modifier) {
    case "automatic":
      return "Automatic (Alt / Shift)";
    case "alt":
      return "Alt";
    case "shift":
      return "Shift";
    case "control":
      return "Control (Ctrl)";
    case "super":
      return "Super (Meta)";
  }
}

/** Resolves the concrete secondary sweep modifier key & label for a given trigger + preference. */
export function resolveSecondarySweepModifier(
  dragTrigger: DragTriggerModifier,
  preferred: SweepModifier = "automatic",
): { modifier: Exclude<DragTriggerModifier, "none">; label: string } {
  let chosen: Exclude<DragTriggerModifier, "none">;
  if (preferred !== "automatic" && preferred !== dragTrigger) {
    chosen = preferred;
  } else {
    chosen = dragTrigger === "alt" ? "shift" : "alt";
  }

  const labels: Record<Exclude<DragTriggerModifier, "none">, string> = {
    super: "Super",
    alt: "Alt",
    shift: "Shift",
    control: "Ctrl",
  };
  return { modifier: chosen, label: labels[chosen] };
}

/** Normalizes both Linux and macOS modifier names when decoding JSON settings. */
export function normalizeDragTrigger(raw: unknown): DragTriggerModifier {
  if (typeof raw !== "string") return "shift";
  switch (raw.toLowerCase()) {
    case "super":
    case "meta":
    case "command":
    case "win":
    case "windows":
      return "super";
    case "alt":
    case "option":
      return "alt";
    case "control":
    case "ctrl":
      return "control";
    case "shift":
      return "shift";
    case "none":
      return "none";
    default:
      return "shift";
  }
}

export function normalizeSweepModifier(raw: unknown): SweepModifier {
  if (typeof raw !== "string") return "automatic";
  switch (raw.toLowerCase()) {
    case "automatic":
      return "automatic";
    case "alt":
    case "option":
      return "alt";
    case "shift":
      return "shift";
    case "control":
    case "ctrl":
      return "control";
    case "super":
    case "meta":
    case "command":
    case "win":
    case "windows":
      return "super";
    default:
      return "automatic";
  }
}

/** User-configurable preferences persisted alongside grid layouts. */
export interface AppSettings {
  /** Master pause switch suspending drag-to-snap, linked resizing, rules, and global hotkeys (except `togglePause`). */
  readonly isPaused: boolean;
  readonly enableDragToSnap: boolean;
  /** Default on Linux is `"shift"` (matching KDE/GNOME ergonomic conventions without triggering Super overview). */
  readonly dragTrigger: DragTriggerModifier;
  readonly sweepModifier: SweepModifier;
  readonly dividerSpanThreshold: number;
  readonly enableDividerAutoSpan: boolean;
  readonly enableLinkedWindowResizing: boolean;
  readonly lockGridLayout: boolean;
  /** When `true`, restores a snapped window's pre-snap size when dragged away normally (unsnap). */
  readonly restoreSizeOnUnsnap: boolean;
  /** When `true`, dragging a window to the top screen edge shows the snap grid, and left/right edges snap to halves. */
  readonly enableEdgeSnapping: boolean;
  /** Optional activation delay in milliseconds (`0...500`) before showing the overlay when `dragTrigger == "none"`. */
  readonly dragActivationDelayMs: number;
  /** Whether to show snap flash & toast HUDs for keyboard actions. */
  readonly showVisualFeedback: boolean;
  /** Opacity multiplier (`0.4...1.0`) applied to the drag-to-snap and Quick Snap overlays. */
  readonly overlayOpacity: number;
  /** Whether to automatically realign snapped windows when display geometry or panel struts change. */
  readonly autoRealignOnDisplayChange: boolean;
  /** Whether to automatically tile standard windows on each affected display when windows open, close, minimize, or return. */
  readonly automaticTiling: boolean;
  /** Opt-in automatic update checks against GitHub Releases (at most once per 24 hours; off by default). */
  readonly checkForUpdatesAutomatically: boolean;
  /** When `true`, focus switches to the destination Desktop after moving a window to another Desktop/workspace. */
  readonly followWindowToDesktop: boolean;
  /** When `true`, re-snaps a window moved to another Desktop onto that Desktop's active grid layout. */
  readonly realignWindowOnDesktopMove: boolean;
  /** When `true`, displays the active App Workspace or custom Desktop names in the top bar / panel. */
  readonly showWorkspaceNameInMenuBar: boolean;
  readonly launchAtLogin: boolean;
  /** Linux WM_CLASS / desktop application IDs ignored by drag-to-snap, rules, and shortcuts. */
  readonly excludedAppIdentifiers: readonly string[];
  /** Global keyboard shortcut bindings keyed by ShortcutAction. */
  readonly shortcuts: Partial<Record<ShortcutAction, ShortcutBinding>>;
  /** Actions explicitly cleared by the user so future schema migrations will not re-seed their defaults. */
  readonly clearedShortcutActions: readonly ShortcutAction[];
}

function sanitizeDelayMs(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  return Math.min(Math.max(Math.trunc(raw), 0), 500);
}

function sanitizeOverlayOpacity(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 1.0;
  return Math.min(Math.max(raw, 0.4), 1.0);
}

const VALID_SHORTCUT_ACTION_SET: ReadonlySet<string> = new Set(ALL_SHORTCUT_ACTIONS);

function sanitizeClearedActions(raw: unknown): ShortcutAction[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<ShortcutAction>();
  for (const item of raw) {
    if (typeof item === "string" && VALID_SHORTCUT_ACTION_SET.has(item)) {
      seen.add(item as ShortcutAction);
    }
  }
  return Array.from(seen);
}

export function createDefaultAppSettings(
  overrides: Partial<AppSettings> = {},
): AppSettings {
  return {
    isPaused: overrides.isPaused ?? false,
    enableDragToSnap: overrides.enableDragToSnap ?? true,
    dragTrigger: overrides.dragTrigger ?? "shift",
    sweepModifier: overrides.sweepModifier ?? "automatic",
    dividerSpanThreshold:
      overrides.dividerSpanThreshold !== undefined && Number.isFinite(overrides.dividerSpanThreshold)
        ? Math.max(0, overrides.dividerSpanThreshold)
        : 24,
    enableDividerAutoSpan: overrides.enableDividerAutoSpan ?? true,
    enableLinkedWindowResizing: overrides.enableLinkedWindowResizing ?? true,
    lockGridLayout: overrides.lockGridLayout ?? false,
    restoreSizeOnUnsnap: overrides.restoreSizeOnUnsnap ?? true,
    enableEdgeSnapping: overrides.enableEdgeSnapping ?? false,
    dragActivationDelayMs: sanitizeDelayMs(overrides.dragActivationDelayMs ?? 0),
    showVisualFeedback: overrides.showVisualFeedback ?? true,
    overlayOpacity: sanitizeOverlayOpacity(overrides.overlayOpacity ?? 1.0),
    autoRealignOnDisplayChange: overrides.autoRealignOnDisplayChange ?? true,
    automaticTiling: overrides.automaticTiling ?? false,
    checkForUpdatesAutomatically: overrides.checkForUpdatesAutomatically ?? false,
    followWindowToDesktop: overrides.followWindowToDesktop ?? true,
    realignWindowOnDesktopMove: overrides.realignWindowOnDesktopMove ?? true,
    showWorkspaceNameInMenuBar: overrides.showWorkspaceNameInMenuBar ?? false,
    launchAtLogin: overrides.launchAtLogin ?? false,
    excludedAppIdentifiers: overrides.excludedAppIdentifiers
      ? [...overrides.excludedAppIdentifiers]
      : [],
    shortcuts: overrides.shortcuts ?? defaultLinuxShortcuts(),
    clearedShortcutActions: overrides.clearedShortcutActions
      ? sanitizeClearedActions(overrides.clearedShortcutActions)
      : [],
  };
}

/** Decodes AppSettings leniently from Linux, macOS, or Windows legacy JSON payloads. */
export function decodeAppSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== "object") {
    return createDefaultAppSettings();
  }
  const obj = raw as Record<string, unknown>;

  const rawExcluded = Array.isArray(obj.excludedAppIdentifiers)
    ? obj.excludedAppIdentifiers
    : Array.isArray(obj.excludedBundleIdentifiers)
      ? obj.excludedBundleIdentifiers
      : [];
  const excludedAppIdentifiers = rawExcluded
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim());

  let shortcuts: Partial<Record<ShortcutAction, ShortcutBinding>> = defaultLinuxShortcuts();
  if (obj.shortcuts && typeof obj.shortcuts === "object" && !Array.isArray(obj.shortcuts)) {
    const rawShortcuts = obj.shortcuts as Record<string, unknown>;
    const parsed: Partial<Record<ShortcutAction, ShortcutBinding>> = {};
    let recognizedAny = false;
    for (const action of ALL_SHORTCUT_ACTIONS) {
      const entry = rawShortcuts[action];
      if (typeof entry === "string") {
        const binding = parseGtkAccelerator(entry);
        if (binding) {
          parsed[action] = binding;
          recognizedAny = true;
        }
      } else if (entry && typeof entry === "object") {
        const e = entry as Record<string, unknown>;
        if (typeof e.key === "string" && e.modifiers && typeof e.modifiers === "object") {
          const m = e.modifiers as Record<string, unknown>;
          parsed[action] = {
            key: e.key,
            modifiers: {
              control: Boolean(m.control),
              alt: Boolean(m.alt ?? m.option),
              shift: Boolean(m.shift),
              super: Boolean(m.super ?? m.command ?? m.win),
            },
          };
          recognizedAny = true;
        }
      }
    }
    if (recognizedAny || Object.keys(rawShortcuts).length === 0) {
      shortcuts = Object.keys(rawShortcuts).length === 0 ? {} : parsed;
    }
  }

  return createDefaultAppSettings({
    isPaused: typeof obj.isPaused === "boolean" ? obj.isPaused : false,
    enableDragToSnap:
      typeof obj.enableDragToSnap === "boolean" ? obj.enableDragToSnap : true,
    dragTrigger:
      obj.dragTrigger !== undefined ? normalizeDragTrigger(obj.dragTrigger) : "shift",
    sweepModifier:
      obj.sweepModifier !== undefined
        ? normalizeSweepModifier(obj.sweepModifier)
        : "automatic",
    dividerSpanThreshold:
      typeof obj.dividerSpanThreshold === "number" && Number.isFinite(obj.dividerSpanThreshold)
        ? Math.max(0, obj.dividerSpanThreshold)
        : 24,
    enableDividerAutoSpan:
      typeof obj.enableDividerAutoSpan === "boolean" ? obj.enableDividerAutoSpan : true,
    enableLinkedWindowResizing:
      typeof obj.enableLinkedWindowResizing === "boolean"
        ? obj.enableLinkedWindowResizing
        : true,
    lockGridLayout:
      typeof obj.lockGridLayout === "boolean" ? obj.lockGridLayout : false,
    restoreSizeOnUnsnap:
      typeof obj.restoreSizeOnUnsnap === "boolean" ? obj.restoreSizeOnUnsnap : true,
    enableEdgeSnapping:
      typeof obj.enableEdgeSnapping === "boolean" ? obj.enableEdgeSnapping : false,
    dragActivationDelayMs: sanitizeDelayMs(obj.dragActivationDelayMs),
    showVisualFeedback:
      typeof obj.showVisualFeedback === "boolean" ? obj.showVisualFeedback : true,
    overlayOpacity: sanitizeOverlayOpacity(obj.overlayOpacity),
    autoRealignOnDisplayChange:
      typeof obj.autoRealignOnDisplayChange === "boolean"
        ? obj.autoRealignOnDisplayChange
        : true,
    automaticTiling:
      typeof obj.automaticTiling === "boolean" ? obj.automaticTiling : false,
    checkForUpdatesAutomatically:
      typeof obj.checkForUpdatesAutomatically === "boolean"
        ? obj.checkForUpdatesAutomatically
        : false,
    followWindowToDesktop:
      typeof obj.followWindowToDesktop === "boolean" ? obj.followWindowToDesktop : true,
    realignWindowOnDesktopMove:
      typeof obj.realignWindowOnDesktopMove === "boolean"
        ? obj.realignWindowOnDesktopMove
        : true,
    showWorkspaceNameInMenuBar:
      typeof obj.showWorkspaceNameInMenuBar === "boolean"
        ? obj.showWorkspaceNameInMenuBar
        : false,
    launchAtLogin:
      typeof obj.launchAtLogin === "boolean" ? obj.launchAtLogin : false,
    excludedAppIdentifiers,
    shortcuts,
    clearedShortcutActions: sanitizeClearedActions(obj.clearedShortcutActions),
  });
}

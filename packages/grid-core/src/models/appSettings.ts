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
      return "super";
    default:
      return "automatic";
  }
}

/** User-configurable preferences persisted alongside grid layouts. */
export interface AppSettings {
  readonly enableDragToSnap: boolean;
  /** Default on Linux is `"shift"` (matching KDE/GNOME ergonomic conventions without triggering Super overview). */
  readonly dragTrigger: DragTriggerModifier;
  readonly sweepModifier: SweepModifier;
  readonly dividerSpanThreshold: number;
  readonly enableDividerAutoSpan: boolean;
  readonly enableLinkedWindowResizing: boolean;
  readonly lockGridLayout: boolean;
  /** When `true`, displays the active App Workspace or custom Desktop names in the top bar / panel. */
  readonly showWorkspaceNameInMenuBar: boolean;
  readonly launchAtLogin: boolean;
  /** Linux WM_CLASS / desktop application IDs ignored by drag-to-snap and shortcuts. */
  readonly excludedAppIdentifiers: readonly string[];
  /** Global keyboard shortcut bindings keyed by ShortcutAction. */
  readonly shortcuts: Partial<Record<ShortcutAction, ShortcutBinding>>;
}

export function createDefaultAppSettings(
  overrides: Partial<AppSettings> = {},
): AppSettings {
  return {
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
    showWorkspaceNameInMenuBar: overrides.showWorkspaceNameInMenuBar ?? false,
    launchAtLogin: overrides.launchAtLogin ?? false,
    excludedAppIdentifiers: overrides.excludedAppIdentifiers
      ? [...overrides.excludedAppIdentifiers]
      : [],
    shortcuts: overrides.shortcuts ?? defaultLinuxShortcuts(),
  };
}

/** Decodes AppSettings leniently from Linux or macOS legacy JSON payloads. */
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
              super: Boolean(m.super ?? m.command),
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
    showWorkspaceNameInMenuBar:
      typeof obj.showWorkspaceNameInMenuBar === "boolean"
        ? obj.showWorkspaceNameInMenuBar
        : false,
    launchAtLogin:
      typeof obj.launchAtLogin === "boolean" ? obj.launchAtLogin : false,
    excludedAppIdentifiers,
    shortcuts,
  });
}

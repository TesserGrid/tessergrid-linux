/** Global keyboard shortcut actions supported by TesserGrid (1:1 parity with tessergrid-macos). */
export type ShortcutAction =
  | "moveLeft"
  | "moveRight"
  | "moveUp"
  | "moveDown"
  | "moveToNextDisplay"
  | "moveToPreviousDisplay"
  | "expandLeft"
  | "expandRight"
  | "expandUp"
  | "expandDown"
  | "shrinkLeft"
  | "shrinkRight"
  | "shrinkUp"
  | "shrinkDown"
  | "snapFullGrid"
  | "undoLastSnap"
  | "toggleGridEditor"
  | "cycleNextLayout"
  | "toggleLockGridLayout";

export const ALL_SHORTCUT_ACTIONS: readonly ShortcutAction[] = [
  "moveLeft",
  "moveRight",
  "moveUp",
  "moveDown",
  "moveToNextDisplay",
  "moveToPreviousDisplay",
  "expandLeft",
  "expandRight",
  "expandUp",
  "expandDown",
  "shrinkLeft",
  "shrinkRight",
  "shrinkUp",
  "shrinkDown",
  "snapFullGrid",
  "undoLastSnap",
  "toggleGridEditor",
  "cycleNextLayout",
  "toggleLockGridLayout",
];

export type ShortcutCategory = "move" | "expand" | "shrink" | "workspace";

export const SHORTCUT_CATEGORY_LABELS: Record<ShortcutCategory, string> = {
  move: "Move Window",
  expand: "Expand Span",
  shrink: "Shrink Span",
  workspace: "Workspace & Editor",
};

export interface ShortcutActionMetadata {
  readonly action: ShortcutAction;
  readonly title: string;
  readonly category: ShortcutCategory;
  /** GSettings / KWin kebab-case identifier. */
  readonly schemaKey: string;
}

export const SHORTCUT_ACTION_METADATA: Record<ShortcutAction, ShortcutActionMetadata> = {
  moveLeft: { action: "moveLeft", title: "Move Window Left", category: "move", schemaKey: "move-left" },
  moveRight: { action: "moveRight", title: "Move Window Right", category: "move", schemaKey: "move-right" },
  moveUp: { action: "moveUp", title: "Move Window Up", category: "move", schemaKey: "move-up" },
  moveDown: { action: "moveDown", title: "Move Window Down", category: "move", schemaKey: "move-down" },
  moveToNextDisplay: { action: "moveToNextDisplay", title: "Move Window to Next Display", category: "move", schemaKey: "move-to-next-display" },
  moveToPreviousDisplay: { action: "moveToPreviousDisplay", title: "Move Window to Previous Display", category: "move", schemaKey: "move-to-previous-display" },

  expandLeft: { action: "expandLeft", title: "Expand Span Left", category: "expand", schemaKey: "expand-left" },
  expandRight: { action: "expandRight", title: "Expand Span Right", category: "expand", schemaKey: "expand-right" },
  expandUp: { action: "expandUp", title: "Expand Span Up", category: "expand", schemaKey: "expand-up" },
  expandDown: { action: "expandDown", title: "Expand Span Down", category: "expand", schemaKey: "expand-down" },

  shrinkLeft: { action: "shrinkLeft", title: "Shrink Span from Right", category: "shrink", schemaKey: "shrink-left" },
  shrinkRight: { action: "shrinkRight", title: "Shrink Span from Left", category: "shrink", schemaKey: "shrink-right" },
  shrinkUp: { action: "shrinkUp", title: "Shrink Span from Bottom", category: "shrink", schemaKey: "shrink-up" },
  shrinkDown: { action: "shrinkDown", title: "Shrink Span from Top", category: "shrink", schemaKey: "shrink-down" },

  snapFullGrid: { action: "snapFullGrid", title: "Snap to Full Grid", category: "workspace", schemaKey: "snap-full-grid" },
  undoLastSnap: { action: "undoLastSnap", title: "Undo Last Snap", category: "workspace", schemaKey: "undo-last-snap" },
  toggleGridEditor: { action: "toggleGridEditor", title: "Open Grid Layout Editor", category: "workspace", schemaKey: "toggle-grid-editor" },
  cycleNextLayout: { action: "cycleNextLayout", title: "Cycle Next Grid Layout", category: "workspace", schemaKey: "cycle-next-layout" },
  toggleLockGridLayout: { action: "toggleLockGridLayout", title: "Toggle Lock Grid Layout", category: "workspace", schemaKey: "toggle-lock-grid-layout" },
};

export interface ShortcutModifiers {
  readonly control: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly super: boolean;
}

/**
 * Portable Linux shortcut binding using XKB / GTK key names (e.g. `"Left"`, `"Return"`, `"g"`).
 * Easily converts to GTK/GNOME accelerators (`<Super><Alt>Left`), KDE strings (`Meta+Alt+Left`),
 * or X11 keysym strings.
 */
export interface ShortcutBinding {
  readonly key: string;
  readonly modifiers: ShortcutModifiers;
}

export function createShortcutModifiers(
  partial: Partial<ShortcutModifiers> = {},
): ShortcutModifiers {
  return {
    control: Boolean(partial.control),
    alt: Boolean(partial.alt),
    shift: Boolean(partial.shift),
    super: Boolean(partial.super),
  };
}

export function hasAnyModifier(modifiers: ShortcutModifiers): boolean {
  return modifiers.control || modifiers.alt || modifiers.shift || modifiers.super;
}

/** Converts a ShortcutBinding into a GNOME / GTK accelerator string (e.g. `"<Super><Alt>Left"`). */
export function toGtkAccelerator(binding: ShortcutBinding): string {
  let prefix = "";
  if (binding.modifiers.control) prefix += "<Control>";
  if (binding.modifiers.alt) prefix += "<Alt>";
  if (binding.modifiers.shift) prefix += "<Shift>";
  if (binding.modifiers.super) prefix += "<Super>";
  return `${prefix}${binding.key}`;
}

/** Converts a ShortcutBinding into a KDE Plasma / Qt shortcut string (e.g. `"Meta+Alt+Left"`). */
export function toKdeShortcut(binding: ShortcutBinding): string {
  const parts: string[] = [];
  if (binding.modifiers.control) parts.push("Ctrl");
  if (binding.modifiers.alt) parts.push("Alt");
  if (binding.modifiers.shift) parts.push("Shift");
  if (binding.modifiers.super) parts.push("Meta");
  parts.push(kdeKeyName(binding.key));
  return parts.join("+");
}

/** Human-readable Linux display string (e.g. `"Super+Alt+←"`). */
export function formatShortcutDisplay(binding: ShortcutBinding): string {
  const parts: string[] = [];
  if (binding.modifiers.control) parts.push("Ctrl");
  if (binding.modifiers.alt) parts.push("Alt");
  if (binding.modifiers.shift) parts.push("Shift");
  if (binding.modifiers.super) parts.push("Super");
  parts.push(displayKeyLabel(binding.key));
  return parts.join("+");
}

/** Parses a GTK accelerator string like `"<Control><Alt><Super>Right"` into a `ShortcutBinding`. */
export function parseGtkAccelerator(raw: string): ShortcutBinding | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let remaining = trimmed;
  let control = false;
  let alt = false;
  let shift = false;
  let superKey = false;

  const modRegex = /^<([^>]+)>/;
  while (true) {
    const match = modRegex.exec(remaining);
    if (!match) break;
    const token = match[1]!.toLowerCase();
    if (token === "control" || token === "ctrl" || token === "primary") control = true;
    else if (token === "alt" || token === "mod1") alt = true;
    else if (token === "shift") shift = true;
    else if (token === "super" || token === "meta" || token === "mod4") superKey = true;
    remaining = remaining.slice(match[0].length);
  }

  const key = remaining.trim();
  if (!key) return null;

  return {
    key,
    modifiers: { control, alt, shift, super: superKey },
  };
}

/** Decodes a ShortcutBinding from either a GTK accelerator string or a cross-platform JSON object. */
export function decodeShortcutBinding(raw: unknown): ShortcutBinding | null {
  if (typeof raw === "string") {
    const parsed = parseGtkAccelerator(raw);
    return parsed && hasAnyModifier(parsed.modifiers) ? parsed : null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.key !== "string" || obj.key.trim().length === 0) return null;
  if (!obj.modifiers || typeof obj.modifiers !== "object" || Array.isArray(obj.modifiers)) {
    return null;
  }
  const m = obj.modifiers as Record<string, unknown>;
  const modifiers: ShortcutModifiers = {
    control: Boolean(m.control ?? m.ctrl),
    alt: Boolean(m.alt ?? m.option),
    shift: Boolean(m.shift),
    super: Boolean(m.super ?? m.command ?? m.win ?? m.meta),
  };
  if (!hasAnyModifier(modifiers)) return null;
  return { key: obj.key.trim(), modifiers };
}

export function shortcutBindingsEqual(
  a: ShortcutBinding | undefined,
  b: ShortcutBinding | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.key.toLowerCase() === b.key.toLowerCase() &&
    a.modifiers.control === b.modifiers.control &&
    a.modifiers.alt === b.modifiers.alt &&
    a.modifiers.shift === b.modifiers.shift &&
    a.modifiers.super === b.modifiers.super
  );
}

/** Normalized canonical signature for comparing shortcuts regardless of modifier order or key casing. */
export function canonicalShortcutKey(binding: ShortcutBinding): string {
  const parts: string[] = [];
  if (binding.modifiers.control) parts.push("ctrl");
  if (binding.modifiers.alt) parts.push("alt");
  if (binding.modifiers.shift) parts.push("shift");
  if (binding.modifiers.super) parts.push("super");
  parts.push(binding.key.trim().toLowerCase());
  return parts.join("+");
}

export interface ExternalShortcutEntry {
  readonly label: string;
  readonly binding: ShortcutBinding;
}

export interface NamedShortcutEntry {
  readonly id: string;
  readonly label: string;
  readonly binding: ShortcutBinding;
}

/**
 * Finds conflicting shortcut bindings across arbitrary named TesserGrid entries
 * (standard actions, App Workspaces, and Desktop shortcuts) plus optional external desktop bindings.
 */
export function findAllShortcutConflicts(
  entries: readonly NamedShortcutEntry[],
  externalBindings: readonly ExternalShortcutEntry[] = [],
): Map<string, string[]> {
  const bySignature = new Map<string, NamedShortcutEntry[]>();
  for (const entry of entries) {
    const sig = canonicalShortcutKey(entry.binding);
    const list = bySignature.get(sig) ?? [];
    list.push(entry);
    bySignature.set(sig, list);
  }

  const externalBySignature = new Map<string, string[]>();
  for (const ext of externalBindings) {
    const sig = canonicalShortcutKey(ext.binding);
    const list = externalBySignature.get(sig) ?? [];
    list.push(ext.label);
    externalBySignature.set(sig, list);
  }

  const conflicts = new Map<string, string[]>();
  for (const entry of entries) {
    const sig = canonicalShortcutKey(entry.binding);
    const reasons: string[] = [];

    const peers = bySignature.get(sig) ?? [];
    for (const peer of peers) {
      if (peer.id !== entry.id) {
        reasons.push(`Duplicates "${peer.label}"`);
      }
    }

    const externals = externalBySignature.get(sig) ?? [];
    for (const label of externals) {
      reasons.push(`Conflicts with ${label}`);
    }

    if (reasons.length > 0) {
      conflicts.set(entry.id, reasons);
    }
  }
  return conflicts;
}

/**
 * Finds conflicting shortcut bindings across TesserGrid actions and optional external desktop bindings.
 * Returns a map from each conflicting `ShortcutAction` to human-readable conflict descriptions.
 */
export function findShortcutConflicts(
  bindings: Partial<Record<ShortcutAction, ShortcutBinding>>,
  externalBindings: readonly ExternalShortcutEntry[] = [],
): Map<ShortcutAction, string[]> {
  const bySignature = new Map<string, ShortcutAction[]>();
  for (const action of ALL_SHORTCUT_ACTIONS) {
    const binding = bindings[action];
    if (!binding) continue;
    const sig = canonicalShortcutKey(binding);
    const list = bySignature.get(sig) ?? [];
    list.push(action);
    bySignature.set(sig, list);
  }

  const externalBySignature = new Map<string, string[]>();
  for (const ext of externalBindings) {
    const sig = canonicalShortcutKey(ext.binding);
    const list = externalBySignature.get(sig) ?? [];
    list.push(ext.label);
    externalBySignature.set(sig, list);
  }

  const conflicts = new Map<ShortcutAction, string[]>();
  for (const action of ALL_SHORTCUT_ACTIONS) {
    const binding = bindings[action];
    if (!binding) continue;
    const sig = canonicalShortcutKey(binding);
    const reasons: string[] = [];

    const peers = bySignature.get(sig) ?? [];
    for (const peer of peers) {
      if (peer !== action) {
        reasons.push(`Duplicates "${SHORTCUT_ACTION_METADATA[peer].title}"`);
      }
    }

    const externals = externalBySignature.get(sig) ?? [];
    for (const label of externals) {
      reasons.push(`Conflicts with ${label}`);
    }

    if (reasons.length > 0) {
      conflicts.set(action, reasons);
    }
  }
  return conflicts;
}

function kdeKeyName(key: string): string {
  switch (key) {
    case "bracketright":
      return "]";
    case "bracketleft":
      return "[";
    case "Return":
      return "Return";
    case "space":
      return "Space";
    case "Page_Up":
      return "PgUp";
    case "Page_Down":
      return "PgDown";
    default:
      return key.length === 1 ? key.toUpperCase() : key;
  }
}

function displayKeyLabel(key: string): string {
  switch (key) {
    case "Left":
      return "←";
    case "Right":
      return "→";
    case "Up":
      return "↑";
    case "Down":
      return "↓";
    case "Return":
      return "Enter";
    case "bracketright":
      return "]";
    case "bracketleft":
      return "[";
    case "space":
      return "Space";
    case "Page_Up":
      return "PgUp";
    case "Page_Down":
      return "PgDn";
    case "Escape":
      return "Esc";
    case "BackSpace":
      return "Backspace";
    default:
      return key.length === 1 ? key.toUpperCase() : key;
  }
}

/**
 * Non-conflicting default Linux shortcuts (avoids GNOME's built-in Super+Alt+Arrows
 * workspace/overview bindings and KDE's Meta+Arrows tiling bindings):
 * - `Ctrl+Super+Arrows`: Move window
 * - `Ctrl+Super+Shift+Arrows`: Expand span
 * - `Ctrl+Alt+Super+Arrows`: Shrink span
 * - `Super+Alt+PgDn / PgUp`: Move window to next / previous display
 * - `Super+Alt+Enter / Z / G / ] / L`: Full Grid, Undo, Grid Editor, Cycle Layout, Lock Grid
 */
export function defaultLinuxShortcuts(): Record<ShortcutAction, ShortcutBinding> {
  return {
    moveLeft: { key: "Left", modifiers: createShortcutModifiers({ control: true, super: true }) },
    moveRight: { key: "Right", modifiers: createShortcutModifiers({ control: true, super: true }) },
    moveUp: { key: "Up", modifiers: createShortcutModifiers({ control: true, super: true }) },
    moveDown: { key: "Down", modifiers: createShortcutModifiers({ control: true, super: true }) },
    moveToNextDisplay: {
      key: "Page_Down",
      modifiers: createShortcutModifiers({ super: true, alt: true }),
    },
    moveToPreviousDisplay: {
      key: "Page_Up",
      modifiers: createShortcutModifiers({ super: true, alt: true }),
    },

    expandLeft: {
      key: "Left",
      modifiers: createShortcutModifiers({ control: true, shift: true, super: true }),
    },
    expandRight: {
      key: "Right",
      modifiers: createShortcutModifiers({ control: true, shift: true, super: true }),
    },
    expandUp: {
      key: "Up",
      modifiers: createShortcutModifiers({ control: true, shift: true, super: true }),
    },
    expandDown: {
      key: "Down",
      modifiers: createShortcutModifiers({ control: true, shift: true, super: true }),
    },

    shrinkLeft: {
      key: "Left",
      modifiers: createShortcutModifiers({ control: true, alt: true, super: true }),
    },
    shrinkRight: {
      key: "Right",
      modifiers: createShortcutModifiers({ control: true, alt: true, super: true }),
    },
    shrinkUp: {
      key: "Up",
      modifiers: createShortcutModifiers({ control: true, alt: true, super: true }),
    },
    shrinkDown: {
      key: "Down",
      modifiers: createShortcutModifiers({ control: true, alt: true, super: true }),
    },

    snapFullGrid: {
      key: "Return",
      modifiers: createShortcutModifiers({ super: true, alt: true }),
    },
    undoLastSnap: {
      key: "z",
      modifiers: createShortcutModifiers({ super: true, alt: true }),
    },
    toggleGridEditor: {
      key: "g",
      modifiers: createShortcutModifiers({ super: true, alt: true }),
    },
    cycleNextLayout: {
      key: "bracketright",
      modifiers: createShortcutModifiers({ super: true, alt: true }),
    },
    toggleLockGridLayout: {
      key: "l",
      modifiers: createShortcutModifiers({ super: true, alt: true }),
    },
  };
}

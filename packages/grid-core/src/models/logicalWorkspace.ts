import {
  type ShortcutBinding,
  decodeShortcutBinding,
  hasAnyModifier,
} from "./shortcutBinding.js";
import { generateUUID } from "../utils/uuid.js";

/**
 * Recommended symbolic icon names matching `tessergrid-macos` `LogicalWorkspace.recommendedSymbols`.
 * Platform frontends map these to native icon names (GTK/Freedesktop, KDE Breeze, Segoe Fluent).
 */
export const RECOMMENDED_WORKSPACE_SYMBOLS: readonly string[] = [
  "briefcase.fill",
  "bubble.left.and.bubble.right.fill",
  "house.fill",
  "hammer.fill",
  "terminal.fill",
  "sparkles",
  "paintbrush.fill",
  "book.fill",
  "music.note",
  "globe",
];

/**
 * A user-defined named App Workspace (e.g. "Work", "Comms", "Personal") pairing a name,
 * icon symbol, optional grid layout, optional assigned apps, focus mode, and global shortcuts.
 */
export interface LogicalWorkspace {
  readonly id: string;
  readonly name: string;
  readonly symbolName: string;
  /** Optional `GridLayout.id` automatically applied when activating this workspace. */
  readonly layoutID: string | null;
  /** Application identifiers (WM_CLASS / `.desktop` ID / bundle ID) belonging to this workspace. */
  readonly assignedAppIdentifiers: readonly string[];
  /** When `true` and `assignedAppIdentifiers` is non-empty, hides/minimizes other apps on switch. */
  readonly hideOtherApps: boolean;
  /** Optional global keyboard shortcut (e.g., `Alt+W`) to switch straight to this workspace. */
  readonly shortcut: ShortcutBinding | null;
  /** Optional global keyboard shortcut (e.g., `Shift+Alt+W`) to send the focused window's app into this workspace. */
  readonly moveWindowShortcut: ShortcutBinding | null;
}

export interface CreateLogicalWorkspaceInput {
  readonly id?: string;
  readonly name: string;
  readonly symbolName?: string;
  readonly layoutID?: string | null;
  readonly assignedAppIdentifiers?: readonly string[];
  readonly hideOtherApps?: boolean;
  readonly shortcut?: ShortcutBinding | null;
  readonly moveWindowShortcut?: ShortcutBinding | null;
}

export function normalizeAppIdentifierList(raw: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const item of raw) {
    const trimmed = item.trim();
    if (trimmed.length > 0) {
      unique.add(trimmed);
    }
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}

export function createLogicalWorkspace(
  input: CreateLogicalWorkspaceInput,
): LogicalWorkspace {
  const symbolName =
    input.symbolName && input.symbolName.trim().length > 0
      ? input.symbolName.trim()
      : "briefcase.fill";
  const layoutID =
    input.layoutID && input.layoutID.trim().length > 0 ? input.layoutID.trim() : null;
  const shortcut =
    input.shortcut && hasAnyModifier(input.shortcut.modifiers) && input.shortcut.key.trim().length > 0
      ? input.shortcut
      : null;
  const moveWindowShortcut =
    input.moveWindowShortcut &&
    hasAnyModifier(input.moveWindowShortcut.modifiers) &&
    input.moveWindowShortcut.key.trim().length > 0
      ? input.moveWindowShortcut
      : null;

  return {
    id: input.id && input.id.trim().length > 0 ? input.id.trim() : generateUUID(),
    name: input.name,
    symbolName,
    layoutID,
    assignedAppIdentifiers: normalizeAppIdentifierList(input.assignedAppIdentifiers ?? []),
    hideOtherApps: input.hideOtherApps ?? true,
    shortcut,
    moveWindowShortcut,
  };
}

/** Trimmed display name with a clean fallback if the user cleared the text field. */
export function logicalWorkspaceDisplayName(workspace: LogicalWorkspace): string {
  const trimmed = workspace.name.trim();
  return trimmed.length > 0 ? trimmed : "Workspace";
}

/** Decodes a LogicalWorkspace leniently from Linux, macOS, or Windows JSON payloads. */
export function decodeLogicalWorkspace(raw: unknown): LogicalWorkspace | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== "string") return null;

  const rawAssigned = Array.isArray(obj.assignedAppIdentifiers)
    ? obj.assignedAppIdentifiers
    : Array.isArray(obj.assignedBundleIdentifiers)
      ? obj.assignedBundleIdentifiers
      : [];
  const assignedAppIdentifiers = rawAssigned.filter((v): v is string => typeof v === "string");

  const shortcut =
    obj.shortcut !== undefined && obj.shortcut !== null
      ? decodeShortcutBinding(obj.shortcut)
      : null;
  const moveWindowShortcut =
    obj.moveWindowShortcut !== undefined && obj.moveWindowShortcut !== null
      ? decodeShortcutBinding(obj.moveWindowShortcut)
      : null;

  return createLogicalWorkspace({
    id: typeof obj.id === "string" && obj.id.trim().length > 0 ? obj.id : generateUUID(),
    name: obj.name,
    symbolName: typeof obj.symbolName === "string" ? obj.symbolName : "briefcase.fill",
    layoutID: typeof obj.layoutID === "string" ? obj.layoutID : null,
    assignedAppIdentifiers,
    hideOtherApps: typeof obj.hideOtherApps === "boolean" ? obj.hideOtherApps : true,
    shortcut,
    moveWindowShortcut,
  });
}

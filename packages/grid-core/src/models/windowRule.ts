import { generateUUID } from "../utils/uuid.js";

export const MAX_WINDOW_RULE_TILE_INDEX = 36;

/**
 * A per-application auto-snap rule that automatically places newly opened windows
 * into a preferred tile (and optional display/layout) on launch or window creation.
 */
export interface WindowRule {
  readonly id: string;
  /** Target application identifier (Linux WM_CLASS / `.desktop` ID, Windows exe, or macOS bundle ID). */
  readonly appIdentifier: string;
  /** Optional case-insensitive substring matched against the window's title (`null` matches any title). */
  readonly windowTitleContains: string | null;
  /** 1-based tile index (`1...36`) in the resolved grid layout. */
  readonly tileIndex: number;
  /** Optional `GridLayout.id` used when snapping this rule (`null` uses the display/workspace's active layout). */
  readonly layoutID: string | null;
  /** Optional stable display identifier (`null` uses whichever display the window opens on). */
  readonly displayID: string | null;
  /** Whether this rule is currently active. */
  readonly isEnabled: boolean;
}

export interface CreateWindowRuleInput {
  readonly id?: string;
  readonly appIdentifier: string;
  readonly windowTitleContains?: string | null;
  readonly tileIndex?: number;
  readonly layoutID?: string | null;
  readonly displayID?: string | null;
  readonly isEnabled?: boolean;
}

export function createWindowRule(input: CreateWindowRuleInput): WindowRule {
  const trimmedApp = input.appIdentifier.trim();
  const trimmedTitle = input.windowTitleContains?.trim() ?? "";
  const trimmedDisplay = input.displayID?.trim() ?? "";
  const trimmedLayout = input.layoutID?.trim() ?? "";
  const rawTile =
    input.tileIndex !== undefined && Number.isFinite(input.tileIndex)
      ? Math.trunc(input.tileIndex)
      : 1;
  const tileIndex = Math.min(Math.max(rawTile, 1), MAX_WINDOW_RULE_TILE_INDEX);

  return {
    id: input.id && input.id.trim().length > 0 ? input.id.trim() : generateUUID(),
    appIdentifier: trimmedApp,
    windowTitleContains: trimmedTitle.length > 0 ? trimmedTitle : null,
    tileIndex,
    layoutID: trimmedLayout.length > 0 ? trimmedLayout : null,
    displayID: trimmedDisplay.length > 0 ? trimmedDisplay : null,
    isEnabled: input.isEnabled ?? true,
  };
}

/** Returns `true` when `rule` is enabled and matches `candidateAppID` and optional `windowTitle`. */
export function windowRuleMatches(
  rule: WindowRule,
  candidateAppID: string,
  windowTitle?: string | null,
): boolean {
  if (!rule.isEnabled || rule.appIdentifier.length === 0) return false;
  const normalizedCandidate = candidateAppID.trim().toLowerCase();
  const normalizedRule = rule.appIdentifier.trim().toLowerCase();
  if (!normalizedCandidate) return false;
  // Support matching both exact IDs and `.desktop`-stripped app IDs (e.g. `org.gnome.Terminal.desktop` vs `org.gnome.Terminal`)
  const stripDesktop = (s: string) => (s.endsWith(".desktop") ? s.slice(0, -8) : s);
  if (
    normalizedCandidate !== normalizedRule &&
    stripDesktop(normalizedCandidate) !== stripDesktop(normalizedRule)
  ) {
    return false;
  }

  if (rule.windowTitleContains && rule.windowTitleContains.length > 0) {
    if (!windowTitle) return false;
    if (!windowTitle.toLowerCase().includes(rule.windowTitleContains.toLowerCase())) {
      return false;
    }
  }
  return true;
}

/** Decodes a WindowRule leniently from Linux, macOS (`bundleIdentifier`), or Windows JSON payloads. */
export function decodeWindowRule(raw: unknown): WindowRule | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawAppID =
    typeof obj.appIdentifier === "string"
      ? obj.appIdentifier
      : typeof obj.bundleIdentifier === "string"
        ? obj.bundleIdentifier
        : null;
  if (!rawAppID || rawAppID.trim().length === 0) return null;

  return createWindowRule({
    id: typeof obj.id === "string" && obj.id.trim().length > 0 ? obj.id : generateUUID(),
    appIdentifier: rawAppID,
    windowTitleContains:
      typeof obj.windowTitleContains === "string" ? obj.windowTitleContains : null,
    tileIndex: typeof obj.tileIndex === "number" ? obj.tileIndex : 1,
    layoutID: typeof obj.layoutID === "string" ? obj.layoutID : null,
    displayID: typeof obj.displayID === "string" ? obj.displayID : null,
    isEnabled: typeof obj.isEnabled === "boolean" ? obj.isEnabled : true,
  });
}

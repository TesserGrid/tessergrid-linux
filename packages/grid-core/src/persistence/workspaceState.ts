import {
  type AppSettings,
  createDefaultAppSettings,
  decodeAppSettings,
} from "../models/appSettings.js";
import {
  type GridLayout,
  STARTER_PRESET_NAMES,
  createGridLayout,
  starterPresets,
} from "../models/gridLayout.js";
import type { SplitNode } from "../models/splitNode.js";

export const CURRENT_WORKSPACE_SCHEMA_VERSION = 2;
export const CURRENT_EXPORT_FORMAT_VERSION = 1;
/** Safety cap (2 MB) matching `tessergrid-macos` PresetStore.maxFileSizeBytes. */
export const MAX_STATE_FILE_BYTES = 2 * 1024 * 1024;

export class PresetStoreError extends Error {
  readonly code: "fileTooLarge" | "emptyImport" | "invalidFormat";

  constructor(code: "fileTooLarge" | "emptyImport" | "invalidFormat", message: string) {
    super(message);
    this.name = "PresetStoreError";
    this.code = code;
  }
}

/** Full persisted application state: layouts, per-display & per-workspace assignments, and preferences. */
export interface WorkspaceState {
  readonly schemaVersion: number;
  readonly layouts: readonly GridLayout[];
  readonly displayAssignments: Readonly<Record<string, string>>;
  readonly workspaceAssignments: Readonly<Record<string, string>>;
  readonly defaultLayoutID: string;
  readonly settings: AppSettings;
}

/** Portable JSON bundle matching `tessergrid-macos` `LayoutsExportBundle` 1:1. */
export interface LayoutsExportBundle {
  readonly formatVersion: number;
  readonly exportedAt: string;
  readonly layouts: readonly GridLayout[];
}

export function workspaceAssignmentKey(displayID: string, spaceID: string): string {
  return `${displayID}::${spaceID}`;
}

export function extractSpaceIDFromWorkspaceKey(key: string): string | null {
  const idx = key.lastIndexOf("::");
  if (idx === -1) return null;
  const suffix = key.slice(idx + 2);
  return suffix.length > 0 ? suffix : null;
}

export function createWorkspaceState(input: {
  schemaVersion?: number;
  layouts?: readonly GridLayout[];
  displayAssignments?: Readonly<Record<string, string>>;
  workspaceAssignments?: Readonly<Record<string, string>>;
  defaultLayoutID?: string;
  settings?: AppSettings;
}): WorkspaceState {
  const nonEmptyLayouts =
    input.layouts && input.layouts.length > 0 ? [...input.layouts] : starterPresets();
  const validIDs = new Set(nonEmptyLayouts.map((l) => l.id));

  const defaultLayoutID =
    input.defaultLayoutID && validIDs.has(input.defaultLayoutID)
      ? input.defaultLayoutID
      : nonEmptyLayouts[0]!.id;

  const displayAssignments: Record<string, string> = {};
  if (input.displayAssignments) {
    for (const [displayID, layoutID] of Object.entries(input.displayAssignments)) {
      if (validIDs.has(layoutID)) {
        displayAssignments[displayID] = layoutID;
      }
    }
  }

  const workspaceAssignments: Record<string, string> = {};
  if (input.workspaceAssignments) {
    for (const [key, layoutID] of Object.entries(input.workspaceAssignments)) {
      if (validIDs.has(layoutID)) {
        workspaceAssignments[key] = layoutID;
      }
    }
  }

  return {
    schemaVersion: Math.max(input.schemaVersion ?? CURRENT_WORKSPACE_SCHEMA_VERSION, CURRENT_WORKSPACE_SCHEMA_VERSION),
    layouts: nonEmptyLayouts,
    displayAssignments,
    workspaceAssignments,
    defaultLayoutID,
    settings: input.settings ?? createDefaultAppSettings(),
  };
}

export function initialDefaultWorkspaceState(): WorkspaceState {
  const presets = starterPresets();
  return createWorkspaceState({
    layouts: presets,
    defaultLayoutID: presets[0]!.id,
    settings: createDefaultAppSettings(),
  });
}

export function hasWorkspaceAssignment(
  state: WorkspaceState,
  displayID: string,
  spaceID: string,
): boolean {
  const key = workspaceAssignmentKey(displayID, spaceID);
  const assignedID = state.workspaceAssignments[key];
  if (!assignedID) return false;
  return state.layouts.some((l) => l.id === assignedID);
}

export function resolveLayoutForWorkspace(
  state: WorkspaceState,
  displayID: string,
  spaceID?: string | null,
): GridLayout {
  if (spaceID && spaceID.length > 0) {
    const key = workspaceAssignmentKey(displayID, spaceID);
    const workspaceLayoutID = state.workspaceAssignments[key];
    if (workspaceLayoutID) {
      const found = state.layouts.find((l) => l.id === workspaceLayoutID);
      if (found) return found;
    }
  }
  const displayLayoutID = state.displayAssignments[displayID];
  if (displayLayoutID) {
    const found = state.layouts.find((l) => l.id === displayLayoutID);
    if (found) return found;
  }
  const fallback = state.layouts.find((l) => l.id === state.defaultLayoutID);
  return fallback ?? state.layouts[0]!;
}

export function assignLayout(
  state: WorkspaceState,
  layoutID: string,
  displayID: string,
  spaceID?: string | null,
): WorkspaceState | null {
  if (!state.layouts.some((l) => l.id === layoutID)) return null;
  if (spaceID && spaceID.length > 0) {
    const key = workspaceAssignmentKey(displayID, spaceID);
    return {
      ...state,
      workspaceAssignments: { ...state.workspaceAssignments, [key]: layoutID },
    };
  }
  return {
    ...state,
    displayAssignments: { ...state.displayAssignments, [displayID]: layoutID },
  };
}

export function clearWorkspaceAssignment(
  state: WorkspaceState,
  displayID: string,
  spaceID: string,
): WorkspaceState {
  const key = workspaceAssignmentKey(displayID, spaceID);
  if (!(key in state.workspaceAssignments)) return state;
  const next = { ...state.workspaceAssignments };
  delete next[key];
  return { ...state, workspaceAssignments: next };
}

export function unusedWorkspaceAssignmentCount(
  state: WorkspaceState,
  knownSpaceIDs: ReadonlySet<string>,
): number {
  if (knownSpaceIDs.size === 0) return 0;
  let count = 0;
  for (const key of Object.keys(state.workspaceAssignments)) {
    const spaceID = extractSpaceIDFromWorkspaceKey(key);
    if (spaceID && !knownSpaceIDs.has(spaceID)) {
      count += 1;
    }
  }
  return count;
}

export function pruneWorkspaceAssignments(
  state: WorkspaceState,
  keepingSpaceIDs: ReadonlySet<string>,
): { state: WorkspaceState; removed: number } {
  if (keepingSpaceIDs.size === 0) return { state, removed: 0 };
  const next: Record<string, string> = {};
  let removed = 0;
  for (const [key, layoutID] of Object.entries(state.workspaceAssignments)) {
    const spaceID = extractSpaceIDFromWorkspaceKey(key);
    if (spaceID && keepingSpaceIDs.has(spaceID)) {
      next[key] = layoutID;
    } else {
      removed += 1;
    }
  }
  return {
    state: removed > 0 ? { ...state, workspaceAssignments: next } : state,
    removed,
  };
}

export function upsertLayout(state: WorkspaceState, layout: GridLayout): WorkspaceState {
  const idx = state.layouts.findIndex((l) => l.id === layout.id);
  const nextLayouts = [...state.layouts];
  if (idx >= 0) {
    nextLayouts[idx] = layout;
  } else {
    nextLayouts.push(layout);
  }
  return { ...state, layouts: nextLayouts };
}

export function deleteLayout(state: WorkspaceState, id: string): WorkspaceState | null {
  if (state.layouts.length <= 1) return null;
  const idx = state.layouts.findIndex((l) => l.id === id);
  if (idx === -1) return null;

  const nextLayouts = state.layouts.filter((l) => l.id !== id);
  const nextDefaultID = state.defaultLayoutID === id ? nextLayouts[0]!.id : state.defaultLayoutID;

  const nextDisplays: Record<string, string> = {};
  for (const [displayID, assignedID] of Object.entries(state.displayAssignments)) {
    nextDisplays[displayID] = assignedID === id ? nextDefaultID : assignedID;
  }

  const nextWorkspaces: Record<string, string> = {};
  for (const [key, assignedID] of Object.entries(state.workspaceAssignments)) {
    if (assignedID !== id) {
      nextWorkspaces[key] = assignedID;
    }
  }

  return {
    ...state,
    layouts: nextLayouts,
    defaultLayoutID: nextDefaultID,
    displayAssignments: nextDisplays,
    workspaceAssignments: nextWorkspaces,
  };
}

/**
 * Resets all grid layouts and display/workspace assignments back to built-in starter presets,
 * preserving `settings`.
 */
export function resetLayoutsToDefaults(state: WorkspaceState): WorkspaceState {
  const presets = starterPresets();
  return {
    ...state,
    layouts: presets,
    defaultLayoutID: presets[0]!.id,
    displayAssignments: {},
    workspaceAssignments: {},
  };
}

/**
 * Resets all user preferences (General, Drag-to-Snap & Resizing, Shortcuts, Excluded Apps)
 * back to factory defaults while preserving grid layouts and monitor/workspace assignments.
 */
export function resetSettingsToDefaults(state: WorkspaceState): WorkspaceState {
  return {
    ...state,
    settings: createDefaultAppSettings(),
  };
}

// MARK: - JSON Serialization & Cross-Platform macOS/Linux Import-Export

function decodeSplitNode(raw: unknown): SplitNode | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  if (obj.leaf && typeof obj.leaf === "object") {
    const leafObj = obj.leaf as Record<string, unknown>;
    if (typeof leafObj.id === "string") {
      return { leaf: { id: leafObj.id } };
    }
  }
  if (obj.split && typeof obj.split === "object") {
    const splitObj = obj.split as Record<string, unknown>;
    const first = decodeSplitNode(splitObj.first);
    const second = decodeSplitNode(splitObj.second);
    if (
      typeof splitObj.id === "string" &&
      (splitObj.axis === "column" || splitObj.axis === "row") &&
      typeof splitObj.ratio === "number" &&
      first &&
      second
    ) {
      return {
        split: {
          id: splitObj.id,
          axis: splitObj.axis,
          ratio: splitObj.ratio,
          first,
          second,
        },
      };
    }
  }
  return null;
}

function decodeGridLayout(raw: unknown): GridLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || typeof obj.name !== "string") {
    return null;
  }

  const columnDividers = Array.isArray(obj.columnDividers)
    ? obj.columnDividers.filter((v): v is number => typeof v === "number")
    : [];
  const rowDividers = Array.isArray(obj.rowDividers)
    ? obj.rowDividers.filter((v): v is number => typeof v === "number")
    : [];
  const mosaicRoot =
    obj.mosaicRoot !== undefined && obj.mosaicRoot !== null
      ? decodeSplitNode(obj.mosaicRoot)
      : undefined;

  const isDefault =
    typeof obj.isDefault === "boolean"
      ? obj.isDefault
      : STARTER_PRESET_NAMES.has(obj.name);

  return createGridLayout({
    id: obj.id,
    name: obj.name,
    columnDividers,
    rowDividers,
    outerMargin: typeof obj.outerMargin === "number" ? obj.outerMargin : 8,
    cellGap: typeof obj.cellGap === "number" ? obj.cellGap : 8,
    minTrackFraction:
      typeof obj.minTrackFraction === "number" ? obj.minTrackFraction : undefined,
    mosaicRoot,
    isDefault,
  });
}

function decodeLayoutArray(raw: unknown): GridLayout[] | null {
  if (!Array.isArray(raw)) return null;
  const parsed: GridLayout[] = [];
  for (const item of raw) {
    const layout = decodeGridLayout(item);
    if (!layout) return null;
    parsed.push(layout);
  }
  return parsed;
}

function stringRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string") {
      result[k] = v;
    }
  }
  return result;
}

function checkByteSize(jsonText: string): void {
  const bytes = jsonText.length * 3; // fast upper bound (max 3 UTF-8 bytes per UTF-16 code unit); exact UTF-8 check below if close
  if (bytes > MAX_STATE_FILE_BYTES) {
    let utf8Bytes = 0;
    for (let i = 0; i < jsonText.length; i += 1) {
      const code = jsonText.charCodeAt(i);
      if (code < 0x80) utf8Bytes += 1;
      else if (code < 0x800) utf8Bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < jsonText.length) {
        utf8Bytes += 4;
        i += 1;
      } else utf8Bytes += 3;
    }
    if (utf8Bytes > MAX_STATE_FILE_BYTES) {
      throw new PresetStoreError(
        "fileTooLarge",
        `State file size (${utf8Bytes} bytes) exceeds safety limit (${MAX_STATE_FILE_BYTES} bytes).`,
      );
    }
  }
}

/** Parses persisted `WorkspaceState` JSON (supports both v1 and v2 schemas, Linux or macOS). */
export function parseWorkspaceStateJson(jsonText: string): WorkspaceState {
  checkByteSize(jsonText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new PresetStoreError(
      "invalidFormat",
      `Failed to parse workspace state JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PresetStoreError("invalidFormat", "Workspace state JSON must be an object.");
  }
  const obj = parsed as Record<string, unknown>;
  const layouts = decodeLayoutArray(obj.layouts);
  if (!layouts) {
    throw new PresetStoreError("invalidFormat", "Workspace state JSON is missing valid layouts.");
  }

  return createWorkspaceState({
    schemaVersion: typeof obj.schemaVersion === "number" ? obj.schemaVersion : 1,
    layouts,
    displayAssignments: stringRecord(obj.displayAssignments),
    workspaceAssignments: stringRecord(obj.workspaceAssignments),
    defaultLayoutID: typeof obj.defaultLayoutID === "string" ? obj.defaultLayoutID : undefined,
    settings: decodeAppSettings(obj.settings),
  });
}

/** Serializes `WorkspaceState` as pretty-printed JSON. */
export function serializeWorkspaceStateJson(state: WorkspaceState): string {
  return `${JSON.stringify(state, null, 2)}\n`;
}

/**
 * Encodes `layouts` into a portable `LayoutsExportBundle` JSON string
 * 100% compatible with `tessergrid-macos` (`PresetStore.importLayouts`).
 */
export function exportLayoutsJson(
  layouts: readonly GridLayout[],
  exportedAt: Date = new Date(),
): string {
  const bundle: LayoutsExportBundle = {
    formatVersion: CURRENT_EXPORT_FORMAT_VERSION,
    exportedAt: exportedAt.toISOString().replace(/\.\d{3}Z$/, "Z"),
    layouts,
  };
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

/**
 * Imports layouts from a `LayoutsExportBundle`, full `WorkspaceState`, or bare `GridLayout[]` JSON string
 * (from either `tessergrid-macos` or `tessergrid-linux`).
 */
export function importLayoutsJson(jsonText: string): GridLayout[] {
  checkByteSize(jsonText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new PresetStoreError(
      "invalidFormat",
      `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let layouts: GridLayout[] | null = null;
  if (Array.isArray(parsed)) {
    layouts = decodeLayoutArray(parsed);
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if ("layouts" in obj) {
      layouts = decodeLayoutArray(obj.layouts);
    }
  }

  if (!layouts) {
    throw new PresetStoreError("invalidFormat", "Unrecognized TesserGrid layouts file format.");
  }
  if (layouts.length === 0) {
    throw new PresetStoreError(
      "emptyImport",
      "The selected file does not contain any grid layouts.",
    );
  }
  return layouts;
}

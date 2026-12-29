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
import {
  type LogicalWorkspace,
  createLogicalWorkspace,
  decodeLogicalWorkspace,
} from "../models/logicalWorkspace.js";
import {
  ALL_SHORTCUT_ACTIONS,
  type ShortcutAction,
  type ShortcutBinding,
  canonicalShortcutKey,
  decodeShortcutBinding,
  defaultLinuxShortcuts,
  hasAnyModifier,
  shortcutBindingsEqual,
} from "../models/shortcutBinding.js";
import type { SplitNode } from "../models/splitNode.js";
import {
  type WindowRule,
  createWindowRule,
  decodeWindowRule,
  windowRuleMatches,
} from "../models/windowRule.js";

export const CURRENT_WORKSPACE_SCHEMA_VERSION = 4;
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

/** Full persisted application state: layouts, per-display/per-workspace assignments, named workspaces, and preferences. */
export interface WorkspaceState {
  readonly schemaVersion: number;
  readonly layouts: readonly GridLayout[];
  readonly displayAssignments: Readonly<Record<string, string>>;
  readonly workspaceAssignments: Readonly<Record<string, string>>;
  /** Custom user-defined names for native desktops/workspaces keyed by `spaceID`. */
  readonly spaceNames: Readonly<Record<string, string>>;
  /** Custom global keyboard shortcuts for switching to specific desktops/workspaces keyed by `spaceID`. */
  readonly spaceShortcuts: Readonly<Record<string, ShortcutBinding>>;
  /** Custom global keyboard shortcuts for moving the focused window to specific desktops/workspaces keyed by `spaceID`. */
  readonly spaceMoveShortcuts: Readonly<Record<string, ShortcutBinding>>;
  /** User-defined named App Workspaces with optional grid layouts, assigned apps, and global hotkeys. */
  readonly logicalWorkspaces: readonly LogicalWorkspace[];
  /** Currently active App Workspace ID, or `null` when operating purely per native workspace/desktop. */
  readonly activeLogicalWorkspaceID: string | null;
  /** Per-application auto-snap rules applied when apps launch or open new windows. */
  readonly windowRules: readonly WindowRule[];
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
  spaceNames?: Readonly<Record<string, string>>;
  spaceShortcuts?: Readonly<Record<string, ShortcutBinding>>;
  spaceMoveShortcuts?: Readonly<Record<string, ShortcutBinding>>;
  logicalWorkspaces?: readonly LogicalWorkspace[];
  activeLogicalWorkspaceID?: string | null;
  windowRules?: readonly WindowRule[];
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

  const spaceNames: Record<string, string> = {};
  if (input.spaceNames) {
    for (const [spaceID, rawName] of Object.entries(input.spaceNames)) {
      const trimmed = rawName.trim();
      if (spaceID.length > 0 && trimmed.length > 0) {
        spaceNames[spaceID] = trimmed;
      }
    }
  }

  const spaceShortcuts: Record<string, ShortcutBinding> = {};
  if (input.spaceShortcuts) {
    for (const [spaceID, binding] of Object.entries(input.spaceShortcuts)) {
      if (
        spaceID.length > 0 &&
        binding &&
        binding.key.trim().length > 0 &&
        hasAnyModifier(binding.modifiers)
      ) {
        spaceShortcuts[spaceID] = binding;
      }
    }
  }

  const spaceMoveShortcuts: Record<string, ShortcutBinding> = {};
  if (input.spaceMoveShortcuts) {
    for (const [spaceID, binding] of Object.entries(input.spaceMoveShortcuts)) {
      if (
        spaceID.length > 0 &&
        binding &&
        binding.key.trim().length > 0 &&
        hasAnyModifier(binding.modifiers)
      ) {
        spaceMoveShortcuts[spaceID] = binding;
      }
    }
  }

  const logicalWorkspaces: LogicalWorkspace[] = (input.logicalWorkspaces ?? []).map((ws) => {
    const normalized = createLogicalWorkspace(ws);
    if (normalized.layoutID && !validIDs.has(normalized.layoutID)) {
      return { ...normalized, layoutID: null };
    }
    return normalized;
  });

  const activeLogicalWorkspaceID =
    input.activeLogicalWorkspaceID &&
    logicalWorkspaces.some((ws) => ws.id === input.activeLogicalWorkspaceID)
      ? input.activeLogicalWorkspaceID
      : null;

  const windowRules: WindowRule[] = [];
  for (const rule of input.windowRules ?? []) {
    const normalized = createWindowRule(rule);
    if (normalized.appIdentifier.length === 0) continue;
    windowRules.push(
      normalized.layoutID && !validIDs.has(normalized.layoutID)
        ? { ...normalized, layoutID: null }
        : normalized,
    );
  }

  return {
    schemaVersion: Math.max(
      input.schemaVersion ?? CURRENT_WORKSPACE_SCHEMA_VERSION,
      CURRENT_WORKSPACE_SCHEMA_VERSION,
    ),
    layouts: nonEmptyLayouts,
    displayAssignments,
    workspaceAssignments,
    spaceNames,
    spaceShortcuts,
    spaceMoveShortcuts,
    logicalWorkspaces,
    activeLogicalWorkspaceID,
    windowRules,
    defaultLayoutID,
    settings: input.settings ?? createDefaultAppSettings(),
  };
}

export function initialDefaultWorkspaceState(): WorkspaceState {
  const presets = starterPresets();
  return createWorkspaceState({
    layouts: presets,
    spaceNames: {},
    spaceShortcuts: {},
    spaceMoveShortcuts: {},
    logicalWorkspaces: [],
    activeLogicalWorkspaceID: null,
    windowRules: [],
    defaultLayoutID: presets[0]!.id,
    settings: createDefaultAppSettings(),
  });
}

/** Returns a custom name assigned to `spaceID`, if any. */
export function customNameForSpace(state: WorkspaceState, spaceID: string): string | null {
  const raw = state.spaceNames[spaceID];
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Sets or clears a custom name for `spaceID`. */
export function setCustomSpaceName(
  state: WorkspaceState,
  spaceID: string,
  rawName: string | null | undefined,
): WorkspaceState {
  if (!spaceID) return state;
  const trimmed = rawName?.trim() ?? "";
  const next = { ...state.spaceNames };
  if (trimmed.length === 0) {
    if (!(spaceID in next)) return state;
    delete next[spaceID];
  } else {
    if (next[spaceID] === trimmed) return state;
    next[spaceID] = trimmed;
  }
  return { ...state, spaceNames: next };
}

/** Returns a custom keyboard shortcut assigned to `spaceID`, if any. */
export function shortcutForSpace(
  state: WorkspaceState,
  spaceID: string,
): ShortcutBinding | null {
  return state.spaceShortcuts[spaceID] ?? null;
}

/** Sets or clears a custom keyboard shortcut for `spaceID`. */
export function setSpaceShortcut(
  state: WorkspaceState,
  spaceID: string,
  binding: ShortcutBinding | null | undefined,
): WorkspaceState {
  if (!spaceID) return state;
  const next = { ...state.spaceShortcuts };
  if (binding && binding.key.trim().length > 0 && hasAnyModifier(binding.modifiers)) {
    next[spaceID] = binding;
  } else {
    if (!(spaceID in next)) return state;
    delete next[spaceID];
  }
  return { ...state, spaceShortcuts: next };
}

/** Returns a custom keyboard shortcut for moving the focused window to `spaceID`, if any. */
export function moveShortcutForSpace(
  state: WorkspaceState,
  spaceID: string,
): ShortcutBinding | null {
  return state.spaceMoveShortcuts[spaceID] ?? null;
}

/** Sets or clears a custom move-window keyboard shortcut for `spaceID`. */
export function setSpaceMoveShortcut(
  state: WorkspaceState,
  spaceID: string,
  binding: ShortcutBinding | null | undefined,
): WorkspaceState {
  if (!spaceID) return state;
  const next = { ...state.spaceMoveShortcuts };
  if (binding && binding.key.trim().length > 0 && hasAnyModifier(binding.modifiers)) {
    next[spaceID] = binding;
  } else {
    if (!(spaceID in next)) return state;
    delete next[spaceID];
  }
  return { ...state, spaceMoveShortcuts: next };
}

/** Inserts or updates a per-app auto-snap rule by ID. */
export function upsertWindowRule(state: WorkspaceState, rule: WindowRule): WorkspaceState {
  let sanitized = createWindowRule(rule);
  if (sanitized.appIdentifier.length === 0) return state;
  if (sanitized.layoutID && !state.layouts.some((l) => l.id === sanitized.layoutID)) {
    sanitized = { ...sanitized, layoutID: null };
  }
  const idx = state.windowRules.findIndex((r) => r.id === sanitized.id);
  const next = [...state.windowRules];
  if (idx >= 0) {
    next[idx] = sanitized;
  } else {
    next.push(sanitized);
  }
  return { ...state, windowRules: next };
}

/** Deletes a per-app auto-snap rule by ID. */
export function deleteWindowRule(state: WorkspaceState, id: string): WorkspaceState | null {
  if (!state.windowRules.some((r) => r.id === id)) return null;
  return {
    ...state,
    windowRules: state.windowRules.filter((r) => r.id !== id),
  };
}

/**
 * Returns the first enabled auto-snap rule matching `appIdentifier` and optional `windowTitle`
 * (preferring more specific title-filtered rules before catch-all app rules).
 */
export function matchingWindowRule(
  state: WorkspaceState,
  appIdentifier: string,
  windowTitle?: string | null,
): WindowRule | null {
  const matches = state.windowRules.filter((r) =>
    windowRuleMatches(r, appIdentifier, windowTitle),
  );
  return matches.find((r) => r.windowTitleContains !== null) ?? matches[0] ?? null;
}

/**
 * Seeds default bindings for actions that are absent from `settings.shortcuts`, were not explicitly
 * cleared by the user, and do not collide with any existing shortcut across actions, workspaces, or Desktops.
 */
export function seedMissingDefaultShortcuts(state: WorkspaceState): WorkspaceState {
  const claimed = new Set<string>();
  for (const binding of Object.values(state.settings.shortcuts)) {
    if (binding) claimed.add(canonicalShortcutKey(binding));
  }
  for (const ws of state.logicalWorkspaces) {
    if (ws.shortcut) claimed.add(canonicalShortcutKey(ws.shortcut));
    if (ws.moveWindowShortcut) claimed.add(canonicalShortcutKey(ws.moveWindowShortcut));
  }
  for (const binding of Object.values(state.spaceShortcuts)) {
    claimed.add(canonicalShortcutKey(binding));
  }
  for (const binding of Object.values(state.spaceMoveShortcuts)) {
    claimed.add(canonicalShortcutKey(binding));
  }

  const cleared = new Set<ShortcutAction>(state.settings.clearedShortcutActions);
  const defaults = defaultLinuxShortcuts();
  const nextShortcuts: Partial<Record<ShortcutAction, ShortcutBinding>> = {
    ...state.settings.shortcuts,
  };
  let changed = false;

  for (const action of ALL_SHORTCUT_ACTIONS) {
    if (nextShortcuts[action] !== undefined || cleared.has(action)) continue;
    const defaultBinding = defaults[action];
    if (!defaultBinding) continue;
    const sig = canonicalShortcutKey(defaultBinding);
    if (claimed.has(sig)) continue;
    nextShortcuts[action] = defaultBinding;
    claimed.add(sig);
    changed = true;
  }

  return changed
    ? { ...state, settings: { ...state.settings, shortcuts: nextShortcuts } }
    : state;
}

/** Inserts or updates a logical workspace by ID, clearing invalid `layoutID`. */
export function upsertLogicalWorkspace(
  state: WorkspaceState,
  workspace: LogicalWorkspace,
): WorkspaceState {
  let sanitized = createLogicalWorkspace(workspace);
  if (sanitized.layoutID && !state.layouts.some((l) => l.id === sanitized.layoutID)) {
    sanitized = { ...sanitized, layoutID: null };
  }
  const idx = state.logicalWorkspaces.findIndex((w) => w.id === sanitized.id);
  const next = [...state.logicalWorkspaces];
  if (idx >= 0) {
    next[idx] = sanitized;
  } else {
    next.push(sanitized);
  }
  return { ...state, logicalWorkspaces: next };
}

/** Deletes a logical workspace by ID and clears `activeLogicalWorkspaceID` if it was active. */
export function deleteLogicalWorkspace(
  state: WorkspaceState,
  id: string,
): WorkspaceState | null {
  if (!state.logicalWorkspaces.some((w) => w.id === id)) return null;
  const next = state.logicalWorkspaces.filter((w) => w.id !== id);
  const activeLogicalWorkspaceID =
    state.activeLogicalWorkspaceID === id ? null : state.activeLogicalWorkspaceID;
  return {
    ...state,
    logicalWorkspaces: next,
    activeLogicalWorkspaceID,
  };
}

/** Sets or clears the active logical workspace ID (ignores unknown IDs). */
export function setActiveLogicalWorkspace(
  state: WorkspaceState,
  id: string | null,
): WorkspaceState {
  if (id === null) {
    return state.activeLogicalWorkspaceID === null
      ? state
      : { ...state, activeLogicalWorkspaceID: null };
  }
  if (!state.logicalWorkspaces.some((w) => w.id === id)) return state;
  return state.activeLogicalWorkspaceID === id
    ? state
    : { ...state, activeLogicalWorkspaceID: id };
}

/**
 * Removes any duplicate occurrence of `binding` across standard action shortcuts,
 * App Workspaces (switch & send-app), and Desktop shortcuts (switch & move-window),
 * preserving the excluded target.
 */
export function removeDuplicateShortcuts(
  state: WorkspaceState,
  binding: ShortcutBinding,
  exclusions: {
    action?: ShortcutAction | null;
    workspaceID?: string | null;
    workspaceMoveID?: string | null;
    spaceID?: string | null;
    spaceMoveID?: string | null;
  } = {},
): WorkspaceState {
  let shortcutsChanged = false;
  const nextShortcuts: Partial<Record<ShortcutAction, ShortcutBinding>> = {
    ...state.settings.shortcuts,
  };
  for (const action of ALL_SHORTCUT_ACTIONS) {
    if (action === exclusions.action) continue;
    const existing = nextShortcuts[action];
    if (existing && shortcutBindingsEqual(existing, binding)) {
      delete nextShortcuts[action];
      shortcutsChanged = true;
    }
  }

  let workspacesChanged = false;
  const nextWorkspaces = state.logicalWorkspaces.map((ws) => {
    let nextSwitch = ws.shortcut;
    let nextMove = ws.moveWindowShortcut;
    if (ws.id !== exclusions.workspaceID && nextSwitch && shortcutBindingsEqual(nextSwitch, binding)) {
      nextSwitch = null;
      workspacesChanged = true;
    }
    if (ws.id !== exclusions.workspaceMoveID && nextMove && shortcutBindingsEqual(nextMove, binding)) {
      nextMove = null;
      workspacesChanged = true;
    }
    if (nextSwitch !== ws.shortcut || nextMove !== ws.moveWindowShortcut) {
      return { ...ws, shortcut: nextSwitch, moveWindowShortcut: nextMove };
    }
    return ws;
  });

  let spacesChanged = false;
  const nextSpaceShortcuts: Record<string, ShortcutBinding> = { ...state.spaceShortcuts };
  for (const [spaceID, existing] of Object.entries(nextSpaceShortcuts)) {
    if (spaceID === exclusions.spaceID) continue;
    if (shortcutBindingsEqual(existing, binding)) {
      delete nextSpaceShortcuts[spaceID];
      spacesChanged = true;
    }
  }

  let spaceMovesChanged = false;
  const nextSpaceMoveShortcuts: Record<string, ShortcutBinding> = {
    ...state.spaceMoveShortcuts,
  };
  for (const [spaceID, existing] of Object.entries(nextSpaceMoveShortcuts)) {
    if (spaceID === exclusions.spaceMoveID) continue;
    if (shortcutBindingsEqual(existing, binding)) {
      delete nextSpaceMoveShortcuts[spaceID];
      spaceMovesChanged = true;
    }
  }

  if (!shortcutsChanged && !workspacesChanged && !spacesChanged && !spaceMovesChanged) {
    return state;
  }
  return {
    ...state,
    settings: shortcutsChanged
      ? { ...state.settings, shortcuts: nextShortcuts }
      : state.settings,
    logicalWorkspaces: workspacesChanged ? nextWorkspaces : state.logicalWorkspaces,
    spaceShortcuts: spacesChanged ? nextSpaceShortcuts : state.spaceShortcuts,
    spaceMoveShortcuts: spaceMovesChanged ? nextSpaceMoveShortcuts : state.spaceMoveShortcuts,
  };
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
  for (const spaceID of Object.keys(state.spaceNames)) {
    if (!knownSpaceIDs.has(spaceID)) {
      count += 1;
    }
  }
  for (const spaceID of Object.keys(state.spaceShortcuts)) {
    if (!knownSpaceIDs.has(spaceID)) {
      count += 1;
    }
  }
  for (const spaceID of Object.keys(state.spaceMoveShortcuts)) {
    if (!knownSpaceIDs.has(spaceID)) {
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
  let removedAssignments = 0;
  for (const [key, layoutID] of Object.entries(state.workspaceAssignments)) {
    const spaceID = extractSpaceIDFromWorkspaceKey(key);
    if (spaceID && keepingSpaceIDs.has(spaceID)) {
      next[key] = layoutID;
    } else {
      removedAssignments += 1;
    }
  }

  const nextSpaceNames: Record<string, string> = {};
  let prunedNames = 0;
  for (const [spaceID, name] of Object.entries(state.spaceNames)) {
    if (keepingSpaceIDs.has(spaceID)) {
      nextSpaceNames[spaceID] = name;
    } else {
      prunedNames += 1;
    }
  }

  const nextSpaceShortcuts: Record<string, ShortcutBinding> = {};
  let prunedShortcuts = 0;
  for (const [spaceID, binding] of Object.entries(state.spaceShortcuts)) {
    if (keepingSpaceIDs.has(spaceID)) {
      nextSpaceShortcuts[spaceID] = binding;
    } else {
      prunedShortcuts += 1;
    }
  }

  const nextSpaceMoveShortcuts: Record<string, ShortcutBinding> = {};
  let prunedMoveShortcuts = 0;
  for (const [spaceID, binding] of Object.entries(state.spaceMoveShortcuts)) {
    if (keepingSpaceIDs.has(spaceID)) {
      nextSpaceMoveShortcuts[spaceID] = binding;
    } else {
      prunedMoveShortcuts += 1;
    }
  }

  const totalRemoved = removedAssignments + prunedNames + prunedShortcuts + prunedMoveShortcuts;
  return {
    state:
      totalRemoved > 0
        ? {
            ...state,
            workspaceAssignments: next,
            spaceNames: nextSpaceNames,
            spaceShortcuts: nextSpaceShortcuts,
            spaceMoveShortcuts: nextSpaceMoveShortcuts,
          }
        : state,
    removed: totalRemoved,
  };
}

/**
 * Merges imported layouts while deduplicating built-in Default presets across installations
 * (since each installation generates distinct UUIDs for starter presets).
 */
export function mergeImportedLayouts(
  state: WorkspaceState,
  imported: readonly GridLayout[],
): { state: WorkspaceState; processedCount: number } {
  const nextLayouts = [...state.layouts];
  let processedCount = 0;
  for (const layout of imported) {
    const exactIndex = nextLayouts.findIndex((l) => l.id === layout.id);
    if (exactIndex >= 0) {
      nextLayouts[exactIndex] = layout;
      processedCount += 1;
    } else if (layout.isDefault) {
      const matchingDefaultIndex = nextLayouts.findIndex(
        (l) => l.isDefault && l.name === layout.name,
      );
      if (matchingDefaultIndex >= 0) {
        const existing = nextLayouts[matchingDefaultIndex]!;
        nextLayouts[matchingDefaultIndex] = createGridLayout({
          id: existing.id,
          name: existing.name,
          columnDividers: layout.columnDividers,
          rowDividers: layout.rowDividers,
          outerMargin: layout.outerMargin,
          cellGap: layout.cellGap,
          minTrackFraction: layout.minTrackFraction,
          mosaicRoot: layout.mosaicRoot,
          isDefault: true,
        });
      } else {
        nextLayouts.push(layout);
      }
      processedCount += 1;
    } else {
      nextLayouts.push(layout);
      processedCount += 1;
    }
  }
  return {
    state: processedCount > 0 ? { ...state, layouts: nextLayouts } : state,
    processedCount,
  };
}

/** Generates a unique layout name starting with `base` against all current layouts. */
export function uniqueLayoutName(state: WorkspaceState, base: string): string {
  const existing = new Set(state.layouts.map((l) => l.name));
  if (!existing.has(base)) return base;
  let suffix = 2;
  while (existing.has(`${base} ${suffix}`)) {
    suffix += 1;
  }
  return `${base} ${suffix}`;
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

  const nextLogicalWorkspaces = state.logicalWorkspaces.map((ws) =>
    ws.layoutID === id ? { ...ws, layoutID: null } : ws,
  );
  const nextWindowRules = state.windowRules.map((rule) =>
    rule.layoutID === id ? { ...rule, layoutID: null } : rule,
  );

  return {
    ...state,
    layouts: nextLayouts,
    defaultLayoutID: nextDefaultID,
    displayAssignments: nextDisplays,
    workspaceAssignments: nextWorkspaces,
    logicalWorkspaces: nextLogicalWorkspaces,
    windowRules: nextWindowRules,
  };
}

/**
 * Resets all grid layouts and display/workspace assignments back to built-in starter presets,
 * preserving `settings`, App Workspaces, and App Rules (clearing any layout references to deleted layouts).
 */
export function resetLayoutsToDefaults(state: WorkspaceState): WorkspaceState {
  const presets = starterPresets();
  const validIDs = new Set(presets.map((p) => p.id));
  const nextLogicalWorkspaces = state.logicalWorkspaces.map((ws) =>
    ws.layoutID && !validIDs.has(ws.layoutID) ? { ...ws, layoutID: null } : ws,
  );
  const nextWindowRules = state.windowRules.map((rule) =>
    rule.layoutID && !validIDs.has(rule.layoutID) ? { ...rule, layoutID: null } : rule,
  );
  return {
    ...state,
    layouts: presets,
    defaultLayoutID: presets[0]!.id,
    displayAssignments: {},
    workspaceAssignments: {},
    logicalWorkspaces: nextLogicalWorkspaces,
    windowRules: nextWindowRules,
  };
}

/**
 * Resets all user preferences (General, Drag-to-Snap & Resizing, Shortcuts, Excluded Apps)
 * back to factory defaults while preserving grid layouts and monitor/workspace assignments.
 */
export function resetSettingsToDefaults(state: WorkspaceState): WorkspaceState {
  const defaults = createDefaultAppSettings();
  let next: WorkspaceState = {
    ...state,
    settings: defaults,
  };
  for (const action of ALL_SHORTCUT_ACTIONS) {
    const binding = defaults.shortcuts[action];
    if (binding) {
      next = removeDuplicateShortcuts(next, binding, { action });
    }
  }
  return next;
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

function shortcutRecord(raw: unknown): Record<string, ShortcutBinding> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, ShortcutBinding> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const binding = decodeShortcutBinding(v);
    if (k.length > 0 && binding) {
      result[k] = binding;
    }
  }
  return result;
}

function decodeLogicalWorkspaceArray(raw: unknown): LogicalWorkspace[] {
  if (!Array.isArray(raw)) return [];
  const parsed: LogicalWorkspace[] = [];
  for (const item of raw) {
    const ws = decodeLogicalWorkspace(item);
    if (ws) parsed.push(ws);
  }
  return parsed;
}

function decodeWindowRuleArray(raw: unknown): WindowRule[] {
  if (!Array.isArray(raw)) return [];
  const parsed: WindowRule[] = [];
  for (const item of raw) {
    const rule = decodeWindowRule(item);
    if (rule) parsed.push(rule);
  }
  return parsed;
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

/** Parses persisted `WorkspaceState` JSON (supports v1, v2, and v3 schemas across macOS, Linux, and Windows). */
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

  const rawSchemaVersion = typeof obj.schemaVersion === "number" ? obj.schemaVersion : 1;
  let state = createWorkspaceState({
    schemaVersion: rawSchemaVersion,
    layouts,
    displayAssignments: stringRecord(obj.displayAssignments),
    workspaceAssignments: stringRecord(obj.workspaceAssignments),
    spaceNames: stringRecord(obj.spaceNames),
    spaceShortcuts: shortcutRecord(obj.spaceShortcuts),
    spaceMoveShortcuts: shortcutRecord(obj.spaceMoveShortcuts),
    logicalWorkspaces: decodeLogicalWorkspaceArray(obj.logicalWorkspaces),
    activeLogicalWorkspaceID:
      typeof obj.activeLogicalWorkspaceID === "string"
        ? obj.activeLogicalWorkspaceID
        : null,
    windowRules: decodeWindowRuleArray(obj.windowRules),
    defaultLayoutID: typeof obj.defaultLayoutID === "string" ? obj.defaultLayoutID : undefined,
    settings: decodeAppSettings(obj.settings),
  });
  if (rawSchemaVersion < CURRENT_WORKSPACE_SCHEMA_VERSION) {
    state = seedMissingDefaultShortcuts(state);
  }
  return state;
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

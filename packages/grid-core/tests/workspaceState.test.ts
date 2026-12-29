import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALL_SHORTCUT_ACTIONS,
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  PresetStoreError,
  WindowFrameHistory,
  assignLayout,
  clearWorkspaceAssignment,
  compareSemanticVersions,
  createGridLayout,
  createMosaicLayout,
  createUniformLayout,
  createWorkspaceState,
  decodeAppSettings,
  defaultLinuxShortcuts,
  defaultTwoByFourLayout,
  deleteLayout,
  exportLayoutsJson,
  findShortcutConflicts,
  focusAndStack,
  formatShortcutDisplay,
  getColumnCount,
  getCustomLayouts,
  getDefaultLayouts,
  getRowCount,
  hasWorkspaceAssignment,
  importLayoutsJson,
  initialDefaultWorkspaceState,
  parseGtkAccelerator,
  parseSemanticVersion,
  parseWorkspaceStateJson,
  pruneWorkspaceAssignments,
  resetLayoutsToDefaults,
  resetSettingsToDefaults,
  resolveLayoutForWorkspace,
  starterPresets,
  toGtkAccelerator,
  toKdeShortcut,
  ultrawideBento,
  unusedWorkspaceAssignmentCount,
  upsertLayout,
} from "../src/index.js";
import { NodePresetStore } from "../src/persistence/nodePresetStore.js";

describe("WorkspaceState, Persistence & Cross-Platform macOS Parity", () => {
  it("loads defaults, saves atomically, and backs up corrupt state files", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tessergrid-linux-test-"));
    try {
      const store = new NodePresetStore(path.join(tmpDir, "nested/state.json"));
      const fresh = store.load();
      expect(fresh.layouts.length).toBeGreaterThan(0);
      const def = resolveLayoutForWorkspace(fresh, "DP-1");
      expect(getRowCount(def)).toBe(2);
      expect(getColumnCount(def)).toBe(4);

      const ultrawide = createGridLayout({
        name: "Ultrawide Focus",
        columnDividers: [0.2, 0.8],
        rowDividers: [0.6],
        outerMargin: 12,
        cellGap: 10,
      });
      let state = upsertLayout(fresh, ultrawide);
      state = assignLayout(state, ultrawide.id, "HDMI-1")!;
      store.save(state);

      const reloaded = store.load();
      expect(resolveLayoutForWorkspace(reloaded, "HDMI-1")).toEqual(ultrawide);

      // Corrupt payload backup
      const corruptPath = path.join(tmpDir, "corrupt.json");
      fs.writeFileSync(corruptPath, "{not valid json", "utf8");
      const corruptStore = new NodePresetStore(corruptPath);
      expect(() => corruptStore.load()).toThrow(PresetStoreError);
      const backup = corruptStore.backupCorruptFile(12345);
      expect(backup).not.toBeNull();
      expect(path.basename(backup!)).toBe("corrupt.corrupt-12345.json");
      expect(fs.readFileSync(backup!, "utf8")).toBe("{not valid json");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("imports macOS Swift Codable LayoutsExportBundle verbatim and round-trips", () => {
    const macosExportFixture = JSON.stringify({
      formatVersion: 1,
      exportedAt: "2026-12-22T12:00:00Z",
      layouts: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Mac 2x3",
          columnDividers: [0.3333333333, 0.6666666667],
          rowDividers: [0.5],
          outerMargin: 10,
          cellGap: 6,
          minTrackFraction: 0.08,
        },
        {
          id: "22222222-2222-4222-8222-222222222222",
          name: "Mac Focus + Stack",
          columnDividers: [],
          rowDividers: [],
          outerMargin: 8,
          cellGap: 8,
          minTrackFraction: 0.12,
          mosaicRoot: {
            split: {
              id: "33333333-3333-4333-8333-333333333333",
              axis: "column",
              ratio: 0.62,
              first: { leaf: { id: "44444444-4444-4444-8444-444444444444" } },
              second: {
                split: {
                  id: "55555555-5555-4555-8555-555555555555",
                  axis: "row",
                  ratio: 0.5,
                  first: { leaf: { id: "66666666-6666-4666-8666-666666666666" } },
                  second: { leaf: { id: "77777777-7777-4777-8777-777777777777" } },
                },
              },
            },
          },
        },
      ],
    });

    const imported = importLayoutsJson(macosExportFixture);
    expect(imported).toHaveLength(2);
    expect(imported[0]!.name).toBe("Mac 2x3");
    expect(imported[1]!.mosaicRoot).toBeDefined();

    // Re-export and re-import must stay identical
    const reexported = exportLayoutsJson(imported);
    const reimported = importLayoutsJson(reexported);
    expect(reimported).toEqual(imported);

    // Rejects empty bundle
    const emptyBundle = exportLayoutsJson([]);
    expect(() => importLayoutsJson(emptyBundle)).toThrow(PresetStoreError);
  });

  it("handles workspace assignments, pruning, layout deletion, and v1 migration", () => {
    const base = defaultTwoByFourLayout();
    const focus = createMosaicLayout({ name: "Focus + Stack", root: focusAndStack() });
    const halves = createUniformLayout({ name: "Halves", rows: 1, columns: 2 });

    let state = createWorkspaceState({
      layouts: [base, focus, halves],
      displayAssignments: { "DP-1": base.id },
      defaultLayoutID: base.id,
    });

    state = assignLayout(state, focus.id, "DP-1", "WS-1")!;
    state = assignLayout(state, halves.id, "DP-1", "WS-2")!;
    expect(hasWorkspaceAssignment(state, "DP-1", "WS-1")).toBe(true);
    expect(resolveLayoutForWorkspace(state, "DP-1", "WS-1").id).toBe(focus.id);
    expect(resolveLayoutForWorkspace(state, "DP-1", "WS-3").id).toBe(base.id);

    // Empty known set guards against wiping
    expect(unusedWorkspaceAssignmentCount(state, new Set())).toBe(0);
    expect(pruneWorkspaceAssignments(state, new Set()).removed).toBe(0);

    // Prune deleted WS-2
    expect(unusedWorkspaceAssignmentCount(state, new Set(["WS-1"]))).toBe(1);
    const pruned = pruneWorkspaceAssignments(state, new Set(["WS-1"]));
    expect(pruned.removed).toBe(1);
    state = pruned.state;

    // Clear override falls back to display default
    state = clearWorkspaceAssignment(state, "DP-1", "WS-1");
    expect(resolveLayoutForWorkspace(state, "DP-1", "WS-1").id).toBe(base.id);

    // Deleting layouts refuses to delete last remaining
    state = deleteLayout(state, focus.id)!;
    state = deleteLayout(state, halves.id)!;
    expect(deleteLayout(state, base.id)).toBeNull();

    // Migrate v1 JSON
    const v1 = JSON.stringify({
      schemaVersion: 1,
      layouts: [base],
      displayAssignments: { "DP-1": base.id },
      defaultLayoutID: base.id,
      settings: {
        dragTrigger: "option",
        excludedBundleIdentifiers: ["com.example.game"],
      },
    });
    const migrated = parseWorkspaceStateJson(v1);
    expect(migrated.schemaVersion).toBe(CURRENT_WORKSPACE_SCHEMA_VERSION);
    expect(migrated.settings.dragTrigger).toBe("alt");
    expect(migrated.settings.excludedAppIdentifiers).toEqual(["com.example.game"]);

    const bento = createMosaicLayout({ name: "Bento", root: ultrawideBento() });
    expect(importLayoutsJson(exportLayoutsJson([bento]))).toEqual([bento]);
  });

  it("supports ShortcutBinding formatting, WindowFrameHistory, and SemanticVersion", () => {
    const defaults = defaultLinuxShortcuts();
    const requiredDefaults = [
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
      "centerWindow",
      "quickSnapOverlay",
      "snapFullGrid",
      "undoLastSnap",
      "toggleGridEditor",
      "cycleNextLayout",
      "cyclePreviousLayout",
      "toggleLockGridLayout",
    ] as const;
    for (const action of requiredDefaults) {
      expect(defaults[action]).toBeDefined();
    }
    expect(toGtkAccelerator(defaults.moveLeft!)).toBe("<Control><Super>Left");
    expect(toKdeShortcut(defaults.moveLeft!)).toBe("Ctrl+Meta+Left");
    expect(formatShortcutDisplay(defaults.moveLeft!)).toBe("Ctrl+Super+←");
    expect(parseGtkAccelerator("<Alt><Super>Page_Down")).toEqual(
      defaults.moveToNextDisplay,
    );
    expect(toKdeShortcut(defaults.moveToNextDisplay!)).toBe("Alt+Meta+PgDown");

    const legacy = decodeAppSettings({
      dragTrigger: "command",
      sweepModifier: "option",
      dividerSpanThreshold: 20,
      enableDividerAutoSpan: false,
      excludedBundleIdentifiers: ["firefox"],
    });
    expect(legacy.dragTrigger).toBe("super");
    expect(legacy.sweepModifier).toBe("alt");
    expect(legacy.excludedAppIdentifiers).toEqual(["firefox"]);

    // WindowFrameHistory
    const history = new WindowFrameHistory<string>(3, 2);
    const f1 = { x: 100, y: 100, width: 800, height: 600 };
    const f2 = { x: 0, y: 38, width: 400, height: 500 };
    const f3 = { x: 400, y: 38, width: 400, height: 500 };
    const f4 = { x: 800, y: 38, width: 400, height: 500 };
    history.record(f1, "w1");
    history.record({ x: 100.4, y: 99.6, width: 800, height: 600 }, "w1"); // dup
    history.record(f2, "w1");
    history.record(f3, "w1");
    history.record(f4, "w1");
    expect(history.popLast("w1")).toEqual(f4);
    expect(history.popLast("w1")).toEqual(f3);
    expect(history.popLast("w1")).toEqual(f2);
    expect(history.popLast("w1")).toBeNull();

    // SemanticVersion
    const v1 = parseSemanticVersion("0.1.0")!;
    const v2 = parseSemanticVersion("v0.2")!;
    const v3 = parseSemanticVersion("v1.0.0-rc.1")!;
    expect(compareSemanticVersions(v1, v2)).toBe(-1);
    expect(compareSemanticVersions(v2, v3)).toBe(-1);
    expect(parseSemanticVersion("")).toBeNull();
    expect(parseSemanticVersion("1.2.3.4")).toBeNull();
  });

  it("tracks isDefault for starter vs custom layouts and migrates legacy JSON", () => {
    const starters = starterPresets();
    expect(starters.every((l) => l.isDefault)).toBe(true);
    expect(getDefaultLayouts(starters)).toHaveLength(starters.length);
    expect(getCustomLayouts(starters)).toHaveLength(0);

    const customRegular = createUniformLayout({ name: "My 3x3", rows: 3, columns: 3 });
    const customMosaic = createMosaicLayout({ name: "Focus + Stack", root: focusAndStack() });
    expect(customRegular.isDefault).toBe(false);
    expect(customMosaic.isDefault).toBe(false);

    // Explicit isDefault: false is preserved even when name matches a starter preset
    const reimportedCustom = importLayoutsJson(exportLayoutsJson([customMosaic]));
    expect(reimportedCustom[0]!.isDefault).toBe(false);

    // Legacy JSON without isDefault infers built-in starter presets by name
    const legacyJson = JSON.stringify([
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        name: "Focus + Stack",
        columnDividers: [],
        rowDividers: [],
      },
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        name: "Ultrawide Work",
        columnDividers: [0.25, 0.75],
        rowDividers: [],
      },
    ]);
    const migrated = importLayoutsJson(legacyJson);
    expect(migrated[0]!.isDefault).toBe(true);
    expect(migrated[1]!.isDefault).toBe(false);
  });

  it("resets layouts and settings independently while preserving the other", () => {
    let state = initialDefaultWorkspaceState();
    state = {
      ...state,
      settings: {
        ...state.settings,
        dragTrigger: "alt",
        sweepModifier: "control",
        lockGridLayout: true,
        excludedAppIdentifiers: ["firefox"],
      },
    };
    const custom = createUniformLayout({ name: "Custom Studio", rows: 3, columns: 3 });
    state = upsertLayout(state, custom);
    state = assignLayout(state, custom.id, "DP-1")!;
    state = assignLayout(state, custom.id, "DP-1", "WS-1")!;

    // Reset layouts -> preserves settings
    const afterGridReset = resetLayoutsToDefaults(state);
    expect(afterGridReset.layouts).toHaveLength(starterPresets().length);
    expect(afterGridReset.layouts.every((l) => l.isDefault)).toBe(true);
    expect(afterGridReset.layouts.some((l) => l.id === custom.id)).toBe(false);
    expect(Object.keys(afterGridReset.displayAssignments)).toHaveLength(0);
    expect(Object.keys(afterGridReset.workspaceAssignments)).toHaveLength(0);
    expect(afterGridReset.settings.dragTrigger).toBe("alt");
    expect(afterGridReset.settings.sweepModifier).toBe("control");
    expect(afterGridReset.settings.lockGridLayout).toBe(true);
    expect(afterGridReset.settings.excludedAppIdentifiers).toEqual(["firefox"]);

    // Reset settings -> preserves custom layouts and assignments
    const afterOptionsReset = resetSettingsToDefaults(state);
    expect(afterOptionsReset.layouts.some((l) => l.id === custom.id)).toBe(true);
    expect(afterOptionsReset.displayAssignments["DP-1"]).toBe(custom.id);
    expect(afterOptionsReset.workspaceAssignments["DP-1::WS-1"]).toBe(custom.id);
    expect(afterOptionsReset.settings.dragTrigger).toBe("shift");
    expect(afterOptionsReset.settings.sweepModifier).toBe("automatic");
    expect(afterOptionsReset.settings.lockGridLayout).toBe(false);
    expect(afterOptionsReset.settings.excludedAppIdentifiers).toEqual([]);
  });

  it("detects duplicate and external system shortcut conflicts", () => {
    const defaults = defaultLinuxShortcuts();
    const withDuplicate = {
      ...defaults,
      moveRight: defaults.moveLeft,
    };
    const external = [
      {
        label: "GNOME Window Manager (maximize)",
        binding: defaults.snapFullGrid,
      },
    ];
    const conflicts = findShortcutConflicts(withDuplicate, external);
    expect(conflicts.has("moveLeft")).toBe(true);
    expect(conflicts.has("moveRight")).toBe(true);
    expect(conflicts.has("snapFullGrid")).toBe(true);
    expect(conflicts.has("moveUp")).toBe(false);
  });
});

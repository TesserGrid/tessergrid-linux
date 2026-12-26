import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  MAX_STATE_FILE_BYTES,
  PresetStoreError,
  STARTER_PRESET_NAMES,
  assignLayout,
  createWorkspaceState,
  defaultTwoByFourLayout,
  exportLayoutsJson,
  extractSpaceIDFromWorkspaceKey,
  importLayoutsJson,
  initialDefaultWorkspaceState,
  parseWorkspaceStateJson,
  pruneWorkspaceAssignments,
  resetLayoutsToDefaults,
  resetSettingsToDefaults,
  serializeWorkspaceStateJson,
  starterPresets,
  unusedWorkspaceAssignmentCount,
  workspaceAssignmentKey,
} from "../src/index.js";
import { NodePresetStore, defaultLinuxStateFilePath } from "../src/persistence/nodePresetStore.js";

describe("Pass 2: Persistence, PresetStore & macOS/Windows Cross-Platform Interop", () => {
  it("imports verbatim macOS WorkspaceState v2 & LayoutsExportBundle v1 JSON", () => {
    const macosStateJson = JSON.stringify({
      schemaVersion: 2,
      layouts: [
        {
          id: "A1111111-1111-4111-8111-111111111111",
          name: "2 × 4 Default",
          columnDividers: [0.25, 0.5, 0.75],
          rowDividers: [0.5],
          outerMargin: 8,
          cellGap: 8,
          minTrackFraction: 0.08,
          isDefault: true,
        },
        {
          id: "B2222222-2222-4222-8222-222222222222",
          name: "Studio Bento",
          columnDividers: [],
          rowDividers: [],
          outerMargin: 12,
          cellGap: 10,
          minTrackFraction: 0.12,
          isDefault: false,
          mosaicRoot: {
            split: {
              id: "C3333333-3333-4333-8333-333333333333",
              axis: "column",
              ratio: 0.25,
              first: { leaf: { id: "D4444444-4444-4444-8444-444444444444" } },
              second: {
                split: {
                  id: "E5555555-5555-4555-8555-555555555555",
                  axis: "column",
                  ratio: 0.6666666667,
                  first: { leaf: { id: "F6666666-6666-4666-8666-666666666666" } },
                  second: { leaf: { id: "07777777-7777-4777-8777-777777777777" } },
                },
              },
            },
          },
        },
      ],
      displayAssignments: {
        "display-1": "B2222222-2222-4222-8222-222222222222",
        "dangling-display": "99999999-9999-4999-8999-999999999999",
      },
      workspaceAssignments: {
        "display-1::space-2": "A1111111-1111-4111-8111-111111111111",
        "display-1::dangling": "99999999-9999-4999-8999-999999999999",
      },
      defaultLayoutID: "A1111111-1111-4111-8111-111111111111",
      settings: {
        enableDragToSnap: true,
        dragTrigger: "command",
        sweepModifier: "option",
        dividerSpanThreshold: 28,
        enableDividerAutoSpan: true,
        enableLinkedWindowResizing: true,
        lockGridLayout: false,
        launchAtLogin: true,
        excludedBundleIdentifiers: ["com.apple.systempreferences", "  com.valvesoftware.steam  "],
        shortcuts: {
          moveLeft: { key: "Left", modifiers: { command: true, option: true, control: false, shift: false } },
          snapFullGrid: "<Super><Alt>Return",
        },
      },
    });

    const parsed = parseWorkspaceStateJson(macosStateJson);
    expect(parsed.schemaVersion).toBe(CURRENT_WORKSPACE_SCHEMA_VERSION);
    expect(parsed.layouts).toHaveLength(2);
    expect(parsed.layouts[0]!.isDefault).toBe(true);
    expect(parsed.layouts[1]!.isDefault).toBe(false);
    expect(parsed.displayAssignments).toEqual({ "display-1": "B2222222-2222-4222-8222-222222222222" });
    expect(parsed.workspaceAssignments).toEqual({ "display-1::space-2": "A1111111-1111-4111-8111-111111111111" });
    expect(parsed.settings.dragTrigger).toBe("super");
    expect(parsed.settings.sweepModifier).toBe("alt");
    expect(parsed.settings.launchAtLogin).toBe(true);
    expect(parsed.settings.excludedAppIdentifiers).toEqual([
      "com.apple.systempreferences",
      "com.valvesoftware.steam",
    ]);
    expect(parsed.settings.shortcuts.moveLeft?.modifiers).toEqual({
      control: false,
      alt: true,
      shift: false,
      super: true,
    });
    expect(parsed.settings.shortcuts.snapFullGrid?.key).toBe("Return");

    // Round-trip through serialize -> parse and importLayoutsJson (accepts full WorkspaceState too!)
    const roundTripped = parseWorkspaceStateJson(serializeWorkspaceStateJson(parsed));
    expect(roundTripped).toEqual(parsed);
    expect(importLayoutsJson(macosStateJson)).toEqual(parsed.layouts);
  });

  it("imports verbatim Windows LayoutsExportBundle v1 & WorkspaceState v2 JSON", () => {
    const windowsBundle = JSON.stringify({
      formatVersion: 1,
      exportedAt: "2026-12-25T18:30:00Z",
      layouts: [
        {
          id: "10000000-0000-4000-8000-000000000001",
          name: "Ultrawide 3-Col",
          columnDividers: [0.25, 0.75],
          rowDividers: [],
          outerMargin: 6,
          cellGap: 6,
          minTrackFraction: 0.08,
          isDefault: false,
        },
        {
          id: "10000000-0000-4000-8000-000000000002",
          name: "Dashboard 1 + 3",
          columnDividers: [],
          rowDividers: [],
          outerMargin: 8,
          cellGap: 8,
          minTrackFraction: 0.12,
          mosaicRoot: {
            split: {
              id: "10000000-0000-4000-8000-000000000010",
              axis: "row",
              ratio: 0.62,
              first: { leaf: { id: "10000000-0000-4000-8000-000000000011" } },
              second: {
                split: {
                  id: "10000000-0000-4000-8000-000000000012",
                  axis: "column",
                  ratio: 0.5,
                  first: { leaf: { id: "10000000-0000-4000-8000-000000000013" } },
                  second: { leaf: { id: "10000000-0000-4000-8000-000000000014" } },
                },
              },
            },
          },
        },
      ],
    });

    const imported = importLayoutsJson(windowsBundle);
    expect(imported).toHaveLength(2);
    expect(imported[0]!.isDefault).toBe(false);
    // Omitted isDefault inferred true for starter preset name "Dashboard 1 + 3"
    expect(imported[1]!.isDefault).toBe(true);

    const reexported = exportLayoutsJson(imported, new Date("2026-12-25T18:30:00.123Z"));
    expect(reexported).toContain('"exportedAt": "2026-12-25T18:30:00Z"');
    expect(importLayoutsJson(reexported)).toEqual(imported);
  });

  it("rejects >2MB ASCII & multi-byte UTF-8 payloads, empty imports, and invalid formats with typed PresetStoreError codes", () => {
    const expectErrorCode = (fn: () => unknown, code: PresetStoreError["code"]) => {
      try {
        fn();
        expect.unreachable(`Expected PresetStoreError(${code})`);
      } catch (err) {
        expect(err).toBeInstanceOf(PresetStoreError);
        expect((err as PresetStoreError).code).toBe(code);
      }
    };

    // ASCII > 2MB
    const bigAscii = `{"layouts":[],"pad":"${"a".repeat(MAX_STATE_FILE_BYTES + 100)}"}`;
    expectErrorCode(() => parseWorkspaceStateJson(bigAscii), "fileTooLarge");
    expectErrorCode(() => importLayoutsJson(bigAscii), "fileTooLarge");

    // 3-byte UTF-8 CJK characters where .length * 2 < 2MB but UTF-8 byte count > 2MB
    const cjkCount = Math.ceil(MAX_STATE_FILE_BYTES / 3) + 1000; // ~700k chars -> 1.4M*2 < 2MB, 2.1MB UTF-8!
    const bigCjk = `{"layouts":[],"pad":"${"中".repeat(cjkCount)}"}`;
    expect(bigCjk.length * 2).toBeLessThan(MAX_STATE_FILE_BYTES);
    expect(Buffer.byteLength(bigCjk, "utf8")).toBeGreaterThan(MAX_STATE_FILE_BYTES);
    expectErrorCode(() => parseWorkspaceStateJson(bigCjk), "fileTooLarge");
    expectErrorCode(() => importLayoutsJson(bigCjk), "fileTooLarge");

    // Empty import rejection
    expectErrorCode(() => importLayoutsJson("[]"), "emptyImport");
    expectErrorCode(() => importLayoutsJson('{"formatVersion":1,"layouts":[]}'), "emptyImport");

    // Invalid format rejection
    expectErrorCode(() => parseWorkspaceStateJson("{bad"), "invalidFormat");
    expectErrorCode(() => parseWorkspaceStateJson("[]"), "invalidFormat");
    expectErrorCode(() => parseWorkspaceStateJson("{}"), "invalidFormat");
    expectErrorCode(() => parseWorkspaceStateJson('{"layouts":[{"id":123}]}'), "invalidFormat");
    expectErrorCode(() => importLayoutsJson("{bad"), "invalidFormat");
    expectErrorCode(() => importLayoutsJson('{"foo":"bar"}'), "invalidFormat");
    expectErrorCode(() => importLayoutsJson('{"layouts":[{"name":"no-id"}]}'), "invalidFormat");
  });

  it("handles NodePresetStore >2MB file rejection, corrupt backups (with/without ext & missing), and XDG path resolution", () => {
    expect(defaultLinuxStateFilePath({ XDG_CONFIG_HOME: "/custom/xdg" }, "/home/tester")).toBe(
      path.join("/custom/xdg", "tessergrid", "state.json"),
    );
    expect(defaultLinuxStateFilePath({ XDG_CONFIG_HOME: "   " }, "/home/tester")).toBe(
      path.join("/home/tester", ".config", "tessergrid", "state.json"),
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tessergrid-pass2-"));
    try {
      // Missing file backup returns null
      const missingStore = new NodePresetStore(path.join(tmpDir, "missing.json"));
      expect(missingStore.backupCorruptFile(100)).toBeNull();

      // Extensionless file backup
      const extlessPath = path.join(tmpDir, "statefile");
      fs.writeFileSync(extlessPath, "broken", "utf8");
      const extlessStore = new NodePresetStore(extlessPath);
      const extlessBackup = extlessStore.backupCorruptFile(777);
      expect(path.basename(extlessBackup!)).toBe("statefile.corrupt-777");

      // >2MB on disk rejected by NodePresetStore.load() stat check
      const hugePath = path.join(tmpDir, "huge.json");
      fs.writeFileSync(hugePath, "x".repeat(MAX_STATE_FILE_BYTES + 1), "utf8");
      const hugeStore = new NodePresetStore(hugePath);
      try {
        hugeStore.load();
        expect.unreachable("Expected fileTooLarge");
      } catch (err) {
        expect(err).toBeInstanceOf(PresetStoreError);
        expect((err as PresetStoreError).code).toBe("fileTooLarge");
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("migrates all starter preset names without isDefault, handles workspace keys, stale counting/pruning, and resets", () => {
    // Every built-in starter preset name migrates to isDefault = true when omitted
    const legacyStarters = Array.from(STARTER_PRESET_NAMES).map((name, idx) => ({
      id: `20000000-0000-4000-8000-00000000000${idx}`,
      name,
      columnDividers: [0.5],
      rowDividers: [],
    }));
    const migrated = importLayoutsJson(JSON.stringify(legacyStarters));
    expect(migrated.every((l) => l.isDefault)).toBe(true);

    // Workspace key helpers including "::" in display ID
    const key = workspaceAssignmentKey("PCI::DP-1", "WS-42");
    expect(key).toBe("PCI::DP-1::WS-42");
    expect(extractSpaceIDFromWorkspaceKey(key)).toBe("WS-42");
    expect(extractSpaceIDFromWorkspaceKey("no-separator")).toBeNull();
    expect(extractSpaceIDFromWorkspaceKey("DP-1::")).toBeNull();

    // Multi-display stale override counting & pruning
    let state = initialDefaultWorkspaceState();
    const layoutA = state.layouts[0]!;
    const layoutB = state.layouts[1]!;
    state = assignLayout(state, layoutB.id, "DP-1", "WS-1")!;
    state = assignLayout(state, layoutB.id, "DP-1", "WS-stale-1")!;
    state = assignLayout(state, layoutA.id, "HDMI-1", "WS-stale-2")!;
    expect(assignLayout(state, "non-existent", "DP-1")).toBeNull();

    expect(unusedWorkspaceAssignmentCount(state, new Set(["WS-1"]))).toBe(2);
    const noOpPrune = pruneWorkspaceAssignments(state, new Set(["WS-1", "WS-stale-1", "WS-stale-2"]));
    expect(noOpPrune.removed).toBe(0);
    expect(noOpPrune.state).toBe(state);

    const pruned = pruneWorkspaceAssignments(state, new Set(["WS-1"]));
    expect(pruned.removed).toBe(2);
    expect(Object.keys(pruned.state.workspaceAssignments)).toEqual(["DP-1::WS-1"]);

    // createWorkspaceState falls back to starterPresets when layouts is empty and sanitizes defaultLayoutID
    const fallback = createWorkspaceState({
      schemaVersion: 1,
      layouts: [],
      defaultLayoutID: "invalid-id",
    });
    expect(fallback.schemaVersion).toBe(CURRENT_WORKSPACE_SCHEMA_VERSION);
    expect(fallback.layouts).toHaveLength(starterPresets().length);
    expect(fallback.defaultLayoutID).toBe(fallback.layouts[0]!.id);

    // resetSettingsToDefaults vs resetLayoutsToDefaults preserve complementary fields
    const customOnly = createWorkspaceState({
      layouts: [defaultTwoByFourLayout()],
      settings: { ...state.settings, dragTrigger: "control", lockGridLayout: true },
    });
    expect(resetSettingsToDefaults(customOnly).settings.dragTrigger).toBe("shift");
    expect(resetSettingsToDefaults(customOnly).layouts).toEqual(customOnly.layouts);
    expect(resetLayoutsToDefaults(customOnly).settings.dragTrigger).toBe("control");
    expect(resetLayoutsToDefaults(customOnly).layouts).toHaveLength(starterPresets().length);
  });
});

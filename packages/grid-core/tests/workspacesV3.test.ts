import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  type CompositorAdapter,
  type DisplayInfo,
  TesserGridController,
  type WorkspaceInfo,
  createLogicalWorkspace,
  createMosaicLayout,
  createShortcutModifiers,
  createWorkspaceState,
  customNameForSpace,
  defaultLinuxShortcuts,
  defaultTwoByFourLayout,
  deleteLayout,
  deleteLogicalWorkspace,
  findAllShortcutConflicts,
  focusAndStack,
  initialDefaultWorkspaceState,
  logicalWorkspaceDisplayName,
  parseWorkspaceStateJson,
  pruneWorkspaceAssignments,
  resetSettingsToDefaults,
  serializeWorkspaceStateJson,
  setCustomSpaceName,
  setSpaceShortcut,
  shortcutForSpace,
  upsertLogicalWorkspace,
} from "../src/index.js";
import { NodePresetStore } from "../src/persistence/nodePresetStore.js";

describe("Schema v3: Hybrid App Workspaces, Custom Desktop Names & Multi-Monitor Indicators", () => {
  it("persists Schema v3 spaceNames, spaceShortcuts, logicalWorkspaces, and safely handles deletion & pruning", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tessergrid-v3-"));
    try {
      const store = new NodePresetStore(path.join(tmpDir, "state.json"));
      const base = defaultTwoByFourLayout();
      const focus = createMosaicLayout({ name: "Focus + Stack", root: focusAndStack() });
      const altW = { key: "w", modifiers: createShortcutModifiers({ alt: true }) };
      const alt1 = { key: "1", modifiers: createShortcutModifiers({ alt: true }) };

      let state = createWorkspaceState({
        layouts: [base, focus],
        defaultLayoutID: base.id,
      });

      state = setCustomSpaceName(state, "SPACE-1", "  Work Desk  ");
      state = setCustomSpaceName(state, "SPACE-EMPTY", "   ");
      state = setSpaceShortcut(state, "SPACE-1", alt1);
      state = setSpaceShortcut(state, "SPACE-STALE", alt1);

      expect(customNameForSpace(state, "SPACE-1")).toBe("Work Desk");
      expect(customNameForSpace(state, "SPACE-EMPTY")).toBeNull();
      expect(shortcutForSpace(state, "SPACE-1")).toEqual(alt1);

      const work = createLogicalWorkspace({
        name: "Work",
        symbolName: "briefcase.fill",
        layoutID: focus.id,
        assignedAppIdentifiers: ["code", "  org.gnome.Terminal  ", "code", ""],
        hideOtherApps: true,
        shortcut: altW,
      });
      state = upsertLogicalWorkspace(state, work);
      state = {
        ...state,
        activeLogicalWorkspaceID: work.id,
        settings: { ...state.settings, showWorkspaceNameInMenuBar: true },
      };

      store.save(state);
      let reloaded = store.load();
      expect(reloaded.schemaVersion).toBe(CURRENT_WORKSPACE_SCHEMA_VERSION);
      expect(customNameForSpace(reloaded, "SPACE-1")).toBe("Work Desk");
      expect(shortcutForSpace(reloaded, "SPACE-1")).toEqual(alt1);
      expect(reloaded.logicalWorkspaces).toHaveLength(1);
      expect(reloaded.logicalWorkspaces[0]!.assignedAppIdentifiers).toEqual([
        "code",
        "org.gnome.Terminal",
      ]);
      expect(reloaded.logicalWorkspaces[0]!.shortcut).toEqual(altW);
      expect(reloaded.activeLogicalWorkspaceID).toBe(work.id);
      expect(reloaded.settings.showWorkspaceNameInMenuBar).toBe(true);

      // Pruning removes stale spaceShortcuts and stale spaceNames and counts them
      const pruned = pruneWorkspaceAssignments(reloaded, new Set(["SPACE-1"]));
      expect(pruned.removed).toBe(1);
      reloaded = pruned.state;
      expect(shortcutForSpace(reloaded, "SPACE-1")).toEqual(alt1);
      expect(shortcutForSpace(reloaded, "SPACE-STALE")).toBeNull();

      // Deleting a layout clears layoutID on referencing logical workspaces without deleting them
      const afterDeleteLayout = deleteLayout(reloaded, focus.id);
      expect(afterDeleteLayout).not.toBeNull();
      reloaded = afterDeleteLayout!;
      expect(reloaded.logicalWorkspaces).toHaveLength(1);
      expect(reloaded.logicalWorkspaces[0]!.layoutID).toBeNull();

      // Deleting the active logical workspace clears activeLogicalWorkspaceID
      const afterDeleteWS = deleteLogicalWorkspace(reloaded, work.id);
      expect(afterDeleteWS).not.toBeNull();
      reloaded = afterDeleteWS!;
      expect(reloaded.logicalWorkspaces).toHaveLength(0);
      expect(reloaded.activeLogicalWorkspaceID).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("imports verbatim macOS v0.2.0 Schema v3 JSON with assignedBundleIdentifiers and option/command modifiers", () => {
    const macosV3Json = JSON.stringify({
      schemaVersion: 3,
      layouts: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          name: "2 × 4 Default",
          columnDividers: [0.25, 0.5, 0.75],
          rowDividers: [0.5],
          outerMargin: 8,
          cellGap: 8,
          minTrackFraction: 0.08,
          isDefault: true,
        },
      ],
      displayAssignments: {},
      workspaceAssignments: {},
      spaceNames: { "SPACE-A": "Engineering", "SPACE-B": "   " },
      spaceShortcuts: {
        "SPACE-A": { key: "1", modifiers: { option: true } },
      },
      logicalWorkspaces: [
        {
          id: "WS-MAC-1",
          name: "  ",
          symbolName: "terminal.fill",
          layoutID: "11111111-1111-4111-8111-111111111111",
          assignedBundleIdentifiers: ["com.apple.Terminal", "com.microsoft.VSCode"],
          hideOtherApps: true,
          shortcut: { key: "w", modifiers: { command: true, option: true } },
        },
      ],
      activeLogicalWorkspaceID: "WS-MAC-1",
      defaultLayoutID: "11111111-1111-4111-8111-111111111111",
      settings: {
        showWorkspaceNameInMenuBar: true,
      },
    });

    const parsed = parseWorkspaceStateJson(macosV3Json);
    expect(parsed.schemaVersion).toBe(3);
    expect(parsed.settings.showWorkspaceNameInMenuBar).toBe(true);
    expect(parsed.spaceNames).toEqual({ "SPACE-A": "Engineering" });
    expect(parsed.spaceShortcuts["SPACE-A"]?.modifiers.alt).toBe(true);
    expect(parsed.logicalWorkspaces).toHaveLength(1);
    expect(logicalWorkspaceDisplayName(parsed.logicalWorkspaces[0]!)).toBe("Workspace");
    expect(parsed.logicalWorkspaces[0]!.assignedAppIdentifiers).toEqual([
      "com.apple.Terminal",
      "com.microsoft.VSCode",
    ]);
    expect(parsed.logicalWorkspaces[0]!.shortcut?.modifiers).toEqual({
      control: false,
      alt: true,
      shift: false,
      super: true,
    });
    expect(parsed.activeLogicalWorkspaceID).toBe("WS-MAC-1");

    // Round-trip
    expect(parseWorkspaceStateJson(serializeWorkspaceStateJson(parsed))).toEqual(parsed);
  });

  it("drives hybrid App Workspaces, Desktop switching, shortcut deduplication, and multi-monitor Menu Bar labels", () => {
    const displays: DisplayInfo[] = [
      {
        id: "DP-RIGHT",
        name: "Right Monitor",
        isPrimary: false,
        frame: { x: 1920, y: 0, width: 1920, height: 1080 },
        workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
      },
      {
        id: "DP-LEFT",
        name: "Left Monitor",
        isPrimary: true,
        frame: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      },
    ];
    let activeSpaces: Record<string, WorkspaceInfo> = {
      "DP-LEFT": { id: "workspace-0", index: 0, name: "Workspace 1", isCurrent: true },
      "DP-RIGHT": { id: "workspace-1", index: 1, name: "Workspace 2", isCurrent: true },
    };
    const allWorkspaces: WorkspaceInfo[] = [
      { id: "workspace-0", index: 0, name: "Workspace 1", isCurrent: true },
      { id: "workspace-1", index: 1, name: "Workspace 2", isCurrent: false },
    ];
    const switchedTo: string[] = [];
    const visibilityCalls: Array<{
      assigned: string[];
      hideOthers: boolean;
      excluded: string[];
    }> = [];
    const toasts: Array<{ title: string; subtitle: string }> = [];

    const adapter: CompositorAdapter = {
      getDisplays: () => displays,
      getActiveWorkspace: (displayID) =>
        (displayID ? activeSpaces[displayID] : activeSpaces["DP-LEFT"]) ?? null,
      getWorkspaces: () => allWorkspaces,
      getFocusedWindow: () => null,
      getWindowFrame: () => null,
      setWindowFrame: () => true,
      persistState: () => {},
      switchToWorkspace: (spaceID) => {
        switchedTo.push(spaceID);
        const found = allWorkspaces.find((w) => w.id === spaceID);
        if (!found) return false;
        activeSpaces = { ...activeSpaces, "DP-LEFT": { ...found, isCurrent: true } };
        return true;
      },
      applyWorkspaceAppVisibility: (assigned, hideOthers, excluded) => {
        visibilityCalls.push({
          assigned: Array.from(assigned),
          hideOthers,
          excluded: Array.from(excluded),
        });
      },
      flashToast: (_display, title, subtitle) => {
        toasts.push({ title, subtitle });
      },
    };

    const controller = new TesserGridController(initialDefaultWorkspaceState(), adapter);

    // Multi-monitor menu bar label orders displays left-to-right (DP-LEFT before DP-RIGHT)
    expect(controller.menuBarWorkspaceLabel()).toBe("Workspace 1 · Workspace 2");

    // Custom Desktop names replace generic defaults
    controller.setCustomSpaceName("workspace-0", "Work");
    controller.setCustomSpaceName("workspace-1", "Docs");
    expect(controller.activeWorkspaceDisplayName("DP-LEFT")).toBe("Work");
    expect(controller.menuBarWorkspaceLabel()).toBe("Work · Docs");

    // Creating App Workspaces deduplicates colliding shortcuts
    const altW = { key: "w", modifiers: createShortcutModifiers({ alt: true }) };
    const focusLayout = controller.state.layouts[1]!;
    const work = controller.createLogicalWorkspace({
      name: "Deep Work",
      layoutID: focusLayout.id,
      assignedAppIdentifiers: ["code", "alacritty"],
      hideOtherApps: true,
      shortcut: altW,
    });
    const comms = controller.createLogicalWorkspace({
      name: "Comms",
      shortcut: altW, // steals altW from Deep Work
    });
    expect(controller.logicalWorkspaces.find((w) => w.id === work.id)?.shortcut).toBeNull();
    expect(controller.logicalWorkspaces.find((w) => w.id === comms.id)?.shortcut).toEqual(altW);

    // Activating App Workspace applies layout, updates label, calls app visibility, and flashes toast
    expect(controller.activateLogicalWorkspace(work.id, true)).toBe(true);
    expect(controller.activeLogicalWorkspace?.id).toBe(work.id);
    expect(controller.activeLayoutForDisplay("DP-LEFT").id).toBe(focusLayout.id);
    expect(controller.menuBarWorkspaceLabel()).toBe("Deep Work");
    expect(visibilityCalls).toHaveLength(1);
    expect(visibilityCalls[0]!.assigned).toEqual(["alacritty", "code"]);
    expect(visibilityCalls[0]!.hideOthers).toBe(true);
    expect(toasts[toasts.length - 1]?.title).toBe("Deep Work");
    expect(toasts[toasts.length - 1]?.subtitle).toContain("2 apps");

    // Failed switch to nonexistent desktop preserves active App Workspace
    expect(controller.switchToDesktopWorkspace("workspace-missing", false)).toBe(false);
    expect(controller.activeLogicalWorkspace?.id).toBe(work.id);

    // Switching to native Desktop clears active App Workspace and invokes compositor switch
    expect(controller.switchToDesktopWorkspace("workspace-1", true)).toBe(true);
    expect(controller.activeLogicalWorkspace).toBeNull();
    expect(switchedTo).toEqual(["workspace-missing", "workspace-1"]);
    // Both monitors now show workspace-1 -> deduplicated to single "Docs"
    expect(controller.menuBarWorkspaceLabel()).toBe("Docs");

    // Assigning Desktop shortcut deduplicates against App Workspaces
    controller.setSpaceShortcut("workspace-0", altW);
    expect(shortcutForSpace(controller.state, "workspace-0")).toEqual(altW);
    expect(controller.logicalWorkspaces.find((w) => w.id === comms.id)?.shortcut).toBeNull();

    // Resetting settings to defaults strips colliding workspace/desktop shortcuts
    const defaultEditorBinding = defaultLinuxShortcuts().toggleGridEditor;
    controller.setSpaceShortcut("workspace-1", defaultEditorBinding);
    const reset = resetSettingsToDefaults(controller.state);
    expect(shortcutForSpace(reset, "workspace-1")).toBeNull();

    // findAllShortcutConflicts detects cross-category collisions
    const conflicts = findAllShortcutConflicts([
      { id: "action:moveLeft", label: "Move Window Left", binding: altW },
      { id: "workspace:ws1", label: 'Workspace "Work"', binding: altW },
      { id: "desktop:workspace-0", label: 'Desktop "Work"', binding: altW },
    ]);
    expect(conflicts.size).toBe(3);
    expect(conflicts.get("workspace:ws1")?.length).toBe(2);
  });
});

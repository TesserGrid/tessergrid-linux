#!/usr/bin/env node
import fs from "node:fs";
import {
  type GridDirection,
  TesserGridController,
  disambiguatedDisplayName,
  dragTriggerDisplayName,
  exportLayoutsJson,
  getCustomLayouts,
  getDefaultLayouts,
  getLayoutSummaryLabel,
  importLayoutsJson,
  pruneWorkspaceAssignments,
  regularTarget,
  singleCellSpan,
  sweepModifierDisplayName,
  upsertLayout,
} from "@tessergrid/grid-core";
import { NodePresetStore } from "@tessergrid/grid-core/node";
import { X11CompositorAdapter } from "./x11Adapter.js";

function isDirection(raw: string | undefined): raw is GridDirection {
  return raw === "left" || raw === "right" || raw === "up" || raw === "down";
}

export function runCli(argv: string[]): number {
  const [command, arg1, arg2, arg3] = argv;
  const store = new NodePresetStore();
  const state = store.load();
  const adapter = new X11CompositorAdapter(store);
  const controller = new TesserGridController(state, adapter);

  switch (command) {
    case "move":
      if (!isDirection(arg1)) return printUsage();
      controller.moveFrontWindow(arg1);
      return 0;

    case "expand":
      if (!isDirection(arg1)) return printUsage();
      controller.expandFrontWindow(arg1);
      return 0;

    case "shrink":
      if (!isDirection(arg1)) return printUsage();
      controller.shrinkFrontWindow(arg1);
      return 0;

    case "next-display":
      controller.moveFrontWindowToAdjacentDisplay(1);
      return 0;

    case "prev-display":
      controller.moveFrontWindowToAdjacentDisplay(-1);
      return 0;

    case "full":
      controller.snapFrontWindowFullGrid();
      return 0;

    case "undo":
      controller.undoLastSnap();
      return 0;

    case "cycle-layout":
      controller.cycleNextLayout();
      return 0;

    case "toggle-lock": {
      const locked = controller.toggleLockGridLayout();
      console.log(locked ? "Grid Layout Locked" : "Grid Layout Unlocked");
      return 0;
    }

    case "list-layouts": {
      const defaults = getDefaultLayouts(controller.state.layouts);
      const customs = getCustomLayouts(controller.state.layouts);
      console.log("Default Grids:");
      for (const layout of defaults) {
        console.log(
          `  - ${layout.name} (${getLayoutSummaryLabel(layout)}, Gap ${Math.round(layout.cellGap)}px, Margin ${Math.round(layout.outerMargin)}px) [${layout.id}]`,
        );
      }
      console.log("Custom Grids:");
      if (customs.length === 0) {
        console.log("  (none)");
      } else {
        for (const layout of customs) {
          console.log(
            `  - ${layout.name} (${getLayoutSummaryLabel(layout)}, Gap ${Math.round(layout.cellGap)}px, Margin ${Math.round(layout.outerMargin)}px) [${layout.id}]`,
          );
        }
      }
      return 0;
    }

    case "select-layout": {
      if (!arg1) return printUsage();
      const query = arg1.trim().toLowerCase();
      const found = controller.state.layouts.find(
        (l) => l.id.toLowerCase() === query || l.name.toLowerCase() === query,
      );
      if (!found) {
        console.error(`Layout not found: ${arg1}`);
        return 1;
      }
      const ok = controller.selectLayout(found.id, arg2 || undefined, arg3 || null);
      if (!ok) return 1;
      console.log(`Assigned "${found.name}" (${getLayoutSummaryLabel(found)})`);
      return 0;
    }

    case "reset-options": {
      controller.resetAllSettingsToDefaults();
      console.log("Reset all options to factory defaults (custom grids preserved).");
      return 0;
    }

    case "reset-grids": {
      const fresh = controller.resetAllLayoutsToDefaults();
      console.log(`Reset all grids to ${fresh.length} built-in default presets (preferences preserved).`);
      return 0;
    }

    case "clear-unused-overrides": {
      const workspaces = adapter.getWorkspaces?.() ?? [];
      const activeWS = adapter.getActiveWorkspace();
      const known = new Set<string>(workspaces.map((w) => w.id));
      if (activeWS) known.add(activeWS.id);
      const result = pruneWorkspaceAssignments(controller.state, known);
      if (result.removed > 0) {
        controller.replaceState(result.state, true);
      }
      console.log(`Removed ${result.removed} unused workspace override(s).`);
      return 0;
    }

    case "snap": {
      const row = Number.parseInt(arg1 ?? "", 10) - 1;
      const col = Number.parseInt(arg2 ?? "", 10) - 1;
      if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) {
        return printUsage();
      }
      controller.snapFrontWindow(regularTarget(singleCellSpan(row, col)));
      return 0;
    }

    case "export": {
      if (!arg1) return printUsage();
      fs.writeFileSync(arg1, exportLayoutsJson(controller.state.layouts), "utf8");
      console.log(`Exported ${controller.state.layouts.length} layouts to ${arg1}`);
      return 0;
    }

    case "import": {
      if (!arg1) return printUsage();
      const imported = importLayoutsJson(fs.readFileSync(arg1, "utf8"));
      let next = controller.state;
      for (const layout of imported) {
        next = upsertLayout(next, layout);
      }
      controller.replaceState(next, true);
      console.log(`Imported ${imported.length} layouts from ${arg1}`);
      return 0;
    }

    case "status": {
      const displays = adapter.getDisplays();
      const ws = adapter.getActiveWorkspace();
      const defaults = getDefaultLayouts(controller.state.layouts);
      const customs = getCustomLayouts(controller.state.layouts);
      const s = controller.state.settings;
      console.log(`Config: ${store.filePath}`);
      console.log(`Workspace: ${ws ? ws.name : "unknown"}`);
      console.log(
        `Options: Drag Trigger=${dragTriggerDisplayName(s.dragTrigger)}, Sweep Key=${sweepModifierDisplayName(s.sweepModifier)}, Locked=${s.lockGridLayout ? "yes" : "no"}`,
      );
      console.log(`Layouts: ${defaults.length} Default, ${customs.length} Custom`);
      console.log(`Displays: ${displays.length}`);
      for (const d of displays) {
        const layout = controller.activeLayoutForDisplay(d.id);
        const label = disambiguatedDisplayName(d, displays);
        console.log(
          `  - ${label} (${d.workArea.width}x${d.workArea.height}+${d.workArea.x}+${d.workArea.y}): ${layout.name} (${getLayoutSummaryLabel(layout)})`,
        );
      }
      return 0;
    }

    default:
      return printUsage();
  }
}

function printUsage(): number {
  console.log(`Usage: tessergrid-x11 <command> [args]

Commands:
  move <left|right|up|down>            Move focused window to adjacent grid cell/tile
  expand <left|right|up|down>          Expand focused window span in direction
  shrink <left|right|up|down>          Shrink focused window span
  next-display | prev-display          Move focused window to adjacent monitor
  snap <row> <col>                     Snap focused window to 1-based (row, col)
  full                                 Snap focused window to full grid
  undo                                 Restore focused window's previous geometry
  cycle-layout                         Cycle to next grid layout on active display/workspace
  list-layouts                         List Default and Custom grid layouts
  select-layout <name|id> [disp] [ws]  Assign a grid layout to a display or workspace
  toggle-lock                          Toggle Lock Grid Layout
  reset-options                        Reset all options to defaults (keeps custom grids)
  reset-grids                          Reset all grids to factory defaults (keeps options)
  clear-unused-overrides               Prune workspace overrides for removed workspaces
  export <file.json>                   Export layouts (macOS/Linux compatible JSON)
  import <file.json>                   Import layouts (macOS/Linux compatible JSON)
  status                               Show detected X11 monitors, options & active layouts`);
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runCli(process.argv.slice(2)));
}

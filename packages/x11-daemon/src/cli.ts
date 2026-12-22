#!/usr/bin/env node
import fs from "node:fs";
import {
  type GridDirection,
  TesserGridController,
  exportLayoutsJson,
  getLayoutSummaryLabel,
  importLayoutsJson,
  regularTarget,
  singleCellSpan,
  upsertLayout,
} from "@tessergrid/grid-core";
import { NodePresetStore } from "@tessergrid/grid-core/node";
import { X11CompositorAdapter } from "./x11Adapter.js";

function isDirection(raw: string | undefined): raw is GridDirection {
  return raw === "left" || raw === "right" || raw === "up" || raw === "down";
}

export function runCli(argv: string[]): number {
  const [command, arg1, arg2] = argv;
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

    case "toggle-lock":
      controller.toggleLockGridLayout();
      return 0;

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
      console.log(`Config: ${store.filePath}`);
      console.log(`Workspace: ${ws ? ws.name : "unknown"}`);
      console.log(`Displays: ${displays.length}`);
      for (const d of displays) {
        const layout = controller.activeLayoutForDisplay(d.id);
        console.log(
          `  - ${d.name} (${d.workArea.width}x${d.workArea.height}+${d.workArea.x}+${d.workArea.y}): ${layout.name} (${getLayoutSummaryLabel(layout)})`,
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
  move <left|right|up|down>     Move focused window to adjacent grid cell/tile
  expand <left|right|up|down>   Expand focused window span in direction
  shrink <left|right|up|down>   Shrink focused window span
  next-display | prev-display   Move focused window to adjacent monitor
  snap <row> <col>              Snap focused window to 1-based (row, col)
  full                          Snap focused window to full grid
  undo                          Restore focused window's previous geometry
  cycle-layout                  Cycle to next grid layout on active display/workspace
  toggle-lock                   Toggle Lock Grid Layout
  export <file.json>            Export layouts (macOS/Linux compatible JSON)
  import <file.json>            Import layouts (macOS/Linux compatible JSON)
  status                        Show detected X11 monitors & active layouts`);
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runCli(process.argv.slice(2)));
}

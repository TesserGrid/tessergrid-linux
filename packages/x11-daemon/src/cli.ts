#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  type GridDirection,
  LINUX_LATEST_RELEASE_API_URL,
  MAX_UPDATE_DOWNLOAD_BYTES,
  TesserGridController,
  disambiguatedDisplayName,
  dragTriggerDisplayName,
  evaluateLinuxReleaseJson,
  exportLayoutsJson,
  formatShortcutDisplay,
  formatUpdateProgressMessage,
  getCustomLayouts,
  getDefaultLayouts,
  getLayoutSummaryLabel,
  importLayoutsJson,
  logicalWorkspaceDisplayName,
  mergeImportedLayouts,
  parseSha256SumsText,
  pruneWorkspaceAssignments,
  regularTarget,
  singleCellSpan,
  sweepModifierDisplayName,
} from "@tessergrid/grid-core";
import { NodePresetStore } from "@tessergrid/grid-core/node";
import { X11CompositorAdapter } from "./x11Adapter.js";

const CLI_VERSION = "0.3.0";

function isDirection(raw: string | undefined): raw is GridDirection {
  return raw === "left" || raw === "right" || raw === "up" || raw === "down";
}

export async function runCli(argv: string[]): Promise<number> {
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

    case "swap":
      if (!isDirection(arg1)) return printUsage();
      controller.swapFrontWindow(arg1);
      return 0;

    case "focus": {
      if (!isDirection(arg1)) return printUsage();
      const result = await controller.focusNeighbor(arg1, false);
      if (result === "failed") {
        console.error("Unable to Focus Window");
        return 1;
      }
      return 0;
    }

    case "half":
      if (!isDirection(arg1)) return printUsage();
      controller.snapFrontWindowHalf(arg1);
      return 0;

    case "quarter": {
      if (arg1 === "top-left") controller.snapFrontWindowQuarter("left", "up");
      else if (arg1 === "top-right") controller.snapFrontWindowQuarter("right", "up");
      else if (arg1 === "bottom-left") controller.snapFrontWindowQuarter("left", "down");
      else if (arg1 === "bottom-right") controller.snapFrontWindowQuarter("right", "down");
      else return printUsage();
      return 0;
    }

    case "tile": {
      const idx = Number.parseInt(arg1 ?? "", 10);
      if (!Number.isInteger(idx) || idx < 1 || idx > 36) return printUsage();
      controller.snapFrontWindowToTile(idx);
      return 0;
    }

    case "center":
      controller.centerFrontWindow();
      return 0;

    case "tile-all": {
      const count = controller.tileAllOpenWindows();
      console.log(`Tiled ${count} window(s).`);
      return 0;
    }

    case "tile-dwindle": {
      const count = controller.tileAllOpenWindows(false, true);
      console.log(`Tiled ${count} window(s) with Dwindle.`);
      return 0;
    }

    case "auto-tile":
    case "toggle-auto-tile": {
      let next = !controller.automaticTiling;
      if (arg1 === "on" || arg1 === "true" || arg1 === "1") next = true;
      else if (arg1 === "off" || arg1 === "false" || arg1 === "0") next = false;
      else if (arg1 !== undefined) return printUsage();
      controller.setAutomaticTiling(next);
      console.log(next ? "Automatically Tile Windows: enabled" : "Automatically Tile Windows: disabled");
      return 0;
    }

    case "next-display":
      controller.moveFrontWindowToAdjacentDisplay(1);
      return 0;

    case "prev-display":
      controller.moveFrontWindowToAdjacentDisplay(-1);
      return 0;

    case "move-desktop": {
      if (!arg1) return printUsage();
      if (arg1 === "next") {
        controller.moveFrontWindowToAdjacentDesktop(1);
        return 0;
      }
      if (arg1 === "prev" || arg1 === "previous") {
        controller.moveFrontWindowToAdjacentDesktop(-1);
        return 0;
      }
      const spaceID = resolveDesktopArg(arg1);
      const ok = controller.moveFrontWindowToDesktop(spaceID);
      if (!ok) {
        console.error(`Could not move window to desktop: ${spaceID}`);
        return 1;
      }
      return 0;
    }

    case "send-to-workspace": {
      if (!arg1) return printUsage();
      const q = arg1.trim().toLowerCase();
      const found = controller.logicalWorkspaces.find(
        (w) =>
          w.id.toLowerCase() === q ||
          logicalWorkspaceDisplayName(w).toLowerCase() === q,
      );
      if (!found) {
        console.error(`App Workspace not found: ${arg1}`);
        return 1;
      }
      const ok = controller.sendFrontWindowAppToLogicalWorkspace(found.id, false);
      if (!ok) {
        console.error("Could not send focused window app to workspace.");
        return 1;
      }
      console.log(`Sent focused app to "${logicalWorkspaceDisplayName(found)}"`);
      return 0;
    }

    case "full":
      controller.snapFrontWindowFullGrid();
      return 0;

    case "undo":
      controller.undoLastSnap();
      return 0;

    case "cycle-layout":
      controller.cycleNextLayout();
      return 0;

    case "cycle-prev-layout":
      controller.cyclePreviousLayout();
      return 0;

    case "toggle-pause": {
      const paused = controller.togglePause();
      console.log(paused ? "TesserGrid Paused" : "TesserGrid Resumed");
      return 0;
    }

    case "list-rules": {
      const rules = controller.windowRules;
      console.log("App Auto-Snap Rules:");
      if (rules.length === 0) {
        console.log("  (none)");
      } else {
        for (const r of rules) {
          const status = r.isEnabled ? "enabled" : "disabled";
          const titlePart = r.windowTitleContains ? `, title~="${r.windowTitleContains}"` : "";
          console.log(
            `  - ${r.appIdentifier} -> Tile ${r.tileIndex}${titlePart} (${status}) [${r.id}]`,
          );
        }
      }
      return 0;
    }

    case "add-rule": {
      if (!arg1 || !arg2) return printUsage();
      const tileIdx = Number.parseInt(arg2, 10);
      if (!Number.isInteger(tileIdx) || tileIdx < 1 || tileIdx > 36) return printUsage();
      const created = controller.createWindowRule({
        appIdentifier: arg1,
        tileIndex: tileIdx,
        windowTitleContains: arg3 || null,
      });
      console.log(`Created rule for "${created.appIdentifier}" -> Tile ${created.tileIndex} [${created.id}]`);
      return 0;
    }

    case "delete-rule": {
      if (!arg1) return printUsage();
      const ok = controller.deleteWindowRule(arg1);
      if (!ok) {
        console.error(`Rule not found: ${arg1}`);
        return 1;
      }
      console.log(`Deleted rule ${arg1}`);
      return 0;
    }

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
      const merged = mergeImportedLayouts(controller.state, imported);
      controller.replaceState(merged.state, true);
      console.log(`Imported ${merged.processedCount} layouts from ${arg1}`);
      return 0;
    }

    case "list-workspaces": {
      const appWorkspaces = controller.logicalWorkspaces;
      const activeLogical = controller.activeLogicalWorkspace;
      console.log("App Workspaces:");
      if (appWorkspaces.length === 0) {
        console.log("  (none)");
      } else {
        for (const ws of appWorkspaces) {
          const activeMark = activeLogical?.id === ws.id ? " [Active]" : "";
          const shortcutTag = ws.shortcut ? ` (${formatShortcutDisplay(ws.shortcut)})` : "";
          const appsTag =
            ws.assignedAppIdentifiers.length > 0
              ? ` · Apps: ${ws.assignedAppIdentifiers.join(", ")}`
              : "";
          console.log(
            `  - ${logicalWorkspaceDisplayName(ws)}${activeMark}${shortcutTag}${appsTag} [${ws.id}]`,
          );
        }
      }
      const desktops = adapter.getWorkspaces();
      console.log("Desktops:");
      for (const desk of desktops) {
        const displayName = controller.displayNameForWorkspace(desk);
        const customSuffix = displayName !== desk.name ? ` (${desk.name})` : "";
        const activeMark = desk.isCurrent ? " [Active]" : "";
        console.log(`  - ${displayName}${customSuffix}${activeMark} [${desk.id}]`);
      }
      return 0;
    }

    case "create-workspace": {
      if (!arg1) return printUsage();
      let layoutID: string | null = null;
      if (arg2) {
        const q = arg2.trim().toLowerCase();
        const foundLayout = controller.state.layouts.find(
          (l) => l.id.toLowerCase() === q || l.name.toLowerCase() === q,
        );
        if (!foundLayout) {
          console.error(`Layout not found: ${arg2}`);
          return 1;
        }
        layoutID = foundLayout.id;
      }
      const apps = arg3
        ? arg3
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      const created = controller.createLogicalWorkspace({
        name: arg1,
        layoutID,
        assignedAppIdentifiers: apps,
      });
      console.log(`Created App Workspace "${logicalWorkspaceDisplayName(created)}" [${created.id}]`);
      return 0;
    }

    case "switch-workspace": {
      if (!arg1) return printUsage();
      const q = arg1.trim().toLowerCase();
      const found = controller.logicalWorkspaces.find(
        (w) =>
          w.id.toLowerCase() === q ||
          logicalWorkspaceDisplayName(w).toLowerCase() === q,
      );
      if (!found) {
        console.error(`App Workspace not found: ${arg1}`);
        return 1;
      }
      controller.activateLogicalWorkspace(found.id, false);
      console.log(`Activated App Workspace "${logicalWorkspaceDisplayName(found)}"`);
      return 0;
    }

    case "clear-workspace": {
      controller.clearActiveLogicalWorkspace();
      console.log("Cleared active App Workspace.");
      return 0;
    }

    case "delete-workspace": {
      if (!arg1) return printUsage();
      const q = arg1.trim().toLowerCase();
      const found = controller.logicalWorkspaces.find(
        (w) =>
          w.id.toLowerCase() === q ||
          logicalWorkspaceDisplayName(w).toLowerCase() === q,
      );
      if (!found) {
        console.error(`App Workspace not found: ${arg1}`);
        return 1;
      }
      controller.deleteLogicalWorkspace(found.id);
      console.log(`Deleted App Workspace "${logicalWorkspaceDisplayName(found)}"`);
      return 0;
    }

    case "rename-desktop": {
      if (!arg1) return printUsage();
      const spaceID = resolveDesktopArg(arg1);
      controller.setCustomSpaceName(spaceID, arg2 ?? "");
      if (arg2 && arg2.trim()) {
        console.log(`Renamed ${spaceID} to "${arg2.trim()}"`);
      } else {
        console.log(`Cleared custom name for ${spaceID}`);
      }
      return 0;
    }

    case "switch-desktop": {
      if (!arg1) return printUsage();
      const spaceID = resolveDesktopArg(arg1);
      const ok = controller.switchToDesktopWorkspace(spaceID, false);
      if (!ok) {
        console.error(`Could not switch to desktop: ${spaceID}`);
        return 1;
      }
      console.log(`Switched to ${spaceID}`);
      return 0;
    }

    case "status": {
      const displays = adapter.getDisplays();
      const ws = adapter.getActiveWorkspace();
      const defaults = getDefaultLayouts(controller.state.layouts);
      const customs = getCustomLayouts(controller.state.layouts);
      const s = controller.state.settings;
      const activeLabel = controller.menuBarWorkspaceLabel() ?? (ws ? ws.name : "unknown");
      console.log(`Config: ${store.filePath}`);
      console.log(`Workspace: ${activeLabel}`);
      console.log(`App Workspaces: ${controller.logicalWorkspaces.length}`);
      console.log(
        `Options: Drag Trigger=${dragTriggerDisplayName(s.dragTrigger)}, Sweep Key=${sweepModifierDisplayName(s.sweepModifier)}, Locked=${s.lockGridLayout ? "yes" : "no"}, Auto-Tile=${s.automaticTiling ? "on" : "off"}`,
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

    case "check-update":
    case "update": {
      return runCliUpdate(command === "update");
    }

    default:
      return printUsage();
  }
}

async function resolveExpectedSha256(
  expectedSHA256: string | null,
  sha256SumsURL: string | null,
  assetName: string | null,
): Promise<string | null> {
  if (expectedSHA256) return expectedSHA256;
  if (!sha256SumsURL || !assetName) return null;
  try {
    const res = await fetch(sha256SumsURL, {
      headers: { "User-Agent": `TesserGrid-X11/${CLI_VERSION}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    return parseSha256SumsText(await res.text(), assetName);
  } catch {
    return null;
  }
}

async function runCliUpdate(installAndRelaunch: boolean): Promise<number> {
  try {
    const res = await fetch(LINUX_LATEST_RELEASE_API_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `TesserGrid-X11/${CLI_VERSION}`,
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.error(`GitHub returned HTTP ${res.status}.`);
      return 1;
    }
    const evaluated = evaluateLinuxReleaseJson(await res.text(), CLI_VERSION, "x11");
    if (evaluated.kind === "upToDate") {
      console.log(formatUpdateProgressMessage(evaluated));
      return 0;
    }
    if (evaluated.kind !== "available") {
      console.error(formatUpdateProgressMessage(evaluated));
      return 1;
    }

    const release = evaluated.release;
    console.log(`Update available: ${release.tagName} (${release.releaseURL})`);
    if (!installAndRelaunch) return 0;
    if (!release.downloadURL) {
      console.error("No direct X11 CLI download asset found for this release.");
      return 1;
    }

    const dlRes = await fetch(release.downloadURL, {
      headers: { "User-Agent": `TesserGrid-X11/${CLI_VERSION}` },
      signal: AbortSignal.timeout(120_000),
    });
    if (!dlRes.ok || !dlRes.body) {
      console.error(`Download failed with HTTP ${dlRes.status}.`);
      return 1;
    }

    const headerLen = Number(dlRes.headers.get("content-length") ?? 0);
    if (headerLen > MAX_UPDATE_DOWNLOAD_BYTES) {
      console.error("Update download exceeded the 100 MB safety limit.");
      return 1;
    }
    const totalBytes = headerLen > 0 ? headerLen : release.assetSizeBytes;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tessergrid-x11-update-"));
    try {
      const archivePath = path.join(tmpDir, "update.tar.gz");
      const outFd = fs.openSync(archivePath, "w", 0o600);
      const hash = crypto.createHash("sha256");
      let downloaded = 0;
      const isTTY = Boolean(process.stdout.isTTY);
      let lastPrintedPct = -1;

      try {
        for await (const chunk of dlRes.body as AsyncIterable<Uint8Array>) {
          downloaded += chunk.length;
          if (downloaded > MAX_UPDATE_DOWNLOAD_BYTES) {
            throw new Error("Update download exceeded the 100 MB safety limit.");
          }
          fs.writeSync(outFd, chunk);
          hash.update(chunk);

          const progress = totalBytes ? Math.min(1, downloaded / totalBytes) : null;
          const msg = formatUpdateProgressMessage({
            kind: "downloading",
            release,
            progress,
            downloadedBytes: downloaded,
            totalBytes,
          });
          if (isTTY) {
            const barWidth = 24;
            const filled = progress !== null ? Math.round(progress * barWidth) : 0;
            const bar =
              progress !== null
                ? `[${"█".repeat(filled)}${"░".repeat(barWidth - filled)}] `
                : "";
            process.stdout.write(`\r\x1b[K${bar}${msg}`);
          } else {
            const pct = progress !== null ? Math.floor((progress * 100) / 25) * 25 : -1;
            if (pct >= 0 && pct !== lastPrintedPct) {
              lastPrintedPct = pct;
              console.log(msg);
            }
          }
        }
        if (isTTY) process.stdout.write("\n");
      } finally {
        fs.closeSync(outFd);
      }

      console.log(formatUpdateProgressMessage({ kind: "installing", release }));
      const expectedSha = await resolveExpectedSha256(
        release.expectedSHA256,
        release.sha256SumsURL,
        release.assetName,
      );
      if (!expectedSha) {
        console.error("Update SHA-256 checksum unavailable; aborting install for safety.");
        return 1;
      }
      const actualSha = hash.digest("hex").toLowerCase();
      if (actualSha !== expectedSha.toLowerCase()) {
        console.error("Downloaded update failed SHA-256 checksum verification.");
        return 1;
      }

      execFileSync("tar", ["-xzf", archivePath, "-C", tmpDir]);
      const extractedBin = path.join(tmpDir, "tessergrid-x11.mjs");
      const rawScript = process.argv[1];
      const targetScript = rawScript && fs.existsSync(rawScript) ? fs.realpathSync(rawScript) : null;
      if (!fs.existsSync(extractedBin) || !targetScript) {
        console.error("Could not locate extracted tessergrid-x11 binary or target install path.");
        return 1;
      }

      // Atomic replacement in target directory
      const stagedPath = path.join(
        path.dirname(targetScript),
        `.tessergrid-x11.update-${process.pid}.mjs`,
      );
      fs.copyFileSync(extractedBin, stagedPath);
      fs.chmodSync(stagedPath, 0o755);
      fs.renameSync(stagedPath, targetScript);

      console.log(`Updated TesserGrid X11 CLI to ${release.tagName}.`);
      return 0;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } catch (err) {
    console.error(`Update failed: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

function resolveDesktopArg(raw: string): string {
  const num = Number.parseInt(raw, 10);
  if (Number.isInteger(num) && String(num) === raw.trim() && num >= 1) {
    return `x11-desktop-${num - 1}`;
  }
  return raw.trim();
}

function printUsage(): number {
  console.log(`Usage: tessergrid-x11 <command> [args]

Commands:
  move <left|right|up|down>              Move focused window to adjacent grid cell/tile
  focus <left|right|up|down>             Focus adjacent visible window on current display
  swap <left|right|up|down>              Swap focused window with adjacent window
  expand <left|right|up|down>            Expand focused window span in direction
  shrink <left|right|up|down>            Shrink focused window span
  half <left|right|up|down>              Snap focused window to screen half
  quarter <top-left|top-right|bottom-left|bottom-right>  Snap focused window to quarter
  tile <1..36>                           Snap focused window to 1-based tile index
  center                                 Center focused window on active display
  tile-all                               Auto-tile all open windows on active display
  tile-dwindle                           Tile visible windows with one-shot Dwindle split layout
  auto-tile [on|off]                     Toggle or set opt-in automatic window tiling
  next-display | prev-display            Move focused window to adjacent monitor
  move-desktop <index|id|next|prev>      Move focused window to a Desktop
  send-to-workspace <name|id>            Send focused window's app to an App Workspace
  snap <row> <col>                       Snap focused window to 1-based (row, col)
  full                                   Snap focused window to full grid
  undo                                   Restore focused window's previous geometry
  cycle-layout | cycle-prev-layout       Cycle next or previous grid layout
  toggle-pause                           Pause or resume TesserGrid
  list-rules                             List per-app auto-snap rules
  add-rule <appID> <tile> [title]        Add a per-app auto-snap rule
  delete-rule <id>                       Delete a per-app auto-snap rule
  list-layouts                           List Default and Custom grid layouts
  select-layout <name|id> [disp] [ws]    Assign a grid layout to a display or workspace
  list-workspaces                        List App Workspaces and X11 Desktops
  create-workspace <name> [layout] [apps] Create a named App Workspace
  switch-workspace <name|id>             Activate a named App Workspace
  clear-workspace                        Clear the active App Workspace
  delete-workspace <name|id>             Delete a named App Workspace
  rename-desktop <index|id> [name]       Set or clear a custom Desktop name
  switch-desktop <index|id>              Switch to an X11 Desktop (clears App Workspace)
  toggle-lock                            Toggle Lock Grid Layout
  reset-options                          Reset all options to defaults (keeps custom grids)
  reset-grids                            Reset all grids to factory defaults (keeps options)
  clear-unused-overrides                 Prune workspace overrides for removed workspaces
  export <file.json>                     Export layouts (macOS/Linux compatible JSON)
  import <file.json>                     Import layouts (macOS/Linux compatible JSON)
  check-update                           Check GitHub Releases for a newer version
  update                                 Download, verify, and install the latest X11 CLI update
  status                                 Show detected X11 monitors, options & active layouts`);
  return 1;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(entry)).href;
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  }
}

if (isMainModule()) {
  void runCli(process.argv.slice(2)).then((code) => {
    process.exit(code);
  });
}

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MAX_STATE_FILE_BYTES,
  PresetStoreError,
  type WorkspaceState,
  initialDefaultWorkspaceState,
  parseWorkspaceStateJson,
  serializeWorkspaceStateJson,
} from "./workspaceState.js";

/**
 * Resolves the XDG-compliant config path:
 * `$XDG_CONFIG_HOME/tessergrid/state.json` (fallback: `~/.config/tessergrid/state.json`).
 */
export function defaultLinuxStateFilePath(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const xdgConfigHome =
    env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim().length > 0
      ? env.XDG_CONFIG_HOME.trim()
      : path.join(homeDir, ".config");
  return path.join(xdgConfigHome, "tessergrid", "state.json");
}

/**
 * Node.js atomic JSON file store (used by `x11-daemon` and Node unit tests).
 * GNOME Shell and KDE KWin serialize through the pure functions in `workspaceState.ts`.
 */
export class NodePresetStore {
  readonly filePath: string;

  constructor(filePath: string = defaultLinuxStateFilePath()) {
    this.filePath = filePath;
  }

  load(): WorkspaceState {
    if (!fs.existsSync(this.filePath)) {
      return initialDefaultWorkspaceState();
    }
    const stat = fs.statSync(this.filePath);
    if (stat.size > MAX_STATE_FILE_BYTES) {
      throw new PresetStoreError(
        "fileTooLarge",
        `State file size (${stat.size} bytes) exceeds safety limit (${MAX_STATE_FILE_BYTES} bytes).`,
      );
    }
    const raw = fs.readFileSync(this.filePath, "utf8");
    return parseWorkspaceStateJson(raw);
  }

  save(state: WorkspaceState): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    const payload = serializeWorkspaceStateJson(state);
    fs.writeFileSync(tempPath, payload, "utf8");
    fs.renameSync(tempPath, this.filePath);
  }

  backupCorruptFile(timestamp: number = Math.floor(Date.now() / 1000)): string | null {
    if (!fs.existsSync(this.filePath)) return null;
    const ext = path.extname(this.filePath);
    const stem = path.basename(this.filePath, ext);
    const backupName = ext
      ? `${stem}.corrupt-${timestamp}${ext}`
      : `${stem}.corrupt-${timestamp}`;
    const backupPath = path.join(path.dirname(this.filePath), backupName);
    try {
      fs.copyFileSync(this.filePath, backupPath);
      return backupPath;
    } catch {
      return null;
    }
  }
}

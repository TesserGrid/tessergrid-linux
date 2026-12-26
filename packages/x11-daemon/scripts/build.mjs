import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(__dirname, "..");
const bundleDir = path.join(pkgDir, "dist", "bundle");
const shouldTarball = process.argv.includes("--tarball");

fs.rmSync(bundleDir, { recursive: true, force: true });
fs.mkdirSync(bundleDir, { recursive: true });

const cliOut = path.join(bundleDir, "tessergrid-x11.mjs");

await esbuild.build({
  entryPoints: [path.join(pkgDir, "src", "cli.ts")],
  outfile: cliOut,
  bundle: true,
  format: "esm",
  target: "node20",
  platform: "node",
  mainFields: ["module", "main"],
  logLevel: "info",
});

// Ensure executable bit and shebang on the standalone CLI bundle
let content = fs.readFileSync(cliOut, "utf8");
if (!content.startsWith("#!/usr/bin/env node")) {
  content = `#!/usr/bin/env node\n${content}`;
  fs.writeFileSync(cliOut, content, "utf8");
}
fs.chmodSync(cliOut, 0o755);

fs.copyFileSync(path.resolve(pkgDir, "..", "..", "LICENSE"), path.join(bundleDir, "LICENSE"));
fs.writeFileSync(
  path.join(bundleDir, "README.txt"),
  `TesserGrid for Linux — Standalone X11 CLI (tessergrid-x11)

Requirements:
  - Node.js 20+
  - xrandr, xprop, wmctrl, xdotool

Quick Start:
  chmod +x tessergrid-x11.mjs
  ./tessergrid-x11.mjs status
  ./tessergrid-x11.mjs list-layouts
  ./tessergrid-x11.mjs move right

Optional install to PATH:
  install -m 755 tessergrid-x11.mjs ~/.local/bin/tessergrid-x11
`,
  "utf8",
);

if (shouldTarball) {
  const tarPath = path.join(pkgDir, "tessergrid-x11.tar.gz");
  fs.rmSync(tarPath, { force: true });
  execFileSync("tar", ["-czf", tarPath, "-C", bundleDir, "tessergrid-x11.mjs", "README.txt", "LICENSE"], {
    stdio: "inherit",
  });
  console.log(`Packaged standalone X11 CLI tarball: ${tarPath}`);
}

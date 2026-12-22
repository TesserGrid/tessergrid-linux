import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(__dirname, "..");
const distDir = path.join(pkgDir, "dist");
const shouldZip = process.argv.includes("--zip");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(path.join(distDir, "schemas"), { recursive: true });
fs.mkdirSync(path.join(distDir, "icons"), { recursive: true });

const sharedConfig = {
  bundle: true,
  format: "esm",
  target: "es2022",
  platform: "neutral",
  mainFields: ["module", "main"],
  external: ["gi://*", "resource://*"],
  logLevel: "info",
};

await esbuild.build({
  ...sharedConfig,
  entryPoints: [path.join(pkgDir, "src", "extension.ts")],
  outfile: path.join(distDir, "extension.js"),
});

await esbuild.build({
  ...sharedConfig,
  entryPoints: [path.join(pkgDir, "src", "prefs.ts")],
  outfile: path.join(distDir, "prefs.js"),
});

fs.copyFileSync(path.join(pkgDir, "metadata.json"), path.join(distDir, "metadata.json"));
fs.copyFileSync(path.join(pkgDir, "stylesheet.css"), path.join(distDir, "stylesheet.css"));
fs.copyFileSync(
  path.join(pkgDir, "schemas", "org.gnome.shell.extensions.tessergrid.gschema.xml"),
  path.join(distDir, "schemas", "org.gnome.shell.extensions.tessergrid.gschema.xml"),
);

const sharedIconsDir = path.resolve(pkgDir, "..", "..", "assets", "icons");
fs.copyFileSync(
  path.join(sharedIconsDir, "tessergrid-symbolic.svg"),
  path.join(distDir, "icons", "tessergrid-symbolic.svg"),
);
fs.copyFileSync(
  path.join(sharedIconsDir, "tessergrid.svg"),
  path.join(distDir, "icons", "tessergrid.svg"),
);

// Compile GSettings schema if glib-compile-schemas is available on host (Linux CI / desktop)
try {
  execFileSync("glib-compile-schemas", [path.join(distDir, "schemas")], { stdio: "ignore" });
  console.log("Compiled GSettings schema into dist/schemas/gschemas.compiled");
} catch {
  console.log("glib-compile-schemas not found on host (will compile on Linux install/CI).");
}

if (shouldZip) {
  const metadata = JSON.parse(fs.readFileSync(path.join(pkgDir, "metadata.json"), "utf8"));
  const zipPath = path.join(pkgDir, `${metadata.uuid}.shell-extension.zip`);
  fs.rmSync(zipPath, { force: true });
  execFileSync("zip", ["-r", zipPath, "."], { cwd: distDir, stdio: "inherit" });
  console.log(`Packaged GNOME Shell extension: ${zipPath}`);
}

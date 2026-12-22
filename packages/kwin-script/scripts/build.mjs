import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(__dirname, "..");
const distDir = path.join(pkgDir, "dist");
const shouldArchive = process.argv.includes("--kwinscript");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(path.join(distDir, "contents", "code"), { recursive: true });
fs.mkdirSync(path.join(distDir, "contents", "config"), { recursive: true });
fs.mkdirSync(path.join(distDir, "contents", "icons"), { recursive: true });
fs.mkdirSync(path.join(distDir, "contents", "ui"), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(pkgDir, "src", "kwinEngine.ts")],
  outfile: path.join(distDir, "contents", "code", "kwinEngine.mjs"),
  bundle: true,
  format: "esm",
  target: "es2015",
  platform: "neutral",
  mainFields: ["module", "main"],
  logLevel: "info",
});

fs.copyFileSync(path.join(pkgDir, "metadata.json"), path.join(distDir, "metadata.json"));
fs.copyFileSync(
  path.join(pkgDir, "contents", "config", "main.xml"),
  path.join(distDir, "contents", "config", "main.xml"),
);
fs.copyFileSync(
  path.join(pkgDir, "contents", "ui", "main.qml"),
  path.join(distDir, "contents", "ui", "main.qml"),
);
fs.copyFileSync(
  path.join(pkgDir, "contents", "ui", "config.qml"),
  path.join(distDir, "contents", "ui", "config.qml"),
);
fs.copyFileSync(
  path.resolve(pkgDir, "..", "..", "assets", "icons", "tessergrid.svg"),
  path.join(distDir, "contents", "icons", "tessergrid.svg"),
);

if (shouldArchive) {
  const archivePath = path.join(pkgDir, "tessergrid-kwin6.kwinscript");
  fs.rmSync(archivePath, { force: true });
  execFileSync("zip", ["-r", archivePath, "."], { cwd: distDir, stdio: "inherit" });
  console.log(`Packaged KDE Plasma 6 KWin script: ${archivePath}`);
}

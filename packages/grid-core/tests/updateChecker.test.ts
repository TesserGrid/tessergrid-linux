import { describe, expect, it } from "vitest";
import {
  evaluateLinuxReleaseJson,
  extractUpdateSHA256,
  formatUpdateByteCount,
  formatUpdateProgressMessage,
  isAllowedLinuxDownloadURL,
  parseSha256SumsText,
} from "../src/index.js";

describe("Linux UpdateChecker & Progress Formatting", () => {
  const validSha = "43787fc2344382e148feafb9ff1df3dccd4e369a552edb536e9744fb09edea1f";
  const releaseJson = JSON.stringify({
    tag_name: "v0.3.0",
    name: "TesserGrid for Linux v0.3.0",
    html_url: "https://github.com/TesserGrid/tessergrid-linux/releases/tag/v0.3.0",
    draft: false,
    assets: [
      {
        name: "TesserGrid-0.3.0-gnome-extension.shell-extension.zip",
        browser_download_url:
          "https://github.com/TesserGrid/tessergrid-linux/releases/download/v0.3.0/TesserGrid-0.3.0-gnome-extension.shell-extension.zip",
        size: 245760,
        digest: `sha256:${validSha}`,
      },
      {
        name: "TesserGrid-0.3.0-kwin6.kwinscript",
        browser_download_url:
          "https://github.com/TesserGrid/tessergrid-linux/releases/download/v0.3.0/TesserGrid-0.3.0-kwin6.kwinscript",
        size: 184320,
        digest: `sha256:${validSha}`,
      },
      {
        name: "TesserGrid-0.3.0-x11-cli.tar.gz",
        browser_download_url:
          "https://github.com/TesserGrid/tessergrid-linux/releases/download/v0.3.0/TesserGrid-0.3.0-x11-cli.tar.gz",
        size: 122880,
        digest: `sha256:${validSha}`,
      },
      {
        name: "SHA256SUMS.txt",
        browser_download_url:
          "https://github.com/TesserGrid/tessergrid-linux/releases/download/v0.3.0/SHA256SUMS.txt",
        size: 300,
      },
    ],
  });

  it("evaluates matching GNOME, KDE, and X11 release assets and rejects untrusted URLs", () => {
    const gnome = evaluateLinuxReleaseJson(releaseJson, "0.2.0", "gnome");
    expect(gnome.kind).toBe("available");
    if (gnome.kind === "available") {
      expect(gnome.release.canInstallDirectly).toBe(true);
      expect(gnome.release.downloadURL).toContain("gnome-extension.shell-extension.zip");
      expect(gnome.release.assetName).toBe("TesserGrid-0.3.0-gnome-extension.shell-extension.zip");
      expect(gnome.release.expectedSHA256).toBe(validSha);
      expect(gnome.release.sha256SumsURL).toContain("SHA256SUMS.txt");
      expect(gnome.release.assetSizeBytes).toBe(245760);
    }

    const sumsSample = `${validSha}  TesserGrid-0.3.0-gnome-extension.shell-extension.zip\n`;
    expect(parseSha256SumsText(sumsSample, "TesserGrid-0.3.0-gnome-extension.shell-extension.zip")).toBe(validSha);
    expect(parseSha256SumsText(sumsSample, "missing.zip")).toBeNull();

    const kde = evaluateLinuxReleaseJson(releaseJson, "0.2.0", "kde");
    expect(kde.kind).toBe("available");
    if (kde.kind === "available") {
      expect(kde.release.downloadURL).toContain("kwin6.kwinscript");
    }

    const x11 = evaluateLinuxReleaseJson(releaseJson, "0.2.0", "x11");
    expect(x11.kind).toBe("available");
    if (x11.kind === "available") {
      expect(x11.release.downloadURL).toContain("x11-cli.tar.gz");
    }

    const upToDate = evaluateLinuxReleaseJson(releaseJson, "0.3.0", "gnome");
    expect(upToDate).toEqual({ kind: "upToDate", currentVersion: "0.3.0" });

    expect(isAllowedLinuxDownloadURL("https://evil.example.com/file.zip")).toBe(false);
    expect(extractUpdateSHA256("sha256:not-hex")).toBeNull();
  });

  it("formats download progress, installing, and relaunching messages cleanly", () => {
    const evalRes = evaluateLinuxReleaseJson(releaseJson, "0.2.0", "gnome");
    expect(evalRes.kind).toBe("available");
    if (evalRes.kind !== "available") return;

    expect(formatUpdateByteCount(512)).toBe("512 B");
    expect(formatUpdateByteCount(245_000)).toBe("245 KB");
    expect(formatUpdateByteCount(5_200_000)).toBe("5.2 MB");

    const dlMsg = formatUpdateProgressMessage({
      kind: "downloading",
      release: evalRes.release,
      progress: 0.5,
      downloadedBytes: 120_000,
      totalBytes: 240_000,
    });
    expect(dlMsg).toBe("Downloading v0.3.0… 120 KB of 240 KB (50%)");

    const instMsg = formatUpdateProgressMessage({
      kind: "installing",
      release: evalRes.release,
    });
    expect(instMsg).toBe("Verifying & installing v0.3.0…");

    const relaunchMsg = formatUpdateProgressMessage({
      kind: "relaunching",
      release: evalRes.release,
    });
    expect(relaunchMsg).toBe("Relaunching TesserGrid…");
  });
});

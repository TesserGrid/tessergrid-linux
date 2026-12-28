import {
  type SemanticVersion,
  compareSemanticVersions,
  parseSemanticVersion,
} from "./semanticVersion.js";

export const LINUX_LATEST_RELEASE_API_URL =
  "https://api.github.com/repos/TesserGrid/tessergrid-linux/releases/latest";
export const LINUX_RELEASES_PAGE_URL =
  "https://github.com/TesserGrid/tessergrid-linux/releases";
export const LINUX_ALLOWED_DOWNLOAD_PREFIX =
  "https://github.com/TesserGrid/tessergrid-linux/releases/download/";

export type LinuxUpdateTarget = "gnome" | "kde" | "x11";

export interface LinuxReleaseInfo {
  readonly tagName: string;
  readonly version: SemanticVersion;
  readonly title: string;
  readonly releaseURL: string;
  readonly downloadURL: string | null;
  readonly expectedSHA256: string | null;
  readonly assetSizeBytes: number | null;
  readonly canInstallDirectly: boolean;
}

export type UpdateProgressState =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "upToDate"; readonly currentVersion: string }
  | { readonly kind: "available"; readonly release: LinuxReleaseInfo }
  | {
      readonly kind: "downloading";
      readonly release: LinuxReleaseInfo;
      readonly progress: number | null;
      readonly downloadedBytes: number;
      readonly totalBytes: number | null;
    }
  | { readonly kind: "installing"; readonly release: LinuxReleaseInfo }
  | { readonly kind: "relaunching"; readonly release: LinuxReleaseInfo }
  | { readonly kind: "failed"; readonly message: string };

export function isAllowedLinuxDownloadURL(url: string | null | undefined): boolean {
  if (!url) return false;
  return url.startsWith(LINUX_ALLOWED_DOWNLOAD_PREFIX);
}

export function extractUpdateSHA256(digest: string | null | undefined): string | null {
  if (!digest) return null;
  const trimmed = digest.trim();
  const hex = trimmed.toLowerCase().startsWith("sha256:")
    ? trimmed.slice("sha256:".length).toLowerCase()
    : trimmed.toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

function assetSuffixForTarget(target: LinuxUpdateTarget): string {
  switch (target) {
    case "gnome":
      return "-gnome-extension.shell-extension.zip";
    case "kde":
      return "-kwin6.kwinscript";
    case "x11":
      return "-x11-cli.tar.gz";
  }
}

export function evaluateLinuxReleaseJson(
  jsonText: string,
  currentVersionString: string,
  target: LinuxUpdateTarget,
): UpdateProgressState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { kind: "failed", message: "Could not parse release metadata from GitHub." };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { kind: "failed", message: "Could not parse release metadata from GitHub." };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.draft === true) {
    return { kind: "failed", message: "Could not parse release metadata from GitHub." };
  }

  const tagName = typeof obj.tag_name === "string" ? obj.tag_name : "";
  const releaseURL = typeof obj.html_url === "string" ? obj.html_url : "";
  const remoteVersion = parseSemanticVersion(tagName);
  if (!tagName || !releaseURL || !remoteVersion) {
    return { kind: "failed", message: "Could not parse release metadata from GitHub." };
  }

  const currentVersion = parseSemanticVersion(currentVersionString) ?? {
    major: 0,
    minor: 1,
    patch: 0,
  };
  if (compareSemanticVersions(remoteVersion, currentVersion) <= 0) {
    return {
      kind: "upToDate",
      currentVersion: `${currentVersion.major}.${currentVersion.minor}.${currentVersion.patch}`,
    };
  }

  const suffix = assetSuffixForTarget(target);
  const assets = Array.isArray(obj.assets) ? obj.assets : [];
  let matchedAsset: Record<string, unknown> | null = null;
  for (const item of assets) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name === "string" && rec.name.toLowerCase().endsWith(suffix)) {
      matchedAsset = rec;
      break;
    }
  }

  const rawDownloadURL =
    matchedAsset && typeof matchedAsset.browser_download_url === "string"
      ? matchedAsset.browser_download_url
      : null;
  const downloadURL = isAllowedLinuxDownloadURL(rawDownloadURL) ? rawDownloadURL : null;
  const expectedSHA256 =
    matchedAsset && typeof matchedAsset.digest === "string"
      ? extractUpdateSHA256(matchedAsset.digest)
      : null;
  const assetSizeBytes =
    matchedAsset && typeof matchedAsset.size === "number" && matchedAsset.size > 0
      ? Math.round(matchedAsset.size)
      : null;
  const title =
    typeof obj.name === "string" && obj.name.trim().length > 0
      ? obj.name.trim()
      : `TesserGrid ${tagName}`;

  const release: LinuxReleaseInfo = {
    tagName,
    version: remoteVersion,
    title,
    releaseURL,
    downloadURL,
    expectedSHA256,
    assetSizeBytes,
    canInstallDirectly: downloadURL !== null,
  };
  return { kind: "available", release };
}

export function formatUpdateByteCount(bytes: number): string {
  const clamped = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (clamped >= 1_000_000_000) return `${(clamped / 1_000_000_000).toFixed(2)} GB`;
  if (clamped >= 1_000_000) return `${(clamped / 1_000_000).toFixed(1)} MB`;
  if (clamped >= 1_000) return `${Math.round(clamped / 1_000)} KB`;
  return `${Math.round(clamped)} B`;
}

export function formatUpdateProgressMessage(state: UpdateProgressState): string {
  switch (state.kind) {
    case "downloading": {
      const { release, progress, downloadedBytes, totalBytes } = state;
      if (totalBytes !== null && totalBytes > 0) {
        const ratio =
          progress !== null
            ? Math.min(1, Math.max(0, progress))
            : Math.min(1, Math.max(0, downloadedBytes / totalBytes));
        const pct = Math.round(ratio * 100);
        return `Downloading ${release.tagName}… ${formatUpdateByteCount(downloadedBytes)} of ${formatUpdateByteCount(totalBytes)} (${pct}%)`;
      }
      if (downloadedBytes > 0) {
        return `Downloading ${release.tagName}… ${formatUpdateByteCount(downloadedBytes)}`;
      }
      if (progress !== null) {
        const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100);
        return `Downloading ${release.tagName}… ${pct}%`;
      }
      return `Downloading ${release.tagName}…`;
    }
    case "installing":
      return `Verifying & installing ${state.release.tagName}…`;
    case "relaunching":
      return "Relaunching TesserGrid…";
    case "checking":
      return "Checking GitHub Releases…";
    case "upToDate":
      return `You're up to date (v${state.currentVersion}).`;
    case "available":
      return `Update available: ${state.release.tagName}`;
    case "failed":
      return state.message;
    case "idle":
      return "Check GitHub Releases on demand — no background tracking.";
  }
}

/** Lightweight Semantic Version (`major.minor.patch`) parser and comparator. */
export interface SemanticVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

/** Parses strings like `"0.1.0"`, `"v1.2.3"`, `"1.4"`, or `"v2.0.0-beta.1"`. */
export function parseSemanticVersion(raw: string): SemanticVersion | null {
  let cleaned = raw.trim();
  if (!cleaned) return null;
  if (cleaned.startsWith("v") || cleaned.startsWith("V")) {
    cleaned = cleaned.slice(1);
  }
  const sepIndex = cleaned.search(/[-+]/);
  if (sepIndex !== -1) {
    cleaned = cleaned.slice(0, sepIndex);
  }
  const parts = cleaned.split(".");
  if (parts.length < 1 || parts.length > 3) return null;

  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number.parseInt(part, 10);
    if (!Number.isSafeInteger(num) || num < 0) return null;
    numbers.push(num);
  }

  return {
    major: numbers[0]!,
    minor: numbers[1] ?? 0,
    patch: numbers[2] ?? 0,
  };
}

export function formatSemanticVersion(version: SemanticVersion): string {
  return `${version.major}.${version.minor}.${version.patch}`;
}

/** Returns `-1` if `a < b`, `0` if equal, `1` if `a > b`. */
export function compareSemanticVersions(a: SemanticVersion, b: SemanticVersion): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}

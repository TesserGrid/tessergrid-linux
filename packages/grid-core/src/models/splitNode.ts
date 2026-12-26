import { generateUUID } from "../utils/uuid.js";

/** Axis along which grid dividers and tracks are arranged. */
export type TrackAxis = "column" | "row";

export interface SplitLeafNode {
  readonly leaf: {
    readonly id: string;
  };
}

export interface SplitBranchNode {
  readonly split: {
    readonly id: string;
    readonly axis: TrackAxis;
    readonly ratio: number;
    readonly first: SplitNode;
    readonly second: SplitNode;
  };
}

/**
 * Binary space partitioning tree representing a dynamic mosaic layout where every tile
 * can be split independently into columns (left | right) or rows (top / bottom).
 *
 * Uses the exact JSON shape synthesized by Swift `Codable` in `tessergrid-macos`
 * (`{ "leaf": { "id": "..." } }` / `{ "split": { ... } }`) for 100% cross-platform import/export parity.
 */
export type SplitNode = SplitLeafNode | SplitBranchNode;

export const MAX_SPLIT_TREE_DEPTH = 12;

export function isLeafNode(node: SplitNode): node is SplitLeafNode {
  return "leaf" in node;
}

export function isSplitNode(node: SplitNode): node is SplitBranchNode {
  return "split" in node;
}

export function leafNode(id: string = generateUUID()): SplitLeafNode {
  return { leaf: { id } };
}

export function splitNode(
  axis: TrackAxis,
  ratio: number,
  first: SplitNode,
  second: SplitNode,
  id: string = generateUUID(),
): SplitBranchNode {
  return {
    split: { id, axis, ratio, first, second },
  };
}

/** Returns all leaf tile IDs in deterministic traversal order (top-left to bottom-right). */
export function getLeafIDs(node: SplitNode): string[] {
  if (isLeafNode(node)) {
    return [node.leaf.id];
  }
  return [...getLeafIDs(node.split.first), ...getLeafIDs(node.split.second)];
}

export function getLeafCount(node: SplitNode): number {
  if (isLeafNode(node)) {
    return 1;
  }
  return getLeafCount(node.split.first) + getLeafCount(node.split.second);
}

export function containsLeaf(node: SplitNode, targetID: string): boolean {
  if (isLeafNode(node)) {
    return node.leaf.id === targetID;
  }
  return (
    containsLeaf(node.split.first, targetID) ||
    containsLeaf(node.split.second, targetID)
  );
}

export function containsSplit(node: SplitNode, targetSplitID: string): boolean {
  if (isLeafNode(node)) {
    return false;
  }
  return (
    node.split.id === targetSplitID ||
    containsSplit(node.split.first, targetSplitID) ||
    containsSplit(node.split.second, targetSplitID)
  );
}

/** Returns all leaf IDs residing under the split node with `splitID`. */
export function getLeafIDsUnderSplit(node: SplitNode, splitID: string): Set<string> {
  if (isLeafNode(node)) {
    return new Set();
  }
  if (node.split.id === splitID) {
    return new Set([
      ...getLeafIDs(node.split.first),
      ...getLeafIDs(node.split.second),
    ]);
  }
  const fromFirst = getLeafIDsUnderSplit(node.split.first, splitID);
  if (fromFirst.size > 0) return fromFirst;
  return getLeafIDsUnderSplit(node.split.second, splitID);
}

/**
 * Returns a sanitized copy of the tree with finite clamped ratios, unique leaf/split UUIDs,
 * and nesting depth capped at `maxDepth`.
 */
export function sanitizeSplitNode(
  node: SplitNode,
  maxDepth: number = MAX_SPLIT_TREE_DEPTH,
): SplitNode {
  const seenLeafIDs = new Set<string>();
  const seenSplitIDs = new Set<string>();
  const effectiveMaxDepth = Math.max(1, maxDepth);

  function walk(current: SplitNode, depth: number): SplitNode {
    if (isLeafNode(current)) {
      const id = current.leaf.id;
      const uniqueID = id && !seenLeafIDs.has(id) ? id : generateUUID();
      seenLeafIDs.add(uniqueID);
      return leafNode(uniqueID);
    }

    if (depth >= effectiveMaxDepth) {
      const fallbackID = getLeafIDs(current.split.first)[0] ?? generateUUID();
      const uniqueID = fallbackID && !seenLeafIDs.has(fallbackID) ? fallbackID : generateUUID();
      seenLeafIDs.add(uniqueID);
      return leafNode(uniqueID);
    }

    const rawSplitID = current.split.id;
    const uniqueSplitID =
      rawSplitID && !seenSplitIDs.has(rawSplitID) ? rawSplitID : generateUUID();
    seenSplitIDs.add(uniqueSplitID);

    const safeRatio = Number.isFinite(current.split.ratio)
      ? Math.min(Math.max(current.split.ratio, 0.05), 0.95)
      : 0.5;
    const safeAxis: TrackAxis = current.split.axis === "row" ? "row" : "column";

    return splitNode(
      safeAxis,
      safeRatio,
      walk(current.split.first, depth + 1),
      walk(current.split.second, depth + 1),
      uniqueSplitID,
    );
  }

  return walk(node, 0);
}

/** Splits the leaf with `targetID` into two tiles along `axis`. */
export function splittingLeaf(
  node: SplitNode,
  targetID: string,
  axis: TrackAxis,
  ratio = 0.5,
  newLeafID: string = generateUUID(),
  newSplitID: string = generateUUID(),
): SplitNode {
  if (isLeafNode(node)) {
    if (node.leaf.id !== targetID) return node;
    const safeRatio = Number.isFinite(ratio) ? ratio : 0.5;
    const clamped = Math.min(Math.max(safeRatio, 0.15), 0.85);
    return splitNode(
      axis,
      clamped,
      leafNode(node.leaf.id),
      leafNode(newLeafID),
      newSplitID,
    );
  }
  return splitNode(
    node.split.axis,
    node.split.ratio,
    splittingLeaf(node.split.first, targetID, axis, ratio, newLeafID, newSplitID),
    splittingLeaf(node.split.second, targetID, axis, ratio, newLeafID, newSplitID),
    node.split.id,
  );
}

/**
 * Removes the leaf with `targetID` and collapses its parent split into its sibling subtree.
 * Returns `null` only if `node` is the single leaf being removed.
 */
export function removingLeaf(node: SplitNode, targetID: string): SplitNode | null {
  if (isLeafNode(node)) {
    return node.leaf.id === targetID ? null : node;
  }
  const updatedFirst = removingLeaf(node.split.first, targetID);
  const updatedSecond = removingLeaf(node.split.second, targetID);
  if (updatedFirst === null && updatedSecond === null) return null;
  if (updatedFirst !== null && updatedSecond === null) return updatedFirst;
  if (updatedFirst === null && updatedSecond !== null) return updatedSecond;
  return splitNode(
    node.split.axis,
    node.split.ratio,
    updatedFirst!,
    updatedSecond!,
    node.split.id,
  );
}

/** Updates the split ratio for `splitID`, clamping to `[minRatio, 1 - minRatio]` and optionally snapping. */
export function updatingSplitRatio(
  node: SplitNode,
  splitID: string,
  proposedRatio: number,
  minRatio = 0.12,
  snapStep?: number,
): SplitNode {
  if (isLeafNode(node) || !Number.isFinite(proposedRatio)) return node;

  if (node.split.id === splitID) {
    const safeMin = Number.isFinite(minRatio) ? minRatio : 0.12;
    const bound = Math.min(Math.max(safeMin, 0.05), 0.45);
    let candidate = proposedRatio;
    if (snapStep !== undefined && Number.isFinite(snapStep) && snapStep > 0) {
      candidate = Math.round(candidate / snapStep) * snapStep;
    }
    const clamped = Math.min(Math.max(candidate, bound), 1.0 - bound);
    return splitNode(
      node.split.axis,
      clamped,
      node.split.first,
      node.split.second,
      node.split.id,
    );
  }

  return splitNode(
    node.split.axis,
    node.split.ratio,
    updatingSplitRatio(node.split.first, splitID, proposedRatio, minRatio, snapStep),
    updatingSplitRatio(node.split.second, splitID, proposedRatio, minRatio, snapStep),
    node.split.id,
  );
}

function trackWeight(node: SplitNode, axis: TrackAxis): number {
  if (isLeafNode(node)) return 1;
  if (node.split.axis === axis) {
    return trackWeight(node.split.first, axis) + trackWeight(node.split.second, axis);
  }
  return Math.max(
    trackWeight(node.split.first, axis),
    trackWeight(node.split.second, axis),
  );
}

/** Rebalances split ratios proportionally to track counts along each split's axis. */
export function equalizeSplitNode(node: SplitNode): SplitNode {
  if (isLeafNode(node)) return node;
  const eqFirst = equalizeSplitNode(node.split.first);
  const eqSecond = equalizeSplitNode(node.split.second);
  const firstWeight = trackWeight(eqFirst, node.split.axis);
  const secondWeight = trackWeight(eqSecond, node.split.axis);
  const ratio = firstWeight / Math.max(1.0, firstWeight + secondWeight);
  return splitNode(node.split.axis, ratio, eqFirst, eqSecond, node.split.id);
}

export function splitNodesEqual(a: SplitNode | null | undefined, b: SplitNode | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (isLeafNode(a) && isLeafNode(b)) {
    return a.leaf.id === b.leaf.id;
  }
  if (isSplitNode(a) && isSplitNode(b)) {
    return (
      a.split.id === b.split.id &&
      a.split.axis === b.split.axis &&
      Math.abs(a.split.ratio - b.split.ratio) < 1e-12 &&
      splitNodesEqual(a.split.first, b.split.first) &&
      splitNodesEqual(a.split.second, b.split.second)
    );
  }
  return false;
}

// MARK: - Built-in Mosaic Templates

/** 62% left main window + 38% right column split into 2 stacked tiles. */
export function focusAndStack(): SplitNode {
  return splitNode(
    "column",
    0.62,
    leafNode(),
    splitNode("row", 0.5, leafNode(), leafNode()),
  );
}

/** 25% left (2 stacked) | 50% center full-height hero | 25% right (2 stacked). */
export function ultrawideBento(): SplitNode {
  return splitNode(
    "column",
    0.25,
    splitNode("row", 0.5, leafNode(), leafNode()),
    splitNode(
      "column",
      2.0 / 3.0,
      leafNode(),
      splitNode("row", 0.5, leafNode(), leafNode()),
    ),
  );
}

/** 62% top main tile + 38% bottom row split into 3 equal tiles. */
export function dashboardOnePlusThree(): SplitNode {
  return splitNode(
    "row",
    0.62,
    leafNode(),
    splitNode(
      "column",
      1.0 / 3.0,
      leafNode(),
      splitNode("column", 0.5, leafNode(), leafNode()),
    ),
  );
}

/** Converts a regular `rows × columns` grid with explicit divider fractions into an equivalent `SplitNode` tree. */
export function splitNodeFromRegularGrid(
  columnDividers: readonly number[],
  rowDividers: readonly number[],
): SplitNode {
  const colEdges = [0.0, ...columnDividers, 1.0];
  const rowEdges = [0.0, ...rowDividers, 1.0];

  function buildRows(edges: number[]): SplitNode {
    if (edges.length <= 2) return leafNode();
    const total = edges[edges.length - 1]! - edges[0]!;
    const firstSpan = edges[1]! - edges[0]!;
    const ratio = total > 0 ? firstSpan / total : 0.5;
    return splitNode("row", ratio, leafNode(), buildRows(edges.slice(1)));
  }

  function buildColumns(cEdges: number[]): SplitNode {
    if (cEdges.length <= 2) return buildRows(rowEdges);
    const total = cEdges[cEdges.length - 1]! - cEdges[0]!;
    const firstSpan = cEdges[1]! - cEdges[0]!;
    const ratio = total > 0 ? firstSpan / total : 0.5;
    return splitNode("column", ratio, buildRows(rowEdges), buildColumns(cEdges.slice(1)));
  }

  return buildColumns(colEdges);
}

import { type Rect, rectsEqual } from "../geometry/rect.js";

/**
 * Bounded per-window undo stack with LRU eviction for restoring pre-snap window frames.
 */
export class WindowFrameHistory<WindowKey = string> {
  readonly maxEntriesPerWindow: number;
  readonly maxTrackedWindows: number;
  private readonly stacks = new Map<WindowKey, Rect[]>();

  constructor(maxEntriesPerWindow = 20, maxTrackedWindows = 200) {
    this.maxEntriesPerWindow = Math.max(1, Math.floor(maxEntriesPerWindow));
    this.maxTrackedWindows = Math.max(1, Math.floor(maxTrackedWindows));
  }

  /** Records `frame` for `key`, skipping consecutive duplicates (within 1px tolerance). */
  record(frame: Rect, key: WindowKey): void {
    const stack = this.stacks.get(key) ?? [];
    const last = stack[stack.length - 1];
    if (last && rectsEqual(last, frame, 1.0)) {
      this.touch(key, stack);
      return;
    }
    stack.push(frame);
    if (stack.length > this.maxEntriesPerWindow) {
      stack.splice(0, stack.length - this.maxEntriesPerWindow);
    }
    this.touch(key, stack);
    this.evictIfNeeded();
  }

  /** Pops and returns the most recently recorded pre-snap frame for `key`. */
  popLast(key: WindowKey): Rect | null {
    const stack = this.stacks.get(key);
    if (!stack || stack.length === 0) return null;
    const last = stack.pop()!;
    if (stack.length === 0) {
      this.stacks.delete(key);
    } else {
      this.touch(key, stack);
    }
    return last;
  }

  canUndo(key: WindowKey): boolean {
    const stack = this.stacks.get(key);
    return stack !== undefined && stack.length > 0;
  }

  get trackedWindowCount(): number {
    return this.stacks.size;
  }

  clear(key: WindowKey): void {
    this.stacks.delete(key);
  }

  /** Removes all history entries whose keys match `predicate` (e.g. closed windows/PIDs). */
  clearWhere(predicate: (key: WindowKey) => boolean): void {
    for (const key of Array.from(this.stacks.keys())) {
      if (predicate(key)) {
        this.stacks.delete(key);
      }
    }
  }

  clearAll(): void {
    this.stacks.clear();
  }

  private touch(key: WindowKey, stack: Rect[]): void {
    this.stacks.delete(key);
    this.stacks.set(key, stack);
  }

  private evictIfNeeded(): void {
    while (this.stacks.size > this.maxTrackedWindows) {
      const oldestKey = this.stacks.keys().next().value;
      if (oldestKey === undefined) break;
      this.stacks.delete(oldestKey);
    }
  }
}

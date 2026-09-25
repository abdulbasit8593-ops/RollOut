/**
 * The Studio's DOCK LAYOUT (2026-09-13): which pane sits where. A layout is a
 * tree — a split (row or column, with the fraction each child takes) whose
 * leaves are the four panes: media (the pool), details (the selected clip's
 * properties), player (the preview), timeline. Presets are the layouts CapCut
 * offers; the default is CapCut's own — media and details over the timeline
 * on the left, the player the whole height on the right (the timeline never
 * cuts into the player). Every operation here is PURE: the
 * store keeps the tree, the commands call these, the view renders the tree.
 * Words: a "path" is the list of child indexes from the root to a split.
 */
export type PaneId = "media" | "details" | "player" | "timeline";
export const PANE_IDS: readonly PaneId[] = ["media", "details", "player", "timeline"];
export const PANE_TITLES: Record<PaneId, string> = { media: "Media", details: "Details", player: "Player", timeline: "Timeline" };

export type LayoutNode = { kind: "pane"; pane: PaneId } | { kind: "split"; dir: "row" | "column"; children: LayoutNode[]; sizes: number[] };

export interface LayoutPreset {
  id: string;
  name: string;
  /** one line for the picker */
  hint: string;
  root: LayoutNode;
}

const pane = (p: PaneId): LayoutNode => ({ kind: "pane", pane: p });
const split = (dir: "row" | "column", children: LayoutNode[], sizes: number[]): LayoutNode => ({ kind: "split", dir, children, sizes });

export const LAYOUT_PRESETS: readonly LayoutPreset[] = [
  {
    id: "capcut",
    name: "Default",
    hint: "CapCut — media and details over the timeline; the player takes the whole height on the right",
    root: split("row", [split("column", [split("row", [pane("media"), pane("details")], [0.58, 0.42]), pane("timeline")], [0.5, 0.5]), pane("player")], [0.66, 0.34]),
  },
  {
    id: "timeline",
    name: "Timeline",
    hint: "a tall timeline; the player and the details share a short top row",
    root: split("column", [split("row", [pane("player"), pane("details"), pane("media")], [0.4, 0.3, 0.3]), pane("timeline")], [0.38, 0.62]),
  },
  {
    id: "player",
    name: "Player",
    hint: "a big player on the right; media over the timeline on the left",
    root: split("row", [split("column", [pane("media"), pane("timeline")], [0.45, 0.55]), split("column", [pane("player"), pane("details")], [0.62, 0.38])], [0.55, 0.45]),
  },
  {
    id: "classic",
    name: "Classic",
    hint: "the pool left, the player over the details right, the timeline below (the earlier arrangement)",
    root: split("column", [split("row", [pane("media"), split("column", [pane("player"), pane("details")], [0.6, 0.4])], [0.56, 0.44]), pane("timeline")], [0.52, 0.48]),
  },
];
export const DEFAULT_LAYOUT_ID = "capcut";

export function presetById(id: string): LayoutPreset | undefined {
  return LAYOUT_PRESETS.find((p) => p.id === id);
}

/** every pane exactly once, every split with as many sizes as children, sizes positive */
export function validateLayout(root: LayoutNode): string | null {
  const seen: PaneId[] = [];
  const walk = (n: LayoutNode): string | null => {
    if (n.kind === "pane") {
      if (!PANE_IDS.includes(n.pane)) return `unknown pane "${n.pane}"`;
      if (seen.includes(n.pane)) return `pane "${n.pane}" appears twice`;
      seen.push(n.pane);
      return null;
    }
    if (n.children.length < 2) return "a split needs at least two children";
    if (n.sizes.length !== n.children.length) return "a split needs one size per child";
    if (n.sizes.some((s) => !(s > 0))) return "every size must be positive";
    for (const c of n.children) {
      const e = walk(c);
      if (e) return e;
    }
    return null;
  };
  const e = walk(root);
  if (e) return e;
  const missing = PANE_IDS.filter((p) => !seen.includes(p));
  return missing.length ? `missing pane(s): ${missing.join(", ")}` : null;
}

const MIN_FRACTION = 0.1;

/** fractions that sum to 1, none below the minimum (so a pane can never be dragged away): the ones under the
 *  floor are pinned at it and the rest share what remains, in proportion */
export function normalizeSizes(sizes: number[]): number[] {
  const n = sizes.length;
  let s = sizes.map((v) => (Number.isFinite(v) && v > 0 ? v : MIN_FRACTION));
  const sum = s.reduce((a, b) => a + b, 0);
  s = s.map((v) => v / sum);
  const pinned = new Set<number>();
  for (let iter = 0; iter < n; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      if (!pinned.has(i) && s[i] < MIN_FRACTION) {
        s[i] = MIN_FRACTION;
        pinned.add(i);
        changed = true;
      }
    }
    if (!changed) break;
    const free = s.map((_, i) => i).filter((i) => !pinned.has(i));
    const freeSum = free.reduce((a, i) => a + s[i], 0);
    const room = 1 - MIN_FRACTION * pinned.size;
    for (const i of free) s[i] = freeSum > 0 ? (s[i] / freeSum) * room : room / free.length;
  }
  return s.map((v) => Math.round(v * 10000) / 10000);
}

function splitAt(root: LayoutNode, path: number[]): LayoutNode & { kind: "split" } {
  let n = root;
  for (const i of path) {
    if (n.kind !== "split" || !n.children[i]) throw new Error(`no split at path [${path.join(",")}]`);
    n = n.children[i];
  }
  if (n.kind !== "split") throw new Error(`the node at path [${path.join(",")}] is a pane, not a split`);
  return n;
}

/** a new tree with the split at `path` resized */
export function setSplitSizes(root: LayoutNode, path: number[], sizes: number[]): LayoutNode {
  const target = splitAt(root, path);
  if (sizes.length !== target.children.length) throw new Error(`the split at [${path.join(",")}] has ${target.children.length} children, not ${sizes.length}`);
  const next = normalizeSizes(sizes);
  const rebuild = (n: LayoutNode, p: number[]): LayoutNode => {
    if (n.kind === "pane") return n;
    if (p.length === 0) return { ...n, sizes: next };
    return { ...n, children: n.children.map((c, i) => (i === p[0] ? rebuild(c, p.slice(1)) : c)) };
  };
  return rebuild(root, path);
}

/** move the divider after child `index` by `delta` (a fraction of the split's length): the two neighbours trade the space */
export function dragDivider(root: LayoutNode, path: number[], index: number, delta: number): LayoutNode {
  const target = splitAt(root, path);
  if (index < 0 || index >= target.children.length - 1) throw new Error("no divider at that index");
  const sizes = [...target.sizes];
  const a = sizes[index] + delta;
  const b = sizes[index + 1] - delta;
  // never below the minimum — the drag stops at the edge instead of collapsing a pane
  const d = a < MIN_FRACTION ? delta + (MIN_FRACTION - a) : b < MIN_FRACTION ? delta - (MIN_FRACTION - b) : delta;
  sizes[index] = target.sizes[index] + d;
  sizes[index + 1] = target.sizes[index + 1] - d;
  return setSplitSizes(root, path, sizes);
}

/** the two panes trade places; the tree shape and the sizes stay */
export function swapPanes(root: LayoutNode, a: PaneId, b: PaneId): LayoutNode {
  if (a === b) return root;
  const rebuild = (n: LayoutNode): LayoutNode => {
    if (n.kind === "pane") return n.pane === a ? pane(b) : n.pane === b ? pane(a) : n;
    return { ...n, children: n.children.map(rebuild) };
  };
  return rebuild(root);
}

/** the panes in reading order */
export function panesOf(root: LayoutNode): PaneId[] {
  return root.kind === "pane" ? [root.pane] : root.children.flatMap(panesOf);
}

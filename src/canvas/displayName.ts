/**
 * ONE derived name for a node (FP1-2, pack §4) — the Inspector header,
 * fullscreen, `graph.get` (and the Navigator in FP1-4) all call this, never
 * their own `data.name ?? …` chain. The rules, in order:
 *   1. `data.name` when the user (or the kit, for result cards) set one;
 *   2. a generator: the first 8 words of its prompt (an ellipsis when longer);
 *   3. a result card: its parent generator's display name + ` · n` (its seq);
 *   4. an asset: its file name; a text label: its first line;
 *   5. an EMPTY generator: "Untitled image/video generator" (by its out port's
 *      data type), flagged `derived` so the header can render it muted; a
 *      generator that puts out anything else (a transcriber) names its type.
 * Kind decisions come from the node-type MANIFEST (category + out-port data
 * type), never from a type literal — a plugin's generator gets the same
 * treatment as the built-in ones.
 */
import { getNodeType, type NodeLike } from "../kernel/registry/nodeTypes";
import "./nodeManifests"; // the core manifests register at module evaluation (the categories below need them)

export interface DisplayName {
  text: string;
  /** true when nothing user-set produced the text — render it muted */
  derived: boolean;
}

const PROMPT_WORDS = 8;

function firstWords(s: string, n: number): string {
  const words = s.split(/\s+/).filter(Boolean);
  return words.length > n ? `${words.slice(0, n).join(" ")}…` : words.join(" ");
}

/** `lookup` resolves a result card's parent generator (graph.get and the Inspector pass the canvas's nodes). */
export function displayName(node: NodeLike, lookup?: (id: string) => NodeLike | undefined, depth = 0): DisplayName {
  const d = node.data ?? {};
  const own = typeof d.name === "string" ? d.name.trim() : "";
  if (own) return { text: own, derived: false };
  const m = getNodeType(node.type);
  switch (m?.category) {
    case "generators": {
      const prompt = typeof d.prompt === "string" ? d.prompt.trim() : "";
      if (prompt) return { text: firstWords(prompt, PROMPT_WORDS), derived: true };
      const out = m!.ports.find((p) => p.direction === "out")?.dataType;
      if (out === "video" || out === "image") return { text: `Untitled ${out} generator`, derived: true };
      return { text: m!.name, derived: true };
    }
    case "results": {
      // one hop up, never further: a corrupt genId chain (a card naming a card) must not recurse
      const parent = typeof d.genId === "string" && lookup && depth === 0 && d.genId !== node.id ? lookup(d.genId) : undefined;
      const base = parent ? displayName(parent, lookup, depth + 1).text : "Result";
      return { text: typeof d.seq === "number" ? `${base} · ${d.seq}` : base, derived: true };
    }
    case "notes": {
      const line = (typeof d.text === "string" ? d.text : "").split(/\r?\n/).map((l) => l.trim()).find(Boolean);
      return { text: line ?? "Untitled text", derived: true };
    }
    default:
      // an asset always carries its file name (rule 1); anything else names its type — never blank
      return { text: m?.name ?? node.type ?? node.id, derived: true };
  }
}

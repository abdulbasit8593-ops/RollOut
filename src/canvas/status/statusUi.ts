/**
 * Which status a node type shows, read from its MANIFEST (`ui.status`, the
 * node UI contract in src/kernel/protocol/nodeUi.ts) — never from a type id.
 *
 * While the node types have not declared `ui.status` yet (the shell steps
 * add it with each family), a type that says nothing falls back by what the
 * manifest DOES say: a media or result card, or a type with a registered
 * executor, can have a run on it, so it shows problems; anything else (a
 * note, a generator — whose runs name the result cards, never itself) shows
 * nothing. A declared `ui.status` always wins, including `pill: "none"`.
 */
import { getNodeType } from "../../kernel/registry/nodeTypes";
import { hasExecutor } from "../../kernel/registry/executors";
import type { StatusMode } from "./presentation";

export interface NodeStatusUi {
  /** the pill mode, or none = the type never shows a status */
  pill: StatusMode | "none";
  orphan?: "interrupted";
  verb?: string;
}

const NONE: NodeStatusUi = Object.freeze({ pill: "none" });
const PROBLEMS: NodeStatusUi = Object.freeze({ pill: "problems" });

export function statusUiFor(type: string | undefined): NodeStatusUi {
  if (!type) return NONE;
  const m = getNodeType(type);
  if (!m) return NONE; // an unknown type (I20) draws no status
  const declared = m.ui.status;
  if (declared) return { pill: declared.pill, ...(declared.orphan ? { orphan: declared.orphan } : {}), ...(declared.verb ? { verb: declared.verb } : {}) };
  if (m.category === "media" || m.category === "results" || hasExecutor(type)) return PROBLEMS;
  return NONE;
}

/** true when the type can show a status at all (a Navigator row subscribes only then) */
export const hasStatusUi = (type: string | undefined): boolean => statusUiFor(type).pill !== "none";

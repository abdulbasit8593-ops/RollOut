/**
 * The card's ONE header (the node standard, S3 part 2). Two variants only,
 * declared by the manifest (`ui.header.variant`):
 * - `bar`     — a 28 px row at the top of the box (HEADER_BAR_H; the body sits below it);
 * - `overlay` — the title and chips over the picture's bottom gradient.
 * It draws the icon (a Phosphor NAME resolved by icons.ts; `iconSize: "large"`
 * = the 22 px filled kind icon of a generator), the title (`displayName(node)`,
 * muted when derived — or the type's name; `title: "none"` draws no title and
 * the chips sit flush in the right corner), the chips (a chip may carry a
 * one-letter tile — the model chip's provider letter), and the status pill slot. A body never draws a header, a name
 * or a status word.
 *
 * Chips come from two places, in this order:
 * - the manifest's declarative `chips` (`chipsOf`): a static `label`, or a
 *   data field in a `format` (text / duration / count / speed / upper), shown
 *   while `when` holds — an empty field shows the label, or nothing;
 * - the chips FUNCTION the manifest names (`chipsFn`, registered in code by
 *   the plugin — `registerChipsFn`), for anything a JSON rule cannot say; it
 *   also reads the card's plugin facts (`facts.ext`), so a chip can follow the
 *   run registry (a generator's "2 running").
 */
import type { ReactNode } from "react";
import type { NodeTypeManifest } from "../../kernel/protocol/manifests";
import { matchesCond, type Chip, type ChipSpec } from "../../kernel/protocol/nodeUi";
import { getChipsFn, type NodeLike } from "../../kernel/registry/nodeTypes";
import { canvasIndex } from "../../state/canvasIndex";
import { formatDuration } from "../../utils/format";
import { displayName } from "../displayName";
import { nodeIcon } from "./icons";

type Data = Readonly<Record<string, unknown>>;

const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || v === "" || (typeof v === "number" && !Number.isFinite(v)) || (Array.isArray(v) && v.length === 0);

/** One declarative chip's text from the node's data; null = the chip is not shown (pure). */
export function chipText(spec: ChipSpec, data: Data): string | null {
  if (!matchesCond(spec.when, data)) return null;
  if (spec.fromData === undefined) return spec.label ?? null;
  const v = data[spec.fromData];
  if (isEmpty(v)) return spec.label ?? null;
  switch (spec.format ?? "text") {
    case "duration":
      return typeof v === "number" ? formatDuration(v) || null : (spec.label ?? null);
    case "count":
      return Array.isArray(v) ? String(v.length) : typeof v === "number" ? String(Math.round(v)) : (spec.label ?? null);
    case "speed":
      return typeof v === "number" ? `${Math.round(v * 100) / 100}×` : (spec.label ?? null);
    case "upper":
      return String(v).toUpperCase();
    default:
      return typeof v === "object" ? (spec.label ?? null) : String(v);
  }
}

/** Declarative chips (a manifest's `chips` or `tags`) evaluated against the data (pure). */
export function specChips(specs: readonly ChipSpec[] | undefined, data: Data): Chip[] {
  const out: Chip[] = [];
  for (const s of specs ?? []) {
    const label = chipText(s, data);
    if (label === null) continue;
    out.push({ id: s.id, label, ...(s.tone ? { tone: s.tone } : {}), ...(s.title ? { title: s.title } : {}) });
  }
  return out;
}

/** Every header chip of a card: the declarative ones, then the chips function's, which also reads the card's plugin facts (pure). */
export function chipsOf(m: NodeTypeManifest, node: NodeLike, ext?: Readonly<Record<string, unknown>>): Chip[] {
  const data = (node.data ?? {}) as Data;
  const out = specChips(m.ui.header?.chips, data);
  const fn = getChipsFn(m.ui.header?.chipsFn);
  if (fn) out.push(...fn(node, ext));
  return out;
}

/** The header title: the type's name for a note-like header, else the one derived display name. */
export function headerTitle(m: NodeTypeManifest | undefined, node: NodeLike): { text: string; derived: boolean } {
  if (!m) return { text: node.type ?? "unknown", derived: false };
  if (m.ui.header?.title === "typeName") return { text: m.name, derived: false };
  // a result card names its generator: one hop through the graph index (read, not subscribed — the title follows the card's own renders)
  return displayName(node, (id) => canvasIndex.current().contentById.get(id));
}

export function ChipView({ chip }: { chip: Chip }) {
  return (
    <span className="ns-chip" data-tone={chip.tone ?? "default"} title={chip.title}>
      {chip.tile && <i className="ns-chip-tile">{chip.tile}</i>}
      {chip.label}
    </span>
  );
}

export interface HeaderProps {
  manifest: NodeTypeManifest | undefined;
  node: NodeLike;
  variant: "bar" | "overlay";
  /** the icon NAME (the manifest's, or the placeholder's) */
  icon?: string;
  /** the status pill (StatusPill renders nothing for a healthy card) */
  status?: ReactNode;
  /** the card's plugin facts (`facts.ext`) the chips function may read — a generator's running count */
  ext?: Readonly<Record<string, unknown>>;
}

export function Header({ manifest, node, variant, icon, status, ext }: HeaderProps) {
  const Icon = nodeIcon(icon ?? manifest?.ui.header?.icon);
  // `title: "none"` (a generator): the kind icon and the chips only — the chips sit flush in the right corner
  const title = manifest?.ui.header?.title === "none" ? null : headerTitle(manifest, node);
  const large = manifest?.ui.header?.iconSize === "large";
  const chips = manifest ? chipsOf(manifest, node, ext) : [];
  const tone = manifest?.ui.header?.tone ?? "default";
  // a bar whose card declares corner badges leaves them room — one 24 px slot per DECLARED badge (a static per-type rule: no
  // render follows a badge)
  const badges = variant === "bar" ? Math.min(5, manifest?.ui.badges?.length ?? 0) : 0;
  return (
    <div className={`ns-head ns-head-${variant}${badges > 0 ? " has-badges" : ""}${title ? "" : " no-title"}`} data-tone={tone} data-badges={badges > 1 ? badges : undefined}>
      {Icon && <Icon className={`ns-head-icon${large ? " is-large" : ""}`} size={large ? 22 : 13} weight={large ? "fill" : "regular"} aria-hidden />}
      {title && <span className={`ns-title${title.derived ? " is-derived" : ""}`}>{title.text}</span>}
      {chips.map((c) => (
        <ChipView key={c.id} chip={c} />
      ))}
      {status}
    </div>
  );
}

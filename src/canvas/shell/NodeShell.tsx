/**
 * THE node shell (the node standard, S3 part 2): one component draws every
 * card whose manifest declares `ui.size` AND `ui.header`
 * (`rendersOnShell`, src/canvas/createNode.ts — the same test that decides
 * whether a node carries declared `handles`, so the DOM ports and React
 * Flow's handles always come from one `portLayout`).
 *
 *   .ns                    the React Flow box IS the card (100 % of it); the ring is its ::after
 *     .ns-card             clips, `contain: strict`, the average colour behind everything; its hairline is its
 *                          own 1 px border (its layers keep the box's coordinates; the clip hides their outer pixel)
 *       .ns-head (bar)     icon, title, chips, status pill (Header.tsx)
 *       .card-media        the picture / hover video / waveform (CardMedia — a SHELL layer:
 *                          a still ↔ live swap never remounts the picture)
 *       .ns-content        the STILL body (pure) or the LIVE body (interactive)
 *       .ns-plate          a card born for a run whose media is not there: the status over the body
 *                          (glyph, label, a failure's reason; Cancel on a live card) — the header's
 *                          pill steps aside while the plate speaks
 *       .ns-kind           a media card's kind mark (image / video / audio) in the picture's top-left corner
 *       .ns-head (overlay) title + chips over the picture's bottom
 *       .ns-tags           the manifest's tags over the picture's top-left
 *     .ns-badges           stack / like / pick / fullscreen (Badges.tsx)
 *     ports                the only <Handle>s (Ports.tsx), siblings of the card so it never clips them
 *
 * Tiers (nodeLive.ts): a card renders its LIVE body only while it is
 * selected (≤ LIVE_SELECT_MAX), hovered with intent, edited, dragged or has a
 * popover open; otherwise its STILL body — or no body at all (the picture
 * alone, or the header alone). The level of detail is a class on the React
 * Flow root (lod.ts) and CSS; a mounted card never re-renders for it.
 *
 * The TILE (rebuild step R): React Flow mounts a card when it scrolls into
 * view. A card that mounts while the canvas is at its low level of detail
 * (`canvasLod()`: zoomed out below 0.25, where CSS shows every card as its
 * colour) renders only what that level shows — the box, the colour, the
 * ring (CSS) and its port ANCHORS (React Flow re-measures a mounting card and
 * keeps the handles it finds; plain elements with the handle classes and
 * data, `PortAnchors` — no `<Handle>`, so no React Flow store selector per
 * port on every viewport frame) — and becomes the full card, ONCE, when the
 * level goes back to full. Panning a zoomed-out canvas therefore mounts bare
 * tiles, never headers, pictures, bodies or Handles nobody can see (and
 * FlowCanvas hands React Flow no arrows at that level).
 *
 * A node whose type is NOT registered (I20) takes the placeholder path: its
 * stored box (or UNKNOWN_BOX), a bar header with the type id, ports from the
 * handles its stored edges name (`facts.handlesUsed`), and the placeholder
 * body (`UnknownStill` / `UnknownLive` when registered, else the generic
 * placeholder still). Its size and data are never touched.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { NodeProps } from "@xyflow/react";
import type { NodeTypeManifest } from "../../kernel/protocol/manifests";
import { bodyRect, HEADER_BAR_H, portLayout, portLayoutForHandles, sizeFor, UNKNOWN_BOX, type Box, type Rect } from "../../kernel/registry/nodeGeometry";
import { getNodeType } from "../../kernel/registry/nodeTypes";
import { handleOf } from "../../kernel/media/pool";
import { useNodeFacts } from "../../state/useCanvasIndex";
import { canvasIndex } from "../../state/canvasIndex";
import { CardMedia } from "../../media/card/CardMedia";
import { cardMediaOf, withSourceFallback } from "../../media/card/cardMediaOf";
import { cardHover } from "../../media/card/cardHover";
import { CancelRunButton, StatusPill, StatusGlyphIcon } from "../status/StatusPill";
import { nodeStatusPresentation } from "../status/presentation";
import { statusUiFor } from "../status/statusUi";
import { useNodeStatus } from "../status/useNodeStatus";
import { log } from "../../plugins/terminal/store";
import { nodeComponent, useNodeComponentsVersion } from "../nodeComponents";
import { rendersOnShell } from "../createNode";
import { Header, specChips } from "./Header";
import { PortAnchors, Ports } from "./Ports";
import { Badges } from "./Badges";
import { NodePopoverPortal, useNodePopover } from "./NodePopover";
import { DEFAULT_LIVE_ON, setNodeEditing, useLive, type LiveCause } from "./nodeLive";
import { PlaceholderStill, stillComponent } from "./stillBodies";
import { PLACEHOLDER_NODE_ICON } from "./icons";
import { commitAutoSize, isAutoSized, isAutoWidth } from "./autoHeight";
import { PLACEHOLDER_LIVE, PLACEHOLDER_STILL, type BodyProps, type LiveBodyProps } from "./types";
import { canvasLod, onCanvasLod } from "./lod";

export { PLACEHOLDER_LIVE, PLACEHOLDER_STILL } from "./types";

type Data = Record<string, unknown>;

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * What KIND of card this is, for the stylesheet (`data-kind` on the box): a generator is `gen-<what it puts out>`
 * (gen-image, gen-video), any other card its `data.kind` (a media card: image / video / audio) else what its out port
 * puts out (image, video, transcript, sequence). The zoomed-out tile draws the kind's glyph instead of a flat colour;
 * a media card wears it as its kind mark. Pure.
 */
export function cardKind(m: NodeTypeManifest | undefined, data: Data): string | undefined {
  if (!m) return undefined;
  const out = m.ports.find((p) => p.direction === "out")?.dataType;
  if (m.category === "generators") return out ? `gen-${out}` : undefined;
  if (typeof data.kind === "string" && data.kind) return data.kind;
  return out;
}

/** The card's box: React Flow's dimensions (the declared box mirrored into `measured`), else the manifest's, else UNKNOWN_BOX (pure). */
export function shellBox(m: NodeTypeManifest | undefined, data: Data, width: unknown, height: unknown): Box {
  if (positive(width) && positive(height)) return { w: width, h: height };
  return (m && sizeFor(m, data)) ?? { w: UNKNOWN_BOX.w, h: UNKNOWN_BOX.h };
}

/**
 * The node's STORED type. React Flow renders a type absent from its table through the `default` lane and passes
 * `type: "default"`, so the I20 placeholder reads the real id from the graph index (read, not subscribed: a
 * node's type never changes under its id) — its header names the missing type, never "default".
 */
export function storedTypeOf(id: string, type: string | undefined): string | undefined {
  return type === "default" ? (canvasIndex.current().nodeById.get(id)?.type ?? type) : type;
}

/** The manifest this card renders from, re-read when a plugin (un)registers a type or a component. */
function useManifest(type: string | undefined): NodeTypeManifest | undefined {
  const version = useNodeComponentsVersion(); // the registry's change signal
  return useMemo(() => (version >= 0 ? getNodeType(type) : undefined), [type, version]);
}

function LiveHost({ Live, props, enteredBy }: { Live: ComponentType<LiveBodyProps>; props: BodyProps; enteredBy: LiveCause | null }) {
  const popover = useNodePopover(props.id);
  const setEditing = useCallback((on: boolean) => setNodeEditing(props.id, on), [props.id]);
  return (
    <>
      <Live {...props} popover={popover} setEditing={setEditing} enteredBy={enteredBy} />
      <NodePopoverPortal nodeId={props.id} />
    </>
  );
}

function NodeShellInner(p: NodeProps) {
  const { id, selected, dragging } = p;
  // a type that stopped declaring its card renders as a placeholder until the table re-routes it
  const { type, data, manifest, facts, box, places } = useShellFrame(p);
  const liveOn = manifest?.ui.liveOn ?? DEFAULT_LIVE_ON;
  const live = useLive(id, selected, dragging, liveOn);

  const body: Rect = useMemo(() => (manifest ? bodyRect(manifest, box, data) : { x: 0, y: HEADER_BAR_H, w: box.w, h: Math.max(0, box.h - HEADER_BAR_H) }), [manifest, box, data]);

  const sUi = statusUiFor(manifest ? type : undefined);
  const hasMedia = handleOf(data as { blobKey?: string; path?: string; ephemeral?: boolean }) !== null;
  const status = useNodeStatus(id, data.lastRun, { hasMedia, ...(sUi.orphan ? { orphan: sUi.orphan } : {}) });

  const node = useMemo(() => ({ id, type, data }), [id, type, data]);
  const media = manifest?.ui.media;
  // a deck (a sequence card's clip posters) is drawn by the type's bodies: the media layer draws a picture or a waveform only
  const own = media && ((media.picture !== "none" && media.picture !== "deck") || media.wave) ? cardMediaOf(node) : null;
  // a mirrored sound card with no bytes of its own draws its source card's (ui.media.sourceFallback — the Audio card)
  const fallback = media?.sourceFallback ? facts.source : null;
  const source = useMemo(() => (own && fallback ? withSourceFallback(own, fallback) : own), [own, fallback]);
  const variant = manifest ? (manifest.ui.header?.variant ?? "none") : "bar";

  const bodyProps: BodyProps = useMemo(
    () => ({ id, type: type ?? "", data, manifest, box, body, facts, status, selected }),
    [id, type, data, manifest, box, body, facts, status, selected],
  );
  const Live = live.live ? (nodeComponent(manifest ? manifest.ui.component : PLACEHOLDER_LIVE) as ComponentType<LiveBodyProps> | undefined) : undefined;
  const Still = !Live ? (manifest ? (manifest.ui.still ? stillComponent(nodeComponent(manifest.ui.still)) : undefined) : stillComponent(nodeComponent(PLACEHOLDER_STILL) ?? PlaceholderStill)) : undefined;

  // hover intent: the ONE app instance (cardHover) — it also starts the hover video; the shell feeds it for the whole card
  const feedsHover = liveOn.includes("hover") || media?.hover === "video";
  const intent = feedsHover ? cardHover() : null;
  const hoverHandlers = intent
    ? {
        onPointerEnter: (e: React.PointerEvent) => intent.enter(id, e.clientX, e.clientY),
        onPointerMove: (e: React.PointerEvent) => intent.move(id, e.clientX, e.clientY),
        onPointerLeave: () => intent.leave(id),
      }
    : {};
  useEffect(() => (intent ? () => intent.leave(id) : undefined), [intent, id]);

  // the one measured size: an `auto` card's live body reports its content height (never while still)
  const contentRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const auto = !!manifest && isAutoSized(type, data);
  const autoW = auto && isAutoWidth(type, data);
  useEffect(() => {
    if (!live.live || !auto || typeof ResizeObserver === "undefined") return;
    const el = contentRef.current?.firstElementChild as HTMLElement | null | undefined;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      // a width-fitting card's root is as wide as its content (styles.css `.txt-live`): +2 px keeps a fractional glyph width from wrapping
      commitAutoSize(id, { h: body.y + el.scrollHeight, ...(autoW ? { w: el.scrollWidth + 2 } : {}) });
    };
    const ro = new ResizeObserver(() => {
      if (!raf) raf = requestAnimationFrame(measure);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [live.live, auto, autoW, id, body.y]);

  // dev only: a card whose content overflows its declared box is narrated once (the box is the card)
  useEffect(() => {
    if (!import.meta.env.DEV || !live.live) return;
    const raf = requestAnimationFrame(() => {
      const el = cardRef.current;
      if (!el) return;
      const wide = el.scrollWidth > el.clientWidth + 1;
      const tall = !auto && el.scrollHeight > el.clientHeight + 1;
      if (wide || tall) warnOverflow(type ?? "unknown", `${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight}`);
    });
    return () => cancelAnimationFrame(raf);
  }, [live.live, auto, type]);

  const plate = manifest?.ui.status?.plate && !hasMedia ? nodeStatusPresentation(status, "problems") : null;
  const plated = plate?.show === true;
  // one place speaks for the status: the plate while it covers the body, else the header's pill
  const pill = sUi.pill !== "none" && manifest && !plated ? (
    <StatusPill nodeId={id} variant="card" mode={sUi.pill} lastRun={data.lastRun} hasMedia={hasMedia} {...(sUi.orphan ? { orphan: sUi.orphan } : {})} />
  ) : null;
  const stacked = data.stacked === true;
  const tags = manifest?.ui.tags ? specChips(manifest.ui.tags, data) : [];
  const cardStyle = {
    ["--avg" as string]: typeof data.avgColor === "string" && data.avgColor ? data.avgColor : "var(--card-fallback)",
    ["--body-y" as string]: `${body.y}px`,
    ["--body-h" as string]: `${body.h}px`,
  };
  const placeholderIcon = manifest ? undefined : PLACEHOLDER_NODE_ICON;
  const headTone = manifest?.ui.header?.tone;
  const tone = headTone && headTone !== "default" ? headTone : undefined; // a note-toned header tints the whole card (styles.css)
  const kind = cardKind(manifest, data);

  return (
    <div
      className={`ns ns-h-${variant}${live.live ? " is-live" : ""}${data.dimmed === true ? " is-dimmed" : ""}${manifest ? "" : " is-placeholder"}${manifest?.ui.frame === "none" ? " is-frameless" : ""}`}
      style={manifest ? undefined : { width: box.w, height: box.h }}
      {...hoverHandlers /* on the ROOT: the badges and ports are siblings of .ns-card, and reaching for one must not end the hover that shows it */}
    >
      <div className="ns-card" ref={cardRef} style={cardStyle} data-tone={tone} data-kind={kind}>
        {variant === "bar" && <Header manifest={manifest} node={node} variant="bar" icon={placeholderIcon} status={pill} ext={facts.ext} />}
        {source && <CardMedia nodeId={id} source={source} cssLongEdge={Math.max(body.w, body.h)} feedHover={false} waveMark={false} />}
        {media?.kindMark && kind && <span className="ns-kind" data-kind={kind} title={kind} aria-hidden />}
        {(Live || Still) && (
          <div className="ns-content" ref={contentRef}>
            {Live ? <LiveHost Live={Live} props={bodyProps} enteredBy={live.cause} /> : Still ? <Still {...bodyProps} /> : null}
          </div>
        )}
        {plated && plate && (
          <div className="ns-plate" data-tone={plate.tone} title={plate.detail}>
            <StatusGlyphIcon glyph={plate.glyph} size={14} />
            <span className="ns-plate-label">{plate.label}</span>
            {plate.detail && (plate.tone === "danger" || plate.tone === "warn") && <span className="ns-plate-detail">{plate.detail}</span>}
            {plate.showCancel && live.live && !stacked && <CancelRunButton nodeId={id} runId={status.runId} className="ns-plate-cancel" size={11} label="Cancel" />}
          </div>
        )}
        {variant === "overlay" && <Header manifest={manifest} node={node} variant="overlay" status={pill} ext={facts.ext} />}
        {variant === "none" && pill}
        {tags.length > 0 && (
          <div className="ns-tags">
            {tags.map((t) => (
              <span key={t.id} className="ns-tag" data-tone={t.tone ?? "default"} title={t.title}>
                {t.label}
              </span>
            ))}
          </div>
        )}
      </div>
      <Badges
        nodeId={id}
        badges={manifest?.ui.badges}
        stack={facts.stack}
        liked={data.liked === true}
        picked={data.picked === true}
        stacked={stacked}
        live={live.live && !plated /* like / pick / fullscreen act on media: not while the plate says it is not there */}
      />
      <Ports nodeId={id} places={places} manifest={manifest} handlesUsed={facts.handlesUsed} inPorts={facts.inPorts} live={live.live} />
    </div>
  );
}

/** The card's box, its ports and the manifest they come from (a placeholder: its stored box, the handles its edges name). */
function useShellFrame(p: NodeProps) {
  const type = storedTypeOf(p.id, p.type);
  const data = p.data as Data;
  const m = useManifest(type);
  const manifest = rendersOnShell(m) ? m : undefined;
  const facts = useNodeFacts(p.id);
  const box = useMemo(() => shellBox(manifest, data, p.width, p.height), [manifest, data, p.width, p.height]);
  const places = useMemo(() => (manifest ? portLayout(manifest, data, box) : portLayoutForHandles(facts.handlesUsed, box)), [manifest, data, box, facts.handlesUsed]);
  return { type, data, manifest, facts, box, places };
}

/**
 * The bare TILE a card is while it mounted at the low level of detail: what `lod-low` shows (the box, the colour,
 * the ring) plus the port anchors, and nothing that level hides — no header, picture, body, badges, status or Handle.
 */
function ShellTile(p: NodeProps) {
  const { data, manifest, facts, box, places } = useShellFrame(p);
  const variant = manifest ? (manifest.ui.header?.variant ?? "none") : "bar";
  const headTone = manifest?.ui.header?.tone;
  const tone = headTone && headTone !== "default" ? headTone : undefined;
  const avg = typeof data.avgColor === "string" && data.avgColor ? data.avgColor : "var(--card-fallback)";
  return (
    <div className={`ns ns-h-${variant} is-tile${data.dimmed === true ? " is-dimmed" : ""}${manifest ? "" : " is-placeholder"}${manifest?.ui.frame === "none" ? " is-frameless" : ""}`} style={manifest ? undefined : { width: box.w, height: box.h }}>
      <div className="ns-card" style={{ ["--avg" as string]: avg }} data-tone={tone} data-kind={cardKind(manifest, data)} />
      <PortAnchors nodeId={p.id} places={places} manifest={manifest} handlesUsed={facts.handlesUsed} inPorts={facts.inPorts} />
    </div>
  );
}

/** true while this card MOUNTED at the low level and the level has not gone back to full (then false, for good) */
function useMountedAsTile(): boolean {
  const [tile, setTile] = useState(() => canvasLod() === "low");
  useEffect(() => {
    if (!tile) return;
    if (canvasLod() === "full") {
      setTile(false);
      return;
    }
    return onCanvasLod((lod) => {
      if (lod === "full") setTile(false);
    });
  }, [tile]);
  return tile;
}

function NodeShellRoute(p: NodeProps) {
  return useMountedAsTile() ? <ShellTile {...p} /> : <NodeShellInner {...p} />;
}

const warned = new Set<string>();
function warnOverflow(type: string, detail: string): void {
  if (warned.has(type)) return;
  warned.add(type);
  log("canvas", `${type} overflows its box (${detail}) — a card draws inside its declared size`);
}

/** The one node component of every card on the shell (React Flow's nodeTypes route to it). */
export const NodeShell = memo(NodeShellRoute);

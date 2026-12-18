/**
 * The canvas drawn from the plan (FR-CMP-02) — PURE: a plan, its takes and its marks in, the cards and arrows
 * of ONE section out. Nothing here touches a store, a disk or the DOM; the writer (write.ts) saves what it
 * answers through the controller's builder door (`upsertDerivedCanvas`). The same plan always gives the same
 * graph: ids, types, positions, data and arrows depend on the plan alone.
 *
 * The layout (decided, chapter 19):
 *   one row per slot of the section, in slot order; a row is max(380, 220 × its references) high, rows 80 apart
 *   x = 0      the slot's references, 220 apart
 *   x = 360    the image generator (a slot kind that makes a picture: a sheet's image, a b-roll's start frame)
 *   x = 900    the picture takes (sheet images, start frames, end frames), every 200
 *   x = 900 + 200 × max(picture takes, 2) + 160   the video generator (a b-roll's video, an avatar line)
 *   540 past it  its takes, every 200
 * The arrows come from the typed slots alone — nobody connects ports by hand:
 *   every reference of a slot that has an image generator → its `ref` port
 *   a start frame (a b-roll): the slot's APPROVED frame take, else the pick still standing, else none
 *     → the video generator's `frameFirst` (an end frame, when the slot kind makes one → `frameLast`)
 *   an avatar line (no frame part): its `master` reference, else its `cast` one → `frameFirst`
 * An arrow only ever ends on a port the target's manifest declares.
 *
 * What is never drawn: kept media — a slot kind whose every part is `extra` (an imported kit's `asset` slots)
 * and every `extra` take (a 4K copy, a cleaned picture, an upload) — and a take with no file; they stay in the
 * Storyboard.
 *
 * Ids are deterministic — `pc-<slot>-ref-<ref>`, `pc-<slot>-gen-image|video`, `pc-<slot>-take-<take>`, edges
 * `pe-<source>-<target>-<handle>`; a character outside [A-Za-z0-9_-] becomes `_` — so a redraw can keep what
 * the canvas learned about a card (`carryOver`, `movedPositions`):
 *   - `planAt` (data): where the layout put the card. A card the person moved (position ≠ planAt) keeps its
 *     place on a redraw; every other card follows the layout.
 *   - `planName` (data): the name the builder gave. A different `name` is the person's rename and stays.
 *   - what the canvas learned about the SAME file (the probe's poster, size and colour, an unreadable file's
 *     outcome) and every key the builder does not own (a grade, a trim, tags) survive a redraw.
 */
import type { Edge, Node, XYPosition } from "@xyflow/react";
import { createNode, stripDerived, withGeometry } from "../../../canvas/createNode";
import { persistedEdge } from "../../../state/contentRev";
import { getNodeType } from "../../../kernel/registry/nodeTypes";
import { slotKindOf, type Mark, type PartKind, type Plan, type Reference, type Slot, type Take } from "../../../kernel/protocol/harness";
import type { MediaHandle } from "../../../kernel/protocol/media";
import { defaultImageModelId, defaultVideoModelId } from "../../gen-kit/catalog";
import { generatorTypeId } from "../../gen-kit/nodeTypes";
import { latestStateMark } from "../stages";

/** the decided layout, in canvas units */
export const LAYOUT = {
  refX: 0,
  refStep: 220,
  imageGenX: 360,
  takesX: 900,
  takeStep: 200,
  /** the video generator sits after at least this many picture columns, so it lines up across rows */
  minPictureColumns: 2,
  videoGenGap: 160,
  /** from a generator's x to its first take's x (the image generator's 360 → 900) */
  genToTakes: 540,
  rowMin: 380,
  rowGap: 80,
} as const;

type Data = Record<string, unknown>;

/** the parts an image generator makes, and the parts a video generator makes */
const PICTURE_PARTS: readonly PartKind[] = ["image", "frame", "end"];
const MOTION_PARTS: readonly PartKind[] = ["video", "line"];
/** a part the slot kind does not name sorts after its own parts, in this order */
const DRAWN_PARTS: readonly PartKind[] = [...PICTURE_PARTS, ...MOTION_PARTS];
const ASPECTS = ["16:9", "4:3", "1:1", "3:4", "9:16"] as const;
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv|avi)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg)$/i;

/** an id React Flow is happy with: anything outside [A-Za-z0-9_-] becomes `_` */
export const safeId = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, "_");
export const refNodeId = (slotId: string, refId: string): string => `pc-${safeId(slotId)}-ref-${safeId(refId)}`;
export const genNodeId = (slotId: string, kind: "image" | "video"): string => `pc-${safeId(slotId)}-gen-${kind}`;
export const takeNodeId = (slotId: string, takeId: string): string => `pc-${safeId(slotId)}-take-${safeId(takeId)}`;
export const edgeIdOf = (source: string, target: string, handle: string): string => `pe-${source}-${target}-${handle}`;

const bySlotOrder = (a: Slot, b: Slot): number => a.order - b.order || a.id.localeCompare(b.id, "en", { numeric: true });
const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** A slot is drawn when its kind (in the plan's frozen playbook) makes something other than kept media. */
export function drawsSlot(plan: Plan, slot: Slot): boolean {
  return slotKindOf(plan.playbook.frozen, slot.kind)?.parts.some((p) => p.kind !== "extra") ?? false;
}

/** Kept media: an `extra` take, or any take of a slot whose kind keeps media only (an imported kit's `asset` slots). */
export function isKeptMedia(plan: Plan, slot: Slot, take: Take): boolean {
  return take.part === "extra" || !drawsSlot(plan, slot);
}

/** Where a card's bytes are: a file, or the blob store; null for none (a missing take, or a session URL that dies with the session). */
function mediaOf(handle: MediaHandle | undefined, diskPath?: string): { path: string; blobKey?: string } | null {
  if (handle?.src === "file") return { path: handle.path };
  if (handle?.src === "blob") return { path: "", blobKey: handle.key };
  if (diskPath) return { path: diskPath };
  return null;
}

/** A take is drawn when it is not kept media and it arrived with a file or stored bytes. */
export function drawsTake(plan: Plan, take: Take): boolean {
  const slot = plan.slots.find((s) => s.id === take.slotId);
  return !!slot && !isKeptMedia(plan, slot, take) && take.status === "arrived" && mediaOf(take.handle, take.diskPath) !== null;
}

/** a section's label: the script's, else its id (a non-script section such as an imported kit's `cast`) */
export function sectionLabel(plan: Plan, section: string): string {
  return plan.script.sections.find((s) => s.id === section)?.label ?? section;
}

/** The sections that have slots to draw: the script's sections in script order, then any other section in slot order. */
export function drawnSections(plan: Plan): { id: string; label: string }[] {
  const rank = new Map(plan.script.sections.map((s, i) => [s.id, i]));
  const first = new Map<string, number>();
  for (const slot of [...plan.slots].sort(bySlotOrder)) if (drawsSlot(plan, slot) && !first.has(slot.section)) first.set(slot.section, first.size);
  const at = (id: string): number => rank.get(id) ?? plan.script.sections.length;
  return [...first.keys()].sort((a, b) => at(a) - at(b) || first.get(a)! - first.get(b)!).map((id) => ({ id, label: sectionLabel(plan, id) }));
}

/**
 * The take of a (slot, part) the next step is made from: the APPROVED one (the latest decision is an approve),
 * else the pick still standing (no clear since, and not sent back or rejected), else none.
 */
export function chosenTake(marks: readonly Mark[], slotId: string, part: PartKind): { takeId: string; approved: boolean } | undefined {
  const latest = latestStateMark(marks, slotId, part);
  if (latest?.kind === "approve" && latest.takeId) return { takeId: latest.takeId, approved: true };
  let pick: string | undefined;
  const mine = marks.filter((m) => m.slotId === slotId && m.part === part).sort((a, b) => a.at - b.at); // stable: equal times keep their stored order
  for (const m of mine) {
    if (m.kind === "clear") pick = undefined;
    else if (m.kind === "pick" && m.takeId) pick = m.takeId;
    else if ((m.kind === "redo" || m.kind === "reject") && m.takeId === pick) pick = undefined;
  }
  return pick ? { takeId: pick, approved: false } : undefined;
}

/** does this node type declare an in-port with this id? (an arrow never ends on a port its target lacks) */
function declaresIn(type: string, handle: string): boolean {
  return getNodeType(type)?.ports.some((p) => p.id === handle && p.direction === "in") ?? false;
}

/** the media card's kind for a reference, read from its file name (a reference names no kind) */
function refKind(ref: Reference): "image" | "video" | "audio" {
  const path = ref.handle?.src === "file" ? ref.handle.path : "";
  return VIDEO_EXT.test(path) ? "video" : AUDIO_EXT.test(path) ? "audio" : "image";
}

/**
 * A media card's data. A file whose picture is not stored yet is born `needsProbe` (like a dropped file): the
 * app's probe reads it, stores its poster and writes its size. Its NAME carries the file's own name — the
 * probe reads the media kind from the name's extension.
 */
export function mediaCard(label: string, kind: "image" | "video" | "audio", media: { path: string; blobKey?: string }, facts: Data): Data {
  const name = media.path ? `${label} · ${baseName(media.path)}` : label;
  const probe = !media.blobKey && media.path !== "" && kind !== "audio" && typeof facts.posterKey !== "string";
  return { kind, name, planName: name, path: media.path, ...(media.blobKey ? { blobKey: media.blobKey } : {}), ...facts, ...(probe ? { needsProbe: true } : {}) };
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export interface SectionGraphInput {
  plan: Plan;
  takes: readonly Take[];
  marks: readonly Mark[];
  section: string;
  /** cards the person moved: id → where they put it (`movedPositions` of the previous drawing) */
  keepPositions?: ReadonlyMap<string, XYPosition>;
}

/** One section of the plan as cards and arrows (see the header for the layout and the arrow rules). */
export function buildSectionGraph(o: SectionGraphInput): { nodes: Node[]; edges: Edge[] } {
  const { plan, section } = o;
  const pb = plan.playbook.frozen;
  const imageGen = generatorTypeId("image");
  const videoGen = generatorTypeId("video");
  const aspect = (ASPECTS as readonly string[]).includes(pb.format.aspect) ? pb.format.aspect : "9:16";
  const refsById = new Map(plan.references.map((r) => [r.id, r]));
  const slots = plan.slots.filter((s) => s.section === section && drawsSlot(plan, s)).sort(bySlotOrder);
  const inSection = new Set(slots.map((s) => s.id));
  // the takes to draw: this section's, not kept media, arrived with a file or stored bytes
  const takesOf = new Map<string, Take[]>();
  for (const t of o.takes) {
    if (t.planId !== plan.id || !inSection.has(t.slotId) || t.part === "extra" || t.status !== "arrived" || !mediaOf(t.handle, t.diskPath)) continue;
    const list = takesOf.get(t.slotId);
    if (list) list.push(t);
    else takesOf.set(t.slotId, [t]);
  }

  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const used = new Set<string>();
  /** a card's id, once: a clash after the `_` rule (two slot ids that read the same) gets `-2`, `-3`… */
  const once = (id: string): string => {
    let out = id;
    for (let i = 2; used.has(out); i++) out = `${id}-${i}`;
    used.add(out);
    return out;
  };
  const place = (id: string, type: string, at: XYPosition, data: Data): void => {
    nodes.push(createNode(type, o.keepPositions?.get(id) ?? at, { ...data, planAt: { x: at.x, y: at.y } }, { id }));
  };
  const arrow = (source: string, target: string, targetType: string, handle: string, slotId: string, frame?: "first" | "last"): void => {
    if (!declaresIn(targetType, handle)) return;
    edges.push({
      id: edgeIdOf(source, target, handle),
      type: "flow",
      source,
      sourceHandle: "out",
      target,
      targetHandle: handle,
      // drawn from the plan: never deletable by hand (the canvas refuses a structure change anyway)
      data: { kind: "ref", ...(frame ? { slot: frame } : {}), deletable: false, tone: "normal", planId: plan.id, slotId },
    });
  };
  const partRank = (kindParts: readonly PartKind[], p: PartKind): number => {
    const i = kindParts.indexOf(p);
    return i < 0 ? kindParts.length + DRAWN_PARTS.indexOf(p) : i;
  };

  let top = 0;
  for (const slot of slots) {
    const kind = slotKindOf(pb, slot.kind)!;
    const parts = kind.parts.map((p) => p.kind);
    const picturePart = parts.find((p) => PICTURE_PARTS.includes(p));
    const motionPart = parts.find((p) => MOTION_PARTS.includes(p));
    const byTake = (a: Take, b: Take) => partRank(parts, a.part) - partRank(parts, b.part) || a.n - b.n || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
    const mine = takesOf.get(slot.id) ?? [];
    const pictures = mine.filter((t) => PICTURE_PARTS.includes(t.part)).sort(byTake);
    const motions = mine.filter((t) => MOTION_PARTS.includes(t.part)).sort(byTake);
    const refs: { nodeId: string; role: string }[] = [];
    // the slot's references the plan knows, each once
    const slotRefs = slot.refs.filter((r, i) => refsById.has(r.refId) && slot.refs.findIndex((x) => x.refId === r.refId) === i);
    const rowH = Math.max(LAYOUT.rowMin, LAYOUT.refStep * slotRefs.length);
    const where = { planId: plan.id, slotId: slot.id };

    // the references, stacked
    slotRefs.forEach((r, k) => {
      const ref = refsById.get(r.refId)!;
      const id = once(refNodeId(slot.id, ref.id));
      const media = mediaOf(ref.handle) ?? { path: "" };
      place(id, "asset", { x: LAYOUT.refX, y: top + LAYOUT.refStep * k }, { ...mediaCard(ref.name, refKind(ref), media, {}), ...where, refId: ref.id, role: r.role, ...(ref.note ? { note: ref.note } : {}) });
      refs.push({ nodeId: id, role: r.role });
    });

    // the image generator and the picture takes
    let imageGenId: string | undefined;
    if (picturePart && imageGen) {
      imageGenId = once(genNodeId(slot.id, "image"));
      place(imageGenId, imageGen, { x: LAYOUT.imageGenX, y: top }, { prompt: slot.prompts[picturePart] ?? "", model: slot.models[picturePart] ?? pb.models[picturePart] ?? defaultImageModelId(), aspect, batch: 1, ...where, part: picturePart });
    }
    const takeCards = new Map<string, string>();
    const drawTake = (t: Take, at: XYPosition): void => {
      const id = once(takeNodeId(slot.id, t.id));
      takeCards.set(t.id, id);
      const posterKey = typeof t.settings.posterKey === "string" ? t.settings.posterKey : undefined;
      const facts: Data = {
        ...(num(t.width) !== undefined ? { width: t.width } : {}),
        ...(num(t.height) !== undefined ? { height: t.height } : {}),
        ...(num(t.durationSec) !== undefined ? { durationSec: t.durationSec } : {}),
        ...(posterKey ? { posterKey } : {}),
      };
      place(id, "asset", at, { ...mediaCard(`${slot.id} · ${t.part} ${t.n}`, t.kind, mediaOf(t.handle, t.diskPath)!, facts), ...where, takeId: t.id, part: t.part });
    };
    pictures.forEach((t, i) => drawTake(t, { x: LAYOUT.takesX + LAYOUT.takeStep * i, y: top }));

    // the video generator and its takes
    const videoX = LAYOUT.takesX + LAYOUT.takeStep * Math.max(pictures.length, LAYOUT.minPictureColumns) + LAYOUT.videoGenGap;
    let videoGenId: string | undefined;
    if (motionPart && videoGen) {
      videoGenId = once(genNodeId(slot.id, "video"));
      place(videoGenId, videoGen, { x: videoX, y: top }, { prompt: slot.prompts[motionPart] ?? "", videoModel: slot.models[motionPart] ?? pb.models[motionPart] ?? defaultVideoModelId(), mode: "frames", aspect, batch: 1, ...where, part: motionPart });
    }
    motions.forEach((t, i) => drawTake(t, { x: videoX + LAYOUT.genToTakes + LAYOUT.takeStep * i, y: top }));

    // the arrows: references → the image generator; the chosen start (and end) frame, or a line's master / cast → the video generator
    if (imageGenId && imageGen) for (const r of refs) arrow(r.nodeId, imageGenId, imageGen, "ref", slot.id);
    if (videoGenId && videoGen) {
      if (parts.includes("frame")) {
        const c = chosenTake(o.marks, slot.id, "frame");
        const card = c ? takeCards.get(c.takeId) : undefined;
        if (card) arrow(card, videoGenId, videoGen, "frameFirst", slot.id, "first");
      } else if (motionPart === "line") {
        const first = refs.find((r) => r.role === "master") ?? refs.find((r) => r.role === "cast");
        if (first) arrow(first.nodeId, videoGenId, videoGen, "frameFirst", slot.id, "first");
      }
      if (parts.includes("end")) {
        const c = chosenTake(o.marks, slot.id, "end");
        const card = c ? takeCards.get(c.takeId) : undefined;
        if (card) arrow(card, videoGenId, videoGen, "frameLast", slot.id, "last");
      }
    }
    top += rowH + LAYOUT.rowGap;
  }
  return { nodes, edges };
}

const isXY = (v: unknown): v is XYPosition => !!v && typeof v === "object" && typeof (v as XYPosition).x === "number" && typeof (v as XYPosition).y === "number";

/** The cards a person moved (their position differs from where the layout put them, `planAt`): id → their place. */
export function movedPositions(nodes: readonly Node[]): Map<string, XYPosition> {
  const out = new Map<string, XYPosition>();
  for (const n of nodes) {
    const at = (n.data as Data | undefined)?.planAt;
    if (!isXY(at) || Math.abs(n.position.x - at.x) > 0.5 || Math.abs(n.position.y - at.y) > 0.5) out.set(n.id, { x: n.position.x, y: n.position.y });
  }
  return out;
}

/** what a card learned about ITS file (dropped when the plan names another file) */
const MEDIA_FACTS: ReadonlySet<string> = new Set(["width", "height", "durationSec", "mediaDurationSec", "posterKey", "avgColor", "contentHash", "needsProbe", "unreadable", "lastRun"]);

/**
 * A new drawing over the previous one: for every card that keeps its id and type, the keys the builder does
 * not own survive (a grade, a trim, tags, a person's rename) and so does what the canvas learned about the
 * same file (the probe's poster, size and colour, an unreadable file's outcome) — a file read once is not
 * read again. The plan's own keys always win.
 */
export function carryOver(built: readonly Node[], previous: readonly Node[]): Node[] {
  const prev = new Map(previous.map((n) => [n.id, n]));
  return built.map((b) => {
    const p = prev.get(b.id);
    if (!p || p.type !== b.type) return b;
    const bd = b.data as Data;
    const pd = (p.data ?? {}) as Data;
    const sameMedia = (pd.path ?? "") === (bd.path ?? "") && (pd.blobKey ?? null) === (bd.blobKey ?? null);
    const data: Data = { ...bd };
    for (const [k, v] of Object.entries(pd)) {
      if (v === undefined || k in bd) continue; // the plan decides what it draws
      if (!sameMedia && MEDIA_FACTS.has(k)) continue; // facts about another file
      data[k] = v;
    }
    if (typeof pd.name === "string" && pd.name !== pd.planName) data.name = pd.name; // a person's rename stays
    if (sameMedia && bd.needsProbe === true && pd.needsProbe !== true) delete data.needsProbe; // this file was read already
    return withGeometry({ ...b, data });
  });
}

/** JSON with every object's keys sorted: two drawings compare by content, whatever order their keys were written in */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Data)[k]])) : x));
}

/** Two drawings say the same thing (name, cards, arrows — as a document saves them): a redraw can be skipped. */
export function sameDrawing(a: { name: string; nodes: readonly Node[]; edges: readonly Edge[] }, b: { name: string; nodes: readonly Node[]; edges: readonly Edge[] }): boolean {
  return a.name === b.name && stable(a.nodes.map(stripDerived)) === stable(b.nodes.map(stripDerived)) && stable(a.edges.map(persistedEdge)) === stable(b.edges.map(persistedEdge));
}

/**
 * The recorded takes of a past ad (pure: no disk, no store, no DOM).
 *
 * A kit folder in the project standard `project/1` lists every picture and
 * clip it made in `media.json` (`{ media_id, item, part, take, file, status,
 * prompt, model, aspect, width, height, seconds, … }`). `indexKit` turns that
 * list into RECORDINGS: one per file a generation request could have made
 * (parts image, frame, end, video, line). A record with no file or marked
 * missing is left out, and so are the kit's own extras (4K copies, cleaned
 * pictures, uploads), which no request makes. `plan/broll/plan_slots.json`
 * adds the ALIASES: a slot whose `existing` names another item reuses that
 * item's takes (a hook that starts from a picture made earlier).
 *
 * `chooseRecording` answers one request, in this order:
 *   1. the item and part asked for — the slot's own takes, else the takes of
 *      the item its alias names (that item's takes of the same part, else of
 *      the same kind: a reused picture stands in for a start frame);
 *   2. the recordings whose prompt is the same once normalised;
 *   3. the recording of the same kind that shares the most words with the
 *      prompt (with its item's other takes of that part).
 * The n-th request for one key answers the n-th recording of its list, in
 * take order, cycling; the caller keeps the counts (`used`). A request never
 * gets a recording of another kind; null = nothing of that kind is recorded.
 */
import type { Reference, Slot } from "../../kernel/protocol/harness";

/** the parts a generation request makes (the kit's `4k`, `clean` and `upload` records are not among them) */
export const RECORDED_PARTS = ["image", "frame", "end", "video", "line"] as const;

export interface Recording {
  /** the kit's item: a slot id (H1-B1) or a picture's own name */
  item: string;
  /** the kit's part: image, frame, end, video or line */
  part: string;
  /** the take number within (item, part), oldest first */
  take: number;
  kind: "image" | "video";
  /** the file on disk (forward slashes, the drive letter in lower case) */
  path: string;
  /** the kit's media id (the join key of the project standard) */
  mediaId: string;
  prompt?: string;
  model?: string;
  aspect?: string;
  width?: number;
  height?: number;
  /** a clip's length in seconds, as the kit recorded it */
  seconds?: number;
  /** the slots whose `existing` names this item: they reuse its takes */
  aliases?: string[];
}

export interface RecordingRequest {
  kind: "image" | "video";
  prompt: string;
  /** the slot asked for (a plan's slot id) */
  item?: string;
  /** the part asked for (frame, video …) */
  part?: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim().length > 0 ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp)$/i;

/** forward slashes and a lower-case drive letter — the same form the kit importer gives a take's path */
export function normalPath(path: string): string {
  const p = path.replace(/\\/g, "/");
  return /^[A-Za-z]:\//.test(p) ? p[0].toLowerCase() + p.slice(1) : p;
}

function kindOf(rec: Obj, file: string): "image" | "video" | null {
  if (rec.kind === "video" || VIDEO_EXT.test(file)) return "video";
  if (rec.kind === "image" || IMAGE_EXT.test(file)) return "image";
  return null; // a sound or a file of no known kind: no request makes it
}

/** the rows of a plan_slots.json (an array, or `{ slots: [...] }`) */
export function slotRows(slots: unknown): Obj[] {
  const rows = Array.isArray(slots) ? slots : isObj(slots) && Array.isArray(slots.slots) ? slots.slots : [];
  return rows.filter(isObj);
}

/** The recordings of a kit: grouped by (item, part) in the order the kit first lists them, each group in take order. */
export function indexKit(media: unknown, slots: unknown, root: string): Recording[] {
  const records = isObj(media) && Array.isArray(media.media) ? media.media : Array.isArray(media) ? media : [];
  const base = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const aliases = new Map<string, string[]>();
  for (const s of slotRows(slots)) {
    const id = str(s.id);
    const item = str(s.existing);
    if (!id || !item || item === id) continue;
    aliases.set(item, [...(aliases.get(item) ?? []), id]);
  }
  const groups = new Map<string, Recording[]>();
  for (const r of records) {
    if (!isObj(r)) continue;
    const item = str(r.item);
    const part = str(r.part);
    const file = str(r.file);
    if (!item || !part || !(RECORDED_PARTS as readonly string[]).includes(part)) continue;
    if (!file || r.status === "missing") continue;
    const kind = kindOf(r, file);
    if (!kind) continue;
    const key = `${item}\u0000${part}`;
    const group = groups.get(key) ?? [];
    const take = Math.max(1, Math.floor(num(r.take) ?? group.length + 1));
    const seconds = num(r.seconds) ?? num(r.duration);
    const also = aliases.get(item);
    group.push({
      item,
      part,
      take,
      kind,
      path: normalPath(`${base}/${file.replace(/^[\\/]+/, "")}`),
      mediaId: str(r.media_id) ?? str(r.media8) ?? `${item}:${part}:t${take}`,
      ...(str(r.prompt) ? { prompt: str(r.prompt) } : {}),
      ...(str(r.model) ? { model: str(r.model) } : {}),
      ...(str(r.aspect) ? { aspect: str(r.aspect) } : {}),
      ...(num(r.width) !== undefined ? { width: num(r.width) } : {}),
      ...(num(r.height) !== undefined ? { height: num(r.height) } : {}),
      ...(seconds !== undefined ? { seconds } : {}),
      ...(also ? { aliases: [...also] } : {}),
    });
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((g) => g.sort((a, b) => a.take - b.take || a.path.localeCompare(b.path)));
}

/** lower case, apostrophes dropped, every other mark a space, spaces collapsed */
export function normalisePrompt(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** small words that every prompt shares; they never decide which recording is closest */
const COMMON = new Set(["the", "and", "with", "for", "from", "into", "onto", "its", "his", "her", "their", "this", "that", "are", "was", "has", "have", "while", "then", "very", "one"]);
const wordsOf = (text: string): Set<string> => new Set(normalisePrompt(text).split(" ").filter((w) => w.length >= 3 && !COMMON.has(w)));

/** One request's recording (see the file header); `used` counts the requests per key, so the n-th one cycles to the n-th recording. */
export function chooseRecording(recs: readonly Recording[], req: RecordingRequest, used: Map<string, number>): Recording | null {
  const sameKind = recs.filter((r) => r.kind === req.kind);
  if (sameKind.length === 0) return null;
  const pick = (key: string, list: Recording[]): Recording => {
    const n = used.get(key) ?? 0;
    used.set(key, n + 1);
    return list[n % list.length]!;
  };
  const groupOf = (r: Recording, from: Recording[]) => from.filter((x) => x.item === r.item && x.part === r.part);

  // 1. the item and part: the slot's own takes, else the takes of the item its alias names
  if (req.item !== undefined) {
    const key = `item:${req.item}:${req.part ?? ""}`;
    const own = req.part !== undefined ? sameKind.filter((r) => r.item === req.item && r.part === req.part) : [];
    if (own.length > 0) return pick(key, own);
    const reused = sameKind.filter((r) => r.aliases?.includes(req.item!));
    if (reused.length > 0) {
      const samePart = req.part !== undefined ? reused.filter((r) => r.part === req.part) : [];
      return pick(key, samePart.length > 0 ? samePart : groupOf(reused[0]!, reused));
    }
  }

  // 2. the same prompt, once normalised
  const norm = normalisePrompt(req.prompt);
  if (norm !== "") {
    const same = sameKind.filter((r) => r.prompt !== undefined && normalisePrompt(r.prompt) === norm);
    if (same.length > 0) return pick(`prompt:${req.kind}:${norm}`, same);
  }

  // 3. the closest recording of the same kind: the most words in common (the first one listed wins a tie)
  const words = wordsOf(req.prompt);
  let best = sameKind[0]!;
  let bestScore = -1;
  for (const r of sameKind) {
    const theirs = wordsOf(r.prompt ?? "");
    let score = 0;
    for (const w of words) if (theirs.has(w)) score++;
    if (score > bestScore) {
      best = r;
      bestScore = score;
    }
  }
  return pick(`near:${req.kind}:${best.item}:${best.part}`, groupOf(best, sameKind));
}

/**
 * The b-roll slots of a kit's plan_slots.json as plan slots (kind `broll`), in the kit's order: section, words, idea,
 * start (`time`), seconds, the frame and video prompts, and the reference its `ref` names — matched by name or id among
 * the plan's references (a `RefShot_R01` matches the ref `R01`), with that reference's own role.
 */
export function slotsFromKit(slots: unknown, references: readonly Pick<Reference, "id" | "name" | "role">[]): Slot[] {
  const out: Slot[] = [];
  for (const b of slotRows(slots)) {
    const id = str(b.id);
    if (!id) continue;
    const ref = str(b.ref);
    const hit = ref ? references.find((r) => r.name === ref || r.id === ref || r.name === `@${ref}` || r.id.endsWith(`_${ref}`)) : undefined;
    const start = num(b.time);
    const seconds = num(b.seconds);
    const frame = str(b.frame_prompt);
    const video = str(b.video_prompt);
    out.push({
      id,
      section: str(b.section) ?? "",
      kind: "broll",
      order: out.length + 1,
      words: str(b.words) ?? "",
      idea: str(b.idea) ?? "",
      why: "",
      product: false,
      ...(start !== undefined && start >= 0 ? { start } : {}),
      ...(seconds !== undefined && seconds >= 0 ? { seconds } : {}),
      refs: hit ? [{ refId: hit.id, role: hit.role }] : [],
      prompts: { ...(frame ? { frame } : {}), ...(video ? { video } : {}) },
      models: {},
    });
  }
  return out;
}

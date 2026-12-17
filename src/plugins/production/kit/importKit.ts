/**
 * The kit importer (pure): a finished kit in the folder standard `project/1`
 * becomes a read-only plan of record. Its files arrive already parsed
 * (`KitFiles`, from readKit.ts or a test); the answer is the plan, a take for
 * EVERY media record, a mark for every decision the kit kept (with its
 * history) and a report that says what was found and what was guessed.
 *
 * Nothing here touches a disk, a store or the DOM. Everything unknown is
 * tolerated (a missing optional file, an item with no slot, a null file) and
 * counted in the report; nothing in the kit is dropped.
 */
import { PlanSchema, TakeSchema, MarkSchema, SECTION_KINDS, type Mark, type PartKind, type Plan, type RefRole, type Reference, type Slot, type Take } from "../../../kernel/protocol/harness";
import { canonicalPath } from "../../../kernel/media/probeCache";
import { findPlaybook } from "../playbooks";
import { sentencesOf } from "../script";

export interface KitFiles {
  project: unknown;
  plan?: unknown;
  slots?: unknown;
  media: unknown;
  marks?: unknown;
  checks?: unknown;
  script?: string;
}

export interface ImportReport {
  mediaRecords: number;
  takes: number;
  missingFiles: number;
  marks: number;
  slots: Record<string, number>;
  references: number;
  warnings: string[];
}

export interface ImportOptions {
  planId: string;
  projectId: string;
  /** the kit folder (absolute) */
  root: string;
  now: number;
  newId: () => string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const time = (v: unknown, fallback: number): number => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? fallback : t;
};

/** The role a reference plays, guessed from its name (decided order: product, cast, style, place, master, else style). */
export function guessRole(name: string): RefRole {
  if (/bottle|product|label|pack/i.test(name)) return "product";
  if (/sheet|owner|avatar|cast|dog|person|woman|man/i.test(name)) return "cast";
  if (/refshot|shot|scene|style/i.test(name)) return "style";
  if (/room|kitchen|place|location|set/i.test(name)) return "place";
  if (/master|start/i.test(name)) return "master";
  return "style";
}

const FILE_PARTS = ["image", "frame", "end", "video", "line"] as const;
const takePart = (p: string | undefined): PartKind => ((FILE_PARTS as readonly string[]).includes(p ?? "") ? (p as PartKind) : "extra");

const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg)$/i;
function mediaKindOf(rec: Obj): "image" | "video" | "audio" {
  const k = rec.kind;
  if (k === "image" || k === "video" || k === "audio") return k;
  const f = str(rec.file) ?? "";
  if (VIDEO_EXT.test(f)) return "video";
  if (AUDIO_EXT.test(f)) return "audio";
  return "image";
}

const markBy = (v: unknown): "person" | "kit" => (v === "page" || v === "user" ? "person" : "kit");
const markKind = (v: unknown): "approve" | "redo" | "reject" | "clear" | undefined => (v === "approve" || v === "redo" || v === "reject" ? v : v === "" || v === undefined || v === null ? undefined : undefined);

export function importKit(files: KitFiles, o: ImportOptions): { plan: Plan; takes: Take[]; marks: Mark[]; report: ImportReport } {
  const warnings: string[] = [];
  const root = o.root.replace(/\\/g, "/").replace(/\/+$/, "");
  const abs = (rel: string): string => canonicalPath(`${root}/${rel.replace(/^\/+/, "")}`);
  const project = isObj(files.project) ? files.project : {};
  const plan0 = isObj(files.plan) ? files.plan : {};
  const mediaDoc = isObj(files.media) ? files.media : {};
  const mediaRecs = arr(mediaDoc.media).filter(isObj);
  const checks = isObj(files.checks) ? files.checks : {};

  // ── the playbook ─────────────────────────────────────────────────────
  const category = str(project.category) ?? "";
  const playbookId = category === "broll-only" ? "broll-voiceover" : "avatar-broll";
  if (category !== "avatar-broll" && category !== "broll-only") warnings.push(`The kit's category "${category || "(none)"}" has no playbook of its own; it is read with the avatar-broll playbook.`);
  const pb = findPlaybook(playbookId, 1);
  if (!pb) throw new Error(`The bundled playbook ${playbookId} version 1 is missing.`);

  // ── the script ───────────────────────────────────────────────────────
  const sections = arr(project.sections)
    .filter(isObj)
    .map((s) => ({ id: str(s.id) ?? "", label: str(s.label) ?? str(s.id) ?? "", kind: (SECTION_KINDS as readonly string[]).includes(String(s.kind)) ? (s.kind as (typeof SECTION_KINDS)[number]) : ("other" as const) }))
    .filter((s) => s.id !== "");
  const planLines = arr(plan0.lines).filter(isObj);
  const scriptByPlan = isObj(plan0.script) ? plan0.script : {};
  const lines: Plan["script"]["lines"] = [];
  if (planLines.length > 0) {
    for (const l of planLines) {
      const id = str(l.id);
      if (!id) continue;
      lines.push({ id, section: str(l.section) ?? "", text: str(l.text) ?? "", ...(num(l.seconds) !== undefined ? { seconds: num(l.seconds)! } : {}) });
    }
  } else {
    for (const sec of sections) {
      const text = str(scriptByPlan[sec.id]);
      if (!text) continue;
      sentencesOf(text).forEach((s, i) => lines.push({ id: `${sec.id}-S${i + 1}`, section: sec.id, text: s }));
    }
  }
  const hasScriptFile = typeof files.script === "string" && files.script.trim().length > 0;
  const firstOf = (t: string): string => t.split(/\r?\n/).map((x) => x.trim()).find((x) => x.length > 0) ?? "";
  const script: Plan["script"] = {
    source: hasScriptFile ? `${root}/brief/script.txt` : "project.json",
    firstLine: hasScriptFile ? firstOf(files.script!) : (lines.find((l) => l.text.trim().length > 0)?.text.trim() ?? ""),
    confirmedAt: o.now,
    sections,
    lines,
  };

  // ── references ───────────────────────────────────────────────────────
  const references: Reference[] = [];
  const refsIn = isObj(plan0.refs) ? plan0.refs : {};
  for (const [key, val] of Object.entries(refsIn)) {
    const rel = str(val);
    const id = key.replace(/^@/, "");
    if (!id) continue;
    references.push({ id, name: key, role: guessRole(key), ...(rel ? { handle: { src: "file" as const, path: abs(rel) } } : {}) });
  }

  // ── slots ────────────────────────────────────────────────────────────
  const slots: Slot[] = [];
  const seen = new Set<string>();
  let order = 0;
  const kindOf = (k: string): string => {
    if (pb.slotKinds.some((s) => s.id === k)) return k;
    warnings.push(`The playbook ${pb.id} has no "${k}" slot kind; those slots are kept as "asset".`);
    return "asset";
  };
  const add = (s: Omit<Slot, "order" | "refs" | "prompts" | "models" | "product" | "why" | "words" | "idea"> & Partial<Slot>): void => {
    if (seen.has(s.id)) {
      warnings.push(`The slot id "${s.id}" appears twice in the kit; the first one is kept.`);
      return;
    }
    seen.add(s.id);
    slots.push({ words: "", idea: "", why: "", product: false, refs: [], prompts: {}, models: {}, ...s, order: order++ });
  };
  for (const a of arr(plan0.avatar).filter(isObj)) {
    const id = str(a.id);
    if (id) add({ id, section: "cast", kind: kindOf("sheet"), words: str(a.name) ?? id, idea: str(a.note) ?? "" });
  }
  const sectionRank = new Map(sections.map((s, i) => [s.id, i]));
  const rank = (s: string): number => sectionRank.get(s) ?? sections.length;
  const body: Slot[] = [];
  const keep = slots.splice(0); // the sheets, placed first
  for (const l of planLines) {
    const id = str(l.id);
    if (!id) continue;
    const text = str(l.text) ?? "";
    const lead = str(l.lead);
    add({ id, section: str(l.section) ?? "", kind: kindOf("line"), words: text, ...(num(l.seconds) !== undefined ? { seconds: num(l.seconds)! } : {}), lineId: id, prompts: { line: `${lead ? lead + " " : ""}${text}`.trim() } });
  }
  for (const b of arr(files.slots).filter(isObj)) {
    const id = str(b.id);
    if (!id) continue;
    const ref = str(b.ref);
    const refHit = ref ? references.find((r) => r.id.endsWith(`_${ref}`)) : undefined;
    const model = str(b.video_model);
    add({
      id,
      section: str(b.section) ?? "",
      kind: kindOf("broll"),
      words: str(b.words) ?? "",
      idea: str(b.idea) ?? "",
      motion: "move",
      ...(num(b.time) !== undefined ? { start: num(b.time)! } : {}),
      ...(num(b.seconds) !== undefined ? { seconds: num(b.seconds)! } : {}),
      prompts: { frame: str(b.frame_prompt) ?? "", video: str(b.video_prompt) ?? "" },
      models: model ? { video: model } : {},
      refs: refHit ? [{ refId: refHit.id, role: "style" }] : [],
    });
  }
  body.push(...slots.splice(0));
  body.sort((a, b) => rank(a.section) - rank(b.section) || a.id.localeCompare(b.id, "en", { numeric: true }));
  slots.push(...keep, ...body);
  seen.clear();
  for (const s of slots) seen.add(s.id);
  order = 0;
  slots.forEach((s) => (s.order = order++));
  // media items that no slot names become asset slots, kept in the order the kit lists them
  const assetItems: string[] = [];
  for (const r of mediaRecs) {
    const item = str(r.item) ?? "unknown";
    if (!seen.has(item) && !assetItems.includes(item)) assetItems.push(item);
  }
  for (const item of assetItems) add({ id: item, section: "assets", kind: kindOf("asset"), words: item });
  if (assetItems.length > 0) warnings.push(`${assetItems.length} media items have no slot in the plan; each became an "asset" slot.`);
  slots.forEach((s, i) => (s.order = i));

  // ── takes ────────────────────────────────────────────────────────────
  const takes: Take[] = [];
  const takeByMedia = new Map<string, string>();
  let missingFiles = 0;
  const byCreated = new Map<string, number>(); // (item|part) → how many so far, for a record with no take number
  for (const r of mediaRecs) {
    const item = str(r.item) ?? "unknown";
    const kitPart = str(r.part);
    const part = takePart(kitPart);
    const file = str(r.file);
    const missing = !file || r.status === "missing";
    if (missing) missingFiles++;
    const key = `${item}|${kitPart}`;
    const seq = (byCreated.get(key) ?? 0) + 1;
    byCreated.set(key, seq);
    const n = Math.max(1, Math.floor(num(r.take) ?? seq));
    const path = file && !missing ? abs(file) : undefined;
    const mediaId = str(r.media_id);
    const source = isObj(r.source) ? r.source : {};
    const check = mediaId ? checks[mediaId] : undefined;
    const dur = num(r.duration) ?? num(r.seconds);
    const take = TakeSchema.parse({
      id: o.newId(),
      planId: o.planId,
      slotId: item,
      part,
      n,
      kind: mediaKindOf(r),
      status: missing ? "missing" : "arrived",
      ...(path ? { handle: { src: "file", path }, diskPath: path } : {}),
      ...(str(r.prompt) ? { prompt: str(r.prompt) } : {}),
      ...(str(r.model) ? { model: str(r.model) } : {}),
      settings: { aspect: r.aspect ?? null, kitPart: kitPart ?? null },
      source: "kit",
      provider: { id: str(source.engine) ?? "kit", ...(mediaId ? { mediaId } : {}) },
      ...(num(r.width) !== undefined ? { width: num(r.width) } : {}),
      ...(num(r.height) !== undefined ? { height: num(r.height) } : {}),
      ...(dur !== undefined ? { durationSec: dur } : {}),
      createdAt: time(r.created, o.now),
      kit: { media: r, ...(check !== undefined ? { check } : {}) },
    });
    takes.push(take);
    if (mediaId) takeByMedia.set(mediaId, take.id);
  }

  // ── marks ────────────────────────────────────────────────────────────
  const marks: Mark[] = [];
  const marksDoc = isObj(files.marks) ? files.marks : {};
  const markMap = isObj(marksDoc.marks) ? marksDoc.marks : {};
  for (const [key, raw] of Object.entries(markMap)) {
    if (!isObj(raw)) continue;
    const first = key.indexOf(":");
    const last = key.lastIndexOf(":");
    if (first < 0 || last <= first) {
      warnings.push(`The mark key "${key}" is not <section>:<item>:<part>; it is not imported.`);
      continue;
    }
    const slotId = key.slice(first + 1, last);
    const part = takePart(key.slice(last + 1));
    const push = (kind: Mark["kind"], by: unknown, at: unknown, media: unknown, note?: string): void => {
      const mediaId = str(media);
      const takeId = mediaId ? takeByMedia.get(mediaId) : undefined;
      marks.push(MarkSchema.parse({ id: o.newId(), planId: o.planId, slotId, part, ...(takeId ? { takeId } : {}), kind, by: markBy(by), ...(note ? { note } : {}), at: time(at, o.now) }));
    };
    const was = arr(raw.was).filter(isObj).sort((a, b) => time(a.at, 0) - time(b.at, 0));
    for (const w of was) {
      const k = markKind(w.mark);
      push(k ?? "clear", w.by, w.at, w.media);
    }
    const cur = markKind(raw.mark);
    if (cur) push(cur, raw.by, raw.at, raw.media, str(raw.note));
    else if (was.length > 0) push("clear", raw.by, raw.at, raw.media);
    const answered = str(raw.answered);
    if (answered) push("answer", raw.by, raw.answered_at ?? raw.at, raw.media, answered);
  }

  // ── the plan ─────────────────────────────────────────────────────────
  const gates: Plan["gates"] = {};
  for (const st of pb.stages) gates[st.id] = { state: "passed", at: o.now };
  const slotCount: Record<string, number> = {};
  for (const s of slots) slotCount[s.kind] = (slotCount[s.kind] ?? 0) + 1;
  const brand = str(project.brand);
  const plan = PlanSchema.parse({
    schema: "plan/1",
    id: o.planId,
    projectId: o.projectId,
    title: str(project.title) ?? str(plan0.title) ?? "Imported kit",
    ...(brand ? { brand } : {}),
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    readOnly: true,
    source: { kind: "kit", path: o.root, at: o.now },
    script,
    references,
    slots,
    gates,
    createdAt: o.now,
    updatedAt: o.now,
  });
  return {
    plan,
    takes,
    marks,
    report: { mediaRecords: mediaRecs.length, takes: takes.length, missingFiles, marks: Object.keys(markMap).length, slots: slotCount, references: references.length, warnings },
  };
}

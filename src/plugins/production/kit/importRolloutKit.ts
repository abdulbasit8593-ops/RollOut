/**
 * Pure mapper from a `rollout-kit/1` manifest into native RollOut
 * records: a Project category, a Production Plan (with the closest bundled
 * playbook), Takes (referencing existing disk files with zero copying), Marks,
 * Notes, Brief, Reference Ads, a structured Document/Brief entry (including the
 * rich `kit` view), and the nodes for a dedicated "References & Cuts" overview
 * canvas.
 */
import type { Node } from "@xyflow/react";
import { createNode } from "../../../canvas/createNode";
import { canonicalPath } from "../../../kernel/media/probeCache";
import {
  MarkSchema,
  NoteSchema,
  PlanSchema,
  REF_ROLES,
  RefAdSchema,
  TakeSchema,
  type Mark,
  type Note,
  type PartKind,
  type Plan,
  type Playbook,
  type RefAd,
  type RefRole,
  type Reference,
  type Slot,
  type Take,
} from "../../../kernel/protocol/harness";
import type { ProjectCategory } from "../../../projects/types";
import { MODEL_DURATIONS, type BrollMark, type DocGroup, type DocLine, type DocModel, type KitDocumentData, type MasterPrompt } from "../../../docs/types";
import { latestPlaybook } from "../playbooks";
import { sentencesOf } from "../script";
import type { RollOutKit } from "./rolloutKitTypes";
import { guessRole, type ImportReport } from "./importKit";

const DEFAULT_DOC_MODEL = Object.keys(MODEL_DURATIONS)[0] as DocModel;

export interface RolloutKitImportOptions {
  planId: string;
  projectId: string;
  /** absolute path to the kit folder or manifest */
  sourcePath: string;
  now: number;
  readOnly?: boolean;
  newId: () => string;
}

export interface RolloutKitDocInput {
  projectId: string;
  name: string;
  source: string[];
  groups: DocGroup[];
  masterPrompts: MasterPrompt[];
  kit: KitDocumentData;
}

export interface RolloutKitImportResult {
  projectName: string;
  projectCategory: ProjectCategory;
  plan: Plan;
  takes: Take[];
  marks: Mark[];
  notes: Note[];
  brief: { clientBrief: string; agentInstructions: string };
  refAds: RefAd[];
  docInput: RolloutKitDocInput;
  overviewNodes: Node[];
  report: ImportReport;
}

const VALID_ROLES = new Set<string>(REF_ROLES);
const toRole = (raw: string | undefined, name: string): RefRole => (raw && VALID_ROLES.has(raw) ? (raw as RefRole) : guessRole(name));

const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg)$/i;

const mediaKind = (path: string | null | undefined, fallback: "image" | "video" | "audio"): "image" | "video" | "audio" => {
  if (!path) return fallback;
  if (VIDEO_EXT.test(path)) return "video";
  if (AUDIO_EXT.test(path)) return "audio";
  return fallback;
};

const canon = (p: string | null | undefined): string | undefined => {
  if (!p) return undefined;
  const s = p.trim();
  return s ? canonicalPath(s.replace(/\\/g, "/")) : undefined;
};

const sectionKindOf = (id: string, label: string): "hook" | "body" | "cta" | "other" => {
  const s = `${id} ${label}`.toLowerCase();
  if (/\bhook\b|^h\d+\b/.test(s)) return "hook";
  if (/\bcta\b|call to action|\boffer\b|\bclose\b|\bending\b/.test(s)) return "cta";
  if (/\bbody\b|^p\d+\b|^b\d+\b|^s\d+\b|section|part|verse|chorus|story|scene|intro/.test(s)) return "body";
  return "other";
};

function choosePlaybook(kit: RollOutKit): { playbook: Playbook; projectCategory: ProjectCategory } {
  const cat = `${kit.category} ${kit.categoryLabel}`.toLowerCase();
  const hasLines = kit.sections.some((s) => s.id === "lines" || s.rowKind === "line");
  const hasBrolls = kit.sections.some((s) => s.id === "brolls" || s.rowKind === "broll" || s.id === "clips");
  let id = "broll-voiceover";
  let projectCategory: ProjectCategory = "Ai UGC";

  if (/cinematic|drama|vsl|story/.test(cat)) {
    id = "drama";
    projectCategory = "VSL";
  } else if (/song/.test(cat)) {
    id = hasLines ? "avatar-broll" : hasBrolls ? "broll-voiceover" : "animation";
    projectCategory = "Ai Singing";
  } else if (/animation|clay|skeleton|talking object|zack/.test(cat)) {
    id = "animation";
    projectCategory = "2d Animation";
  } else if (!hasLines && !hasBrolls && kit.timeline.hasRevisions) {
    id = "revision";
    projectCategory = "Ai UGC";
  } else if (hasLines) {
    id = "avatar-broll";
    projectCategory = "Ai UGC";
  } else {
    id = "broll-voiceover";
    projectCategory = "Ai UGC";
  }

  const pb = latestPlaybook(id) ?? latestPlaybook("avatar-broll") ?? latestPlaybook("broll-voiceover");
  if (!pb) throw new Error("No bundled production playbook is available.");
  return { playbook: pb, projectCategory };
}

/** Pick the RollOut project category matching a kit's category and sections. */
export function projectCategoryFor(kit: RollOutKit): ProjectCategory {
  return choosePlaybook(kit).projectCategory;
}

function mapSlotKind(pb: Playbook, secId: string, rowKind: string): string {
  const has = (k: string) => pb.slotKinds.some((s) => s.id === k);
  if (secId === "frames" || secId === "sheets" || rowKind === "frame") {
    for (const c of ["sheet", "character", "cast", "place"]) if (has(c)) return c;
  }
  if (secId === "lines" || rowKind === "line") {
    for (const c of ["line", "shot", "broll"]) if (has(c)) return c;
  }
  if (secId === "revisions") {
    for (const c of ["fix", "broll", "shot"]) if (has(c)) return c;
  }
  for (const c of ["broll", "shot", "fix", "line", "sheet"]) if (has(c)) return c;
  return has("asset") ? "asset" : pb.slotKinds[0]!.id;
}

function mapPartKind(raw: string, media: string, slotKind: string, pb: Playbook): PartKind {
  const spec = pb.slotKinds.find((k) => k.id === slotKind);
  const allowed = new Set<PartKind>(spec?.parts.map((p) => p.kind) ?? []);
  const norm = raw.toLowerCase();
  if (norm === "end" && allowed.has("end")) return "end";
  if (norm === "line" && allowed.has("line")) return "line";
  if (norm === "video" && allowed.has("video")) return "video";
  if (norm === "frame" && allowed.has("frame")) return "frame";
  if ((norm === "image" || norm === "sheet") && allowed.has("image")) return "image";
  if (media === "video") {
    if (allowed.has("video")) return "video";
    if (allowed.has("line")) return "line";
  } else {
    if (allowed.has("frame")) return "frame";
    if (allowed.has("image")) return "image";
  }
  return "extra";
}

function buildDocGroups(kit: RollOutKit, newId: () => string): { groups: DocGroup[]; source: string[] } {
  const script = kit.document.script ?? "";
  const source = script
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const groups: DocGroup[] = [];
  const placedSpans = kit.document.spans.filter((s) => s.quote && s.quote.trim().length > 0);

  const attachMarks = (text: string): BrollMark[] => {
    const marks: BrollMark[] = [];
    const low = text.toLowerCase();
    for (const sp of placedSpans) {
      const q = sp.quote.trim();
      if (q.length < 2) continue;
      let at = text.indexOf(q);
      if (at < 0) at = low.indexOf(q.toLowerCase());
      if (at < 0) continue;
      if (marks.some((m) => Math.max(m.start, at) < Math.min(m.end, at + q.length))) continue;
      marks.push({
        id: newId(),
        start: at,
        end: at + q.length,
        text: text.slice(at, at + q.length),
        spanId: sp.id,
        kind: sp.kind,
        status: sp.status,
        title: sp.title || undefined,
        thinking: sp.thinking || undefined,
      });
    }
    return marks.sort((a, b) => a.start - b.start);
  };

  const toDocModel = (m: string | null | undefined): DocModel => (/omni/i.test(m ?? "") ? "omni" : DEFAULT_DOC_MODEL);
  const linesSec = kit.sections.find((s) => s.id === "lines" || s.rowKind === "line");

  if (linesSec && linesSec.items.length > 0) {
    const groupLabels = new Map(linesSec.groups.map((g) => [g.id, g.label || g.id]));
    const byGroup = new Map<string, DocLine[]>();
    const order: string[] = [];
    for (const it of linesSec.items) {
      const gid = it.group || "body";
      if (!byGroup.has(gid)) {
        byGroup.set(gid, []);
        order.push(gid);
      }
      const text = (it.words || it.title || "").trim();
      if (!text) continue;
      byGroup.get(gid)!.push({
        id: newId(),
        text,
        brolls: attachMarks(text),
        leftExtras: it.lead ? [it.lead] : [],
        rightExtras: [],
        durationSec: typeof it.seconds === "number" && it.seconds > 0 ? Math.round(it.seconds) : 8,
        model: toDocModel(it.model ?? linesSec.lineModel),
      });
    }
    for (const gid of order) {
      const lines = byGroup.get(gid) ?? [];
      if (!lines.length) continue;
      const label = groupLabels.get(gid) ?? gid;
      groups.push({ id: newId(), kind: sectionKindOf(gid, label) === "hook" ? "hook" : "paragraph", label, lines });
    }
    return { groups, source };
  }

  // Fallback: split raw script by heading lines (or b-roll/clip sections if no headings).
  const headRe = /^(?:#{1,3}\s*(.+)|((?:hook|section|part|verse|chorus|scene)\s*\d*[a-z]?|main\s*body|body|cta|call to action|intro|outro|ending|close))\s*[-–—:]?\s*$/i;
  let cur: { kind: "hook" | "paragraph"; label: string; lines: DocLine[] } | null = null;
  for (const raw of script.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const hm = headRe.exec(line);
    if (hm) {
      if (cur && cur.lines.length > 0) groups.push({ id: newId(), ...cur });
      const label = (hm[1] || hm[2] || line).trim();
      cur = { kind: sectionKindOf(label, label) === "hook" ? "hook" : "paragraph", label, lines: [] };
      continue;
    }
    if (!cur) cur = { kind: "paragraph", label: "Script", lines: [] };
    const sents = line.length > 220 ? sentencesOf(line) : [line];
    for (const s of sents) {
      const t = s.trim();
      if (!t) continue;
      cur.lines.push({
        id: newId(),
        text: t,
        brolls: attachMarks(t),
        leftExtras: [],
        rightExtras: [],
        durationSec: 8,
        model: DEFAULT_DOC_MODEL,
      });
    }
  }
  if (cur && cur.lines.length > 0) groups.push({ id: newId(), ...cur });
  return { groups, source };
}

function buildOverviewNodes(kit: RollOutKit, planId: string): Node[] {
  const nodes: Node[] = [];
  let y = 0;
  let idx = 0;
  const heading = (text: string) => {
    nodes.push(createNode("text", { x: 0, y }, { text, planId, kitSlug: kit.slug }, { id: `kit-ov-h-${idx++}` }));
    y += 64;
  };
  const assetRow = (entries: { label: string; path: string; kind: "image" | "video" | "audio"; note?: string }[]) => {
    if (!entries.length) return;
    const cols = 6;
    entries.forEach((e, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      nodes.push(
        createNode(
          "asset",
          { x: col * 240, y: y + row * 380 },
          {
            kind: e.kind,
            name: e.label,
            path: e.path,
            planId,
            kitSlug: kit.slug,
            ...(e.note ? { note: e.note } : {}),
          },
          { id: `kit-ov-a-${idx++}` },
        ),
      );
    });
    y += Math.ceil(entries.length / cols) * 380 + 48;
  };

  // Summary title note
  const summaryLines = [
    `${kit.title || kit.slug} (${kit.categoryLabel || kit.category || "kit"})`,
    kit.analysis.takeaway ? kit.analysis.takeaway : "",
    kit.finalEdit.notCompletedHere
      ? `Final edit: not completed here — ${kit.finalEdit.statusNote || "no rendered cut in this kit."}`
      : `Final edit: rendered cut (${Math.round(kit.finalEdit.duration)} s)`,
    `Source kit folder: ${kit.kitDir}`,
  ].filter(Boolean);
  nodes.push(createNode("text", { x: 0, y }, { text: summaryLines.join("\n"), planId, kitSlug: kit.slug }, { id: `kit-ov-summary` }));
  y += 160;

  // Final & external cuts
  const cuts: { label: string; path: string; kind: "video" }[] = [];
  if (kit.finalEdit.cutExists && kit.finalEdit.cutAbsPath) {
    const p = canon(kit.finalEdit.cutAbsPath);
    if (p) cuts.push({ label: `Final cut · ${kit.finalEdit.cutFile ?? kit.slug}`, path: p, kind: "video" });
  }
  if (kit.finalEdit.externalCutExists && kit.finalEdit.externalCut) {
    const p = canon(kit.finalEdit.externalCut);
    if (p && !cuts.some((c) => c.path === p)) cuts.push({ label: "External delivered cut", path: p, kind: "video" });
  }
  if (cuts.length > 0) {
    heading("Final & Delivered Cuts");
    assetRow(cuts);
  }

  // Revision review videos
  const revVids = kit.timeline.versions
    .filter((v) => v.exists && v.absPath)
    .map((v) => ({ label: `Revision · ${v.label || v.id}`, path: canon(v.absPath)!, kind: "video" as const }));
  if (revVids.length > 0) {
    heading("Revision Versions");
    assetRow(revVids);
  }

  // Linked SceneScope reference videos
  const refVids = kit.scenes.videos
    .filter((v) => v.sourceExists && v.sourceVideo)
    .map((v) => ({ label: `${v.label} · ${v.title}`, path: canon(v.sourceVideo)!, kind: "video" as const }));
  if (refVids.length > 0) {
    heading("Reference Videos (SceneScope)");
    assetRow(refVids);
  }

  // Kit reference images (product, cast, avatar frames — cap at 48 to keep overview brisk)
  const refImgs = kit.references
    .filter((r) => r.exists && r.absPath && r.source !== "broll_refs")
    .slice(0, 48)
    .map((r) => ({ label: `${r.name || r.id} (${r.role})`, path: canon(r.absPath)!, kind: mediaKind(r.absPath, "image") }));
  if (refImgs.length > 0) {
    heading("Kit References (Product & Cast)");
    assetRow(refImgs);
  }

  return nodes;
}

export function importRolloutKit(kit: RollOutKit, o: RolloutKitImportOptions): RolloutKitImportResult {
  const warnings: string[] = [];
  if (kit.kitError) warnings.push(`Source kit reported a kit.py error: ${kit.kitError}`);
  if (kit.scenes.error) warnings.push(`Reference scenes error: ${kit.scenes.error}`);
  if (kit.stats.missingMedia > 0) warnings.push(`${kit.stats.missingMedia} of ${kit.stats.totalMedia} media files were not found on disk (kept as missing takes).`);
  if (kit.finalEdit.notCompletedHere) warnings.push(kit.finalEdit.statusNote || "Final edit was not completed in the source kit.");

  const { playbook: pb, projectCategory } = choosePlaybook(kit);

  // ── 1. References ────────────────────────────────────────────────────────
  const references: Reference[] = [];
  const refById = new Map<string, Reference>();
  for (const r of kit.references) {
    if (!r.id || refById.has(r.id)) continue;
    const p = r.exists ? canon(r.absPath) : undefined;
    const ref: Reference = {
      id: r.id,
      name: r.name || r.id,
      role: toRole(r.role, r.name || r.id),
      ...(p ? { handle: { src: "file", path: p } } : {}),
    };
    references.push(ref);
    refById.set(r.id, ref);
  }

  // ── 2. Sections, slots, takes, marks ─────────────────────────────────────
  const scriptSections: Plan["script"]["sections"] = [];
  const seenSec = new Set<string>();
  const ensureSec = (id: string, label: string) => {
    const sid = id || "main";
    if (seenSec.has(sid)) return sid;
    seenSec.add(sid);
    scriptSections.push({ id: sid, label: label || sid, kind: sectionKindOf(sid, label || sid) });
    return sid;
  };

  const slots: Slot[] = [];
  const seenSlot = new Set<string>();
  const takes: Take[] = [];
  const marks: Mark[] = [];
  const notes: Note[] = [];
  const scriptLines: Plan["script"]["lines"] = [];
  let mediaRecords = 0;
  let missingFiles = 0;
  let order = 0;

  for (const sec of kit.sections) {
    const groupLabels = new Map(sec.groups.map((g) => [g.id, g.label || g.id]));
    const slotKind = mapSlotKind(pb, sec.id, sec.rowKind);
    for (const it of sec.items) {
      const rawSecId = sec.id === "frames" || sec.id === "sheets" ? "cast" : it.group || sec.id;
      const rawSecLabel = sec.id === "frames" || sec.id === "sheets" ? sec.label || "Cast & sheets" : groupLabels.get(it.group) || (it.group ? it.group : sec.label || sec.id);
      const sectionId = ensureSec(rawSecId, rawSecLabel);

      let slotId = it.id || `${sec.id}_${order + 1}`;
      if (seenSlot.has(slotId)) slotId = `${sec.id}_${slotId}`;
      let suffix = 2;
      while (seenSlot.has(slotId)) slotId = `${it.id}_${suffix++}`;
      seenSlot.add(slotId);

      const prompts: Record<string, string> = {};
      const slotRefs: Slot["refs"] = [];
      for (const p of it.parts) {
        const pk = mapPartKind(p.kind, p.media, slotKind, pb);
        if (p.prompt && !prompts[pk]) prompts[pk] = p.prompt;
        for (const rName of p.refs) {
          const clean = rName.replace(/^@/, "");
          const hit = refById.get(clean) ?? references.find((x) => x.name === rName || x.name === clean);
          if (hit && !slotRefs.some((sr) => sr.refId === hit.id)) slotRefs.push({ refId: hit.id, role: hit.role });
        }
      }

      const words = it.words || (sec.rowKind === "frame" ? it.title : "") || "";
      slots.push({
        id: slotId,
        section: sectionId,
        kind: slotKind,
        order: order++,
        words,
        idea: it.idea || "",
        why: "",
        product: false,
        refs: slotRefs,
        prompts,
        models: it.model ? { [slotKind === "line" ? "line" : "video"]: it.model } : {},
        ...(typeof it.seconds === "number" && it.seconds >= 0 ? { seconds: it.seconds } : {}),
        ...(sec.id === "lines" ? { lineId: slotId } : {}),
      });

      if (sec.id === "lines" && words.trim()) {
        scriptLines.push({
          id: slotId,
          section: sectionId,
          text: `${it.lead ? `${it.lead} ` : ""}${words}`.trim(),
          ...(typeof it.seconds === "number" && it.seconds >= 0 ? { seconds: it.seconds } : {}),
        });
      }

      for (const p of it.parts) {
        const pk = mapPartKind(p.kind, p.media, slotKind, pb);
        let approvedTakeId: string | undefined;
        let pickedTakeId: string | undefined;
        for (let ti = 0; ti < p.takes.length; ti++) {
          const tk = p.takes[ti]!;
          mediaRecords++;
          const path = tk.exists ? canon(tk.absPath) : undefined;
          if (!path) missingFiles++;
          const takeId = o.newId();
          takes.push(
            TakeSchema.parse({
              id: takeId,
              planId: o.planId,
              slotId,
              part: pk,
              n: Math.max(1, tk.n || ti + 1),
              kind: mediaKind(path, tk.kind),
              status: path ? "arrived" : "missing",
              ...(path ? { handle: { src: "file", path }, diskPath: path } : {}),
              ...(p.prompt ? { prompt: p.prompt } : {}),
              ...(it.model ? { model: it.model } : {}),
              settings: { kitSection: sec.id, kitPart: p.kind, aspect: kit.aspect },
              source: "kit",
              provider: { id: "kit", ...(tk.mid ? { mediaId: tk.mid } : {}) },
              createdAt: o.now,
              kit: { mid: tk.mid ?? null, saved: Boolean(tk.saved), check: tk.check ?? null },
            }),
          );
          if (tk.approved) approvedTakeId = takeId;
          if (tk.picked) pickedTakeId = takeId;
        }
        if (approvedTakeId || p.state === "approved") {
          marks.push(MarkSchema.parse({ id: o.newId(), planId: o.planId, slotId, part: pk, ...(approvedTakeId ? { takeId: approvedTakeId } : {}), kind: "approve", by: "kit", ...(p.note ? { note: p.note } : {}), at: o.now }));
        } else if (pickedTakeId) {
          marks.push(MarkSchema.parse({ id: o.newId(), planId: o.planId, slotId, part: pk, takeId: pickedTakeId, kind: "pick", by: "kit", at: o.now }));
        }
        if (p.state === "redo") {
          marks.push(MarkSchema.parse({ id: o.newId(), planId: o.planId, slotId, part: pk, kind: "redo", by: "kit", ...(p.note ? { note: p.note } : {}), at: o.now }));
        }
        if (p.answer) {
          marks.push(MarkSchema.parse({ id: o.newId(), planId: o.planId, slotId, part: pk, kind: "answer", by: "kit", note: p.answer, at: o.now }));
        }
        if (p.pnote?.comment || p.pnote?.edited_prompt) {
          const text = [p.pnote.comment ? `Comment: ${p.pnote.comment}` : "", p.pnote.edited_prompt ? `Edited prompt: ${p.pnote.edited_prompt}` : ""].filter(Boolean).join("\n");
          notes.push(
            NoteSchema.parse({
              schema: "note/1",
              id: o.newId(),
              projectId: o.projectId,
              planId: o.planId,
              slotId,
              from: "person",
              kind: "text",
              text,
              state: p.pnote.status === "done" ? "done" : "open",
              at: o.now,
              by: "kit",
            }),
          );
        }
      }
    }
  }

  // Import client revision notes & user b-roll requests as native Notes
  for (const r of kit.timeline.revisions) {
    if (!r.text.trim()) continue;
    notes.push(
      NoteSchema.parse({
        schema: "note/1",
        id: o.newId(),
        projectId: o.projectId,
        planId: o.planId,
        from: r.by === "you" ? "person" : "client",
        kind: "other",
        text: `${r.n ? `[${r.n}] ` : ""}${r.label ? `(${r.label}) ` : ""}${r.text}`,
        answers: r.did ? [{ text: r.did, by: "kit", at: o.now }] : [],
        state: r.status === "done" || r.status === "wont" ? "done" : r.did ? "answered" : "open",
        at: o.now,
        by: "kit",
      }),
    );
  }
  for (const fn of kit.finalEdit.notes) {
    const text = typeof fn.text === "string" ? fn.text.trim() : "";
    if (!text) continue;
    const clip = typeof fn.clip === "string" && seenSlot.has(fn.clip) ? fn.clip : undefined;
    notes.push(
      NoteSchema.parse({
        schema: "note/1",
        id: o.newId(),
        projectId: o.projectId,
        planId: o.planId,
        ...(clip ? { slotId: clip } : {}),
        from: "person",
        kind: "timing",
        text,
        state: fn.status === "done" ? "done" : "open",
        at: o.now,
        by: "kit",
      }),
    );
  }

  // ── 3. Reference ads (from SceneScope videos) ────────────────────────────
  const refAds: RefAd[] = [];
  for (const v of kit.scenes.videos) {
    const path = canon(v.sourceVideo ?? v.packageDir);
    if (!path) continue;
    refAds.push(
      RefAdSchema.parse({
        schema: "refad/1",
        id: o.newId(),
        projectId: o.projectId,
        path,
        name: v.title || v.label || v.id,
        ...(typeof v.duration === "number" ? { durationSec: v.duration } : {}),
        shots: v.scenes
          .filter((s) => typeof s.start === "number" && typeof s.end === "number")
          .slice(0, 400)
          .map((s) => ({ start: s.start!, end: s.end!, ...(s.posterAbsPath ? { keyframePath: canon(s.posterAbsPath) } : {}) })),
        beats: [],
        words: [],
        at: o.now,
      }),
    );
  }

  // ── 4. Gates & Plan ──────────────────────────────────────────────────────
  const gates: Plan["gates"] = {};
  for (const st of pb.stages) {
    if (st.id === "brief" || st.id === "plan" || !kit.finalEdit.notCompletedHere) {
      gates[st.id] = { state: "passed", at: o.now };
    }
  }
  const slotCounts: Record<string, number> = {};
  for (const s of slots) slotCounts[s.kind] = (slotCounts[s.kind] ?? 0) + 1;

  const firstLine =
    kit.document.script
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith("#")) ??
    scriptLines[0]?.text ??
    "";

  const title = (kit.title || kit.slug).trim();
  const plan = PlanSchema.parse({
    schema: "plan/1",
    id: o.planId,
    projectId: o.projectId,
    title,
    ...(kit.brand ? { brand: kit.brand } : {}),
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    readOnly: o.readOnly ?? false,
    source: { kind: "kit", path: o.sourcePath, at: o.now },
    script: {
      source: kit.document.scriptPath ?? kit.document.scriptFile ?? kit.kitDir ?? kit.slug,
      firstLine,
      confirmedAt: o.now,
      sections: scriptSections,
      lines: scriptLines,
    },
    references,
    slots,
    gates,
    createdAt: o.now,
    updatedAt: o.now,
  });

  // ── 5. Brief + Document tab payload ──────────────────────────────────────
  const { groups, source } = buildDocGroups(kit, o.newId);
  const masterPrompts: MasterPrompt[] = [];
  const dirText = (kit.direction || kit.sections.find((s) => s.direction)?.direction || "").trim();
  if (dirText) {
    masterPrompts.push({ id: o.newId(), name: "Performance direction", text: dirText, voice: /\bhe\b|\bhis\b|\bman\b/i.test(dirText) && !/\bshe\b/i.test(dirText) ? "he" : "she" });
  }

  const kitDocData: KitDocumentData = {
    schema: "rollout-kit/1",
    slug: kit.slug,
    title,
    brand: kit.brand,
    category: kit.category,
    categoryLabel: kit.categoryLabel,
    aspect: kit.aspect,
    isPractice: kit.isPractice,
    kitDir: kit.kitDir,
    exportedAt: kit.exportedAt ?? undefined,
    flowProjects: kit.flowProjects,
    scriptFile: kit.document.scriptFile,
    scriptPath: kit.document.scriptPath,
    script: kit.document.script,
    updated: kit.document.updated,
    statusNote: kit.document.statusNote,
    sourceNote: kit.document.sourceNote,
    instructions: kit.document.instructions,
    spans: kit.document.spans.map((s) => ({
      id: s.id,
      quote: s.quote,
      start: s.start ?? undefined,
      end: s.end ?? undefined,
      kind: s.kind,
      status: s.status,
      title: s.title,
      thinking: s.thinking,
      placed: s.placed,
      section: s.section ?? undefined,
      line: s.line ?? undefined,
      scene: s.scene ?? undefined,
      refs: s.refs.map((r) => ({
        id: r.id ?? undefined,
        label: r.label ?? undefined,
        note: r.note ?? undefined,
        kind: r.kind ?? undefined,
        relPath: r.relPath ?? undefined,
        absPath: r.absPath ?? undefined,
        thumbPath: r.thumbPath ?? undefined,
        cleanAbsPath: r.cleanAbsPath ?? undefined,
        mediaId: r.mediaId ?? undefined,
        exists: r.exists,
      })),
      frames: s.frames.map((f) => ({
        id: f.id ?? undefined,
        label: f.label ?? undefined,
        note: f.note ?? undefined,
        kind: f.kind ?? undefined,
        relPath: f.relPath ?? undefined,
        absPath: f.absPath ?? undefined,
        thumbPath: f.thumbPath ?? undefined,
        cleanAbsPath: f.cleanAbsPath ?? undefined,
        mediaId: f.mediaId ?? undefined,
        exists: f.exists,
      })),
    })),
    requests: kit.document.requests.map((r) => ({
      id: typeof r.id === "string" ? r.id : undefined,
      quote: typeof r.quote === "string" ? r.quote : undefined,
      note: typeof r.note === "string" ? r.note : undefined,
      status: typeof r.status === "string" ? r.status : undefined,
      answer: typeof r.answer === "string" ? r.answer : undefined,
      at: typeof r.at === "string" ? r.at : undefined,
    })),
    problems: kit.document.problems,
    analysis: {
      exists: kit.analysis.exists,
      title: kit.analysis.title,
      takeaway: kit.analysis.takeaway,
      markdown: kit.analysis.markdown,
      tiles: kit.analysis.tiles.map((t) => ({ label: t.label ?? undefined, value: t.value ?? undefined, note: t.note ?? undefined })),
      status: kit.analysis.status,
    },
    finalEdit: {
      timing: kit.finalEdit.timing,
      status: kit.finalEdit.status,
      notCompletedHere: kit.finalEdit.notCompletedHere,
      statusNote: kit.finalEdit.statusNote,
      externalCut: kit.finalEdit.externalCut,
      externalCutExists: kit.finalEdit.externalCutExists,
      duration: kit.finalEdit.duration,
      speed: kit.finalEdit.speed,
      cutFile: kit.finalEdit.cutFile,
      cutAbsPath: kit.finalEdit.cutAbsPath,
      cutExists: kit.finalEdit.cutExists,
      counts: kit.finalEdit.counts,
      shots: kit.finalEdit.shots.map((s) => ({
        id: s.id,
        section: s.section,
        words: s.words,
        idea: s.idea,
        t0: s.t0,
        t1: s.t1,
        seconds: s.seconds,
        state: s.state,
        track: s.track,
        change: s.change,
        blank: s.blank,
        reuse: s.reuse ?? undefined,
        videoAbsPath: s.videoAbsPath ?? undefined,
        frameAbsPath: s.frameAbsPath ?? undefined,
        thumbPath: s.thumbPath ?? undefined,
      })),
      notes: kit.finalEdit.notes.map((n) => ({
        id: typeof n.id === "string" ? n.id : undefined,
        clip: typeof n.clip === "string" ? n.clip : undefined,
        text: typeof n.text === "string" ? n.text : undefined,
        status: typeof n.status === "string" ? n.status : undefined,
        t: typeof n.t === "number" ? n.t : null,
      })),
    },
    timeline: {
      title: kit.timeline.title,
      sub: kit.timeline.sub,
      hasRevisions: kit.timeline.hasRevisions,
      notCompletedHere: kit.timeline.notCompletedHere,
      statusNote: kit.timeline.statusNote,
      counts: kit.timeline.counts,
      versions: kit.timeline.versions,
      revisions: kit.timeline.revisions.map((r) => ({ ...r, by: r.by ?? undefined })),
    },
    scenes: {
      hasVideos: kit.scenes.hasVideos,
      error: kit.scenes.error,
      videos: kit.scenes.videos.map((v) => ({
        ...v,
        scenes: v.scenes.map((s) => ({
          n: s.n ?? undefined,
          start: s.start ?? undefined,
          end: s.end ?? undefined,
          duration: s.duration ?? undefined,
          kind: s.kind ?? undefined,
          text: s.text,
          description: s.description,
          posterAbsPath: s.posterAbsPath ?? undefined,
        })),
      })),
      brollRefs: kit.scenes.brollRefs.map((r) => ({
        id: r.id,
        family: r.family,
        shows: r.shows,
        words: r.words,
        absPath: r.absPath,
        exists: r.exists,
      })),
    },
    externalSources: kit.externalSources,
    stats: kit.stats,
  };

  return {
    projectName: title,
    projectCategory,
    plan,
    takes,
    marks,
    notes,
    brief: {
      clientBrief: kit.analysis.markdown || kit.document.script,
      agentInstructions: kit.document.instructions,
    },
    refAds,
    docInput: { projectId: o.projectId, name: title, source, groups, masterPrompts, kit: kitDocData },
    overviewNodes: buildOverviewNodes(kit, o.planId),
    report: {
      mediaRecords,
      takes: takes.length,
      missingFiles,
      marks: marks.length,
      slots: slotCounts,
      references: references.length,
      warnings,
    },
  };
}

/**
 * Notes, the brief and reference ads (namespace `plan`; FR-REV-04, FR-BRF-05).
 *
 *   a note     a record that must be ANSWERED: from the client (the person
 *              types it in), from the person, from a redo mark (a person who
 *              sends a take back with words also leaves a `redo` note — the
 *              mark keeps them too), from an agent, or from a check (a faulty
 *              reference: faulty.ts). It belongs to the open project and may
 *              point at a plan, a slot, a take or a stretch of the script. It
 *              is `open` until someone answers it (`answered`, an agent or a
 *              person) and `done` when a person closes it; nothing deletes one.
 *              plan.notes lists them as a page and counts the unanswered (open).
 *   the brief  per project: the client's brief as written, and ONE box of
 *              instructions for the agent — only a person sets them; an agent
 *              reads them (plan.brief, and the briefing)
 *   a ref ad   a finished ad to learn from: its path and name are stored as a
 *              record (plan.addRefAd); its shots, words and beats are filled in
 *              later (plan.setRefAd). Nothing reads or copies the file here.
 *
 * Who wrote it: a dispatch from the UI or the keyboard is a person (`by:
 * "person"`, `from` person or client); every other source is an agent (`by:
 * "agent"`, `from` agent). A note's answer keeps the agent's session.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { AgentCall } from "../../kernel/protocol/agentRoles";
import type { CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import {
  NOTE_FROM,
  NOTE_KINDS,
  NOTE_STATES,
  NoteRangeSchema,
  NoteSchema,
  RefAdSchema,
  pageOf,
  pageSchema,
  type MarkBy,
  type Note,
  type NoteFrom,
  type RefAd,
} from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import { personOnly } from "./guards";
import { locateTake, openProjectOf, planOf } from "./planOf";
import type { PlanRepo } from "./repo";

const isPerson = (source: CommandSource): boolean => source === "ui" || source === "keyboard";

/** the one note maker: every note the plugin stores is made here (the commands, a redo mark's words, a faulty reference) */
export function noteRecord(n: {
  projectId: string;
  planId?: string;
  slotId?: string;
  takeId?: string;
  from: NoteFrom;
  kind?: Note["kind"];
  text: string;
  range?: Note["range"];
  meaning?: string;
  by: MarkBy;
  at?: number;
}): Note {
  return {
    schema: "note/1",
    id: newId("note"),
    projectId: n.projectId,
    ...(n.planId !== undefined ? { planId: n.planId } : {}),
    ...(n.slotId !== undefined ? { slotId: n.slotId } : {}),
    ...(n.takeId !== undefined ? { takeId: n.takeId } : {}),
    from: n.from,
    kind: n.kind ?? "other",
    text: n.text,
    ...(n.range !== undefined ? { range: n.range } : {}),
    ...(n.meaning !== undefined ? { meaning: n.meaning } : {}),
    answers: [],
    state: "open",
    at: n.at ?? Date.now(),
    by: n.by,
  };
}

const ANSWER_MAX = 4000;
const TEXT_MAX = 8000;
/** what plan.notes may filter on: a state, or `unanswered` (= open) */
const NOTE_FILTERS = [...NOTE_STATES, "unanswered"] as const;

type Cctx = { source: CommandSource; agent?: AgentCall; ctx?: { projectId?: string } };

export function registerNoteCommands(ctx: PluginContext, repo: PlanRepo): void {
  /** the open project, or NOT_AVAILABLE */
  const projectOf = (cctx: Cctx): string => {
    const id = openProjectOf(ctx, cctx);
    if (id === null) throw new KernelError("NOT_AVAILABLE", "No project is open.", "Open a project first (project.enter).");
    return id;
  };
  /** a note of the open project, or NOT_FOUND (another project's note reads as missing) */
  const noteHere = async (noteId: string, cctx: Cctx): Promise<Note> => {
    const n = await repo.getNote(noteId);
    if (!n || n.projectId !== openProjectOf(ctx, cctx)) throw new KernelError("NOT_FOUND", `No note "${noteId}" in this project.`, "plan.notes lists the notes of the open project.");
    return n;
  };
  const refAdHere = async (id: string, cctx: Cctx): Promise<RefAd> => {
    const projectId = projectOf(cctx);
    const ad = (await repo.refAdsOf(projectId)).find((a) => a.id === id);
    if (!ad) throw new KernelError("NOT_FOUND", `No reference ad "${id}" in this project.`, "plan.refAds lists the reference ads of the open project.");
    return ad;
  };

  ctx.commands.register(
    {
      name: "plan.addNote",
      risk: "change",
      title: "Add a note",
      description:
        "Store a note that must be answered, in the open project: about the project, a plan, one slot, one take or a stretch of the script (range). A person's note is from the person or from the client (a client note the person types in); an agent's note is from the agent (what it tried, what it needs). Every new note is announced (plan.noteAdded) and stays open until someone answers it (plan.answerNote); plan.notes lists the unanswered.",
      params: z.object({
        planId: z.string().min(1).optional().describe("the plan the note is about (plan.list); found from takeId when only that is given"),
        slotId: z.string().min(1).optional().describe("the slot the note is about (needs the plan)"),
        takeId: z.string().min(1).optional().describe("the take the note is about (plan.get lists the takes)"),
        text: z.string().trim().min(1).max(TEXT_MAX).describe("the note, in plain words"),
        from: z.enum(NOTE_FROM).optional().describe("who the note is from: a person writes person (default) or client; an agent writes agent (its default)"),
        kind: z.enum(NOTE_KINDS).optional().describe("what it is about: picture, text, timing, sound or other (default)"),
        range: NoteRangeSchema.optional().describe("where in the ad it points: some slots, and / or script words by number"),
      }),
      result: z.object({ noteId: z.string().describe("the new note's id"), from: z.enum(NOTE_FROM).describe("who it is from, as stored") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, slotId, takeId, text, from, kind, range }, cctx) => {
      const projectId = projectOf(cctx);
      const person = isPerson(cctx.source);
      const allowed: readonly NoteFrom[] = person ? ["person", "client"] : ["agent"];
      const who = from ?? allowed[0]!;
      if (!allowed.includes(who)) {
        throw new KernelError(
          person ? "BAD_PARAMS" : "FORBIDDEN",
          person ? `A person's note is from the person or the client, not "${who}".` : "An agent's note is from the agent: only a person writes a person's or the client's note.",
          `from may be: ${allowed.join(", ")}.`,
        );
      }
      let plan = planId !== undefined ? await planOf(repo, planId, projectId) : undefined;
      if (takeId !== undefined) {
        const found = await locateTake(repo, takeId, projectId);
        if (plan && found.plan.id !== plan.id) throw new KernelError("BAD_PARAMS", `The take ${takeId} belongs to plan "${found.plan.id}", not "${plan.id}".`, "Leave planId out, or name the take's own plan.");
        plan = found.plan;
        if (slotId !== undefined && found.take.slotId !== slotId) throw new KernelError("BAD_PARAMS", `The take ${takeId} belongs to slot ${found.take.slotId}, not ${slotId}.`, "Leave slotId out; the take names its slot.");
        slotId = found.take.slotId;
      }
      if (slotId !== undefined) {
        if (!plan) throw new KernelError("BAD_PARAMS", "A slot is named only with its plan.", "Pass planId with slotId.");
        if (!plan.slots.some((s) => s.id === slotId)) throw new KernelError("NOT_FOUND", `No slot "${slotId}" in plan "${plan.id}".`, "plan.get shows the plan's slots.");
      }
      const note = noteRecord({
        projectId,
        ...(plan ? { planId: plan.id } : {}),
        ...(slotId !== undefined ? { slotId } : {}),
        ...(takeId !== undefined ? { takeId } : {}),
        from: who,
        ...(kind !== undefined ? { kind } : {}),
        text,
        ...(range !== undefined ? { range } : {}),
        by: person ? "person" : "agent",
      });
      await repo.addNotes([note]);
      return { noteId: note.id, from: note.from };
    },
  );

  ctx.commands.register(
    {
      name: "plan.answerNote",
      risk: "change",
      title: "Answer a note",
      description:
        "Answer a note of the open project: the answer is kept with the note (who answered, when) and the note becomes answered. An agent answers what it did about a person's note — or why it did not; a person may answer too. A closed note (done) takes no more answers.",
      params: z.object({
        noteId: z.string().min(1).describe("the note (plan.notes lists them)"),
        text: z.string().trim().min(1).max(ANSWER_MAX).describe("the answer, in plain words: what was done, or why not"),
      }),
      result: z.object({ noteId: z.string().describe("the note"), state: z.enum(NOTE_STATES).describe("its state now"), answers: z.number().int().describe("how many answers it has") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ noteId, text }, cctx) => {
      await noteHere(noteId, cctx);
      const person = isPerson(cctx.source);
      const stored = await repo.updateNote(noteId, (n) => {
        if (n.state === "done") throw new KernelError("REJECTED", "This note is closed: it takes no more answers.", "Add a new note (plan.addNote) to say more.");
        const answer = { text, by: person ? ("person" as const) : ("agent" as const), at: Date.now(), ...(!person && cctx.agent?.session ? { session: cctx.agent.session } : {}) };
        return { ...n, answers: [...n.answers, answer], state: "answered" };
      });
      return { noteId, state: stored.state, answers: stored.answers.length };
    },
  );

  ctx.commands.register(
    {
      name: "plan.closeNote",
      risk: "change",
      title: "Close a note",
      description: "A person closes a note: it is done, takes no more answers and leaves the unanswered list. The note and its answers are kept.",
      params: z.object({ noteId: z.string().min(1).describe("the note (plan.notes lists them)") }),
      result: z.object({ noteId: z.string().describe("the note"), state: z.literal("done").describe("closed") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ noteId }, cctx) => {
      personOnly(cctx.source, "close a note");
      await noteHere(noteId, cctx);
      await repo.updateNote(noteId, (n) => (n.state === "done" ? null : { ...n, state: "done" }));
      return { noteId, state: "done" as const };
    },
  );

  ctx.commands.register(
    {
      name: "plan.notes",
      risk: "read",
      title: "List notes",
      description:
        "The notes of the open project, oldest first, as a page (offset / limit; total, returned and next say what is left), with how many are unanswered (open). state: unanswered (= open) lists the notes an agent still owes an answer; answered, done or open filter by state; planId keeps one plan's notes.",
      params: z.object({
        planId: z.string().min(1).optional().describe("only this plan's notes (plan.list)"),
        state: z.enum(NOTE_FILTERS).optional().describe("only notes in this state: open, answered, done — or unanswered (the same as open)"),
        offset: z.number().int().min(0).default(0).describe("skip this many"),
        limit: z.number().int().min(1).max(500).default(100).describe("at most this many"),
      }),
      result: pageSchema(NoteSchema).extend({ unanswered: z.number().int().describe("how many of the notes in scope (the plan, else the project) are open") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, state, offset, limit }, cctx) => {
      const projectId = projectOf(cctx);
      if (planId !== undefined) await planOf(repo, planId, projectId);
      const inScope = (await repo.notesOf(projectId)).filter((n) => planId === undefined || n.planId === planId);
      const want = state === "unanswered" ? "open" : state;
      const listed = want === undefined ? inScope : inScope.filter((n) => n.state === want);
      return { ...pageOf(listed, offset, limit), unanswered: inScope.filter((n) => n.state === "open").length };
    },
  );

  const BriefOut = z.object({
    projectId: z.string().describe("the project"),
    clientBrief: z.string().describe("the client's brief, as written"),
    agentInstructions: z.string().describe("the person's instructions for the agent on this project"),
    updatedAt: z.number().nullable().describe("when a person last changed them; null = never"),
  });

  ctx.commands.register(
    {
      name: "plan.setBrief",
      risk: "change",
      title: "Set the project's brief",
      description: "A person stores the open project's client brief and / or the one box of instructions for the agent. A field left out keeps its text; an empty string empties it.",
      params: z.object({
        clientBrief: z.string().max(100_000).optional().describe("the client's brief, as written"),
        agentInstructions: z.string().max(20_000).optional().describe("the instructions for the agent on this project"),
      }),
      result: BriefOut,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ clientBrief, agentInstructions }, cctx) => {
      personOnly(cctx.source, "set the project's brief");
      const projectId = projectOf(cctx);
      if (clientBrief === undefined && agentInstructions === undefined) throw new KernelError("BAD_PARAMS", "Nothing to store.", "Pass clientBrief, agentInstructions or both.");
      const stored = await repo.updateBrief(projectId, (cur) => ({
        schema: "brief/1",
        projectId,
        clientBrief: clientBrief ?? cur?.clientBrief ?? "",
        agentInstructions: agentInstructions ?? cur?.agentInstructions ?? "",
        updatedAt: Date.now(),
      }));
      return { projectId, clientBrief: stored?.clientBrief ?? "", agentInstructions: stored?.agentInstructions ?? "", updatedAt: stored?.updatedAt ?? null };
    },
  );

  ctx.commands.register(
    {
      name: "plan.brief",
      risk: "read",
      title: "Read the project's brief",
      description: "The open project's client brief and the person's instructions for the agent (empty when none was stored). The client's notes are notes from the client: plan.notes lists them.",
      params: z.object({}),
      result: BriefOut,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async (_p, cctx) => {
      const projectId = projectOf(cctx);
      const b = await repo.briefOf(projectId);
      return { projectId, clientBrief: b?.clientBrief ?? "", agentInstructions: b?.agentInstructions ?? "", updatedAt: b?.updatedAt ?? null };
    },
  );

  ctx.commands.register(
    {
      name: "plan.addRefAd",
      risk: "change",
      title: "Add a reference ad",
      description: "Store a reference ad of the open project — a finished ad to learn from — as a record: its file path and a name. The file is not read, copied or changed; its shots, words and beats are filled in later (plan.setRefAd).",
      params: z.object({
        path: z.string().trim().min(1).max(2000).describe("the ad's file path on this computer"),
        name: z.string().trim().min(1).max(200).optional().describe("a short name; default the file's name"),
      }),
      result: z.object({ refAdId: z.string().describe("the new reference ad's id"), name: z.string().describe("its name") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ path, name }, cctx) => {
      const projectId = projectOf(cctx);
      const ad: RefAd = { schema: "refad/1", id: newId("refad"), projectId, path, name: name ?? path.split(/[\\/]/).filter(Boolean).pop() ?? path, shots: [], words: [], beats: [], at: Date.now() };
      const stored = await repo.putRefAd(ad);
      return { refAdId: stored.id, name: stored.name };
    },
  );

  ctx.commands.register(
    {
      name: "plan.refAds",
      risk: "read",
      title: "List reference ads",
      description: "The reference ads of the open project, oldest first, as a page (offset / limit; total, returned and next say what is left): each with its path, name, shots, words and beats.",
      params: z.object({
        offset: z.number().int().min(0).default(0).describe("skip this many"),
        limit: z.number().int().min(1).max(100).default(20).describe("at most this many"),
      }),
      result: pageSchema(RefAdSchema),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ offset, limit }, cctx) => pageOf(await repo.refAdsOf(projectOf(cctx)), offset, limit, 100),
  );

  const ShotSchema = RefAdSchema.shape.shots.unwrap().element;
  const WordSchema = RefAdSchema.shape.words.unwrap().element;
  const BeatSchema = RefAdSchema.shape.beats.unwrap().element;
  ctx.commands.register(
    {
      name: "plan.setRefAd",
      risk: "change",
      title: "Fill in a reference ad",
      description: "Store a reference ad's shots (start / end seconds, a keyframe path), its words (each with its start / end seconds) and / or its beats (what each stretch says, shows and is for). A field left out is kept; a field given replaces the whole list.",
      params: z.object({
        id: z.string().min(1).describe("the reference ad (plan.refAds lists them)"),
        shots: z.array(ShotSchema).max(2000).optional().describe("its shots in order: start and end in seconds, keyframePath optional"),
        words: z.array(WordSchema).max(20_000).optional().describe("its spoken words in order, each with start and end in seconds"),
        beats: z.array(BeatSchema).max(500).optional().describe("its beats: id, start, end, the words, what it shows and what it is for"),
      }),
      result: z.object({ refAdId: z.string().describe("the reference ad"), shots: z.number().int().describe("how many shots it has now"), words: z.number().int().describe("how many words"), beats: z.number().int().describe("how many beats") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ id, shots, words, beats }, cctx) => {
      await refAdHere(id, cctx);
      if (shots === undefined && words === undefined && beats === undefined) throw new KernelError("BAD_PARAMS", "Nothing to store.", "Pass shots, words, beats or several.");
      const stored = await repo.updateRefAd(id, (ad) => ({ ...ad, ...(shots ? { shots } : {}), ...(words ? { words } : {}), ...(beats ? { beats } : {}) }));
      return { refAdId: id, shots: stored.shots.length, words: stored.words.length, beats: stored.beats.length };
    },
  );
}

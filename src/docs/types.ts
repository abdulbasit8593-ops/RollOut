/**
 * The Documents tab: a script gets divided into HOOK and PARAGRAPH groups of
 * LINE blocks. Each line can grow B-ROLL marks (highlighted substrings that
 * become child blocks, ordered by where the word occurs), left/right EXTRA
 * WORDS (bridging words kept separate from the line itself), start/end
 * FRAMES picked from the canvas, and a duration + model choice. Every line
 * emits JSON; the document exports the whole tree.
 */

export type DocModel = "veo-3.1" | "omni";

/** Veo 3.1 offers 8/6/4; Omni adds 10. */
export const MODEL_DURATIONS: Record<DocModel, number[]> = {
  "veo-3.1": [8, 6, 4],
  omni: [10, 8, 6, 4],
};

/** A frame picked from the canvas gallery. */
export interface FrameRef {
  nodeId: string;
  /** poster/blob key so the thumb renders anywhere */
  key?: string;
  name: string;
}

/** A b-roll clip assigned from the Library. */
export interface ClipRef {
  itemId: string;
  name: string;
  posterKey?: string;
}

/** A highlighted substring of the line that becomes its own b-roll block. */
export interface BrollMark {
  id: string;
  start: number; // char offsets into the line text
  end: number;
  text: string;
  startFrame?: FrameRef;
  endFrame?: FrameRef;
  /** the finished b-roll picked from the Library panel */
  clip?: ClipRef;
}

export interface DocLine {
  id: string;
  /** the core line — extras are NOT part of this text */
  text: string;
  brolls: BrollMark[];
  leftExtras: string[];
  rightExtras: string[];
  startFrame?: FrameRef;
  endFrame?: FrameRef;
  durationSec: number;
  model: DocModel;
}

export interface DocGroup {
  id: string;
  kind: "hook" | "paragraph";
  lines: DocLine[];
}

/** A reusable master prompt belonging to this document/project. */
export interface MasterPrompt {
  id: string;
  name: string;
  text: string;
  /** whose line it is: prepends "He says:" or "She says:" */
  voice: "he" | "she";
}

export interface DocEntry {
  id: string;
  name: string;
  /** which project this document belongs to */
  projectId?: string;
  /** per-source-block routing chosen in the Text editor (parallel to source) */
  blockAssigns?: import("./docsCore").BlockAssign[];
  masterPrompts: MasterPrompt[];
  /** raw lines parsed from the uploaded file, in document order */
  source: string[];
  /** which source lines were already placed into blocks */
  usedSource: number[];
  groups: DocGroup[];
  /** the two-way word-count slider: >min → orange, >max → red */
  wordMin: number;
  wordMax: number;
  createdAt: number;
  updatedAt: number;
}

/** The left/right extra-word menus, managed in Settings. */
export interface ExtrasSettings {
  left: string[];
  right: string[];
}

export const DEFAULT_EXTRAS: ExtrasSettings = {
  left: ["And", "So", "Listen,", "Now,", "Because"],
  right: ["okay?", "right?", "you see.", "and then…"],
};

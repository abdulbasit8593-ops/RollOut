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
  /** optional metadata carried from an imported FlowPilot kit span */
  spanId?: string;
  kind?: string;
  status?: string;
  title?: string;
  thinking?: string;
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
  /** optional display label (e.g. an imported kit's section name) */
  label?: string;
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

export interface KitSpanPic {
  id?: string;
  label?: string;
  note?: string;
  kind?: string;
  relPath?: string;
  absPath?: string | null;
  thumbPath?: string | null;
  cleanAbsPath?: string | null;
  mediaId?: string;
  exists?: boolean;
}

export interface KitDocSpan {
  id: string;
  quote: string;
  start?: number;
  end?: number;
  kind: string;
  status: string;
  title: string;
  thinking: string;
  placed: boolean;
  section?: string;
  line?: string;
  scene?: string | number;
  refs: KitSpanPic[];
  frames: KitSpanPic[];
}

export interface KitDocRequest {
  id?: string;
  quote?: string;
  note?: string;
  status?: string;
  answer?: string;
  at?: string;
}

export interface KitDocumentData {
  schema: "rollout-kit/1";
  slug: string;
  title: string;
  brand?: string | null;
  category: string;
  categoryLabel: string;
  aspect: string;
  isPractice: boolean;
  kitDir: string;
  exportedAt?: string;
  flowProjects: string[];
  scriptFile?: string | null;
  scriptPath?: string | null;
  script: string;
  updated?: string | null;
  statusNote?: string;
  sourceNote?: string;
  instructions: string;
  spans: KitDocSpan[];
  requests: KitDocRequest[];
  problems: string[];
  analysis: {
    exists: boolean;
    title: string;
    takeaway: string;
    markdown: string;
    tiles: { label?: string; value?: string; note?: string }[];
    status?: string | null;
  };
  finalEdit: {
    timing: string;
    status: string;
    notCompletedHere: boolean;
    statusNote: string;
    externalCut?: string | null;
    externalCutExists?: boolean;
    duration: number;
    speed: number;
    cutFile?: string | null;
    cutAbsPath?: string | null;
    cutExists: boolean;
    counts: Record<string, number>;
    shots: {
      id: string;
      section: string;
      words: string;
      idea: string;
      t0: number;
      t1: number;
      seconds: number;
      state: string;
      track: string;
      change?: boolean;
      blank?: boolean;
      reuse?: string;
      videoAbsPath?: string;
      frameAbsPath?: string;
      thumbPath?: string;
    }[];
    notes: { id?: string; clip?: string; text?: string; status?: string; t?: number | null }[];
  };
  timeline: {
    title: string;
    sub: string;
    hasRevisions: boolean;
    notCompletedHere: boolean;
    statusNote: string;
    counts: Record<string, number>;
    versions: {
      id: string;
      label: string;
      role?: string | null;
      date?: string | null;
      duration?: number | null;
      video?: string | null;
      absPath?: string | null;
      exists: boolean;
    }[];
    revisions: {
      id: string;
      n?: string | number | null;
      round?: string | null;
      scope?: string | null;
      t?: number | null;
      label?: string | null;
      text: string;
      did?: string | null;
      status: string;
      by?: string;
      notes: { text: string; by: string }[];
    }[];
  };
  scenes: {
    hasVideos: boolean;
    error?: string | null;
    videos: {
      id: string;
      title: string;
      role: string;
      label: string;
      status: string;
      packageDir?: string | null;
      packageExists: boolean;
      sourceVideo?: string | null;
      sourceExists: boolean;
      duration?: number | null;
      sceneCount: number;
      scenes: {
        n?: number;
        start?: number;
        end?: number;
        duration?: number;
        kind?: string;
        text: string;
        description: string;
        posterAbsPath?: string;
      }[];
    }[];
    brollRefs: {
      id: string;
      family?: string | null;
      shows?: string | null;
      words?: string | null;
      absPath?: string | null;
      exists: boolean;
    }[];
  };
  externalSources: { kind: string; label: string; path: string; exists: boolean; note: string }[];
  stats: {
    totalMedia: number;
    resolvedMedia: number;
    missingMedia: number;
    sectionCount: number;
    itemCount: number;
    spanCount: number;
    revisionCount: number;
    sceneVideoCount: number;
    totalScenes: number;
    missingExternal: number;
  };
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
  /** rich document/brief data imported from a FlowPilot kit (shown in the Kit brief sub-tab) */
  kit?: KitDocumentData;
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

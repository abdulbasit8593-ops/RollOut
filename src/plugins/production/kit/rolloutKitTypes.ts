/**
 * Zod schemas for the lightweight production kit export format (`rollout-kit/1`
 * and `rollout-index/1`).
 * Pure protocol — no DOM, no Tauri, no plugin imports.
 */
import { z } from "zod";

const OptStr = z.string().nullable().optional();
const OptNum = z.number().finite().nullable().optional();

export const RollOutSpanPicSchema = z
  .object({
    id: OptStr,
    label: OptStr,
    note: OptStr,
    kind: OptStr,
    relPath: OptStr,
    absPath: OptStr,
    thumbPath: OptStr,
    cleanAbsPath: OptStr,
    mediaId: OptStr,
    exists: z.boolean().optional(),
  })
  .passthrough();

export const RollOutDocSpanSchema = z
  .object({
    id: z.string(),
    quote: z.string().default(""),
    start: OptNum,
    end: OptNum,
    kind: z.string().default("broll"),
    status: z.string().default("idea"),
    title: z.string().default(""),
    thinking: z.string().default(""),
    placed: z.boolean().default(false),
    section: OptStr,
    line: OptStr,
    item: OptStr,
    scene: z.union([z.string(), z.number()]).nullable().optional(),
    refs: z.array(RollOutSpanPicSchema).default([]),
    frames: z.array(RollOutSpanPicSchema).default([]),
  })
  .passthrough();

export const RollOutTakeSchema = z
  .object({
    mid: OptStr,
    n: z.number().int().min(1).default(1),
    kind: z.enum(["image", "video", "audio"]).default("image"),
    absPath: OptStr,
    thumbPath: OptStr,
    exists: z.boolean().default(false),
    picked: z.boolean().optional(),
    approved: z.boolean().optional(),
    isNew: z.boolean().optional(),
    saved: z.boolean().optional(),
    attempt: OptNum,
    check: OptStr,
  })
  .passthrough();

export const RollOutPartSchema = z
  .object({
    kind: z.string().default("image"),
    label: z.string().default(""),
    media: z.string().default("image"),
    state: z.string().default("missing"),
    statusText: z.string().default(""),
    prompt: z.string().default(""),
    refs: z.array(z.string()).default([]),
    note: OptStr,
    answer: OptStr,
    pnote: z
      .object({
        edited_prompt: OptStr,
        comment: OptStr,
        at: OptStr,
        status: OptStr,
      })
      .passthrough()
      .nullable()
      .optional(),
    shown: OptStr,
    takes: z.array(RollOutTakeSchema).default([]),
  })
  .passthrough();

export const RollOutItemSchema = z
  .object({
    id: z.string(),
    group: z.string().default(""),
    title: z.string().default(""),
    lead: z.string().default(""),
    words: z.string().default(""),
    idea: z.string().default(""),
    sub: z.string().default(""),
    seconds: OptNum,
    model: OptStr,
    status: z.string().default("none"),
    statusLabel: z.string().default(""),
    kindNote: OptStr,
    tags: z.array(z.string()).default([]),
    notes: z.array(z.object({ icon: z.string().default("info"), text: z.string().default("") }).passthrough()).default([]),
    parts: z.array(RollOutPartSchema).default([]),
  })
  .passthrough();

export const RollOutSectionSchema = z
  .object({
    id: z.string(),
    label: z.string().default(""),
    rowKind: z.string().default("broll"),
    sub: z.string().default(""),
    lineModel: OptStr,
    direction: OptStr,
    groups: z.array(z.object({ id: z.string().default(""), label: z.string().default(""), note: z.string().default("") }).passthrough()).default([]),
    items: z.array(RollOutItemSchema).default([]),
  })
  .passthrough();

export const RollOutRefSchema = z
  .object({
    id: z.string(),
    name: z.string().default(""),
    role: z.string().default("style"),
    relPath: OptStr,
    absPath: OptStr,
    exists: z.boolean().default(false),
    inFlow: z.boolean().optional(),
    source: OptStr,
  })
  .passthrough();

export const RollOutKitSchema = z
  .object({
    schema: z.literal("rollout-kit/1"),
    exportedAt: OptStr,
    slug: z.string().min(1),
    title: z.string().default(""),
    brand: OptStr,
    category: z.string().default(""),
    categoryLabel: z.string().default(""),
    aspect: z.string().default("9:16"),
    isPractice: z.boolean().default(false),
    kitDir: z.string().default(""),
    dataDir: OptStr,
    flowProjects: z.array(z.string()).default([]),
    direction: OptStr,
    kitError: OptStr,
    analysis: z
      .object({
        exists: z.boolean().default(false),
        title: z.string().default(""),
        takeaway: z.string().default(""),
        markdown: z.string().default(""),
        tiles: z.array(z.object({ label: OptStr, value: OptStr, note: OptStr }).passthrough()).default([]),
        status: OptStr,
      })
      .passthrough()
      .default({ exists: false, title: "", takeaway: "", markdown: "", tiles: [] }),
    document: z
      .object({
        hasDocument: z.boolean().default(false),
        scriptFile: OptStr,
        scriptPath: OptStr,
        script: z.string().default(""),
        updated: OptStr,
        statusNote: z.string().default(""),
        sourceNote: z.string().default(""),
        instructions: z.string().default(""),
        spans: z.array(RollOutDocSpanSchema).default([]),
        requests: z.array(z.record(z.string(), z.unknown())).default([]),
        problems: z.array(z.string()).default([]),
      })
      .passthrough()
      .default({ hasDocument: false, script: "", statusNote: "", sourceNote: "", instructions: "", spans: [], requests: [], problems: [] }),
    sections: z.array(RollOutSectionSchema).default([]),
    references: z.array(RollOutRefSchema).default([]),
    finalEdit: z
      .object({
        timing: z.string().default("plan"),
        status: z.string().default("not_completed_here"),
        notCompletedHere: z.boolean().default(true),
        statusNote: z.string().default(""),
        externalCut: OptStr,
        externalCutExists: z.boolean().optional(),
        duration: z.number().finite().default(0),
        speed: z.number().finite().default(1.04),
        voice: z.record(z.string(), z.unknown()).nullable().optional(),
        cutFile: OptStr,
        cutAbsPath: OptStr,
        cutExists: z.boolean().default(false),
        sections: z.array(z.record(z.string(), z.unknown())).default([]),
        lines: z.array(z.object({ n: OptNum, text: z.string().default(""), t0: OptNum, t1: OptNum }).passthrough()).default([]),
        shots: z
          .array(
            z
              .object({
                id: z.string(),
                section: z.string().default(""),
                words: z.string().default(""),
                idea: z.string().default(""),
                t0: z.number().finite().default(0),
                t1: z.number().finite().default(0),
                seconds: z.number().finite().default(0),
                state: z.string().default("planned"),
                track: z.string().default("main"),
                change: z.boolean().optional(),
                blank: z.boolean().optional(),
                reuse: OptStr,
                srcIn: OptNum,
                videoAbsPath: OptStr,
                frameAbsPath: OptStr,
                endAbsPath: OptStr,
                thumbPath: OptStr,
              })
              .passthrough(),
          )
          .default([]),
        notes: z.array(z.record(z.string(), z.unknown())).default([]),
        counts: z.record(z.string(), z.number()).default({}),
      })
      .passthrough(),
    timeline: z
      .object({
        title: z.string().default(""),
        sub: z.string().default(""),
        hasRevisions: z.boolean().default(false),
        notCompletedHere: z.boolean().default(true),
        statusNote: z.string().default(""),
        timesOn: OptStr,
        rounds: z.array(z.record(z.string(), z.unknown())).default([]),
        versions: z
          .array(
            z
              .object({
                id: z.string(),
                label: z.string().default(""),
                role: OptStr,
                date: OptStr,
                duration: OptNum,
                video: OptStr,
                absPath: OptStr,
                exists: z.boolean().default(false),
              })
              .passthrough(),
          )
          .default([]),
        revisions: z
          .array(
            z
              .object({
                id: z.string(),
                n: z.union([z.string(), z.number()]).nullable().optional(),
                round: OptStr,
                scope: OptStr,
                t: OptNum,
                label: OptStr,
                text: z.string().default(""),
                did: OptStr,
                status: z.string().default("todo"),
                by: OptStr,
                notes: z.array(z.object({ text: z.string().default(""), by: z.string().default("") }).passthrough()).default([]),
              })
              .passthrough(),
          )
          .default([]),
        counts: z.record(z.string(), z.number()).default({}),
      })
      .passthrough(),
    scenes: z
      .object({
        hasVideos: z.boolean().default(false),
        error: OptStr,
        videos: z
          .array(
            z
              .object({
                id: z.string(),
                title: z.string().default(""),
                role: z.string().default("reference"),
                label: z.string().default(""),
                status: z.string().default("missing"),
                packageDir: OptStr,
                packageExists: z.boolean().default(false),
                sourceVideo: OptStr,
                sourceExists: z.boolean().default(false),
                duration: OptNum,
                width: OptNum,
                height: OptNum,
                sceneCount: z.number().int().default(0),
                scenes: z
                  .array(
                    z
                      .object({
                        n: OptNum,
                        start: OptNum,
                        end: OptNum,
                        duration: OptNum,
                        kind: OptStr,
                        label: OptStr,
                        text: z.string().default(""),
                        description: z.string().default(""),
                        posterAbsPath: OptStr,
                      })
                      .passthrough(),
                  )
                  .default([]),
              })
              .passthrough(),
          )
          .default([]),
        brollRefs: z
          .array(
            z
              .object({
                id: z.string(),
                vid: OptStr,
                scene: z.union([z.string(), z.number()]).nullable().optional(),
                family: OptStr,
                shows: OptStr,
                words: OptStr,
                forOurLine: OptStr,
                absPath: OptStr,
                exists: z.boolean().default(false),
              })
              .passthrough(),
          )
          .default([]),
      })
      .passthrough(),
    externalSources: z
      .array(
        z
          .object({
            kind: z.string().default("folder"),
            label: z.string().default(""),
            path: z.string().default(""),
            exists: z.boolean().default(false),
            note: z.string().default(""),
          })
          .passthrough(),
      )
      .default([]),
    promptNotes: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
    stats: z
      .object({
        totalMedia: z.number().int().default(0),
        resolvedMedia: z.number().int().default(0),
        missingMedia: z.number().int().default(0),
        sectionCount: z.number().int().default(0),
        itemCount: z.number().int().default(0),
        spanCount: z.number().int().default(0),
        revisionCount: z.number().int().default(0),
        sceneVideoCount: z.number().int().default(0),
        totalScenes: z.number().int().default(0),
        missingExternal: z.number().int().default(0),
      })
      .passthrough(),
  })
  .passthrough();

export type RollOutKit = z.infer<typeof RollOutKitSchema>;

export const RollOutIndexEntrySchema = z
  .object({
    slug: z.string(),
    title: z.string(),
    brand: OptStr,
    category: z.string().default(""),
    categoryLabel: z.string().default(""),
    isPractice: z.boolean().default(false),
    manifestPath: z.string(),
    hasAnalysis: z.boolean().optional(),
    hasDocument: z.boolean().optional(),
    hasScript: z.boolean().optional(),
    spanCount: z.number().int().optional(),
    hasFinalEdit: z.boolean().optional(),
    finalEditNotHere: z.boolean().optional(),
    hasRevisions: z.boolean().optional(),
    revisionCount: z.number().int().optional(),
    hasScenes: z.boolean().optional(),
    sceneVideos: z.number().int().optional(),
    itemCount: z.number().int().optional(),
    resolvedMedia: z.number().int().optional(),
    missingMedia: z.number().int().optional(),
    updated: OptNum,
  })
  .passthrough();

export const RollOutIndexSchema = z
  .object({
    schema: z.literal("rollout-index/1"),
    exportedAt: OptStr,
    kitsDir: z.string(),
    count: z.number().int(),
    kits: z.array(RollOutIndexEntrySchema),
    errors: z.array(z.record(z.string(), z.unknown())).default([]),
  })
  .passthrough();

export type RollOutIndex = z.infer<typeof RollOutIndexSchema>;
export type RollOutIndexEntry = z.infer<typeof RollOutIndexEntrySchema>;

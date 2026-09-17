/**
 * Media handles: how every layer outside the Media Plane refers to bytes.
 * A handle is a small JSON value — never the bytes themselves.
 * Blob keys are OPAQUE strings and they nest (`poster:genvid:<nodeId>`), so
 * nothing here ever splits a key on ":".
 */
import { z } from "zod";

export const MediaHandleSchema = z.discriminatedUnion("src", [
  z
    .strictObject({
      src: z.literal("blob").describe("bytes live in the shared posters/blob store"),
      key: z
        .string()
        .min(1)
        .describe("opaque blob-store key, e.g. genvid:<nodeId>, libmedia:<itemId>, poster:genvid:<nodeId>"),
    })
    .describe("a blob-store handle"),
  z
    .strictObject({
      src: z.literal("file").describe("a file on disk; plays via the Tauri asset protocol"),
      path: z
        .string()
        .min(1)
        .describe("absolute OS path — canonicalize BEFORE building the handle (normalized separators, lower-cased drive letter) so one file has one id"),
    })
    .describe("a file handle"),
  z
    .strictObject({
      src: z.literal("ephemeral").describe("browser-mode session blob URL; dies on reload — never persist these handles"),
      url: z.string().min(1).describe("blob: URL"),
    })
    .describe("a session-only handle"),
]);
export type MediaHandle = z.infer<typeof MediaHandleSchema>;

export const MediaMetaSchema = z
  .strictObject({
    kind: z.enum(["video", "image", "audio"]).describe("media kind"),
    durationSec: z.number().nonnegative().optional().describe("video duration in seconds"),
    width: z.number().int().positive().optional().describe("pixel width"),
    height: z.number().int().positive().optional().describe("pixel height"),
    avgColor: z.string().optional().describe("average color, CSS rgb()/hex — used for LOD rectangles"),
    posterKey: z
      .string()
      .optional()
      .describe("blob-store key of the poster (may itself be nested, e.g. poster:genvid:<id>)"),
    contentHash: z.string().optional().describe("content fingerprint (br_… style) when known"),
    // 2026-09-16: the card's #tags and @categories ride along so the Studio's Media search finds them
    tags: z.array(z.string()).optional().describe("the card's #tags"),
    categories: z.array(z.string()).optional().describe("the card's @categories"),
  })
  .describe("facts about a piece of media, carried beside its handle");
export type MediaMeta = z.infer<typeof MediaMetaSchema>;

/** Stable map key: the variant tag plus the raw locator, untouched. */
export function handleId(h: MediaHandle): string {
  switch (h.src) {
    case "blob":
      return `blob:${h.key}`;
    case "file":
      return `file:${h.path}`;
    case "ephemeral":
      return `ephemeral:${h.url}`;
  }
}

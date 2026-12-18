/**
 * The Library plugin's commands (FP1-6) — the four bridges that lived in
 * core's `defs/bridges.ts` (same names: the plugin's namespace IS `library`)
 * plus `library.setItemEdit`, the trim + speed of one item (what the deleted
 * clip editor wrote on a debounce) and `library.setItemMeta` (the metadata
 * form's writes, I18). Every handler first awaits the lazily-
 * initialised store. Registered through ctx.commands (source "plugin" when
 * the plugin dispatches them itself).
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { ClipDescriptionSchema, EMPTY_FILTERS, LIBRARY_COLORS, type LibraryColor, type LibraryItem, type LibraryRoot, type Stars } from "../../kernel/protocol/libraryTypes";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { isMediaReady } from "../../kernel/media/pool";
import { requireNode, requireSelectedVideoGens } from "../../commands/defs/canvas";
import { assignFrameFromSpec } from "../../canvas/frameAssign";
import { SPEED_MAX, SPEED_MIN } from "../../media/editSchema";
import { useLibrary } from "./libraryStore";
import { absolutePath, applyFilters, visibleLibraryItems, visibleLibraryRoots } from "./libraryCore";
import { addItemToCanvas, placeScreenshotNode, specOfItem } from "./canvasIn";
import { sendToLibrary } from "./canvasBridge";
import { librarifyNode } from "./librarify";

const itemId = z.string().describe("library item id (br_…)");

export async function requireItem(id: string) {
  await useLibrary.getState().init();
  const item = useLibrary.getState().items[id];
  if (!item) throw new KernelError("NOT_FOUND", `No library item "${id}".`, "Library item ids start with br_; open the Library tab to see them.");
  return item;
}

const ItemViewSchema = z.object({
  id: z.string().describe("the item id (br_…) — what every other library.* command and docs.assignClip take"),
  name: z.string(),
  mediaKind: z.enum(["video", "image", "audio"]),
  durationSec: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  description: z.string(),
  categories: z.array(z.string()),
  tags: z.array(z.string()),
  stars: z.number(),
  color: z.string().nullable(),
  edit: z.object({ inSec: z.number(), outSec: z.number(), speed: z.number() }).nullable().describe("the stored trim + speed, or null = the whole clip"),
  missing: z.boolean().describe("true when no known location has the file"),
  path: z.string().nullable().describe("the first disk location (absolute), or null for a clip whose bytes live in the app's store"),
  rootIds: z.array(z.string()),
  origin: z.object({ prompt: z.string().optional(), projectId: z.string().optional(), projectName: z.string().optional(), model: z.string().optional(), createdAt: z.number().optional() }).nullable(),
  desc: ClipDescriptionSchema.optional().describe("the fixed-field description (what it shows, who, the product, quality, warnings, parts), when someone wrote one"),
  useCount: z.number().describe("how many plan slots used this clip (library.uses lists them)"),
  addedAt: z.number(),
  updatedAt: z.number(),
});
export type LibraryItemView = z.infer<typeof ItemViewSchema>;

/** the absolute paths an item is known at (a canvas root has none: its bytes are in the store) */
function pathsOf(item: LibraryItem, roots: LibraryRoot[]): string[] {
  const out: string[] = [];
  for (const loc of item.locations) {
    const root = roots.find((r) => r.id === loc.rootId);
    if (!root) continue;
    if (loc.absPath) out.push(loc.absPath);
    else if (root.kind !== "canvas") out.push(absolutePath(root, loc.relPath));
  }
  return out;
}

/** One item as an agent reads it: the facts and the words, never bytes (the handle stays inside the app — `library:<id>` names it to the Studio). */
export function itemView(item: LibraryItem, roots: LibraryRoot[]): LibraryItemView {
  return {
    id: item.id,
    name: item.name,
    mediaKind: item.mediaKind ?? "video",
    ...(item.durationSec !== undefined ? { durationSec: item.durationSec } : {}),
    ...(item.width !== undefined ? { width: item.width } : {}),
    ...(item.height !== undefined ? { height: item.height } : {}),
    description: item.description,
    categories: item.categories,
    tags: item.tags,
    stars: item.stars,
    color: item.color,
    edit: item.edit ?? null,
    missing: !!item.missing,
    path: pathsOf(item, roots)[0] ?? null,
    rootIds: [...new Set(item.locations.map((l) => l.rootId))],
    origin: item.origin ?? null,
    ...(item.desc ? { desc: item.desc } : {}),
    useCount: item.uses?.length ?? 0,
    addedAt: item.addedAt,
    updatedAt: item.updatedAt,
  };
}

const RootView = z.object({ id: z.string(), name: z.string(), kind: z.enum(["fs", "canvas"]), path: z.string(), projectId: z.string().optional() });

export function registerLibraryCommands(ctx: PluginContext): void {
  // the agent's door into the Library (the owner's MCP test, 2026-10-11: docs.assignClip and library.setItemMeta take an item id
  // nothing could discover; the only listing was the tab's grid)
  ctx.commands.register(
    {
      name: "list",
      title: "List Library items",
      description: "The Library's items with their facts and words (name, kind, length, size, description, #tags, @categories, stars, colour, trim, where the file is), filtered like the Library grid: query words must all match the name / description / tags / categories, `#tag` and `@category` inside the query filter exactly, plus kind, root, tags, categories and stars. Items whose file is missing are listed with `missing: true`. The Studio takes an item as `library:<id>` in studio.addClips / dropClips; docs.assignClip, library.setItemMeta and setItemEdit take the id.",
      params: z.object({
        query: z.string().optional().describe("search words; `#tag` / `@category` filter exactly (the Library grid's grammar)"),
        mediaKind: z.enum(["all", "video", "image", "audio"]).default("all").describe("only this kind"),
        rootId: z.string().optional().describe("only this root (library.list answers the roots)"),
        tags: z.array(z.string()).optional().describe("every tag must be on the item"),
        categories: z.array(z.string()).optional().describe("every category must be on the item"),
        minStars: z.number().int().min(0).max(5).default(0).describe("at least this many stars"),
        includeMissing: z.boolean().default(true).describe("list items whose file is offline too (marked missing)"),
        sort: z.enum(["added", "name", "stars", "duration"]).default("added").describe("order: newest added first, name, stars, length"),
        limit: z.number().int().min(1).max(500).default(100).describe("at most this many items"),
        offset: z.number().int().min(0).default(0).describe("skip this many (paging)"),
      }),
      result: z.object({ items: z.array(ItemViewSchema), total: z.number().describe("matching items before limit / offset"), returned: z.number().describe("items in this answer"), offset: z.number(), next: z.object({ offset: z.number(), limit: z.number() }).nullable().describe("pass these to get the rest; null = nothing left"), roots: z.array(RootView) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ query, mediaKind, rootId, tags, categories, minStars, includeMissing, sort, limit, offset }) => {
      await useLibrary.getState().init();
      const st = useLibrary.getState();
      const activeProject = ctx.project.current();
      const scopedRoots = activeProject !== null ? visibleLibraryRoots(st.roots, activeProject) : st.roots;
      const liveRootIds = new Set(scopedRoots.map((r) => r.id));
      const scopedItems =
        activeProject !== null
          ? visibleLibraryItems(st.items, st.roots, activeProject)
          : Object.values(st.items).filter((it) => it.locations.some((l) => liveRootIds.has(l.rootId)));
      const hits = applyFilters(scopedItems, {
        ...EMPTY_FILTERS,
        query: query ?? "",
        mediaKind,
        showOffline: includeMissing,
        rootId: rootId ?? null,
        tags: tags ?? [],
        categories: categories ?? [],
        minStars: minStars as Stars,
        sort,
      });
      const page = hits.slice(offset, offset + limit);
      const end = Math.min(offset, hits.length) + page.length;
      return {
        items: page.map((it) => itemView(it, scopedRoots)),
        total: hits.length,
        returned: page.length,
        offset,
        next: end < hits.length ? { offset: end, limit } : null,
        roots: scopedRoots.map((r) => ({ id: r.id, name: r.name, kind: r.kind ?? "fs", path: r.path, ...(r.projectId ? { projectId: r.projectId } : {}) })),
      };
    },
  );

  ctx.commands.register(
    {
      name: "get",
      title: "Read a Library item",
      description: "One Library item's facts and words, with every disk location it is known at (library.list finds ids).",
      params: z.object({ itemId }),
      result: ItemViewSchema.extend({ paths: z.array(z.string()).describe("every absolute disk location (empty for a clip stored inside the app)") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ itemId }) => {
      const item = await requireItem(itemId);
      const roots = useLibrary.getState().roots;
      return { ...itemView(item, roots), paths: pathsOf(item, roots) };
    },
  );

  ctx.commands.register(
    {
      name: "addItemToCanvas",
      risk: "change",
      title: "Add Library item to canvas",
      description: "Drop a Library clip or image onto the open canvas at the screen centre as a ready asset card that remembers its Library twin.",
      params: z.object({ itemId }),
      result: z.object({ nodeId: z.string().describe("the new node id") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    async ({ itemId }) => ({ nodeId: addItemToCanvas(await requireItem(itemId)) }),
  );

  ctx.commands.register(
    {
      name: "assignItemFrame",
      risk: "change",
      title: "Use Library image as frame / ingredient",
      description: "Use a Library image as the first/last frame — or an ingredient — of every SELECTED video generator. Select the generators first.",
      params: z.object({ itemId, slot: z.enum(["first", "last", "ingredient"]).describe("frame slot, or ingredient") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    async ({ itemId, slot }) => {
      const item = await requireItem(itemId);
      if ((item.mediaKind ?? "video") !== "image") throw new KernelError("UNSUPPORTED_ITEM", `Library item "${itemId}" is a video; frames and ingredients must be images.`, "Pick an image item.");
      requireSelectedVideoGens();
      assignFrameFromSpec(specOfItem(item), slot);
    },
  );

  ctx.commands.register(
    {
      name: "screenshotToCanvas",
      risk: "change",
      title: "Place screenshot beside its video",
      description: "After a screenshot was taken from a clip and ingested into the Library, place it as an image card in the row to the right of that clip on the open canvas. nodeId is null when the clip is not on this canvas.",
      params: z.object({
        itemId: z.string().describe("library id of the ingested screenshot"),
        sourceItemId: z.string().describe("library id of the clip it was taken from"),
        name: z.string().describe("card name"),
        width: z.number().positive().describe("screenshot pixel width"),
        height: z.number().positive().describe("screenshot pixel height"),
      }),
      result: z.object({ nodeId: z.string().nullable().describe("the new node id, or null when the source clip is not on the open canvas") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: false,
    },
    async (p) => {
      await requireItem(p.itemId);
      return { nodeId: placeScreenshotNode(p) };
    },
  );

  ctx.commands.register(
    {
      name: "sendNodeToLibrary",
      risk: "change",
      title: "Send to Library",
      description: "File a ready media card — a generated clip or image, an uploaded video or image, an audio card — into the Library under a Canvas · <name> root (one identity per bytes, whichever door); the card's #tags and @categories file with it. Returns the Library item id (the same id when the bytes were filed before) — library.setItemMeta / setItemEdit / docs.assignClip take it. The Inspector's Details tab offers it for anything not in the Library yet.",
      params: z.object({ nodeId: z.string().describe("a ready genVideo / genImage card or a ready asset node id") }),
      result: z.object({ itemId: z.string().describe("the Library item (br_…) the card is filed as") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId }) => {
      const n = requireNode(nodeId);
      // the media kind comes from the MANIFEST (a non-system out port), never a type literal (pack §4)
      const kind = mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> });
      if (kind === null) throw new KernelError("UNSUPPORTED_NODE", `Node "${nodeId}" is not a media card.`, "Only ready media cards (video, image or audio) can be sent to the Library.");
      if (kind === "image" || kind === "audio") {
        if (!isMediaReady(n)) throw new KernelError("NOT_READY", `Image "${nodeId}" is not ready yet.`, "Wait for the card to finish, then retry.");
        const itemId = await librarifyNode(n);
        if (!itemId) throw new KernelError("NOT_READY", `Image "${nodeId}" has no bytes to file.`, "Its stored bytes are missing — regenerate or re-import it.");
        return { itemId };
      }
      // 2026-09-17: any ready VIDEO card with bytes — a generated clip, an upload, the Word-timeline card that mirrors its video (isReadyVideo names only two node types)
      if (!isMediaReady(n)) throw new KernelError("NOT_READY", `Video "${nodeId}" is not ready yet.`, "Wait for the card to finish, then retry.");
      const itemId = await sendToLibrary(nodeId);
      if (!itemId) throw new KernelError("NOT_READY", `Video "${nodeId}" could not be filed.`, "Its bytes are missing or unreadable — the Terminal's library lines say which; regenerate or re-import it.");
      return { itemId };
    },
  );

  ctx.commands.register(
    {
      name: "setItemEdit",
      risk: "change",
      title: "Set a Library clip's trim and speed",
      description: "Set the playable window (In/Out, seconds of the original clip) and the speed of ONE Library video — non-destructive metadata the preview and Export B-Rolls honour. The whole clip at 1× clears the edit. Not undoable — the Library keeps no history.",
      params: z.object({
        itemId,
        inSec: z.number().min(0).describe("In point, seconds"),
        outSec: z.number().min(0).describe("Out point, seconds (clamped to the clip's length when known)"),
        speed: z.number().min(SPEED_MIN).max(SPEED_MAX).default(1).describe(`${SPEED_MIN}× … ${SPEED_MAX}×`),
      }),
      result: z.object({ edit: z.object({ inSec: z.number(), outSec: z.number(), speed: z.number() }).nullable().describe("the stored edit, or null = the whole clip as-is") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ itemId, inSec, outSec, speed }) => {
      const item = await requireItem(itemId);
      if ((item.mediaKind ?? "video") !== "video") throw new KernelError("UNSUPPORTED_ITEM", `Library item "${itemId}" is an image — it has no trim or speed.`, "Pick a video item.");
      const duration = item.durationSec ?? 0;
      const out = duration > 0 ? Math.min(outSec, duration) : outSec;
      if (!(out > inSec)) throw new KernelError("BAD_PARAMS", "The Out point must come after the In point.", `inSec ${inSec} · outSec ${out}`);
      const whole = inSec <= 0.01 && duration > 0 && out >= duration - 0.01 && speed === 1;
      const edit = whole ? undefined : { inSec, outSec: out, speed };
      useLibrary.getState().updateItem(item.id, { edit });
      return { edit: edit ?? null };
    },
  );

  // I18 (review round): the metadata form's writes are a command too, so an agent can name, tag and rate items
  ctx.commands.register(
    {
      name: "setItemMeta",
      risk: "change",
      title: "Set a Library item's metadata",
      description: "Change the name, description, categories, tags, stars or colour label of ONE Library item — only the fields given change. Not undoable — the Library keeps no history.",
      params: z.object({
        itemId,
        patch: z
          .object({
            name: z.string().trim().min(1).describe("display name"),
            description: z.string().describe("free text: what is in it, how it is shot"),
            categories: z.array(z.string().trim().min(1)).describe("@category facets"),
            tags: z.array(z.string().trim().min(1)).describe("#tag facets"),
            stars: z.number().int().min(0).max(5).describe("0–5"),
            color: z.enum(LIBRARY_COLORS as [LibraryColor, ...LibraryColor[]]).nullable().describe("colour label, or null = none"),
          })
          .partial()
          .strict()
          .describe("the fields to change"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ itemId, patch }) => {
      const item = await requireItem(itemId);
      if (Object.keys(patch).length === 0) return;
      const dedupe = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
      const clean: Partial<LibraryItem> = { ...patch, stars: patch.stars as Stars | undefined };
      if (patch.categories) clean.categories = dedupe(patch.categories);
      if (patch.tags) clean.tags = dedupe(patch.tags);
      if (patch.stars === undefined) delete clean.stars;
      useLibrary.getState().updateItem(item.id, clean);
    },
  );
}

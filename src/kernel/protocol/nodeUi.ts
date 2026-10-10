/**
 * The node UI contract: the `ui` section of a node-type manifest (the node
 * standard, S1). ONE merged schema for everything a card declares about how
 * it is drawn, so the canvas shell, the geometry, the status pill and the
 * media layer all read the same JSON:
 *
 * - `size`    — how big the React Flow box is (fixed | media | buckets | width | auto | switch);
 *               the pure maths is `src/kernel/registry/nodeGeometry.ts` (`sizeFor`)
 * - `header`  — bar | overlay | none, an icon NAME, static chips and a chips function id
 * - `status`  — which status pill the shell draws (problems | always | none), the orphan
 *               rule, the running verb, the media plate
 * - `media`   — where the card's picture comes from, the hover video, the waveform
 * - `ports`   — presentation of MANIFEST ports only (caption, click command, ghost rule,
 *               filled slot); it never adds a port
 * - `badges`, `tags`, `liveOn`, `still`, and the older `component` / `minimapColor` / `dock`
 *
 * No status word is mapped here: node data carries none (SCHEMA_VERSION 13
 * moved the old words into `lastRun` / the media facts, in migrations.ts).
 *
 * Everything new is OPTIONAL in zod, so an installed apiVersion-1 plugin whose
 * manifest names only `component` keeps loading. Pure data (JSON only): the
 * one piece of "logic" a manifest may hold is a `DataCond` — a test on
 * node.data. Anything that needs code (a chips function) is registered in
 * code by id beside the manifest, like a connection predicate.
 */
import { z } from "zod";
import { COMMAND_NAME_RE } from "./commands";

const KEBAB = /^[a-z][a-z0-9-]*$/;
/** a namespaced code-registry id, the same shape as a node type id: `gen.modelChip`, `py.audioChips` */
const CODE_ID = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)?$/;
/** a Phosphor icon name the host resolves through its per-icon import table */
const ICON_NAME = /^[A-Z][A-Za-z0-9]*$/;

/* --------------------------------- DataCond -------------------------------- */

export const DataCondSchema = z
  .strictObject({
    field: z.string().min(1).describe("the node.data field tested, e.g. mode"),
    equals: z.union([z.string(), z.number(), z.boolean()]).optional().describe("holds when data[field] === equals"),
    oneOf: z.array(z.union([z.string(), z.number()])).min(1).optional().describe("holds when data[field] is one of these values"),
    truthy: z.boolean().optional().describe("true = holds when data[field] is truthy; false = holds when it is falsy"),
  })
  .superRefine((c, ctx) => {
    const tests = [c.equals !== undefined, c.oneOf !== undefined, c.truthy !== undefined].filter(Boolean).length;
    if (tests !== 1) ctx.addIssue({ code: "custom", message: "a condition needs exactly ONE test: equals, oneOf or truthy" });
  })
  .describe("the only logic a JSON manifest may hold: a test on node.data");
export type DataCond = z.infer<typeof DataCondSchema>;

/** Does `data` satisfy the condition? Pure; an absent condition always holds. */
export function matchesCond(cond: DataCond | undefined, data: Readonly<Record<string, unknown>>): boolean {
  if (!cond) return true;
  const v = data[cond.field];
  if (cond.equals !== undefined) return v === cond.equals;
  if (cond.oneOf !== undefined) return (typeof v === "string" || typeof v === "number") && cond.oneOf.includes(v);
  if (cond.truthy !== undefined) return Boolean(v) === cond.truthy;
  return true;
}

/* ----------------------------------- size ---------------------------------- */

const px = (what: string) => z.number().int().positive().describe(what);

export const BoxSchema = z
  .strictObject({ w: px("width, canvas px"), h: px("height, canvas px") })
  .describe("a box in canvas px");

export const RatioSourceSchema = z
  .strictObject({
    fromData: z
      .tuple([z.string().min(1), z.string().min(1)])
      .optional()
      .describe('the media pixel-size fields, e.g. ["width","height"] — used when both hold positive numbers'),
    aspectField: z.string().min(1).optional().describe('an "A:B" string field, e.g. aspect ("9:16") — used when fromData misses'),
    fallback: z.number().positive().describe("the width / height ratio when nothing resolves (a processing asset, a queued result)"),
    clamp: z
      .tuple([z.number().positive(), z.number().positive()])
      .optional()
      .describe("[min, max] width / height, default [0.4, 2.5]: panoramas and slivers are clamped"),
  })
  .superRefine((r, ctx) => {
    if (r.clamp && r.clamp[0] > r.clamp[1]) ctx.addIssue({ code: "custom", path: ["clamp"], message: "clamp is [min, max] — min must not exceed max" });
  })
  .describe("where a media card's width / height ratio comes from");
export type RatioSource = z.infer<typeof RatioSourceSchema>;

const ChromeSchema = z
  .strictObject({
    top: z.number().int().nonnegative().optional().describe("px ADDED above the picture (outside the body)"),
    bottom: z.number().int().nonnegative().optional().describe("px ADDED below the picture, e.g. a word strip"),
  })
  .describe("fixed rows added to a picture-sized card; the body is the picture between them");

const FixedSizeSchema = z
  .strictObject({
    mode: z.literal("fixed").describe("the whole box is w x h"),
    w: px("box width, canvas px"),
    h: px("box height, canvas px (a bar header is INSIDE it)"),
  })
  .describe("a fixed box");

const MediaSizeSchema = z
  .strictObject({
    mode: z.literal("media").describe("equal visual weight: the picture's w*h is about `area` at the media's ratio"),
    area: z.number().positive().describe("the picture's area in canvas px^2, e.g. 56000"),
    maxLong: z.number().positive().describe("the picture's long edge never exceeds this"),
    minShort: z.number().positive().describe("the picture's short edge never falls below this"),
    ratio: RatioSourceSchema,
    pending: BoxSchema.optional().describe("the picture box while the ratio does not resolve from data (a processing card); absent = the fallback ratio"),
    chrome: ChromeSchema.optional(),
  })
  .superRefine((s, ctx) => {
    if (s.minShort > s.maxLong) ctx.addIssue({ code: "custom", path: ["minShort"], message: "minShort must not exceed maxLong" });
  })
  .describe("the picture sized by the equal-area rule; chrome rows and a bar header are ADDED");

const BucketsSizeSchema = z
  .strictObject({
    mode: z.literal("buckets").describe("the picture takes the box of the bucket its ratio falls in (today's landscape / portrait sizes)"),
    ratio: RatioSourceSchema,
    buckets: z
      .array(
        z
          .strictObject({
            minRatio: z.number().nonnegative().describe("this bucket holds ratios >= minRatio (up to the next bucket's minRatio)"),
            w: px("picture width, canvas px"),
            h: px("picture height, canvas px"),
          })
          .describe("one bucket"),
      )
      .min(1)
      .describe("the buckets; the one with the largest minRatio <= the ratio wins (below every bucket: the lowest)"),
    pending: BoxSchema.optional().describe("the picture box while the ratio does not resolve from data (a processing card); absent = the fallback ratio"),
    chrome: ChromeSchema.optional(),
  })
  .describe("the picture sized from a table of boxes by ratio; chrome rows and a bar header are ADDED");

const WidthSizeSchema = z
  .strictObject({
    mode: z.literal("width").describe("a fixed width; the box height follows the media's ratio (today's word-timeline card)"),
    w: px("box width, canvas px"),
    ratio: RatioSourceSchema.describe("the media's ratio: box height = w / ratio (clamped) + chrome rows"),
    chrome: ChromeSchema.optional(),
  })
  .describe("a fixed-width card whose height follows the media's ratio; a bar header is INSIDE the ratio height (taken from the picture), chrome rows are ADDED");

const AutoSizeSchema = z
  .strictObject({
    mode: z.literal("auto").describe("the height follows the content (and the width too when minW / maxW are given), measured ONLY by the shell while the card is live"),
    w: px("box width, canvas px (the starting width when minW / maxW make it follow the content)"),
    minH: px("the smallest box height"),
    maxH: px("the largest box height"),
    minW: px("the smallest box width — with maxW, the width follows the content").optional(),
    maxW: px("the largest box width").optional(),
  })
  .superRefine((s, ctx) => {
    if (s.minH > s.maxH) ctx.addIssue({ code: "custom", path: ["minH"], message: "minH must not exceed maxH" });
    if ((s.minW === undefined) !== (s.maxW === undefined)) ctx.addIssue({ code: "custom", path: ["minW"], message: "minW and maxW come together" });
    if (s.minW !== undefined && s.maxW !== undefined && s.minW > s.maxW) ctx.addIssue({ code: "custom", path: ["minW"], message: "minW must not exceed maxW" });
  })
  .describe("a content-sized box (a text label)");

export const SimpleSizeSchema = z
  .discriminatedUnion("mode", [FixedSizeSchema, MediaSizeSchema, BucketsSizeSchema, WidthSizeSchema, AutoSizeSchema], {
    error: 'size.mode must be "fixed", "media", "buckets", "width", "auto" or "switch"',
  })
  .describe("one size rule");
export type SimpleSize = z.infer<typeof SimpleSizeSchema>;

const SwitchSizeSchema = z
  .strictObject({
    mode: z.literal("switch").describe("pick a size rule by a node.data field"),
    field: z.string().min(1).describe("the node.data field whose string value picks the case, e.g. kind"),
    cases: z.record(z.string(), SimpleSizeSchema).describe("value -> size rule"),
    default: SimpleSizeSchema.describe("the rule when the field matches no case"),
  })
  .describe("a size rule chosen by a data field (an asset: video / image / audio)");

export const SizePolicySchema = z
  .discriminatedUnion("mode", [FixedSizeSchema, MediaSizeSchema, BucketsSizeSchema, WidthSizeSchema, AutoSizeSchema, SwitchSizeSchema], {
    error: 'size.mode must be "fixed", "media", "buckets", "width", "auto" or "switch"',
  })
  .describe("how big the card's React Flow box is — the box IS the visual card");
export type SizePolicy = z.infer<typeof SizePolicySchema>;

/* ---------------------------------- header --------------------------------- */

export const CHIP_TONES = ["default", "muted", "accent", "note", "danger", "model"] as const;
export type ChipTone = (typeof CHIP_TONES)[number];

export const ChipSpecSchema = z
  .strictObject({
    id: z.string().regex(KEBAB, "chip id: kebab-case, e.g. duration").describe("chip id, unique on the card"),
    fromData: z.string().min(1).optional().describe("a node.data field shown with `format`; absent = the static `label`"),
    format: z.enum(["text", "duration", "count", "speed", "upper"]).optional().describe("how fromData is written (default text)"),
    label: z.string().optional().describe("the static text; with fromData, the text shown while the field is empty"),
    when: DataCondSchema.optional().describe("the chip shows only while this holds"),
    tone: z.enum(CHIP_TONES).optional().describe("the chip's colour role (tokens, never a colour)"),
    title: z.string().optional().describe("tooltip"),
  })
  .superRefine((c, ctx) => {
    if (c.fromData === undefined && c.label === undefined) ctx.addIssue({ code: "custom", message: "a chip needs fromData or a label" });
  })
  .describe("a small declarative chip: static text or a formatted data field");
export type ChipSpec = z.infer<typeof ChipSpecSchema>;

/** What a chips FUNCTION returns (registered in code by id — `registerChipsFn`). */
export interface Chip {
  id: string;
  label: string;
  tone?: ChipTone;
  title?: string;
  /** a one-letter tile drawn before the label (the model chip's provider letter) */
  tile?: string;
}

export const HeaderUiSchema = z
  .strictObject({
    variant: z.enum(["bar", "overlay", "none"]).describe("bar = a 28 px row above the body; overlay = title + chips over the picture's bottom gradient; none = no header"),
    icon: z.string().regex(ICON_NAME, "an icon NAME in PascalCase, e.g. Clapperboard").optional().describe("a Phosphor icon NAME the host resolves through its per-icon import table"),
    title: z.enum(["displayName", "typeName", "none"]).optional().describe("displayName(node) (default), the type's name, or none (a generator: its icon and its chips only)"),
    iconSize: z.enum(["small", "large"]).optional().describe("small (default, 13 px) or large (22 px, filled — a generator's kind icon)"),
    chips: z.array(ChipSpecSchema).optional().describe("static / data chips, in order"),
    chipsFn: z
      .string()
      .regex(CODE_ID, "a namespaced id, e.g. gen.modelChip")
      .optional()
      .describe("id of a pure chips function registered in code beside the manifest (registerChipsFn); registerNodeType refuses an unregistered id"),
    tone: z.enum(["default", "note"]).optional().describe("the header's colour role"),
  })
  .describe("the card's one header");
export type HeaderUi = z.infer<typeof HeaderUiSchema>;

/* ---------------------------------- status --------------------------------- */

export const StatusUiSchema = z
  .strictObject({
    pill: z
      .enum(["problems", "always", "none"])
      .describe("problems = only live / failed / cancelled / interrupted / unknown (media cards); always = also idle and done (tool cards); none = no pill"),
    orphan: z.literal("interrupted").optional().describe("a card born FOR a run: no media + no run + no lastRun reads as interrupted"),
    verb: z.string().min(1).optional().describe("the running word for executor runs, e.g. Transcribing (absent = Running)"),
    plate: z.boolean().optional().describe("a media card whose media is not ready covers its body with the status plate"),
  })
  .describe("which status the shell draws for this card (the status comes from the run registry, never from a manifest map)");
export type StatusUi = z.infer<typeof StatusUiSchema>;

/* ---------------------------------- media ---------------------------------- */

export const MediaUiSchema = z
  .strictObject({
    picture: z
      .enum(["poster", "self", "deck", "none"])
      .describe("where the card's still comes from: data.posterKey, the image bytes themselves, several clip posters (a sequence), none"),
    hover: z.enum(["video", "none"]).describe("an inline video on hover intent (live tier only)"),
    wave: z.boolean().optional().describe("draw the persisted waveform (sound cards)"),
    fit: z.enum(["cover", "contain"]).optional().describe("how the picture fills the body (default cover)"),
    grade: z.boolean().optional().describe("data.adjust draws a graded picture (I16: in-memory only)"),
    sourceFallback: z
      .boolean()
      .optional()
      .describe("a card that mirrors another card's media (an Audio card) falls back to the bytes of the card data.sourceNodeId names while it carries none of its own"),
    kindMark: z.boolean().optional().describe("the shell draws the card's kind (image / video / audio) as an icon in the picture's top-left corner — the one mark a media card wears"),
  })
  .describe("what media the card shows — drawn only by the card media layer");
export type MediaUi = z.infer<typeof MediaUiSchema>;

/* ---------------------------------- ports ---------------------------------- */

export const PortUiSchema = z
  .strictObject({
    caption: z.string().optional().describe('text drawn next to the port by the live tier, e.g. "Refs", "1", "2"'),
    icon: z.string().regex(ICON_NAME, "an icon NAME in PascalCase").optional().describe("an icon drawn outside the card next to the port by the live tier (a frame slot's start / end mark) — instead of a caption"),
    click: z
      .strictObject({
        command: z.string().regex(COMMAND_NAME_RE, "namespace.verbObject").describe("the command a click on the port dispatches (I18)"),
        nodeParam: z.string().min(1).describe("the param that receives the node id, e.g. genId"),
        params: z.record(z.string(), z.unknown()).optional().describe("further params, e.g. { slot: \"first\" }"),
      })
      .optional()
      .describe("a click on the port dispatches a command"),
    activeWhen: DataCondSchema.optional().describe("false = a ghost: it keeps its slot and anchor (edges keep drawing) but is invisible and not connectable"),
    showFilled: z.boolean().optional().describe("a capacity-1 slot shows filled while an edge holds it"),
  })
  .describe("how one MANIFEST port is presented");
export type PortUi = z.infer<typeof PortUiSchema>;

/* ------------------------------ minimap + dock ----------------------------- */

export const MinimapColorSchema = z
  .union(
    [
      z.string().describe("static CSS color"),
      z
        .strictObject({
          fromData: z.literal("avgColor").describe("read node data.avgColor"),
          fallback: z.string().describe("CSS color when avgColor is unset"),
        })
        .describe("data-driven color"),
    ],
    { error: 'a CSS color string, or { fromData: "avgColor", fallback }' },
  )
  .describe("static CSS color, or read node data.avgColor with a fallback");

export const DockUiSchema = z
  .strictObject({
    icon: z.string().describe("a lucide icon name the host resolves, e.g. Image"),
    label: z.string().describe("the button's label, e.g. Image Gen"),
    group: z.string().regex(KEBAB, "kebab-case group id").describe("buttons of one group sit together between dividers, e.g. tools / generate / import"),
    order: z.number().optional().describe("sort order inside the dock (default 100)"),
    command: z.string().regex(COMMAND_NAME_RE, "namespace.verbObject").describe("the command a click dispatches, e.g. canvas.addGenerator"),
    params: z.record(z.string(), z.unknown()).optional().describe("the command's params (a drag adds `pos`)"),
    draggable: z.boolean().optional().describe("true = the button can be dragged onto the canvas; the command must accept `pos`"),
  })
  .describe("FP1-5: a button in the bottom dock — the dock renders ONLY these declarations (users hide / reorder them in Settings → Dock items)");
export type DockUi = z.infer<typeof DockUiSchema>;

/* ---------------------------------- the ui --------------------------------- */

export const BADGE_IDS = ["note", "stack", "like", "pick", "fullscreen"] as const;
export type BadgeId = (typeof BADGE_IDS)[number];
export const LIVE_TRIGGERS = ["select", "hover", "edit"] as const;
export type LiveTrigger = (typeof LIVE_TRIGGERS)[number];

/**
 * The annotation in-port an installed plugin's card may still declare (a note anchor at the top centre). No bundled
 * type declares one: the text label is free (nothing attaches to it), so the kernel keeps the constant for plugins
 * written against it, nothing more.
 */
export const NOTE_IN = { id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" } as const;

export const NodeUiSchema = z
  .strictObject({
    component: z.string().describe("name of the React component that renders it — the LIVE body on the node shell (resolved by the host, not the kernel)"),
    still: z.string().optional().describe("name of the pure STILL body component; absent = the shell's generic still (the media picture, or the header only)"),
    size: SizePolicySchema.optional(),
    header: HeaderUiSchema.optional(),
    status: StatusUiSchema.optional(),
    media: MediaUiSchema.optional(),
    ports: z.record(z.string(), PortUiSchema).optional().describe("presentation of MANIFEST ports, keyed by port id — never adds a port (registerNodeType refuses a key that names none)"),
    badges: z.array(z.enum(BADGE_IDS)).optional().describe("the corner badges the shell draws: note, stack, like, pick, fullscreen"),
    tags: z.array(ChipSpecSchema).optional().describe("tags in the top-left corner of a media picture (generated / uploaded / session / dup)"),
    liveOn: z.array(z.enum(LIVE_TRIGGERS)).optional().describe("what makes the card live: select, hover (with intent), edit — default all three"),
    frame: z.enum(["card", "none"]).optional().describe("card (default) = the box's hairline and background; none = a frameless card (a text label: only the selection ring)"),
    minimapColor: MinimapColorSchema.optional(),
    dock: DockUiSchema.optional(),
  })
  .describe("how the host renders it (the node UI contract: size, header, status, media, ports, badges, tags; all optional for apiVersion-1 plugins)");
export type NodeUi = z.infer<typeof NodeUiSchema>;

/**
 * The note anchor every non-note card declares — ONE export instead of a copy
 * per manifest file. A text note always docks here (connectionVerdict), and
 * the geometry puts an annotation in-port at the top centre.
 */

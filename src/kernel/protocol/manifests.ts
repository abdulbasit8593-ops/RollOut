/**
 * Manifests — what a plugin (core or installed) declares. Pure data, zod-
 * validated with strict objects (a typo'd key is an error, not silently
 * dropped); every field is described because agents and the Docs Hub read
 * these strings. Validation errors name the field AND the fix.
 *
 * Trust is NOT a manifest field: it is provenance the host decides (bundled
 * vs installed under <appData>/plugins) — see PluginRecord.
 */
import { z } from "zod";
import { KernelError } from "./errors";
import { COMMAND_NAME_RE } from "./commands";

const KEBAB = /^[a-z][a-z0-9-]*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;
/** Node type ids: camelCase, optionally under ONE dotted namespace (FP1-1:
 *  provider plugins own their types — `flow.imageGen`). The namespace segment
 *  is the plugin's manifest `namespace`; core types stay bare (`asset`). */
const NODE_TYPE_ID = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)?$/;
/** Handle ids: camelCase or kebab — the text note's real handle is `note-out` (Phase 6, H3). */
const PORT_ID = /^[a-z][a-zA-Z0-9-]*$/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

export const DataTypeManifestSchema = z
  .strictObject({
    id: z.string().regex(CAMEL, "camelCase id, e.g. image").describe("data type id, camelCase"),
    name: z.string().describe("human name"),
    color: z.string().optional().describe("CSS color for docs/minimap (handles keep their own CSS)"),
    accepts: z.array(z.string()).optional().describe("for a union type: the concrete type ids it stands for (media = image | video)"),
    description: z.string().optional().describe("what flows through ports of this type"),
  })
  .describe("a data type a port can carry");
export type DataTypeManifest = z.infer<typeof DataTypeManifestSchema>;

export const PortSpecSchema = z
  .strictObject({
    id: z.string().regex(PORT_ID, "handle id: camelCase or kebab, e.g. ref, frameFirst, note-out").describe("handle id, e.g. ref, frameFirst, out, note, note-out"),
    dataType: z.string().describe("a data type id"),
    direction: z.enum(["in", "out"]).describe("target (in) or source (out) handle"),
    capacity: z.literal([1, "many"], { error: 'capacity must be 1 or "many"' }).describe('how many edges may attach: 1 or "many"'),
    label: z.string().describe("label shown on the wire / in docs"),
    system: z
      .boolean()
      .optional()
      .describe(
        "true = kernel-owned port: users/agents cannot connect to it (isValidConnection rejects drags), only the kernel/executor creates edges on it (kind result, not deletable), capacity is still enforced, and it is omitted from agent-facing inputs",
      ),
    predicate: z
      .string()
      .optional()
      .describe("id of a connection predicate registered in CODE beside the manifest (e.g. videoRefsAllowed) — a JSON manifest cannot hold a function; the registry calls it with the two nodes and the source's resolved data type"),
    resolveType: z
      .strictObject({ fromData: z.string().describe("the node-data field that names the concrete data type, e.g. kind") })
      .optional()
      .describe("the port's effective data type is read from node data at connection time — an asset's out port is image OR video by data.kind"),
    slot: z
      .string()
      .optional()
      .describe("the FlowEdgeData.slot value every edge into this port carries (frameFirst → first, frameLast → last); the app reads slots, the registry resolves them back to the port"),
  })
  .describe("one handle on a node type");
export type PortSpec = z.infer<typeof PortSpecSchema>;

export const NodeTypeManifestSchema = z
  .strictObject({
    id: z.string().regex(NODE_TYPE_ID, "camelCase node type id, optionally namespaced, e.g. asset or flow.imageGen").describe("node type id used in CanvasDoc.nodes[].type; a provider plugin's types carry its namespace (flow.imageGen)"),
    name: z.string().describe("human name"),
    category: z.string().describe("palette group, e.g. generators, media, notes"),
    ports: z.array(PortSpecSchema).describe("all handles"),
    defaultInPort: z.string().optional().describe("the input port a handle-less connection lands on (the video generator's ref); absent = a handle is required"),
    defaults: z.record(z.string(), z.unknown()).describe("initial node data — plain JSON only; never status or ids"),
    dataSchema: z.record(z.string(), z.unknown()).optional().describe("JSON Schema of node data (Phase 6/10)"),
    models: z
      .array(
        z.strictObject({
          id: z.string().describe("model id — the value data.model / data.videoModel takes"),
          label: z.string().describe("human label"),
          tier: z.string().describe("price grouping, e.g. cheap|standard|premium"),
          capabilities: z.record(z.string(), z.unknown()).describe("what the model can do (aspects, durations, frames, refs, maxBatch) — ports and controls derive from this"),
        }),
      )
      .optional()
      .describe("a GENERATOR type's selectable models, from its provider's catalog (FP1-1: nodes.describe teaches agents what data.model/videoModel may legally be — app ids only, never wire ids)"),
    agent: z
      .strictObject({
        description: z.string().describe("what this node does, for agents"),
        paramsHint: z.string().optional().describe("how to fill node data, for agents"),
      })
      .describe("agent-facing text for this node type"),
    ui: z
      .strictObject({
        component: z.string().describe("name of the React component that renders it (resolved by the host, not the kernel)"),
        minimapColor: z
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
          .optional()
          .describe("static CSS color, or read node data.avgColor with a fallback"),
        dock: z
          .strictObject({
            icon: z.string().describe("a lucide icon name the host resolves, e.g. Image"),
            label: z.string().describe("the button's label, e.g. Image Gen"),
            group: z.string().regex(KEBAB, "kebab-case group id").describe("buttons of one group sit together between dividers, e.g. tools / generate / import"),
            order: z.number().optional().describe("sort order inside the dock (default 100)"),
            command: z.string().regex(COMMAND_NAME_RE, "namespace.verbObject").describe("the command a click dispatches, e.g. canvas.addGenerator"),
            params: z.record(z.string(), z.unknown()).optional().describe("the command's params (a drag adds `pos`)"),
            draggable: z.boolean().optional().describe("true = the button can be dragged onto the canvas; the command must accept `pos`"),
          })
          .optional()
          .describe("FP1-5: a button in the bottom dock — the dock renders ONLY these declarations (users hide / reorder them in Settings → Dock items)"),
      })
      .describe("how the host renders it"),
  })
  .describe("a node type a plugin adds to the canvas");
export type NodeTypeManifest = z.infer<typeof NodeTypeManifestSchema>;

export const SettingSpecSchema = z
  .strictObject({
    key: z.string().regex(CAMEL, "camelCase key, e.g. apiKey").describe("setting key; stored as <pluginId>.<key>"),
    type: z.enum(["string", "number", "boolean", "enum", "secret"]).describe("secret = OS keychain, never logged"),
    label: z.string().describe("form label"),
    description: z.string().describe("help text; say what happens when unset"),
    required: z.boolean().optional().describe("executors throw CONFIG_MISSING when a required setting is unset"),
    default: z.unknown().optional().describe("initial value (never for secrets)"),
    options: z.array(z.string()).optional().describe("choices for type enum"),
    dangerous: z
      .strictObject({
        when: z.unknown().describe("the value that needs the confirm (e.g. false for a test-mode switch)"),
        confirmWord: z.string().min(1).describe("the word the user must type, e.g. SPEND"),
        warning: z.string().describe("what happens — spelled out (credits, deletion)"),
      })
      .optional()
      .describe("setting this value needs a typed confirm word (money paths, C15); settings.set refuses without it"),
  })
  .superRefine((s, ctx) => {
    if (s.type === "secret" && s.default !== undefined) {
      ctx.addIssue({ code: "custom", path: ["default"], message: "secrets cannot have a default — remove it" });
    }
    if (s.type === "enum" && (!s.options || s.options.length === 0)) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "type enum needs a non-empty options list" });
    }
  })
  .describe("one declarative setting; the host renders the form");
export type SettingSpec = z.infer<typeof SettingSpecSchema>;

export const DocsManifestSchema = z
  .strictObject({
    entry: z.literal("docs/index.md").describe("docs entry file, Agent-Skills frontmatter"),
    title: z.string().describe("Docs Hub sidebar title"),
  })
  .describe("the plugin's shipped docs");
export type DocsManifest = z.infer<typeof DocsManifestSchema>;

export const PluginManifestSchema = z
  .strictObject({
    id: z.string().regex(KEBAB, "kebab-case id, e.g. weather-gen").describe("plugin id, kebab-case; storage keys use <pluginId>."),
    namespace: z.string().regex(CAMEL, "camelCase namespace, e.g. weatherGen").describe("camelCase namespace for the plugin's commands and events (<namespace>.verbObject)"),
    name: z.string().describe("human name"),
    author: z.string().optional().describe("author, shown on the consent screen (Phase 8); optional"),
    description: z.string().optional().describe("one-line description, shown on the consent screen and in the Docs Hub sidebar (Phase 8); optional"),
    version: z.string().regex(SEMVER, "semver, e.g. 0.1.0").describe("semver"),
    apiVersion: z.literal(1, { error: "apiVersion must be 1 (the kernel API this build understands)" }).describe("kernel API version this plugin was built for"),
    contributes: z
      .strictObject({
        commands: z.array(z.string().regex(COMMAND_NAME_RE, "namespace.verbObject")).optional().describe("command names it registers; each must start with <namespace>."),
        tabs: z
          .array(
            z.strictObject({
              id: z.string().regex(KEBAB, "kebab-case tab id").describe("tab id"),
              title: z.string().describe("tab title"),
              order: z.number().optional().describe("sort order in the top bar"),
              scope: z.enum(["global", "project"]).optional().describe("shown always, or only inside a project"),
              icon: z.string().optional().describe("a lucide icon name the host resolves, e.g. Activity"),
            }),
          )
          .optional()
          .describe("tabs it adds"),
        nodeTypes: z.array(NodeTypeManifestSchema).optional().describe("node types it adds"),
        dataTypes: z.array(DataTypeManifestSchema).optional().describe("data types it adds"),
        themes: z
          .array(
            z.strictObject({
              id: z.string().regex(KEBAB, "kebab-case theme id").describe("theme id"),
              name: z.string().describe("theme name"),
            }),
          )
          .optional()
          .describe("themes it adds (token maps live in the plugin bundle)"),
        settings: z.array(SettingSpecSchema).optional().describe("declarative settings; secrets go to the keychain"),
        docs: DocsManifestSchema.optional().describe("shipped docs folder entry"),
        settingsSections: z
          .array(
            z.strictObject({
              id: z.string().regex(KEBAB, "kebab-case section id").describe("section id"),
              title: z.string().describe("section title"),
              order: z.number().optional().describe("sort order in Settings"),
            }),
          )
          .optional()
          .describe("Settings sections it renders (component resolved by the host)"),
        inspectorSections: z
          .array(
            z.strictObject({
              id: z.string().regex(KEBAB, "kebab-case section id").describe("section id"),
              tab: z.enum(["edit", "details", "adjust"]).describe("which Inspector tab hosts it (adjust = the panel left of the preview)"),
              title: z.string().describe("section title"),
              order: z.number().optional().describe("sort order inside the tab"),
            }),
          )
          .optional()
          .describe("Inspector sections it renders (FP1-2) — the appliesTo rule and the component are code, given to ctx.inspectorSections.add"),
        sidebarPanels: z
          .array(
            z.strictObject({
              id: z.string().regex(KEBAB, "kebab-case panel id").describe("panel id"),
              title: z.string().describe("panel title (the strip button's tooltip)"),
              icon: z.string().optional().describe("a lucide icon name the host resolves, e.g. Layers"),
              order: z.number().optional().describe("sort order in the strip (Navigator 0, Lines 10, Library 20)"),
            }),
          )
          .optional()
          .describe("left-dock panels it renders (FP1-4) — the component is code, given to ctx.sidebarPanels.add"),
      })
      .describe("what the plugin adds to the app"),
  })
  .describe("a plugin's declaration (plugin.json / manifest.ts)");
export type PluginManifest = z.infer<typeof PluginManifestSchema>;

/** Provenance is decided by the host, never claimed by a manifest. */
export type PluginTrust = "core" | "trusted";
export interface PluginRecord {
  manifest: PluginManifest;
  trust: PluginTrust;
  origin: "bundled" | "appData";
  enabled: boolean;
}

interface FlatIssue {
  path: (string | number)[];
  message: string;
}

/** zod 4 nests union-branch issues under `errors`; flatten them so every line names a field. */
function flatten(issues: z.core.$ZodIssue[], prefix: (string | number)[] = []): FlatIssue[] {
  const out: FlatIssue[] = [];
  for (const i of issues) {
    const path = [...prefix, ...(i.path as (string | number)[])];
    if (i.code === "invalid_union" && Array.isArray((i as { errors?: unknown }).errors)) {
      const branches = (i as unknown as { errors: z.core.$ZodIssue[][] }).errors;
      const nested = branches.flatMap((b) => flatten(b, path));
      // keep the union's own message too, so the reader sees the expected shape
      out.push({ path, message: i.message });
      out.push(...nested);
    } else {
      out.push({ path, message: i.message });
    }
  }
  return out;
}

export function parsePluginManifest(
  input: unknown,
): { ok: true; value: PluginManifest } | { ok: false; error: KernelError } {
  const r = PluginManifestSchema.safeParse(input);
  const lines: string[] = [];
  if (!r.success) {
    for (const i of flatten(r.error.issues)) lines.push(`${i.path.join(".") || "(root)"}: ${i.message}`);
  } else {
    const ns = `${r.data.namespace}.`;
    for (const [idx, c] of (r.data.contributes.commands ?? []).entries()) {
      if (!c.startsWith(ns)) lines.push(`contributes.commands.${idx}: "${c}" must start with the plugin namespace "${ns}"`);
    }
    if (lines.length === 0) return { ok: true, value: r.data };
  }
  return {
    ok: false,
    error: new KernelError("BAD_MANIFEST", "The plugin manifest is invalid.", `Fix these fields:\n${lines.join("\n")}`),
  };
}

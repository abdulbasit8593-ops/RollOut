/**
 * Manifests — what a plugin (core or installed) declares. Pure data, zod-
 * validated; every field is described because agents and the Docs Hub read
 * these strings. Validation errors name the field AND the fix.
 */
import { z } from "zod";
import { KernelError } from "./errors";

const KEBAB = /^[a-z][a-z0-9-]*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;
const COMMAND = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;

export const DataTypeManifestSchema = z.object({
  id: z.string().regex(CAMEL, "camelCase id, e.g. image").describe("data type id, camelCase"),
  name: z.string().describe("human name"),
  color: z.string().optional().describe("CSS color for docs/minimap (handles keep their own CSS)"),
  description: z.string().optional().describe("what flows through ports of this type"),
});
export type DataTypeManifest = z.infer<typeof DataTypeManifestSchema>;

export const PortSpecSchema = z.object({
  id: z.string().regex(CAMEL, "camelCase handle id, e.g. ref, frameFirst").describe("handle id, e.g. ref, frameFirst, out, note"),
  dataType: z.string().describe("a data type id"),
  direction: z.enum(["in", "out"]).describe("target (in) or source (out) handle"),
  capacity: z.union([z.literal(1), z.literal("many")]).describe("how many edges may attach: 1 or \"many\""),
  label: z.string().describe("label shown on the wire / in docs"),
  system: z.boolean().optional().describe("true for kernel-owned ports users cannot connect (e.g. generator → result)"),
});
export type PortSpec = z.infer<typeof PortSpecSchema>;

export const NodeTypeManifestSchema = z.object({
  id: z.string().regex(CAMEL, "camelCase node type id, e.g. imageGen").describe("node type id used in CanvasDoc.nodes[].type"),
  name: z.string().describe("human name"),
  category: z.string().describe("palette group, e.g. generators, media, notes"),
  ports: z.array(PortSpecSchema).describe("all handles"),
  defaults: z.record(z.string(), z.unknown()).describe("initial node data"),
  agent: z.object({
    description: z.string().describe("what this node does, for agents"),
    paramsHint: z.string().optional().describe("how to fill node data, for agents"),
  }),
  ui: z.object({
    component: z.string().describe("name of the React component that renders it (resolved by the host, not the kernel)"),
    minimapColor: z
      .union([z.string(), z.object({ fromData: z.literal("avgColor"), fallback: z.string() })])
      .optional()
      .describe("static CSS color, or read node data.avgColor with a fallback"),
  }),
});
export type NodeTypeManifest = z.infer<typeof NodeTypeManifestSchema>;

export const SettingSpecSchema = z.object({
  key: z.string().regex(CAMEL, "camelCase key, e.g. apiKey").describe("setting key; stored as <pluginId>.<key>"),
  type: z.enum(["string", "number", "boolean", "enum", "secret"]).describe("secret = OS keychain, never logged"),
  label: z.string().describe("form label"),
  description: z.string().describe("help text; say what happens when unset"),
  required: z.boolean().optional().describe("executors throw CONFIG_MISSING when a required setting is unset"),
  default: z.unknown().optional().describe("initial value (never for secrets)"),
  options: z.array(z.string()).optional().describe("choices for type enum"),
});
export type SettingSpec = z.infer<typeof SettingSpecSchema>;

export const DocsManifestSchema = z.object({
  entry: z.literal("docs/index.md").describe("docs entry file, Agent-Skills frontmatter"),
  title: z.string().describe("Docs Hub sidebar title"),
});
export type DocsManifest = z.infer<typeof DocsManifestSchema>;

export const PluginManifestSchema = z.object({
  id: z.string().regex(KEBAB, "kebab-case id, e.g. weather-gen").describe("plugin id, kebab-case"),
  name: z.string().describe("human name"),
  version: z.string().regex(/^\d+\.\d+\.\d+/, "semver, e.g. 0.1.0").describe("semver"),
  apiVersion: z.literal(1, { message: "apiVersion must be 1 (the kernel API this build understands)" }).describe("kernel API version this plugin was built for"),
  trust: z.enum(["core", "trusted"]).describe("core = ships with the app; trusted = installed after consent"),
  contributes: z.object({
    commands: z.array(z.string().regex(COMMAND, "namespace.verbObject")).optional().describe("command names it registers"),
    tabs: z
      .array(
        z.object({
          id: z.string().regex(KEBAB, "kebab-case tab id").describe("tab id"),
          title: z.string().describe("tab title"),
          order: z.number().optional().describe("sort order in the top bar"),
          scope: z.enum(["global", "project"]).optional().describe("shown always, or only inside a project"),
        }),
      )
      .optional()
      .describe("tabs it adds"),
    nodeTypes: z.array(NodeTypeManifestSchema).optional().describe("node types it adds"),
    dataTypes: z.array(DataTypeManifestSchema).optional().describe("data types it adds"),
    themes: z
      .array(z.object({ id: z.string().regex(KEBAB, "kebab-case theme id"), name: z.string() }))
      .optional()
      .describe("themes it adds (token maps live in the plugin bundle)"),
    settings: z.array(SettingSpecSchema).optional().describe("declarative settings; secrets go to the keychain"),
    docs: DocsManifestSchema.optional().describe("shipped docs folder entry"),
    settingsSections: z.array(z.string()).optional().describe("Settings sections it renders"),
  }),
});
export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export function parsePluginManifest(
  input: unknown,
): { ok: true; value: PluginManifest } | { ok: false; error: KernelError } {
  const r = PluginManifestSchema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  const lines = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  return {
    ok: false,
    error: new KernelError("BAD_MANIFEST", "The plugin manifest is invalid.", `Fix these fields:\n${lines.join("\n")}`),
  };
}

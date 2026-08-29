#!/usr/bin/env node
// Stamps a plugin skeleton: manifest, docs/index.md (Agent-Skills frontmatter), entry, test.
// Usage: node scripts/scaffold.mjs <plugin-id> "<Plugin Name>"
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const [id, name = id] = process.argv.slice(2);
if (!id || !/^[a-z][a-z0-9-]*$/.test(id)) {
  console.error('usage: scaffold.mjs <plugin-id (kebab-case)> "<Plugin Name>"');
  process.exit(1);
}
// the camelCase namespace every command/event of the plugin must start with (weather-gen -> weatherGen)
const namespace = id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
const root = join(process.cwd(), "src", "plugins", id);
if (existsSync(root)) {
  console.error(`refusing: ${root} exists`);
  process.exit(1);
}
mkdirSync(join(root, "docs"), { recursive: true });

writeFileSync(
  join(root, "manifest.ts"),
  `// Plugin manifest for "${name}". Validated by the kernel (zod) from Phase 1 on.
// Trust is NOT a manifest field — the host decides provenance (core | trusted) when it loads the plugin.
export const manifest = {
  id: "${id}",
  namespace: "${namespace}",
  name: "${name}",
  version: "0.1.0",
  apiVersion: 1,
  contributes: { docs: { entry: "docs/index.md", title: "${name}" } },
} as const;
`,
);

writeFileSync(
  join(root, "index.ts"),
  `import { manifest } from "./manifest";
/** Activation entry — receives the PluginContext from Phase 7 on. */
export function activate(): void {}
export { manifest };
`,
);

writeFileSync(
  join(root, "docs", "index.md"),
  `---
name: bcv-plugin-${id}
description: Explains what the ${name} plugin contributes (tabs, node types, commands, settings) and how to extend it; use when working under src/plugins/${id}/.
---

# ${name}

## What it contributes
- (fill in)

## How to extend it
- (fill in)
`,
);

writeFileSync(
  join(process.cwd(), "tests", `plugin-${id}.test.ts`),
  `import { describe, it, expect } from "vitest";
import { manifest } from "../src/plugins/${id}/manifest";
import { parsePluginManifest } from "../src/kernel/protocol/manifests";

describe("plugin ${id}", () => {
  it("has a well-formed manifest (the kernel parser accepts it)", () => {
    expect(manifest.id).toBe("${id}");
    expect(manifest.namespace).toBe("${namespace}");
    expect(manifest.apiVersion).toBe(1);
    expect(manifest.contributes.docs.entry).toBe("docs/index.md");
    expect(parsePluginManifest(manifest).ok).toBe(true);
  });
});
`,
);

console.log(`scaffolded src/plugins/${id}/ and tests/plugin-${id}.test.ts`);

/**
 * Phase 11 (review): the CROSS-LANGUAGE shape gate. The zod schemas in
 * src/kernel/protocol/worker.ts declare themselves the wire authority, but the
 * Rust sides build their JSON from string-keyed `json!` literals — without
 * this test a Rust key rename (stderrTail → stderr_tail) goes green in tsc,
 * vitest AND clippy. House style: the same raw-source literal scan that guards
 * the events catalog and the mediaPlane openDB count.
 */
import { describe, expect, it } from "vitest";
import type { ZodLiteral, ZodObject, ZodRawShape } from "zod";

import { SupervisorEventSchema, WorkerMessageSchema } from "../src/kernel/protocol/worker";

// root-relative raw globs reach outside /src — the eventsCatalog pattern
const RUST_SOURCES = import.meta.glob(["/src-tauri/src/supervisor.rs", "/src-tauri/workers/media-worker/src/main.rs"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** Every `json!({ ... })` block in a Rust source, with its DEPTH-1 keys.
 *  Braces inside string literals (format! placeholders like `{e}`) are
 *  skipped; nested objects contribute no keys (their shapes are `unknown`
 *  payload/value slots on the wire). */
function extractJsonBlocks(src: string): Array<{ keys: string[]; type: string | null }> {
  const blocks: Array<{ keys: string[]; type: string | null }> = [];
  let idx = src.indexOf("json!({");
  while (idx !== -1) {
    const start = idx + "json!({".length;
    let i = start;
    let depth = 1;
    let inString = false;
    let current = ""; // the string literal being read
    let lastString: string | null = null; // the most recent completed string
    const keys: string[] = [];
    while (i < src.length && depth > 0) {
      const ch = src[i];
      if (inString) {
        if (ch === "\\") {
          i += 2; // skip the escaped char — its content never matters here
          continue;
        }
        if (ch === '"') {
          inString = false;
          lastString = current;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inString = true;
        current = "";
      } else if (ch === "{" || ch === "(" || ch === "[") {
        depth++;
        lastString = null;
      } else if (ch === "}" || ch === ")" || ch === "]") {
        depth--;
        lastString = null;
      } else if (ch === ":" && depth === 1 && lastString !== null) {
        keys.push(lastString); // `"key":` at depth 1 — a wire key
        lastString = null;
      } else if (!/\s/.test(ch)) {
        lastString = null; // any other token breaks the string-then-colon pair
      }
      i++;
    }
    // nested objects here (error/value) never carry a "type" key, so a plain
    // regex over the raw block finds the discriminator
    const type = /"type"\s*:\s*"([^"]+)"/.exec(src.slice(start - 1, i))?.[1] ?? null;
    blocks.push({ keys, type });
    idx = src.indexOf("json!({", i);
  }
  return blocks;
}

/** The schema options of both unions, keyed by their `type` literal. */
function schemaShapes(): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const unions = [SupervisorEventSchema, WorkerMessageSchema];
  for (const u of unions) {
    for (const opt of u.options as ZodObject<ZodRawShape>[]) {
      const lit = opt.shape.type as ZodLiteral<string>;
      const name = lit.value;
      const keys = new Set([...(map.get(name) ?? []), ...Object.keys(opt.shape)]);
      map.set(name, keys);
    }
  }
  return map;
}

describe("the Rust wire shapes against the zod authority", () => {
  const shapes = schemaShapes();

  it("every typed json! literal in the Rust sources fits its schema option", () => {
    expect(Object.keys(RUST_SOURCES)).toHaveLength(2);
    let checked = 0;
    for (const [rel, src] of Object.entries(RUST_SOURCES)) {
      for (const block of extractJsonBlocks(src)) {
        if (block.type === null) continue; // metrics / nested value objects
        expect(shapes.has(block.type), `${rel}: json! type "${block.type}" is not a schema member`).toBe(true);
        const allowed = shapes.get(block.type)!;
        for (const key of block.keys) {
          expect(allowed.has(key), `${rel}: "${block.type}" carries key "${key}" the schema does not know`).toBe(true);
        }
        checked++;
      }
    }
    // supervisor: spawned/unavailable×2/crashed/dead/task + worker:
    // hello/heartbeat/log×2/result×4-ish — the exact count moves with the
    // code; the gate is that a healthy number of literals WERE checked
    expect(checked).toBeGreaterThanOrEqual(10);
  });

  it("the supervisor emits responsive/unresponsive with the schema's keys (spot pins)", () => {
    const src = RUST_SOURCES["/src-tauri/src/supervisor.rs"];
    expect(src).toContain('"type": "unresponsive", "workerId": id, "missedMs"'); // PY-1: `id` is the spec's worker id (a table of workers)
    expect(src).toContain('"type": "responsive", "workerId": id');
    expect(src).toContain('"stderrTail"'); // THE rename this gate exists for
  });

  it("status S2: the supervisor forwards the worker's 'started' line to the webview (one match arm with progress and log)", () => {
    const src = RUST_SOURCES["/src-tauri/src/supervisor.rs"];
    expect(src).toMatch(/Some\("progress" \| "log" \| "started"\) => emit_event\(&app, msg\)/);
    // and both unions know the line, so the webview parses what Rust forwards
    const shapes = schemaShapes();
    expect([...(shapes.get("started") ?? [])].sort()).toEqual(["taskId", "type"]);
    expect(SupervisorEventSchema.safeParse({ type: "started", taskId: "t1" }).success).toBe(true);
  });
});

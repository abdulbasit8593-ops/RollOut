/**
 * A canvas as ONE JSON file (2026-09-18): the Export button on the canvas
 * tab bar writes it, a drop of the file onto the canvas reads it back as a
 * new canvas. Pure: pack / parse (tests/canvasJson.test.ts). The bytes of
 * blob-backed cards (generated clips) are NOT in the file — they stay in
 * this machine's blob store, so a re-import on the same machine plays them
 * and a file carried elsewhere shows those cards with their bytes missing;
 * path-backed uploads point at their files. An imported canvas is always a
 * FREE canvas: a file exported from a canvas drawn from a plan carries its
 * `derivedFrom`, but the plan does not travel with it, so `parseCanvasJson`
 * never reads the flag back.
 */
import { SCHEMA_VERSION, type CanvasDoc } from "../types";

export const CANVAS_JSON_FORMAT = "bcv-canvas";

export interface CanvasJsonFile {
  format: typeof CANVAS_JSON_FORMAT;
  version: 1;
  exportedAt: number;
  app: string;
  canvas: CanvasDoc;
}

export function packCanvasJson(doc: CanvasDoc, now = Date.now()): string {
  const file: CanvasJsonFile = { format: CANVAS_JSON_FORMAT, version: 1, exportedAt: now, app: "B-Roll Canvas", canvas: doc };
  return JSON.stringify(file, null, 2);
}

/** the file name the export proposes */
export function canvasJsonFileName(name: string): string {
  const safe = name.trim().replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").slice(0, 80) || "canvas";
  return `${safe}.bcv-canvas.json`;
}

/** does a dropped file look like one of ours? (by name — the content decides for real) */
export const looksLikeCanvasJson = (fileName: string): boolean => /\.json$/i.test(fileName);

export interface ParsedCanvasJson {
  canvas: CanvasDoc;
  exportedAt: number;
}

/** parse + shape-check; throws an Error with a plain sentence when it is not a canvas file */
export function parseCanvasJson(text: string): ParsedCanvasJson {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("That file is not JSON.");
  }
  const f = raw as Partial<CanvasJsonFile> | null;
  const doc = (f && typeof f === "object" && f.format === CANVAS_JSON_FORMAT ? f.canvas : (raw as CanvasDoc | null)) as Partial<CanvasDoc> | null;
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges) || typeof doc.id !== "string") {
    throw new Error("That JSON is not a B-Roll Canvas file (no nodes, edges and id).");
  }
  if (typeof doc.schemaVersion === "number" && doc.schemaVersion > SCHEMA_VERSION) {
    throw new Error(`That canvas was saved by a newer version of the app (schema ${doc.schemaVersion}; this app reads up to ${SCHEMA_VERSION}).`);
  }
  const canvas: CanvasDoc = {
    schemaVersion: typeof doc.schemaVersion === "number" ? doc.schemaVersion : 1,
    id: doc.id,
    name: typeof doc.name === "string" && doc.name.trim() ? doc.name : "Imported canvas",
    projectId: typeof doc.projectId === "string" ? doc.projectId : undefined,
    viewport: doc.viewport && typeof doc.viewport === "object" ? doc.viewport : { x: 0, y: 0, zoom: 1 },
    nodes: doc.nodes,
    edges: doc.edges,
    updatedAt: typeof doc.updatedAt === "number" ? doc.updatedAt : Date.now(),
    // never `derivedFrom`: an imported canvas is a free canvas (its plan stays behind)
  } as CanvasDoc;
  return { canvas, exportedAt: f && typeof f === "object" && typeof f.exportedAt === "number" ? f.exportedAt : 0 };
}

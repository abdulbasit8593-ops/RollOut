/**
 * Experiment E1 (PLAN.md Part 12): do the checks find the faults?
 *
 * Takes from the real EL WK 41 folder are COPIED to a temp folder (the folder itself is read only), faults are
 * seeded with the worker's `seedFault` kind (black / freeze / cut), and the four checks (mediaShape, startFrame,
 * noSpeech, lineWords) run their own `run()` over the worker's real measurements of the clean and the seeded
 * copies. Per check x fault kind it counts: caught (FAIL), missed (PASS), cannot tell (UNSURE or the check did not
 * run), false alarms (the CLEAN copy of the same clips answered FAIL).
 *
 * Two fault kinds are not video edits, so they are seeded on the other side of the comparison and the result file
 * says so: `wrongStart` (the clip is judged against ANOTHER slot's approved frame), `speech` (a talking line clip is
 * judged as a silent b-roll) and the three line faults `dropped` / `added` / `wrongLine` (the take is judged against
 * a script that differs from what it says).
 *
 * Skipped unless BCV_E1=1. The worker is spawned directly with the venv's python (BCV_E1_PYTHON overrides it).
 * The result file goes to docs/fyp/evidence/e1-results.json of the MAIN working tree (untracked on purpose;
 * BCV_E1_OUT overrides the path).
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { CheckDef, CheckIO } from "../../src/plugins/verify/checks/types";
import { mediaShape } from "../../src/plugins/verify/checks/mediaShape";
import { startFrame } from "../../src/plugins/verify/checks/startFrame";
import { noSpeech } from "../../src/plugins/verify/checks/noSpeech";
import { lineWords } from "../../src/plugins/verify/checks/lineWords";
import type { CheckSubject } from "../../src/kernel/protocol/harness";

/** Node's `process`, typed here only: a global declaration would let src/ type-check a `process` read too */
const proc = (globalThis as unknown as { process: { env: Record<string, string | undefined>; stdout: { write(s: string): void } } }).process;
const ON = proc.env.BCV_E1 === "1";
const KIT = proc.env.BCV_E1_KIT ?? "D:/Studio/Projects/elwk41";
const MAIN = "C:/Users/Nimra/Desktop/B Roll Software/New folder";
const PY = proc.env.BCV_E1_PYTHON ?? `${MAIN}/src-tauri/python/.venv/Scripts/python.exe`;
const OUT = proc.env.BCV_E1_OUT ?? `${MAIN}/docs/fyp/evidence/e1-results.json`;
const N_BROLL = Number(proc.env.BCV_E1_BROLL ?? 8);
const N_LINE = Number(proc.env.BCV_E1_LINES ?? 6);
const WORKER = resolve("src-tauri/python/worker/broll_worker.py");

/** ---- a tiny NDJSON client for the Python worker (the same wire the app speaks) ---- */
class Worker {
  private child: ChildProcessWithoutNullStreams;
  private pending = new Map<string, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  private seq = 0;
  ready: Promise<void>;
  constructor() {
    this.child = spawn(PY, ["-I", WORKER], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let buf = "";
    let up: () => void = () => {};
    this.ready = new Promise((r) => (up = r));
    this.child.stdout.on("data", (d: { toString(encoding: string): string }) => {
      buf += d.toString("utf8");
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m: { type?: string; taskId?: string; ok?: boolean; value?: unknown; error?: { code: string; message: string } };
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (m.type === "hello") up();
        else if (m.type === "result" && m.taskId) {
          const p = this.pending.get(m.taskId);
          this.pending.delete(m.taskId);
          if (p) (m.ok ? p.ok(m.value) : p.fail(new Error(`${m.error?.code}: ${m.error?.message}`)));
        }
      }
    });
    this.child.stderr.on("data", () => {});
  }
  request<T>(kind: string, payload: unknown, timeoutMs = 600_000): Promise<T> {
    const taskId = `e1-${++this.seq}`;
    return new Promise<T>((ok, fail) => {
      const t = setTimeout(() => {
        this.pending.delete(taskId);
        fail(new Error(`${kind} timed out`));
      }, timeoutMs);
      this.pending.set(taskId, { ok: (v) => (clearTimeout(t), ok(v as T)), fail: (e) => (clearTimeout(t), fail(e)) });
      this.child.stdin.write(`${JSON.stringify({ type: "task", taskId, kind, payload })}\n`);
    });
  }
  stop(): void {
    try {
      this.child.stdin.end();
    } catch {
      /* gone */
    }
    setTimeout(() => this.child.kill(), 1500);
  }
}

type Answer = "PASS" | "FAIL" | "UNSURE" | "CANNOT_TELL";
interface MediaRec { media_id: string; kind: string; section: string; item: string; part: string; file: string; status: string; seconds: number | null; aspect: string | null; width?: number; height?: number }

const say = (what: string, ...r: unknown[]) => proc.stdout.write(`[E1] ${what} ${r.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")}\n`);

describe("E1: do the checks find the faults", () => {
  it.skipIf(!ON)("E1: the checks are measured on seeded faults of real clips", async () => {
    expect(existsSync(`${KIT}/media.json`), "the kit folder is missing").toBe(true);
    const media = (JSON.parse(readFileSync(`${KIT}/media.json`, "utf8")) as { media: MediaRec[] }).media;
    const plan = JSON.parse(readFileSync(`${KIT}/plan/plan.json`, "utf8")) as { lines: { id: string; text: string; seconds?: number }[] };
    const lineText = new Map(plan.lines.map((l) => [l.id, l.text]));
    const disk = (r: MediaRec) => existsSync(`${KIT}/${r.file}`);

    // ---- the clips: b-roll slots whose approved frame AND approved video (review/marks.json) are on disk; line clips whose text is known
    const marks = (JSON.parse(readFileSync(`${KIT}/review/marks.json`, "utf8")) as { marks: Record<string, { mark: string; media?: string }> }).marks;
    const byId = new Map(media.map((m) => [m.media_id, m]));
    const approved = (item: string, part: string): MediaRec | undefined => {
      const k = marks[`brolls:${item}:${part}`];
      const r = k && k.mark === "approve" && k.media ? byId.get(k.media) : undefined;
      return r && r.status === "on_disk" && disk(r) ? r : undefined;
    };
    const framesOf = (item: string) => [approved(item, "frame")].filter((x): x is MediaRec => !!x);
    const broll = [...new Set(media.filter((m) => m.section === "brolls" && m.part === "video").map((m) => m.item))]
      .sort()
      .map((item) => approved(item, "video"))
      .filter((m): m is MediaRec => !!m && !!m.seconds && !!m.aspect && framesOf(m.item).length === 1)
      .filter((_, i, a) => i % Math.max(1, Math.floor(a.length / N_BROLL)) === 0)
      .slice(0, N_BROLL);
    const lines = media
      .filter((m) => m.kind === "video" && m.section === "lines" && m.part === "line" && m.status === "on_disk" && lineText.has(m.item) && disk(m))
      .filter((m, i, a) => a.findIndex((x) => x.item === m.item) === i)
      .sort((a, b) => (plan.lines.find((l) => l.id === a.item)!.seconds ?? 99) - (plan.lines.find((l) => l.id === b.item)!.seconds ?? 99))
      .slice(0, N_LINE);
    expect(broll.length).toBeGreaterThan(2);
    expect(lines.length).toBeGreaterThan(1);
    say("clips", { broll: broll.map((b) => b.item), lines: lines.map((l) => l.item) });

    // ---- copies in a temp folder (the kit folder is never written)
    const tmp = mkdtempSync(join(tmpdir(), "bcv-e1-"));
    const put = (rel: string, name: string): string => {
      const to = join(tmp, name).replace(/\\/g, "/");
      copyFileSync(`${KIT}/${rel}`, to);
      return to;
    };
    const w = new Worker();
    try {
      await w.ready;
      const io: CheckIO = {
        compareImages: (p) => w.request("compareImages", p),
        scanVideo: (p) => w.request("scanVideo", p),
        transcribeFile: (p) => w.request("transcribe", p),
        seedFault: (p) => w.request("seedFault", p),
        evidenceDir: () => {
          mkdirSync(join(tmp, "evidence"), { recursive: true });
          return join(tmp, "evidence").replace(/\\/g, "/");
        },
        examplesDir: () => tmp.replace(/\\/g, "/"),
      };
      // one transcription per file, however many checks look at it
      const heard = new Map<string, ReturnType<CheckIO["transcribeFile"]>>();
      const cached: CheckIO = { ...io, transcribeFile: (p, o) => heard.get(p.path) ?? (heard.set(p.path, io.transcribeFile(p, o)), heard.get(p.path)!) };

      const subject = (id: string, part: CheckSubject["part"], path: string, expect: CheckSubject["expect"]): CheckSubject => ({ planId: "e1", takeId: id, slotId: id, part, kind: "video", path, expect });
      const answer = async (def: CheckDef, s: CheckSubject): Promise<Answer> => {
        try {
          const body = await def.run(s, cached, new AbortController().signal);
          return body.answer === "NOT_CHECKED" ? "CANNOT_TELL" : (body.answer as Answer);
        } catch (e) {
          say("check threw", def.id, s.takeId, String(e).slice(0, 160));
          return "CANNOT_TELL";
        }
      };

      // ---- seed the faults on the b-roll copies
      const clean = broll.map((b, i) => {
        const path = put(b.file, `${b.item}.mp4`);
        const frame = put(framesOf(b.item)[0].file, `${b.item}.frame.jpg`);
        return { b, path, frame, i };
      });
      const FAULTS = ["black", "freeze", "cut", "black0"] as const;
      const seeded = new Map<string, string>(); // `${item}:${fault}` -> path
      for (const c of clean) {
        for (const f of FAULTS) {
          const out = join(tmp, `${c.b.item}.${f}.mp4`).replace(/\\/g, "/");
          const r = await io.seedFault(f === "black0" ? { path: c.path, out, fault: "black", atSec: 0, lenSec: 0.6 } : { path: c.path, out, fault: f });
          seeded.set(`${c.b.item}:${f}`, r.out);
        }
      }
      say("seeded", seeded.size, "clips");

      const expectOf = (c: (typeof clean)[number]): CheckSubject["expect"] => ({ seconds: c.b.seconds!, aspect: c.b.aspect!, ...(c.b.width && c.b.height ? { width: c.b.width, height: c.b.height } : {}) });

      // ---- the cases: [check, fault kind, covered by the check's own promise?, clean answers, fault answers]
      interface Row { check: string; fault: string; covered: boolean; seeding: string; clips: number; caught: number; missed: number; cannotTell: number; falseAlarms: number; cleanClips: number; cleanPass: number; cleanCannotTell: number }
      const rows: Row[] = [];
      const tally = (check: string, fault: string, covered: boolean, seeding: string, cleanA: Answer[], faultA: Answer[]) => {
        const r: Row = {
          check, fault, covered, seeding, clips: faultA.length,
          caught: faultA.filter((a) => a === "FAIL").length,
          missed: faultA.filter((a) => a === "PASS").length,
          cannotTell: faultA.filter((a) => a === "UNSURE" || a === "CANNOT_TELL").length,
          falseAlarms: cleanA.filter((a) => a === "FAIL").length,
          cleanClips: cleanA.length,
          cleanPass: cleanA.filter((a) => a === "PASS").length,
          cleanCannotTell: cleanA.filter((a) => a === "UNSURE" || a === "CANNOT_TELL").length,
        };
        rows.push(r);
        say(`${check} x ${fault}`, { caught: r.caught, missed: r.missed, cannotTell: r.cannotTell, falseAlarms: r.falseAlarms, of: r.clips });
      };
      const each = async <T,>(xs: readonly T[], f: (x: T) => Promise<Answer>): Promise<Answer[]> => {
        const out: Answer[] = [];
        for (const x of xs) out.push(await f(x));
        return out;
      };

      // mediaShape on the b-rolls
      const shapeOf = (c: (typeof clean)[number], path: string) => answer(mediaShape, subject(`${c.b.item}`, "video", path, expectOf(c)));
      const shapeClean = await each(clean, (c) => shapeOf(c, c.path));
      for (const f of ["black", "freeze", "cut"] as const) tally("mediaShape", f, true, "seedFault", shapeClean, await each(clean, (c) => shapeOf(c, seeded.get(`${c.b.item}:${f}`)!)));
      tally("mediaShape", "black0", true, "seedFault (black from the first frame)", shapeClean, await each(clean, (c) => shapeOf(c, seeded.get(`${c.b.item}:black0`)!)));

      // startFrame on the b-rolls: against their own approved frame
      const startOf = (c: (typeof clean)[number], path: string, frame = c.frame) => answer(startFrame, subject(`${c.b.item}`, "video", path, { startFramePath: frame }));
      const startClean = await each(clean, (c) => startOf(c, c.path));
      tally("startFrame", "black0", true, "seedFault (black from the first frame)", startClean, await each(clean, (c) => startOf(c, seeded.get(`${c.b.item}:black0`)!)));
      tally("startFrame", "wrongStart", true, "the clip is judged against another slot's approved frame", startClean, await each(clean, (c) => startOf(c, c.path, clean[(c.i + 1) % clean.length].frame)));
      for (const f of ["black", "freeze", "cut"] as const) tally("startFrame", f, false, "seedFault (the first frame is unchanged: not this check's job)", startClean, await each(clean, (c) => startOf(c, seeded.get(`${c.b.item}:${f}`)!)));

      // noSpeech: clean = the silent b-rolls; fault = a talking line clip judged as a silent b-roll
      const lineClips = lines.map((l, i) => ({ l, i, path: put(l.file, `${l.item}.mp4`), text: lineText.get(l.item)! }));
      const silent = (id: string, path: string) => answer(noSpeech, subject(id, "video", path, { silent: true }));
      const speechClean = await each(clean, (c) => silent(c.b.item, c.path));
      tally("noSpeech", "speech", true, "a talking line clip is judged as a silent b-roll", speechClean, await each(lineClips, (c) => silent(c.l.item, c.path)));

      // lineWords: clean = the line's own text; faults = a script the take does not match
      const wordsOf = (c: (typeof lineClips)[number], script: string) => answer(lineWords, subject(c.l.item, "line", c.path, { words: script }));
      const wordList = (t: string) => t.split(/\s+/).filter(Boolean);
      const lineClean = await each(lineClips, (c) => wordsOf(c, c.text));
      tally("lineWords", "dropped", true, "the take is judged against the line plus 5 words it never says", lineClean, await each(lineClips, (c) => wordsOf(c, `${c.text} and that is why I cried`)));
      tally("lineWords", "added", true, "the take is judged against the line minus its last 3 words (so the take says extra words)", lineClean, await each(lineClips, (c) => wordsOf(c, wordList(c.text).slice(0, -3).join(" "))));
      tally("lineWords", "wrongLine", true, "the take is judged against another line's text", lineClean, await each(lineClips, (c) => wordsOf(c, lineClips[(c.i + 1) % lineClips.length].text)));

      const cleanAnswersOut: Record<string, Record<string, Answer>> = {
        mediaShape: Object.fromEntries(clean.map((c, i) => [c.b.item, shapeClean[i]])),
        startFrame: Object.fromEntries(clean.map((c, i) => [c.b.item, startClean[i]])),
        noSpeech: Object.fromEntries(clean.map((c, i) => [c.b.item, speechClean[i]])),
        lineWords: Object.fromEntries(lineClips.map((c, i) => [c.l.item, lineClean[i]])),
      };
      const result = {
        experiment: "E1",
        title: "Do the checks find the faults?",
        date: new Date().toISOString().slice(0, 10),
        kit: "EL WK 41 (read only; clips were copied to a temp folder)",
        clips: { broll: clean.length, lines: lineClips.length, seededVideos: seeded.size, items: { broll: clean.map((c) => c.b.item), lines: lineClips.map((c) => c.l.item) } },
        legend: {
          caught: "the check answered FAIL on the faulty copy",
          missed: "the check answered PASS on the faulty copy",
          cannotTell: "UNSURE, or the check could not run",
          falseAlarms: "FAIL on the CLEAN copy of the same clips (noSpeech: the clean b-rolls; lineWords: the line clips with their own text)",
          covered: "false when the fault is outside what the check promises to find (reported for honesty, not counted against it)",
        },
        cleanAnswers: cleanAnswersOut,
        unexplainedCleanFails: Object.entries(cleanAnswersOut).flatMap(([check, m]) => Object.entries(m).filter(([, a]) => a === "FAIL").map(([item]) => ({ check, item, note: "unexplained clean FAIL (not yet looked at)" }))),
        rows,
      };
      mkdirSync(resolve(OUT, ".."), { recursive: true });
      writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`);
      say("wrote", OUT);
      expect(rows.length).toBeGreaterThanOrEqual(10);
    } finally {
      w.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 3_600_000);
});

/**
 * The verify plugin: four checks with four honest answers, known examples,
 * calibration. The worker is faked (`CheckIO`); the commands run through the
 * real host with fake-indexeddb.
 */
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { KernelError } from "../src/kernel/protocol/errors";
import { CheckSubjectSchema, type CheckSubject, type Page, type Verdict } from "../src/kernel/protocol/harness";
import { activate as realActivate, activateWith, manifest } from "../src/plugins/verify";
import type { CheckIO } from "../src/plugins/verify/checks";
import { CHECKS, checkById } from "../src/plugins/verify/checks";
import { judge } from "../src/plugins/verify/runner";
import { scoreCalibration } from "../src/plugins/verify/calibrate";
import type { ScanVideoResult } from "../src/kernel/protocol/worker";
import type { CheckInfo, Example } from "../src/plugins/verify/model";

const scanOk: ScanVideoResult = { durationSec: 6, width: 720, height: 1280, fps: 24, sampled: 60, black: [], frozen: [], meanLuma: 90, hasAudio: false };
function fakeIO(o: Partial<CheckIO> = {}): CheckIO {
  return {
    compareImages: async () => ({ diff: 0.01, hamming: 2, aSize: [720, 1280], bSize: [720, 1280], out: "C:/ev/side.jpg" }),
    scanVideo: async () => scanOk,
    transcribeFile: async () => ({ words: [], durationSec: 6, language: "en" }),
    seedFault: async (p) => ({ out: p.out, durationSec: 6, fault: p.fault }),
    evidenceDir: () => "C:/ev",
    examplesDir: () => "C:/ex",
    ...o,
  };
}
const subject = (o: Partial<CheckSubject> & { expect?: CheckSubject["expect"] } = {}): CheckSubject =>
  CheckSubjectSchema.parse({ planId: "p1", takeId: "t1", slotId: "s1", part: "video", kind: "video", path: "C:/clips/a.mp4", expect: {}, ...o });
const run = (id: string, s: CheckSubject, io: CheckIO = fakeIO()) => judge(checkById(id)!, s, async () => io);

function makeHost(io: CheckIO | null) {
  const bus = createCommandBus();
  const hub = createEventHub();
  const host = createPluginHost({
    bus, hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  host.register(manifest, io ? activateWith(async () => io) : realActivate, { trust: "core", origin: "bundled" });
  return { bus, hub, host };
}
const val = <T>(r: { ok: boolean; value?: unknown; error?: unknown }): T => {
  if (!r.ok) throw new Error(`command failed: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const waitForVerdicts = async (bus: ReturnType<typeof makeHost>["bus"], n: number, planId: string) => {
  let page!: Page<Verdict>;
  await vi.waitFor(async () => {
    page = val<Page<Verdict>>(await bus.dispatch("check.verdicts", { planId }, { source: "agent" }));
    expect(page.total).toBe(n);
  });
  return page;
};

describe("the four answers", () => {
  it("FR-CHK-01: every verdict has an answer, a summary, evidence and what it did not cover", async () => {
    const subs = [
      subject({ expect: { startFramePath: "C:/f.jpg", seconds: 6, aspect: "9:16", silent: true } }),
      subject({ part: "line", expect: { words: "hello there" } }),
    ];
    const io = fakeIO({ transcribeFile: async () => ({ words: [{ text: "hello", start: 0, end: 0.4 }, { text: "there", start: 0.4, end: 0.8 }], durationSec: 2, language: "en" }) });
    for (const s of subs) for (const def of CHECKS.filter((c) => c.appliesTo(s))) {
      const v = await judge(def, s, async () => io);
      expect(["PASS", "FAIL", "UNSURE", "NOT_CHECKED"]).toContain(v.answer);
      expect(v.summary.length).toBeGreaterThan(10);
      expect(v.evidence.length).toBeGreaterThan(0);
      expect(v.notCovered.length).toBeGreaterThan(0);
    }
    expect(CHECKS.map((c) => [c.id, c.version])).toEqual([["startFrame", 1], ["mediaShape", 1], ["noSpeech", 1], ["lineWords", 1]]);
  });

  it("FR-CHK-02: a check that throws gives NOT CHECKED, never PASS", async () => {
    const v = await run("mediaShape", subject(), fakeIO({ scanVideo: async () => { throw new Error("decoder blew up"); } }));
    expect(v.answer).toBe("NOT_CHECKED");
    expect(v.summary).toContain("decoder blew up");
    const gone = await run("mediaShape", subject(), fakeIO({ scanVideo: async () => { throw new Error("No such file or directory: C:/clips/a.mp4"); } }));
    expect(gone.summary).toContain("the file is missing");
  });

  it("FR-CHK-02: a missing worker gives NOT CHECKED with the reason", async () => {
    const v = await run("mediaShape", subject(), fakeIO({ scanVideo: async () => { throw new KernelError("WORKER_UNAVAILABLE", "The Python worker is not running."); } }));
    expect(v).toMatchObject({ answer: "NOT_CHECKED" });
    expect(v.summary).toContain("the worker is not running");
    // a timeout and a cancel are NOT_CHECKED too
    const never = fakeIO({ scanVideo: () => new Promise(() => {}) });
    const t = await judge(checkById("mediaShape")!, subject(), async () => never, { timeoutMs: 20 });
    expect(t.answer).toBe("NOT_CHECKED");
    expect(t.summary).toContain("timed out after");
    const ac = new AbortController();
    const p = judge(checkById("mediaShape")!, subject(), async () => never, { signal: ac.signal });
    ac.abort();
    expect((await p).summary).toContain("cancelled");
  });

  it("FR-CHK-05: a clip whose first frame differs from the approved frame fails", async () => {
    const s = subject({ expect: { startFramePath: "C:/f.jpg" } });
    expect((await run("startFrame", s, fakeIO({ compareImages: async () => ({ diff: 0.3, hamming: 30, aSize: [1, 1], bSize: [1, 1] }) }))).answer).toBe("FAIL");
    expect((await run("startFrame", s, fakeIO({ compareImages: async () => ({ diff: 0.02, hamming: 3, aSize: [1, 1], bSize: [1, 1] }) }))).answer).toBe("PASS");
    expect((await run("startFrame", s, fakeIO({ compareImages: async () => ({ diff: 0.1, hamming: 14, aSize: [1, 1], bSize: [1, 1] }) }))).answer).toBe("UNSURE");
    expect(checkById("startFrame")!.appliesTo(subject())).toBe(false); // no approved frame, no check
  });

  it("FR-CHK-06: speech in a silent b-roll fails with the words heard", async () => {
    const s = subject({ expect: { silent: true } });
    const w = (text: string, prob?: number) => ({ text, start: 1, end: 1.3, ...(prob === undefined ? {} : { prob }) });
    const talk = await run("noSpeech", s, fakeIO({ transcribeFile: async () => ({ words: [w("buy", 0.9), w("now", 0.8)], durationSec: 6, language: "en" }) }));
    expect(talk.answer).toBe("FAIL");
    expect(talk.summary).toContain("buy now");
    expect((await run("noSpeech", s)).answer).toBe("PASS");
    expect((await run("noSpeech", s, fakeIO({ transcribeFile: async () => ({ words: [w("ah", 0.9)], durationSec: 6, language: "en" }) }))).answer).toBe("UNSURE");
    expect((await run("noSpeech", s, fakeIO({ transcribeFile: async () => ({ words: [w("a", 0.2), w("b", 0.1)], durationSec: 6, language: "en" }) }))).answer).toBe("UNSURE");
    expect(checkById("noSpeech")!.appliesTo(subject())).toBe(false);
  });

  it("FR-CHK-06: a take that drops a script word fails; a lead-in is allowed", async () => {
    const s = subject({ part: "line", expect: { words: "Don't wait — it's time." } });
    const say = (t: string) => fakeIO({ transcribeFile: async () => ({ words: t.split(" ").map((x, i) => ({ text: x, start: i, end: i + 0.5 })), durationSec: 3, language: "en" }) });
    expect((await run("lineWords", s, say("dont wait its time"))).answer).toBe("PASS");
    const lead = await run("lineWords", s, say("okay so dont wait its time"));
    expect(lead.answer).toBe("PASS");
    expect(lead.summary).toContain("okay so");
    const dropped = await run("lineWords", s, say("dont its time"));
    expect(dropped.answer).toBe("FAIL");
    expect(dropped.summary).toContain("wait");
    expect((await run("lineWords", s, say("dont wait its time please"))).answer).toBe("UNSURE");
    expect((await run("lineWords", s, say("one two three four five dont wait its time"))).answer).toBe("UNSURE"); // five words are extras, not a lead-in
  });

  it("FR-CHK-11: a black or frozen stretch fails; a wrong length fails; a wrong aspect fails", async () => {
    const e = { seconds: 6, aspect: "9:16" };
    const shape = (scan: Partial<typeof scanOk>, expect = e) => run("mediaShape", subject({ expect }), fakeIO({ scanVideo: async () => ({ ...scanOk, ...scan }) }));
    expect((await shape({})).answer).toBe("PASS");
    const black = await shape({ black: [{ start: 2, end: 3 }] });
    expect(black.answer).toBe("FAIL");
    expect(black.summary).toContain("black");
    expect((await shape({ frozen: [{ start: 4, end: 5 }] })).answer).toBe("FAIL");
    expect((await shape({ durationSec: 4 })).answer).toBe("FAIL");
    expect((await shape({ durationSec: 6.4 })).answer).toBe("PASS"); // inside max(0.5 s, 15 %)
    expect((await shape({ width: 1280, height: 720 })).answer).toBe("FAIL");
    const unplanned = await shape({}, { aspect: "9:16" } as typeof e);
    expect(unplanned.answer).toBe("UNSURE");
    expect(unplanned.notCovered).toContain("length not planned");
  });
});

describe("known examples and calibration", () => {
  const ex = (id: string, expected: Example["expected"]): Example => ({ id, checkId: "mediaShape", kind: "seeded", expected, subject: subject(), createdAt: 1 });

  it("FR-CHK-03: calibration counts right answers on good and bad examples and lists the bad ones let through", () => {
    const examples = [ex("g1", "PASS"), ex("g2", "PASS"), ex("b1", "FAIL"), ex("b2", "FAIL"), ex("b3", "FAIL"), ex("b4", "FAIL")];
    const answers = new Map<string, Verdict["answer"]>([["g1", "PASS"], ["g2", "FAIL"], ["b1", "FAIL"], ["b2", "PASS"], ["b3", "UNSURE"], ["b4", "NOT_CHECKED"]]);
    const c = scoreCalibration({ checkId: "mediaShape", version: 1, at: 5, examples, answers });
    expect(c.good).toEqual({ right: 1, total: 2 });
    expect(c.bad).toEqual({ right: 1, total: 4 });
    expect(c.letThrough).toEqual(["b2"]); // UNSURE is neither right nor let through
    expect(c.unsure).toBe(1);
    expect(c.notChecked).toBe(1);
  });

  it("NFR-HON-01: check.list shows each check's measured accuracy", async () => {
    const { bus, host } = makeHost(fakeIO());
    await host.activateAll();
    const before = val<{ checks: CheckInfo[] }>(await bus.dispatch("check.list", {}, { source: "agent" }));
    expect(before.checks.map((c) => c.id)).toEqual(["startFrame", "mediaShape", "noSpeech", "lineWords"]);
    expect(before.checks.every((c) => c.accuracy === undefined && c.notCovered.length > 0)).toBe(true);

    // a good clip, and a bad one whose scan shows a black stretch (the fake scans by path)
    const io = fakeIO({ scanVideo: async (p) => (p.path.includes("bad") ? { ...scanOk, black: [{ start: 1, end: 2 }] } : scanOk) });
    const h2 = makeHost(io);
    await h2.host.activateAll();
    const good = subject({ path: "C:/clips/good.mp4", expect: { seconds: 6 } });
    const bad = subject({ takeId: "t2", path: "C:/clips/bad.mp4", expect: { seconds: 6 } });
    expect(val<{ created: number }>(await h2.bus.dispatch("check.addExamples", { examples: [
      { subject: good, checkId: "mediaShape", expected: "PASS", kind: "approved" },
      { subject: bad, checkId: "mediaShape", expected: "FAIL", kind: "flagged", note: "a kit flagged it" },
    ] }, { source: "agent" })).created).toBe(2);
    expect(val<{ total: number }>(await h2.bus.dispatch("check.examples", { checkId: "mediaShape" }, { source: "agent" })).total).toBe(2);
    const { runId } = val<{ runId: string }>(await h2.bus.dispatch("check.calibrate", { checkId: "mediaShape" }, { source: "agent" }));
    expect(runId).toBeTruthy();
    await vi.waitFor(async () => {
      const l = val<{ checks: CheckInfo[] }>(await h2.bus.dispatch("check.list", {}, { source: "agent" }));
      expect(l.checks.find((c) => c.id === "mediaShape")!.accuracy).toMatchObject({ good: { right: 1, total: 1 }, bad: { right: 1, total: 1 }, letThrough: [] });
    });
  });
});

describe("honest accuracy", () => {
  it("NFR-HON-01: a calibration that could not check anything never replaces the measured accuracy", async () => {
    let down = false;
    const io = fakeIO({ scanVideo: async () => { if (down) throw new KernelError("WORKER_UNAVAILABLE", "The Python worker is not running."); return scanOk; } });
    const { bus, host } = makeHost(io);
    await host.activateAll();
    const infoOf = async () => val<{ checks: CheckInfo[] }>(await bus.dispatch("check.list", {}, { source: "agent" })).checks;
    // nothing to measure yet: a calibration with no examples must not turn "never measured" into 0 of 0
    val(await bus.dispatch("check.calibrate", { checkId: "lineWords" }, { source: "agent" }));
    await vi.waitFor(async () => expect((await infoOf()).find((c) => c.id === "lineWords")!.lastAttempt?.reason).toBe("no known examples"));
    expect((await infoOf()).find((c) => c.id === "lineWords")!.accuracy).toBeUndefined();
    // a real measurement, then a run with the worker down
    val(await bus.dispatch("check.addExamples", { examples: [{ subject: subject({ planId: "p-hon", expect: { seconds: 6 } }), checkId: "mediaShape", expected: "PASS", kind: "approved" }] }, { source: "agent" }));
    val(await bus.dispatch("check.calibrate", { checkId: "mediaShape" }, { source: "agent" }));
    await vi.waitFor(async () => expect((await infoOf()).find((c) => c.id === "mediaShape")!.accuracy?.complete).toBe(true));
    const measured = (await infoOf()).find((c) => c.id === "mediaShape")!.accuracy!;
    down = true;
    val(await bus.dispatch("check.calibrate", { checkId: "mediaShape" }, { source: "agent" }));
    await vi.waitFor(async () => expect((await infoOf()).find((c) => c.id === "mediaShape")!.lastAttempt).toBeDefined());
    const after = (await infoOf()).find((c) => c.id === "mediaShape")!;
    expect(after.accuracy).toEqual(measured);
    expect(after.lastAttempt).toMatchObject({ complete: false, notChecked: expect.any(Number) });
    expect(after.lastAttempt!.reason).toContain("the worker is not running");
  });
});

describe("check.run through the host", () => {
  it("one run stores a verdict per applicable check and announces each", async () => {
    const { bus, hub, host } = makeHost(fakeIO());
    await host.activateAll();
    const seen: unknown[] = [];
    hub.on("check.verdict", (e) => seen.push(e.payload));
    const r = val<{ runId: string; queued: number }>(await bus.dispatch("check.run", { subjects: [subject({ planId: "p-run", expect: { seconds: 6, silent: true } })] }, { source: "agent" }));
    expect(r.queued).toBe(2); // mediaShape + noSpeech
    const page = await waitForVerdicts(bus, 2, "p-run");
    expect(page.items.map((v) => v.checkId).sort()).toEqual(["mediaShape", "noSpeech"]);
    expect(page.items.every((v) => v.runId === r.runId && v.planId === "p-run" && v.takeId === "t1")).toBe(true);
    await vi.waitFor(() => expect(seen).toHaveLength(2));
  });

  it("FR-CHK-02: without a worker every verdict is NOT CHECKED and says why", async () => {
    const { bus, host } = makeHost(null); // the real io: no Tauri in Node
    await host.activateAll();
    val(await bus.dispatch("check.run", { subjects: [subject({ planId: "p-none", expect: { seconds: 6 } })] }, { source: "agent" }));
    const page = await waitForVerdicts(bus, 1, "p-none");
    expect(page.items[0].answer).toBe("NOT_CHECKED");
    expect(page.items[0].summary).toContain("the worker is not running");
  });

  it("check.seed makes approved and bad examples (black, freeze, cut, wrongStart)", async () => {
    const { bus, host } = makeHost(fakeIO());
    await host.activateAll();
    const a = subject({ takeId: "a", expect: { seconds: 6, startFramePath: "C:/fa.jpg" } });
    const b = subject({ takeId: "b", expect: { seconds: 6, startFramePath: "C:/fb.jpg" } });
    const { created } = val<{ created: number }>(await bus.dispatch("check.seed", { subjects: [a, b] }, { source: "agent" }));
    // per subject: approved for startFrame + mediaShape (2) + black, freeze, cut, wrongStart (4) = 6 each
    expect(created).toBe(12);
    const { examples } = val<{ examples: Example[] }>(await bus.dispatch("check.examples", {}, { source: "agent" }));
    expect(examples.filter((e) => e.kind === "approved").every((e) => e.expected === "PASS")).toBe(true);
    const wrong = examples.find((e) => e.subject.takeId === "a~wrongStart")!;
    expect(wrong).toMatchObject({ checkId: "startFrame", expected: "FAIL" });
    expect(wrong.subject.expect.startFramePath).toBe("C:/fb.jpg");
    expect(examples.filter((e) => e.kind === "seeded" && e.checkId === "mediaShape").every((e) => e.expected === "FAIL" && e.subject.path.startsWith("C:/ex/"))).toBe(true);
  });
});

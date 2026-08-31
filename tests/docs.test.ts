import { describe, expect, it } from "vitest";
import {
  addMark,
  autoStructure,
  mergeLines,
  refindMarks,
  splitLineAt,
  toggleQueryToken,
  buildIndexes,
  classifyParas,
  structureBlocks,
  linePrompt,
  copyString,
  docxXmlToLines,
  lineJson,
  lineSegments,
  lineWordCount,
  removeMark,
  wordLevel,
} from "../src/docs/docsCore";
import type { DocGroup, DocLine } from "../src/docs/types";

const mkLine = (over: Partial<DocLine>): DocLine => ({
  id: "l1",
  text: "microplastics bacteria and viruses build up over time",
  brolls: [],
  leftExtras: [],
  rightExtras: [],
  durationSec: 8,
  model: "veo-3.1",
  ...over,
});

describe("docx parsing", () => {
  it("extracts paragraph text from runs, tabs and entities", () => {
    const xml = `<w:p><w:r><w:t>Hello</w:t></w:r><w:tab/><w:r><w:t xml:space="preserve">world &amp; co</w:t></w:r></w:p><w:p></w:p><w:p><w:r><w:t>Second line</w:t></w:r></w:p>`;
    expect(docxXmlToLines(xml)).toEqual(["Hello world & co", "Second line"]);
  });
});

describe("indexing", () => {
  it("numbers hooks and paragraphs independently, lines within groups, plus document order", () => {
    const groups: DocGroup[] = [
      { id: "g1", kind: "hook", lines: [mkLine({ id: "a" }), mkLine({ id: "b" })] },
      { id: "g2", kind: "paragraph", lines: [mkLine({ id: "c" })] },
      { id: "g3", kind: "hook", lines: [mkLine({ id: "d" })] },
      { id: "g4", kind: "paragraph", lines: [mkLine({ id: "e" })] },
    ];
    const idx = buildIndexes(groups);
    expect(idx.get("a")!.full).toBe("H1-L1");
    expect(idx.get("b")!.full).toBe("H1-L2");
    expect(idx.get("c")!.full).toBe("P1-L1");
    expect(idx.get("d")!.full).toBe("H2-L1");
    expect(idx.get("e")!.full).toBe("P2-L1");
    expect(idx.get("e")!.documentLine).toBe(5);
  });
});

describe("word counts & slider levels", () => {
  it("counts extras + line together; levels follow the two ranges", () => {
    const line = mkLine({ leftExtras: ["Listen,"], rightExtras: ["you see."] });
    expect(lineWordCount(line)).toBe(8 + 1 + 2);
    expect(wordLevel(10, 12, 20)).toBe("under"); // below range → yellow
    expect(wordLevel(13, 12, 20)).toBe("ok"); // in range → green
    expect(wordLevel(21, 12, 20)).toBe("over"); // above → red
  });
});

describe("b-roll marks", () => {
  it("adds occurrence-ordered marks, rejects overlaps, removes on demand", () => {
    let line = mkLine({});
    line = addMark(line, "m2", 14, 22)!; // "bacteria"
    line = addMark(line, "m1", 0, 13)!; // "microplastics"
    expect(line.brolls.map((m) => m.text)).toEqual(["microplastics", "bacteria"]);
    expect(addMark(line, "m3", 10, 18)).toBeNull(); // overlaps both
    const segs = lineSegments(line);
    expect(segs.filter((s) => s.mark)).toHaveLength(2);
    expect(segs.map((s) => s.text).join("")).toBe(line.text);
    line = removeMark(line, "m1");
    expect(line.brolls.map((m) => m.text)).toEqual(["bacteria"]);
  });

  it("trims selections to real words", () => {
    const line = addMark(mkLine({}), "m", 13, 23)!; // " bacteria " with spaces
    expect(line.brolls[0].text).toBe("bacteria");
  });
});

describe("output contract", () => {
  it("copy string carries index + bare line; JSON keeps extras separate and brolls ordered", () => {
    let line = mkLine({ leftExtras: ["And"], rightExtras: ["okay?"] });
    line = addMark(line, "m1", 23, 26)!; // "and" — wait, mark "viruses"
    line = removeMark(line, "m1");
    line = addMark(line, "v", 27, 34)!; // "viruses"
    line = addMark(line, "b", 14, 22)!; // "bacteria"
    const groups: DocGroup[] = [{ id: "g", kind: "paragraph", lines: [line] }];
    const idx = buildIndexes(groups).get(line.id)!;
    expect(copyString(idx, line)).toBe(`P1-L1 - ${line.text}`);
    const json = lineJson(idx, "paragraph", line);
    expect(json.line).toBe(line.text);
    expect(json.leftExtras).toEqual(["And"]);
    expect(json.rightExtras).toEqual(["okay?"]);
    expect(json.brolls.map((b) => [b.order, b.text])).toEqual([
      [1, "bacteria"],
      [2, "viruses"],
    ]);
    expect(json.order.documentLine).toBe(1);
    expect(json.words).toBe(lineWordCount(line));
  });
});

describe("auto-structure (built from the real sample scripts)", () => {
  const P = (text: string, strong = false) => ({ text, strong });

  it("heading-style sections: HOOK n paragraphs then BODY with many lines", () => {
    const r = autoStructure([
      P("HOOK 1", true),
      P("Never eat these three fishes."),
      P("HOOK 2", true),
      P("These three fishes are banned in the Amish community. Here's why."),
      P("BODY", true),
      P("First is tilapia. In the industrial world, these are bottom feeders raised in overcrowded, filthy pens and fed a diet of waste products every day."),
      P("Most Americans are eating this toxic fish daily."),
    ]);
    expect(r.groups.map((g) => g.kind)).toEqual(["hook", "hook", "paragraph"]);
    expect(r.groups[0].lines).toEqual(["Never eat these three fishes."]);
    // blocks are never auto-split — one source block is one line
    expect(r.groups[1].lines).toEqual(["These three fishes are banned in the Amish community. Here's why."]);
    expect(r.groups[2].lines.length).toBe(2);
    expect(r.groups[2].lines[0]).toBe(
      "First is tilapia. In the industrial world, these are bottom feeders raised in overcrowded, filthy pens and fed a diet of waste products every day.",
    );
    expect(r.used).toHaveLength(7);
  });

  it("bold headers glued to content: 'HOOK 1This…' and 'BODYFirst, apples…'", () => {
    const r = autoStructure([
      P("HOOK 1This will break down everything trapped in your gut.", true),
      P("HOOK 3This will flush everything out of your body.", true),
      P("BODYFirst, apples. On the farm, we pick them and eat them fresh every single morning before the work starts. In the store, they are coated in wax and pesticide residue.", true),
    ]);
    expect(r.groups.map((g) => g.kind)).toEqual(["hook", "hook", "paragraph"]);
    expect(r.groups[0].lines).toEqual(["This will break down everything trapped in your gut."]);
    expect(r.groups[2].lines[0]).toBe(
      "First, apples. On the farm, we pick them and eat them fresh every single morning before the work starts. In the store, they are coated in wax and pesticide residue.",
    );
  });

  it("colon + parenthetical + quoted content: 'HOOK 1: \"…\"' and 'BODY (VO):'", () => {
    const r = autoStructure([
      P('HOOK 1: "This number is how many hours the average American went without power."', true),
      P("BODY (VO):", true),
      P('"Look at the trend line — outages are getting longer."'),
    ]);
    expect(r.groups[0].kind).toBe("hook");
    expect(r.groups[0].lines).toEqual(["This number is how many hours the average American went without power."]);
    expect(r.groups[1].lines).toEqual(["Look at the trend line — outages are getting longer."]);
  });

  it("bare HOOKS list: each following paragraph becomes its own hook group", () => {
    const r = autoStructure([
      P("HOOKS", true),
      P("First alternate hook."),
      P("Second alternate hook."),
      P("BODY", true),
      P("The actual script."),
    ]);
    expect(r.groups.map((g) => g.kind)).toEqual(["hook", "hook", "paragraph"]);
    expect(r.groups[1].lines).toEqual(["Second alternate hook."]);
  });

  it("content merely STARTING with 'hook' is not a header; header-free docs stay manual", () => {
    const r = autoStructure([P("Hook them with a bold claim in the first second.")]);
    expect(r.groups).toEqual([]);
    expect(r.used).toEqual([]);
  });
});


describe("live editing math", () => {
  it("refindMarks relocates marks after edits and drops deleted ones", () => {
    let line = mkLine({});
    line = addMark(line, "b", 14, 22)!; // bacteria
    line = addMark(line, "v", 27, 34)!; // viruses
    const edited = "NEW intro bacteria still here and viruses too";
    const marks = refindMarks(edited, line.brolls);
    expect(marks.map((m) => m.text)).toEqual(["bacteria", "viruses"]);
    expect(edited.slice(marks[0].start, marks[0].end)).toBe("bacteria");
    expect(refindMarks("bacteria only", line.brolls).map((m) => m.text)).toEqual(["bacteria"]);
  });

  it("mergeLines appends and shifts the absorbed line's marks (frames ride along)", () => {
    const a = addMark(mkLine({ id: "a", text: "keep the first part" }), "m1", 9, 14)!; // "first"
    let b = mkLine({ id: "b", text: "  bacteria arrives" });
    b = addMark(b, "m2", 2, 10)!;
    b.brolls[0].clip = { itemId: "it1", name: "clip" };
    const merged = mergeLines(a, b);
    expect(merged.text).toBe("keep the first part bacteria arrives");
    expect(merged.brolls.map((m) => merged.text.slice(m.start, m.end))).toEqual(["first", "bacteria"]);
    expect(merged.brolls[1].clip?.itemId).toBe("it1");
  });

  it("splitLineAt partitions marks and drops the straddler", () => {
    let line = mkLine({ text: "alpha beta gamma delta" });
    line = addMark(line, "m1", 0, 5)!; // alpha
    line = addMark(line, "m2", 11, 16)!; // gamma
    const parts = splitLineAt(line, 10, "newid"); // cut inside " beta|gamma"? offset 10 = after "beta"
    expect(parts).not.toBeNull();
    const [head, tail] = parts!;
    expect(head.text).toBe("alpha beta");
    expect(tail.text).toBe("gamma delta");
    expect(head.brolls.map((m) => m.text)).toEqual(["alpha"]);
    expect(tail.brolls.map((m) => m.text)).toEqual(["gamma"]);
    expect(tail.text.slice(tail.brolls[0].start, tail.brolls[0].end)).toBe("gamma");
    expect(splitLineAt(line, 0, "x")).toBeNull();
  });
});

describe("mini-library query tokens", () => {
  it("toggles @category / #tag tokens in and out of the query", () => {
    expect(toggleQueryToken("", "@organs")).toBe("@organs");
    expect(toggleQueryToken("@organs gut", "@organs")).toBe("gut");
    expect(toggleQueryToken("gut", "#closeup")).toBe("gut #closeup");
  });
});

describe("per-row classification (structure editor gutter)", () => {
  const P = (text: string, strong = false) => ({ text, strong });
  it("labels headers, lines with running indexes, sentence splits, and unused rows", () => {
    const rows = classifyParas([
      P("Intro junk nobody claimed"),
      P("HOOK 1", true),
      P("Never eat these three fishes."),
      P("HOOK 2This will flush everything.", true),
      P("BODY", true),
      P("First is tilapia. In the industrial world these are bottom feeders raised in filthy pens and fed waste products daily so most Americans eat toxins."),
      P("Second is salmon."),
    ]);
    expect(rows.map((r) => r.role)).toEqual([
      "unused",
      "hookHeader",
      "hookLine",
      "hookHeader",
      "paraHeader",
      "paraLine",
      "paraLine",
    ]);
    expect(rows[1].label).toBe("H1");
    expect(rows[2].label).toBe("H1-L1");
    expect(rows[3].label).toBe("H2-L1");
    expect(rows[5].label).toBe("P1-L1"); // blocks never auto-split
    expect(rows[6].label).toBe("P1-L2");
  });
});

describe("structureBlocks (text-editor routing)", () => {
  const P = (text: string) => ({ text, strong: false });
  it("routes blocks by assignment; unrouted blocks follow the current group", () => {
    const { groups } = structureBlocks(
      [
        P("HOOK 1 Five foods Amish people never buy."),
        P("HOOK 2 Look normal but banned."),
        P("First, apples. They coat them in wax."),
        P("Second, watermelon."),
        P("God put seeds in fruit."),
        P("And finally, milk."),
      ],
      [null, null, { kind: "paragraph-new" }, null, { kind: "paragraph-new" }, { kind: "hook", n: 2 }],
    );
    expect(groups.map((g) => g.kind)).toEqual(["hook", "hook", "paragraph", "paragraph"]);
    expect(groups[2].lineTexts).toEqual(["First, apples. They coat them in wax.", "Second, watermelon."]);
    expect(groups[3].lineTexts).toEqual(["God put seeds in fruit."]);
    expect(groups[1].lineTexts).toEqual(["Look normal but banned.", "And finally, milk."]);
  });
  it("hook-new appends a fresh hook group", () => {
    const { groups } = structureBlocks([P("A"), P("B")], [{ kind: "hook-new" }, { kind: "hook-new" }]);
    expect(groups.map((g) => g.kind)).toEqual(["hook", "hook"]);
    expect(groups[1].lineTexts).toEqual(["B"]);
  });
});


describe("linePrompt", () => {
  it("prepends the master prompt and the voice tag, quoting the line", () => {
    expect(linePrompt({ text: "Claymation woman in a kitchen.", voice: "she" }, "Never eat tilapia.")).toBe(
      'Claymation woman in a kitchen. She says: "Never eat tilapia."',
    );
    expect(linePrompt({ text: "Old farmer, warm light.", voice: "he" }, "First, apples.")).toBe(
      'Old farmer, warm light. He says: "First, apples."',
    );
    expect(linePrompt(undefined, "Hello.")).toBe('She says: "Hello."');
  });
});

describe("canvas pipeline specs", () => {
  it("composes UGC prompts from master prompt + voice + spoken line with extras", async () => {
    const { ugcSpecs } = await import("../src/docs/canvasBuilder");
    const doc = {
      name: "t",
      masterPrompts: [{ id: "mp", name: "MP", text: "Claymation woman.", voice: "she" }],
      groups: [
        {
          id: "g1",
          kind: "hook",
          lines: [
            {
              id: "l1",
              text: "Never eat tilapia.",
              leftExtras: ["And"],
              rightExtras: ["okay?"],
              brolls: [],
              durationSec: 6,
              model: "omni",
            },
          ],
        },
      ],
    } as never;
    const specs = ugcSpecs(doc);
    expect(specs).toHaveLength(1);
    expect(specs[0].prompt).toBe('Claymation woman. She says: "And Never eat tilapia. okay?"');
    expect(specs[0].videoModel).toBe("omni-flash");
    expect(specs[0].durationSec).toBe(6);
    expect(specs[0].label).toBe("H1-L1");
  }, 20000); // canvasBuilder's dynamic import pulls a heavy graph — 5s flakes under full-suite load (the Phase 8 lesson)

  it("b-roll specs: assigned clips become clip specs, bare marks become gen specs", async () => {
    const { brollSpecs } = await import("../src/docs/canvasBuilder");
    const doc = {
      groups: [
        {
          id: "g",
          kind: "paragraph",
          lines: [
            {
              id: "l",
              text: "x",
              leftExtras: [],
              rightExtras: [],
              durationSec: 8,
              model: "veo-3.1",
              brolls: [
                { id: "m1", text: "wax coating", clip: { itemId: "it1", name: "clip", posterKey: "p" } },
                { id: "m2", text: "gut lining" },
              ],
            },
          ],
        },
      ],
    } as never;
    const items = {
      it1: { id: "it1", name: "clip.mp4", locations: [{ rootId: "r1", relPath: "clip.mp4", absPath: "C:/lib/clip.mp4" }], posterKey: "p" },
    } as never;
    const roots = [{ id: "r1", path: "C:/lib", name: "lib", addedAt: 0 }] as never;
    const specs = brollSpecs(doc, items, roots);
    expect(specs.map((s) => s.kind)).toEqual(["clip", "gen"]);
    expect(specs[0]).toMatchObject({ path: "C:/lib/clip.mp4", name: "clip.mp4" });
    expect(specs[1]).toMatchObject({ prompt: "gut lining" });
  });
});

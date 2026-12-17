/**
 * Knowledge that travels to another computer.
 *
 *   knowledge.exportPack   writes a `pack/1` JSON file: the ACTIVE rules and
 *                          the brand packs in a scope (all of them without
 *                          one). A stored picture does not travel (its handle
 *                          names this computer's store): a fact's evidence
 *                          keeps its path, who gave it and from when.
 *   knowledge.importPack   reads one. An imported pack never activates
 *                          anything: every rule arrives `proposed` (a rule
 *                          already here — same id or same ref — is skipped);
 *                          a brand that is new here arrives with its products
 *                          and every fact PROPOSED, and with no accounts and
 *                          the default cut (only a person ties an account or
 *                          changes the cut, `knowledge.setBrand`); a brand
 *                          whose name exists here is never overwritten. Each
 *                          brand of the pack also leaves ONE proposal record
 *                          (kind fact, scope brand) saying what the pack held
 *                          and what a person still has to set.
 *   knowledge.exportSkill  writes a SKILL.md in Agent-Skills format: front
 *                          matter `name` / `description`, then the active
 *                          rules in the scope grouped by binding, each with
 *                          its text, the author's words and its date.
 *
 * Files are read and written only inside the desktop app (`files.ts`); a file
 * already there is never written over unless the caller says `replace` — and
 * only a person may say it (`checkReplace`: FORBIDDEN for every other source).
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import {
  BINDINGS,
  BrandPackSchema,
  KnowledgeRecordSchema,
  ScopeSchema,
  type BrandPack,
  type KnowledgeRecord,
} from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import { checkedBinding } from "./binding";
import { brandSlug, findBrand } from "./brands";
import { readKnowledgeFile, writeKnowledgeFile } from "./files";
import { localDay } from "./lessons";
import type { KnowledgeRepo } from "./repo";

export const PACK_SCHEMA = "pack/1";
type Scope = KnowledgeRecord["scope"];

export const PackFileSchema = z.object({
  schema: z.literal(PACK_SCHEMA),
  exportedAt: z.number(),
  scope: ScopeSchema.nullable().default(null),
  rules: z.array(z.unknown()).default([]),
  brands: z.array(z.unknown()).default([]),
});

// ── pure helpers ───────────────────────────────────────────────────────

const norm = (s: string | undefined): string => (s ?? "").trim().toLowerCase();

/** a record belongs to a scope's pack: every global record, and those of the scope's level whose target matches (any target when the scope names none) */
export function inPackScope(r: Pick<KnowledgeRecord, "scope">, scope: Scope | null | undefined): boolean {
  if (!scope || r.scope.level === "global") return true;
  if (r.scope.level !== scope.level) return false;
  return !scope.target?.trim() || !r.scope.target?.trim() || norm(r.scope.target) === norm(scope.target);
}

/** the active rules of a pack or skill file, oldest first */
export function packRules(records: readonly KnowledgeRecord[], scope: Scope | null | undefined, stage?: string): KnowledgeRecord[] {
  return records
    .filter((r) => r.kind === "rule" && r.status === "active" && inPackScope(r, scope))
    .filter((r) => stage === undefined || r.binding.stage === undefined || r.binding.stage === stage)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** the brand packs a scope takes: all without a scope; a brand scope its brand; a product scope the brands that make it; other scopes none */
export function packBrands(brands: readonly BrandPack[], scope: Scope | null | undefined): BrandPack[] {
  if (!scope) return [...brands];
  const target = scope.target?.trim();
  if (scope.level === "brand") return target ? brands.filter((b) => b.id === brandSlug(target)) : [...brands];
  if (scope.level === "product") return target ? brands.filter((b) => b.products.some((p) => p.id === brandSlug(target))) : [...brands];
  return [];
}

/** a brand pack as it travels: a stored picture's handle stays behind */
function travelling(b: BrandPack): BrandPack {
  return {
    ...b,
    products: b.products.map((p) => ({
      ...p,
      facts: p.facts.map((f) => {
        if (!f.evidence?.handle) return f;
        const { handle: _left, ...evidence } = f.evidence;
        return { ...f, evidence };
      }),
    })),
  };
}

export function packFile(records: readonly KnowledgeRecord[], brands: readonly BrandPack[], scope: Scope | null | undefined, at: number) {
  return { schema: PACK_SCHEMA, exportedAt: at, scope: scope ?? null, rules: packRules(records, scope), brands: packBrands(brands, scope).map(travelling) };
}

export const scopeWords = (s: Scope | null | undefined): string => (!s || s.level === "global" ? "every ad" : `${s.level} ${s.target?.trim() || "(any)"}`);

const BINDING_HEADINGS: Record<(typeof BINDINGS)[number], string> = {
  default: "Defaults — the app simply does these",
  refusal: "Refusals — the app says no",
  check: "Checks — the app tests these and shows evidence",
  gate: "Gates — a person decides",
  guidance: "Guidance — sentences to follow",
};

/** an Agent-Skills name: lower case letters, digits and hyphens, at most 64 characters */
export function skillName(scope: Scope, stage?: string): string {
  const parts = ["rules", scope.level, scope.level === "global" ? "" : brandSlug(scope.target ?? ""), stage ? brandSlug(stage) : ""].filter(Boolean);
  return parts.join("-").slice(0, 64).replace(/-+$/g, "");
}

const noTags = (s: string) => s.replace(/[<>]/g, "");

/** the SKILL.md text: front matter, then the rules grouped by binding (pure) */
export function skillMarkdown(rules: readonly KnowledgeRecord[], scope: Scope, stage: string | undefined, at: number): string {
  const day = localDay(at);
  const where = scopeWords(scope);
  const description = noTags(
    `The rules B-Roll Canvas holds for ${where}${stage ? ` at the ${stage} stage` : ""}: ${rules.length} active rule${rules.length === 1 ? "" : "s"}, written ${day}. Use it when planning, making or checking an ad for ${where}.`,
  );
  const out: string[] = ["---", `name: ${skillName(scope, stage)}`, `description: ${JSON.stringify(description)}`, "---", "", `# Rules for ${where}${stage ? ` (${stage} stage)` : ""}`, ""];
  out.push(`Written from the app's knowledge store on ${day}: the ${rules.length} active rule${rules.length === 1 ? "" : "s"} for ${where}, grouped by what enforces them. A person accepted every one of them. Edit the rules in the app (the Knowledge tab) and write this file again — never edit it by hand.`, "");
  if (rules.length === 0) out.push("No active rule applies here yet.", "");
  for (const b of BINDINGS) {
    const group = rules.filter((r) => r.binding.kind === b);
    if (group.length === 0) continue;
    out.push(`## ${BINDING_HEADINGS[b]}`, "");
    for (const r of group) {
      out.push(`### ${r.title}`, "", r.text, "");
      for (const w of r.words) out.push(`> ${w.quote.replace(/\n+/g, " ")}${w.date ? ` (${w.date})` : ""}`, "");
      const how = r.binding.ruleKind ? `${r.binding.ruleKind} ${JSON.stringify(r.binding.blanks)}` : "a sentence";
      const stageNote = r.binding.stage ? ` · Stage: ${r.binding.stage}` : "";
      out.push(`- Date: ${r.date ?? localDay(r.acceptedAt ?? r.createdAt)} · Scope: ${scopeWords(r.scope)} · Enforced by: ${how}${stageNote}${r.source.codes.length ? ` · Codes: ${r.source.codes.join(", ")}` : ""}`, "");
    }
  }
  return out.join("\n");
}

function brandSummary(b: BrandPack, created: boolean): string {
  const facts = b.products.flatMap((p) => p.facts.map((f) => `${p.name}: ${f.key} = ${typeof f.value === "string" ? f.value : JSON.stringify(f.value)}${f.evidence?.from ? ` (from ${f.evidence.from})` : ""}`));
  const listed = facts.slice(0, 50).join("; ") + (facts.length > 50 ? `; and ${facts.length - 50} more` : "");
  const accounts = b.accounts.length ? b.accounts.map((a) => `${a.account} (${a.providerId})`).join(", ") : "none";
  const cut = `cut speed ${b.edit.speed}, no repeated clip ${b.edit.noRepeat ? "on" : "off"}`;
  return created
    ? `The pack brought the brand "${b.name}": ${b.products.length} product${b.products.length === 1 ? "" : "s"} and ${facts.length} fact${facts.length === 1 ? "" : "s"}, every fact a proposal until a person confirms it with evidence (Knowledge → Brands). Not set from the pack — a person sets them (Knowledge → Brands): accounts ${accounts}; ${cut}.`
    : `A pack offered the brand "${b.name}", which already exists here: nothing was changed. The pack holds: products ${b.products.map((p) => p.name).join(", ") || "none"}; facts ${listed || "none"}; accounts ${accounts}; ${cut}. A person adds what is right (Knowledge → Brands).`;
}

// ── commands ───────────────────────────────────────────────────────────

const PathParam = (ext: string, example: string) =>
  z
    .string()
    .trim()
    .min(1)
    .refine((p) => p.toLowerCase().endsWith(ext), { message: `the path must end in ${ext}` })
    .describe(`the file's path on this computer, ending in ${ext} (for example ${example})`);
const ReplaceParam = z.boolean().optional().describe("true = write over a file already at that path (a person only: FORBIDDEN for an agent); without it a file there is refused");

export function registerPackCommands(ctx: PluginContext, repo: KnowledgeRepo): void {
  ctx.commands.register(
    {
      name: "knowledge.exportPack",
      title: "Export a knowledge pack",
      description: "Write a pack/1 JSON file for another computer: the ACTIVE rules and the brand packs in a scope (without a scope: all of them). A file already at the path is refused unless replace is true, and only a person may replace a file (FORBIDDEN for an agent: name a new path). Answers how many rules and brands it holds.",
      params: z.object({
        path: PathParam(".json", "D:\\packs\\acme.json"),
        scope: ScopeSchema.optional().describe("only this scope: its level and target (global rules always come along); absent = everything"),
        replace: ReplaceParam,
      }),
      result: z.object({ path: z.string().describe("the file written"), rules: z.number().int().describe("active rules in the pack"), brands: z.number().int().describe("brand packs in the pack") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "change", // it writes a file on this computer
    },
    async ({ path, scope, replace }, cctx) => {
      const pack = packFile(await repo.all(), await repo.brands(), scope, Date.now());
      await writeKnowledgeFile(path, `${JSON.stringify(pack, null, 2)}\n`, { replace, by: cctx.source });
      ctx.log.info(`Knowledge pack written: ${pack.rules.length} rules, ${pack.brands.length} brands → ${path}`);
      return { path, rules: pack.rules.length, brands: pack.brands.length };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.importPack",
      title: "Import a knowledge pack",
      description: "Read a pack/1 JSON file. Nothing becomes active: every rule arrives PROPOSED (one already here is skipped); a brand new here arrives with its products and every fact proposed, without accounts and with the default cut; a brand whose name exists is never overwritten. Each brand also leaves one proposal record saying what the pack held.",
      params: z.object({ path: PathParam(".json", "D:\\packs\\acme.json") }),
      result: z.object({
        created: z.number().int().describe("rules stored as proposals"),
        skipped: z.number().int().describe("rules left out because the store already has them"),
        bad: z.number().int().describe("entries left out because they do not parse"),
        total: z.number().int().describe("rules the pack holds"),
        brandsCreated: z.array(z.string()).describe("brands that are new here (their facts are proposals)"),
        brandsOffered: z.array(z.string()).describe("brands that already exist here: nothing changed, a proposal record says what the pack held"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "change",
    },
    async ({ path }) => {
      const text = await readKnowledgeFile(path);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch (e) {
        throw new KernelError("BAD_PARAMS", `"${path}" is not JSON.`, e instanceof Error ? e.message : String(e));
      }
      const parsed = PackFileSchema.safeParse(json);
      if (!parsed.success) throw new KernelError("BAD_PARAMS", `"${path}" is not a pack/1 file.`, `knowledge.exportPack writes one. ${z.prettifyError(parsed.error)}`);
      const pack = parsed.data;
      const at = Date.now();
      let bad = 0;

      // rules: every one a proposal with a new id; its ref (else "pack:<its id>") decides whether it is already here
      const drafts: { origin: string; record: KnowledgeRecord }[] = [];
      for (const raw of pack.rules) {
        const r = KnowledgeRecordSchema.safeParse(raw);
        if (!r.success) {
          bad++;
          continue;
        }
        let binding: KnowledgeRecord["binding"];
        try {
          binding = checkedBinding(r.data.binding);
        } catch {
          bad++;
          continue;
        }
        const { acceptedAt: _accepted, ...rest } = r.data;
        const ref = r.data.source.ref ?? `pack:${r.data.id}`;
        drafts.push({ origin: r.data.id, record: { ...rest, id: newId("kn"), status: "proposed", binding, source: { ...r.data.source, ref, file: path }, createdAt: at, updatedAt: at } });
      }
      let skipped = 0;
      const brandsCreated: string[] = [];
      const brandsOffered: string[] = [];
      const brandRecords: KnowledgeRecord[] = [];
      const known = await repo.brands();
      for (const raw of pack.brands) {
        const b = BrandPackSchema.safeParse(raw);
        const id = b.success ? brandSlug(b.data.name) : "";
        if (!b.success || !id) {
          bad++;
          continue;
        }
        let created = false;
        if (!findBrand(known, b.data.name)) {
          await repo.updateBrand(id, (cur, now) => {
            if (cur) return null; // made meanwhile: never overwritten
            created = true;
            return BrandPackSchema.parse({
              schema: "brand/1",
              id,
              name: b.data.name,
              products: b.data.products.map((p) => ({ ...p, facts: p.facts.map(({ confirmedAt: _c, ...f }) => ({ ...f, status: "proposed" as const })) })),
              createdAt: now,
              updatedAt: now,
            });
          });
        }
        (created ? brandsCreated : brandsOffered).push(b.data.name);
        brandRecords.push(
          KnowledgeRecordSchema.parse({
            id: newId("kn"),
            kind: "fact",
            title: `Brand pack "${b.data.name}" from a pack`,
            text: brandSummary(b.data, created),
            words: [],
            status: "proposed",
            scope: { level: "brand", target: b.data.name },
            binding: { kind: "guidance", blanks: {} },
            source: { ref: `brandpack:${id}:${b.data.updatedAt}`, file: path, codes: [] },
            createdAt: at,
            updatedAt: at,
          }),
        );
      }
      const stored = await repo.insert((current) => {
        const ids = new Set(current.map((r) => r.id));
        const refs = new Set(current.map((r) => r.source.ref).filter((x): x is string => !!x));
        const out: KnowledgeRecord[] = [];
        for (const d of drafts) {
          const ref = d.record.source.ref!;
          if (ids.has(d.origin) || refs.has(ref)) {
            skipped++;
            continue;
          }
          refs.add(ref);
          out.push(d.record);
        }
        for (const rec of brandRecords) {
          if (refs.has(rec.source.ref!)) continue;
          refs.add(rec.source.ref!);
          out.push(rec);
        }
        return out;
      });
      const created = stored.filter((r) => r.kind === "rule").length;
      ctx.log.info(`Knowledge pack read from ${path}: ${created} rules proposed, ${skipped} already here, ${bad} unreadable; brands new ${brandsCreated.length}, offered ${brandsOffered.length}`);
      return { created, skipped, bad, total: pack.rules.length, brandsCreated, brandsOffered };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.exportSkill",
      title: "Write the rules as a skill file",
      description: "Write a SKILL.md in Agent-Skills format (front matter name and description) holding the ACTIVE rules in a scope, grouped by what enforces them (default, refusal, check, gate, guidance), each with its text, the author's words and its date. With stage, guidance written for another stage is left out. A file already at the path is refused unless replace is true, and only a person may replace a file (FORBIDDEN for an agent: name a new path).",
      params: z.object({
        path: PathParam(".md", "D:\\skills\\acme\\SKILL.md"),
        scope: ScopeSchema.describe("the scope: its level and target (global rules always come along)"),
        stage: z.string().optional().describe("a stage id: leaves out guidance written for another stage"),
        replace: ReplaceParam,
      }),
      result: z.object({ path: z.string().describe("the file written"), name: z.string().describe("the skill's name (front matter)"), rules: z.number().int().describe("rules in the file") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "change", // it writes a file on this computer
    },
    async ({ path, scope, stage, replace }, cctx) => {
      const rules = packRules(await repo.all(), scope, stage);
      await writeKnowledgeFile(path, skillMarkdown(rules, scope, stage, Date.now()), { replace, by: cctx.source });
      ctx.log.info(`Skill file written: ${rules.length} rules for ${scopeWords(scope)} → ${path}`);
      return { path, name: skillName(scope, stage), rules: rules.length };
    },
  );
}

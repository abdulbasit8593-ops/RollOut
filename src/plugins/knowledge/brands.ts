/**
 * Brand packs and product truth (shapes in `src/kernel/protocol/harness.ts`,
 * `brand/1`). A brand pack is what the app knows about one brand: its
 * products, each product's FACTS (its size against a hand, the exact printed
 * label line, how it is used and said, words a prompt must or must not hold,
 * how it looks), the provider accounts its work is made on, and how its ads
 * are cut (`edit`: speed, no repeated clip).
 *
 * A fact carries its EVIDENCE — which photo, from whom, valid from when. Any
 * caller may add a fact; it arrives `proposed`. Only a person confirms one,
 * and only one with evidence. A fact drives a check only when it is confirmed
 * AND has evidence (`factUsable`): `knowledge.productTruth` says so per fact.
 *
 * The pure helpers come first (a brand's id is a slug of its name; a fact's
 * value is checked against its key), then the commands. Brand writes go
 * through the repository's `updateBrand` (one lane, announced).
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import {
  BrandAccountSchema,
  BrandPackSchema,
  FACT_KEYS,
  FactEvidenceSchema,
  ProductFactSchema,
  SizeRatioSchema,
  factUsable,
  pageOf,
  pageSchema,
  type BrandAccount,
  type BrandPack,
  type FactKey,
  type Product,
  type ProductFact,
} from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import { personOnly } from "./guards";
import type { KnowledgeRepo } from "./repo";

// ── pure helpers ───────────────────────────────────────────────────────

/** "Acme Water!" → "acme-water": lower case, letters and digits, runs of anything else become one hyphen */
export function brandSlug(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function slugOrThrow(name: string, what: string): string {
  const id = brandSlug(name);
  if (!id) throw new KernelError("BAD_PARAMS", `The ${what} name "${name}" has no letter or digit.`, "Give a name with at least one letter or digit.");
  return id;
}

/** a brand by its name or id (case and punctuation do not count) */
export function findBrand(packs: readonly BrandPack[], nameOrId: string): BrandPack | undefined {
  const id = brandSlug(nameOrId);
  return id ? packs.find((p) => p.id === id) : undefined;
}

/** a product of a brand by its name or id */
export function findProduct(pack: BrandPack, nameOrId: string): Product | undefined {
  const id = brandSlug(nameOrId);
  return id ? pack.products.find((p) => p.id === id) : undefined;
}

/** the brand an account belongs to (provider id exact; the account's case and outer spaces do not count) */
export function accountOwner(packs: readonly BrandPack[], providerId: string, account: string): BrandPack | undefined {
  const a = account.trim().toLowerCase();
  return packs.find((p) => p.accounts.some((x) => x.providerId === providerId && x.account.trim().toLowerCase() === a));
}

const TextValue = z.string().trim().min(1);

/** a fact's value checked against its key: size.ratio is { ratio, against, tolerance (default 0.15) }; every other key is a non-empty string */
export function checkedFactValue(key: FactKey, value: unknown): unknown {
  const parsed = key === "size.ratio" ? SizeRatioSchema.safeParse(value) : TextValue.safeParse(value);
  if (!parsed.success) {
    const want = key === "size.ratio" ? "{ ratio: a number above 0, against: hand | head | thumb | finger | other, tolerance?: 0..1 }" : "a non-empty string (for label.line: the exact printed line)";
    throw new KernelError("BAD_PARAMS", `The value does not fit the fact "${key}".`, `A ${key} fact's value is ${want}. ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export type FactView = ProductFact & { usable: boolean };

/** the product truth of a brand: every product (or the one named) with each fact and whether it may drive a check */
export function truthOf(pack: BrandPack, productId?: string): { id: string; name: string; facts: FactView[] }[] {
  return pack.products
    .filter((p) => productId === undefined || p.id === productId)
    .map((p) => ({ id: p.id, name: p.name, facts: p.facts.map((f) => ({ ...f, usable: factUsable(f) })) }));
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── commands ───────────────────────────────────────────────────────────

const BrandName = z.string().trim().min(1).describe("the brand's name or id (case and punctuation do not count)");
const ProductName = z.string().trim().min(1).describe("the product's name or id");
const EvidenceParam = FactEvidenceSchema.extend({
  from: z.string().trim().min(1).describe("who gave it: the client, the owner, a measurement"),
}).describe("what shows the fact is true: which photo (path or handle), from whom, valid from when");
const FactViewSchema = ProductFactSchema.extend({ usable: z.boolean().describe("true = confirmed AND has evidence: it may drive a check") });

function unknownBrand(packs: readonly BrandPack[], name: string): KernelError {
  const known = packs.map((p) => p.name);
  return new KernelError(
    "NOT_FOUND",
    known.length ? `No brand "${name}". Known brands: ${known.join(", ")}.` : `No brand "${name}": no brand is set up yet.`,
    "knowledge.brands lists the brands; a person adds one in Knowledge → Brands (knowledge.setBrand).",
  );
}

function unknownProduct(pack: BrandPack, name: string): KernelError {
  const known = pack.products.map((p) => p.name);
  return new KernelError(
    "NOT_FOUND",
    known.length ? `${pack.name} has no product "${name}". Its products: ${known.join(", ")}.` : `${pack.name} has no product "${name}": it has no products yet.`,
    "knowledge.productTruth lists a brand's products; a person adds one in Knowledge → Brands (knowledge.addProduct).",
  );
}

export function registerBrandCommands(ctx: PluginContext, repo: KnowledgeRepo): void {
  const brandOrThrow = async (name: string): Promise<BrandPack> => {
    const packs = await repo.brands();
    const pack = findBrand(packs, name);
    if (!pack) throw unknownBrand(packs, name);
    return pack;
  };

  ctx.commands.register(
    {
      name: "knowledge.brands",
      title: "List brands",
      description: "The brand packs, by name, as a page (total, returned and next say what is left): each brand's products with their facts, the provider accounts its work is made on, and how its ads are cut.",
      params: z.object({
        offset: z.number().int().min(0).optional().describe("the first brand of the page (default 0)"),
        limit: z.number().int().min(1).max(500).optional().describe("brands per page (default 100, at most 500)"),
      }),
      result: pageSchema(BrandPackSchema),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async (p) => pageOf(await repo.brands(), p.offset, p.limit),
  );

  ctx.commands.register(
    {
      name: "knowledge.brand",
      title: "Get a brand pack",
      description: "One brand pack, whole: its products and their facts (with evidence and status), its provider accounts and its edit settings. NOT_FOUND names the brands that exist.",
      params: z.object({ name: BrandName }),
      result: BrandPackSchema,
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async ({ name }) => brandOrThrow(name),
  );

  ctx.commands.register(
    {
      name: "knowledge.setBrand",
      title: "Set up a brand",
      description: "Create a brand pack, or update one: the name (the id is made from it), the provider accounts its work is made on (the list is replaced), and how its ads are cut (speed, no repeated clip). An account belongs to one brand only. A person's decision: refused for agents and plugins.",
      params: z.object({
        name: z.string().trim().min(1).max(80).describe("the brand's name; its id is made from it (lower case, hyphens)"),
        accounts: z
          .array(BrandAccountSchema.extend({ providerId: z.string().trim().min(1).describe("the generation provider's id"), account: z.string().trim().min(1).describe("the account, as the provider names it") }))
          .optional()
          .describe("the provider accounts this brand's work is made on — replaces the list"),
        edit: z
          .object({
            speed: z.number().min(0.5).max(2).optional().describe("the speed every clip plays at in the cut (default 1.04)"),
            noRepeat: z.boolean().optional().describe("true = a library file is used once per brand (default true)"),
          })
          .optional()
          .describe("how this brand's ads are cut; only the fields given change"),
      }),
      result: z.object({ id: z.string().describe("the brand's id"), created: z.boolean().describe("true = a new brand pack") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
      risk: "change",
    },
    async (p, cctx) => {
      personOnly(cctx.source, "set up a brand");
      const id = slugOrThrow(p.name, "brand");
      const accounts: BrandAccount[] = [];
      if (p.accounts) {
        const packs = await repo.brands();
        for (const a of p.accounts) {
          if (accounts.some((x) => x.providerId === a.providerId && x.account.toLowerCase() === a.account.toLowerCase())) continue;
          const owner = accountOwner(packs, a.providerId, a.account);
          if (owner && owner.id !== id) throw new KernelError("REJECTED", `The account "${a.account}" of ${a.providerId} belongs to ${owner.name}.`, "An account belongs to one brand: take it off that brand first (knowledge.setBrand with its accounts).");
          accounts.push({ providerId: a.providerId, account: a.account });
        }
      }
      let created = false;
      await repo.updateBrand(id, (cur, at) => {
        created = !cur;
        const base: BrandPack = cur ?? BrandPackSchema.parse({ schema: "brand/1", id, name: p.name, createdAt: at, updatedAt: at });
        return {
          ...base,
          name: p.name,
          ...(p.accounts ? { accounts } : {}),
          edit: { ...base.edit, ...(p.edit?.speed !== undefined ? { speed: p.edit.speed } : {}), ...(p.edit?.noRepeat !== undefined ? { noRepeat: p.edit.noRepeat } : {}) },
        };
      });
      return { id, created };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.addProduct",
      title: "Add a product to a brand",
      description: "Add a product to a brand pack (its id is made from its name). A product already there is answered as it is (created false). A person's decision: refused for agents and plugins.",
      params: z.object({ brand: BrandName, name: z.string().trim().min(1).max(80).describe("the product's name") }),
      result: z.object({ productId: z.string().describe("the product's id"), created: z.boolean().describe("false = the brand already had it") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
      risk: "change",
    },
    async (p, cctx) => {
      personOnly(cctx.source, "add a product");
      const pack = await brandOrThrow(p.brand);
      const productId = slugOrThrow(p.name, "product");
      let created = false;
      await repo.updateBrand(pack.id, (cur) => {
        if (!cur) throw unknownBrand([], p.brand);
        if (cur.products.some((x) => x.id === productId)) return null;
        created = true;
        return { ...cur, products: [...cur.products, { id: productId, name: p.name, facts: [] }] };
      });
      return { productId, created };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.addFact",
      title: "Add a product fact",
      description: "Add a fact about a product (its size against a hand, the exact printed label line, how it is used or said, words a prompt must or must not hold, how it looks), with its evidence when known. The fact arrives PROPOSED: it drives no check until a person confirms it with evidence. The same key and value again answers the existing fact.",
      params: z.object({
        brand: BrandName,
        product: ProductName,
        key: z.enum(FACT_KEYS).describe("what the fact is about: size.ratio, label.line, usage, say.as, prompt.must, prompt.mustNot or look"),
        value: z.unknown().describe("size.ratio: { ratio: number, against: hand | head | thumb | finger | other, tolerance?: number (default 0.15) }; label.line: the exact printed line; others: a string"),
        evidence: EvidenceParam.optional(),
      }),
      result: z.object({ factId: z.string().describe("the fact's id"), created: z.boolean().describe("false = the same fact was already there") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "change",
    },
    async (p) => {
      const pack = await brandOrThrow(p.brand);
      const product = findProduct(pack, p.product);
      if (!product) throw unknownProduct(pack, p.product);
      const value = checkedFactValue(p.key, p.value);
      let factId = "";
      let created = false;
      await repo.updateBrand(pack.id, (cur, at) => {
        if (!cur) throw unknownBrand([], p.brand);
        const prod = cur.products.find((x) => x.id === product.id);
        if (!prod) throw unknownProduct(cur, p.product);
        const same = prod.facts.find((f) => f.key === p.key && sameValue(f.value, value));
        if (same) {
          factId = same.id;
          return null;
        }
        created = true;
        factId = newId("fact");
        const fact: ProductFact = { id: factId, key: p.key, value, evidence: p.evidence ?? null, status: "proposed", createdAt: at };
        return { ...cur, products: cur.products.map((x) => (x.id === prod.id ? { ...x, facts: [...x.facts, fact] } : x)) };
      });
      return { factId, created };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.confirmFact",
      title: "Confirm a product fact",
      description: "Confirm a proposed fact, giving or replacing its evidence. A fact without evidence is refused (NOT_READY: a fact needs evidence before it can drive a check). A person's decision: refused for agents and plugins.",
      params: z.object({
        brand: BrandName,
        product: ProductName,
        factId: z.string().min(1).describe("the fact's id (knowledge.productTruth)"),
        evidence: EvidenceParam.optional().describe("the evidence to keep with the fact; absent = the evidence it already has"),
      }),
      result: z.object({ usable: z.boolean().describe("true = the fact may now drive a check") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
      risk: "change",
    },
    async (p, cctx) => {
      personOnly(cctx.source, "confirm a product fact");
      const pack = await brandOrThrow(p.brand);
      const product = findProduct(pack, p.product);
      if (!product) throw unknownProduct(pack, p.product);
      let usable = false;
      await repo.updateBrand(pack.id, (cur, at) => {
        const prod = cur?.products.find((x) => x.id === product.id);
        const fact = prod?.facts.find((f) => f.id === p.factId);
        if (!cur || !prod || !fact) throw new KernelError("NOT_FOUND", `${pack.name} · ${product.name} has no fact "${p.factId}".`, "knowledge.productTruth lists the facts with their ids.");
        const evidence = p.evidence ?? fact.evidence;
        if (!evidence || !evidence.from.trim()) throw new KernelError("NOT_READY", "A fact needs evidence before it can drive a check.", "Give its evidence: which photo (path), from whom (from), valid from when (validFrom).");
        const next: ProductFact = { ...fact, evidence, status: "confirmed", confirmedAt: at };
        usable = factUsable(next);
        return { ...cur, products: cur.products.map((x) => (x.id === prod.id ? { ...x, facts: x.facts.map((f) => (f.id === fact.id ? next : f)) } : x)) };
      });
      return { usable };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.productTruth",
      title: "Product truth",
      description: "What is true about a brand's products: every product (or the one named) with each fact, its evidence and status, and usable — true only for a CONFIRMED fact WITH evidence, the only kind a check may use.",
      params: z.object({ brand: BrandName, product: ProductName.optional() }),
      result: z.object({
        brand: z.string().describe("the brand's name"),
        brandId: z.string().describe("the brand's id"),
        products: z.array(z.object({ id: z.string(), name: z.string(), facts: z.array(FactViewSchema) })),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async (p) => {
      const pack = await brandOrThrow(p.brand);
      let productId: string | undefined;
      if (p.product !== undefined) {
        const product = findProduct(pack, p.product);
        if (!product) throw unknownProduct(pack, p.product);
        productId = product.id;
      }
      return { brand: pack.name, brandId: pack.id, products: truthOf(pack, productId) };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.accountsFor",
      title: "A brand's provider accounts",
      description: "The provider accounts a brand's work is made on (provider id and account). NOT_FOUND names the brands that exist.",
      params: z.object({ brand: BrandName }),
      result: z.array(BrandAccountSchema),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async ({ brand }) => (await brandOrThrow(brand)).accounts,
  );

  ctx.commands.register(
    {
      name: "knowledge.brandOfAccount",
      title: "Which brand an account is for",
      description: "The brand a provider account belongs to, by its name, or null when no brand names that account.",
      params: z.object({
        providerId: z.string().min(1).describe("the generation provider's id"),
        account: z.string().min(1).describe("the account, as the provider names it (case does not matter)"),
      }),
      result: z.object({ brand: z.string().nullable().describe("the brand's name; null = no brand names this account") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async ({ providerId, account }) => ({ brand: accountOwner(await repo.brands(), providerId, account)?.name ?? null }),
  );
}

/**
 * Brand accounts (FR-PAY-06): a job for a brand is made only on an account that brand may use. A brand pack names the
 * provider accounts its work is made on (the knowledge plugin's `knowledge.accountsFor` / `knowledge.brandOfAccount`);
 * the provider says which account it is signed in as now (`account()`, optional in the provider contract).
 *
 * `accountGuard(ctx, plan, provider)` runs in the price step of every paid plan command (`plan.generate`, `plan.repair`),
 * so a refusal comes BEFORE anything is held:
 *   - a plan with no `brand`: no check;
 *   - the knowledge plugin off, or a provider that cannot say its account: pass, with a warning in the answer;
 *   - the brand lists accounts for this provider: the provider's account must be one of them;
 *   - the brand lists none for this provider: the account must not belong to ANOTHER brand.
 * A refusal is REJECTED "This job is for <brand>, but the provider is signed in as <account>, which belongs to <other
 * brand | no brand>.". Nothing provider-specific here: "the provider", never its name.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { BrandAccountSchema, type Plan } from "../../kernel/protocol/harness";
import type { GenerationProvider } from "../gen-kit/provider";

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export const KNOWLEDGE_OFF_WARNING = "The knowledge plugin is off, so the app could not check that the provider's account belongs to this brand.";
export const KNOWLEDGE_SILENT_WARNING = "The knowledge plugin did not answer, so the app could not check that the provider's account belongs to this brand.";
export const cannotTellWarning = (brand: string): string => `The provider cannot tell which account it is signed in as, so the app could not check that it belongs to ${brand}.`;

function refusal(brand: string, account: string, owner: string | null): KernelError {
  return new KernelError(
    "REJECTED",
    `This job is for ${brand}, but the provider is signed in as ${account}, which belongs to ${owner ?? "no brand"}.`,
    "Nothing was sent and nothing was held. Sign the provider in to an account of this brand, or a person adds the account to the brand (Knowledge → Brands).",
    { meaning: "The provider's account is not one this brand's work may be made on.", next: "Ask the person to switch the provider's account or to add it to the brand (knowledge.accountsFor lists the brand's accounts).", charged: "no" },
  );
}

/** Refuses a job on another brand's account; answers the warnings a pass carries (empty = checked and fine, or nothing to check). */
export async function accountGuard(ctx: Pick<PluginContext, "commands">, plan: Plan, provider: GenerationProvider): Promise<string[]> {
  const brand = plan.brand?.trim();
  if (!brand) return [];
  if (!ctx.commands.has("knowledge.accountsFor") || !ctx.commands.has("knowledge.brandOfAccount")) return [KNOWLEDGE_OFF_WARNING];
  let account: string | null = null;
  try {
    account = provider.account?.() ?? null;
  } catch {
    account = null;
  }
  if (!account) return [cannotTellWarning(brand)];

  // the brand's own accounts for this provider (a brand with no pack lists none)
  const listed = await ctx.commands.dispatch("knowledge.accountsFor", { brand });
  let mine: { providerId: string; account: string }[] = [];
  if (listed.ok) {
    const parsed = z.array(BrandAccountSchema).safeParse(listed.value);
    if (!parsed.success) return [KNOWLEDGE_SILENT_WARNING];
    mine = parsed.data.filter((a) => a.providerId === provider.id);
  } else if (listed.error.code !== "NOT_FOUND") {
    return [KNOWLEDGE_SILENT_WARNING];
  }
  if (mine.some((a) => same(a.account, account!))) return [];

  const owned = await ctx.commands.dispatch("knowledge.brandOfAccount", { providerId: provider.id, account });
  if (!owned.ok) return [KNOWLEDGE_SILENT_WARNING];
  const owner = (owned.value as { brand?: unknown } | undefined)?.brand;
  const ownerName = typeof owner === "string" ? owner : null;
  // the brand names accounts for this provider and this is not one of them; or it names none and another brand owns this one
  if (mine.length > 0 || ownerName !== null) throw refusal(brand, account, ownerName);
  return [];
}

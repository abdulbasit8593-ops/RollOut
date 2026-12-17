/**
 * Activation of the production plugin (namespace `plan`): the plan of record.
 * It makes the plan repository over `broll-production` (opened LAZILY, on the
 * first command — activation never touches IndexedDB), adds the Storyboard
 * tab and the Inspector's "From the plan" section (cards drawn from a plan),
 * registers the plan.* commands (notes, the brief, claims, repairs and faulty
 * references among them), counts the rules that fire and break (ruleCounts.ts),
 * places a recovered paid request as takes (resume.ts), keeps the tab's feed
 * moving on
 * `plan.changed` and on a project switch, and — inside the desktop app —
 * reads the user's own playbooks from `<appData>/playbooks/` in the
 * background, registered while the plugin lives.
 */
import type { Activate } from "../../kernel/plugins/context";
import { toKernelError } from "../../kernel/protocol/errors";
import { manifest } from "./manifest";
import { PLAN_CHANGED, PRODUCTION_DB, PRODUCTION_DB_SCHEMA, createPlanRepo } from "./repo";
import { registerPlanCommands } from "./commands";
import { registerKitCommands } from "./kit/commands";
import { registerReviewCommands } from "./review";
import { registerBriefing } from "./briefing";
import { registerPlanEditCommands } from "./planCommands";
import { registerGenerateCommands } from "./generate";
import { armNeedsPersonClear, registerRepairCommand } from "./repair";
import { registerClaimCommands } from "./claims";
import { registerNoteCommands } from "./notes";
import { registerFaultyCommands } from "./faulty";
import { armRuleCounts } from "./ruleCounts";
import { armPlanResume } from "./resume";
import { registerCanvasCommands } from "./canvasCommands";
import { registerPlaybook, userPlaybooks, playbookProjectCategories } from "./playbooks";
import { setPlaybookCategories } from "../../projects/categorySource";
import { StoryboardView } from "./ui/StoryboardView";
import { ChainSection } from "./ui/ChainSection";
import { armStoryboard } from "./surface";
import { usePlanFeed } from "./ui/feed";

export const activate: Activate = (ctx) => {
  const repo = createPlanRepo({
    open: () => ctx.databases.open(PRODUCTION_DB, PRODUCTION_DB_SCHEMA),
    emit: (name, payload) => ctx.events.emit(name, payload),
    warn: (text, detail) => ctx.log.warn(text, detail),
  });
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: StoryboardView });
  armStoryboard(ctx, tab.id);
  registerPlanCommands(ctx, repo);
  registerKitCommands(ctx, repo);
  registerReviewCommands(ctx, repo);
  const offBriefing = registerBriefing(ctx, repo);
  const offPlanEdit = registerPlanEditCommands(ctx, repo);
  const maker = registerGenerateCommands(ctx, repo);
  registerRepairCommand(ctx, repo, maker);
  const offClaims = registerClaimCommands(ctx, repo);
  registerNoteCommands(ctx, repo);
  registerFaultyCommands(ctx, repo);
  const offRuleCounts = armRuleCounts(ctx, repo);
  const offNeedsPerson = armNeedsPersonClear(ctx, repo);
  const offResume = armPlanResume(ctx, repo);
  registerCanvasCommands(ctx, repo);
  // "From the plan" on every card the plan drew; a section that cannot register (an id another host still holds)
  // costs the Inspector one section, never the plan's commands
  const chain = manifest.contributes.inspectorSections![0];
  try {
    ctx.inspector.registerSection({ ...chain, appliesTo: { predicate: (node) => typeof node.data?.planId === "string" }, component: ChainSection });
  } catch (e) {
    const ke = toKernelError(e);
    ctx.log.warn(`the Inspector section "${chain.title}" is not shown: ${ke.message}`, ke.detail);
  }
  const bump = () => usePlanFeed.getState().bump();
  ctx.events.on(PLAN_CHANGED, bump);
  ctx.project.onChange(bump);

  const offCategories = setPlaybookCategories(playbookProjectCategories());
  let live = true;
  const userOnes: (() => void)[] = [];
  void userPlaybooks({ warn: (text, detail) => ctx.log.warn(text, detail) }).then((found) => {
    for (const p of found) {
      if (!live) return;
      try {
        userOnes.push(registerPlaybook(p));
        ctx.log.info(`playbook "${p.id}" version ${p.version} read from the playbooks folder`);
      } catch (e) {
        const ke = toKernelError(e);
        ctx.log.warn(`the playbook "${p.id}" version ${p.version} from the playbooks folder is not used: ${ke.message}`, ke.detail);
      }
    }
  });

  ctx.log.debug(`Storyboard tab, the "From the plan" Inspector section and ${manifest.contributes.commands!.length} plan commands registered (the plan store opens on first use)`);
  return () => {
    live = false;
    offCategories();
    offBriefing();
    offPlanEdit();
    offClaims();
    offRuleCounts();
    offNeedsPerson();
    offResume();
    for (const off of userOnes.splice(0)) off();
  };
};

export { manifest };

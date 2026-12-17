/**
 * The playbooks (FR-EXT-05): an ad category described as a FILE with a
 * version. Two ship with the app (`playbooks/*.v<N>.json`, parsed with
 * `PlaybookSchema` once); more are registered at run time — the user's own
 * files from `<appData>/playbooks/*.json` (desktop only) or a test. A version
 * never changes once it exists: a changed playbook is the next version, and
 * a plan pins the version it started with by keeping a frozen copy of it
 * (`plan.create` writes `playbook.frozen`), so a newer version changes new
 * plans and never an old one.
 *
 * Every playbook this module hands out is deep-frozen: a caller that wants
 * to change one copies it first (a mutation would otherwise change every
 * plan created after it).
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { PART_KINDS, PlaybookSchema, type Playbook } from "../../kernel/protocol/harness";
import { isTauri } from "../../platform/platform";
import brollVoiceover from "./playbooks/broll-voiceover.v1.json";
import avatarBroll from "./playbooks/avatar-broll.v1.json";
import avatarBroll2 from "./playbooks/avatar-broll.v2.json";
import animation from "./playbooks/animation.v1.json";
import drama from "./playbooks/drama.v1.json";
import revision from "./playbooks/revision.v1.json";

/** the playbook files inside the app bundle, in the order `plan.playbooks` lists them */
const BUNDLED_FILES: readonly unknown[] = [brollVoiceover, avatarBroll, avatarBroll2, animation, drama, revision];

/** The project categories (the gate's names) the shipped playbooks open, each once, in playbook order. */
export function playbookProjectCategories(): string[] {
  return [...new Set(bundledPlaybooks().flatMap((p) => p.projectCategories))];
}

/** where a playbook came from: shipped inside the app, or registered at run time (the user's folder, a test) */
export type PlaybookOrigin = "bundled" | "registered";

let bundled: Playbook[] | null = null;
const registered = new Map<string, Playbook>();

const keyOf = (id: string, version: number): string => `${id}@${version}`;

function deepFreeze<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

/** The playbooks that ship with the app, parsed once (a bundled file that does not parse is a build bug — the test catches it). */
export function bundledPlaybooks(): Playbook[] {
  if (!bundled) bundled = deepFreeze(BUNDLED_FILES.map((json) => PlaybookSchema.parse(json)));
  return bundled;
}

/** Every playbook this app knows: the bundled ones, then the registered ones in registration order. */
export function allPlaybooks(): Playbook[] {
  return [...bundledPlaybooks(), ...registered.values()];
}

export function playbookOrigin(p: Pick<Playbook, "id" | "version">): PlaybookOrigin {
  return bundledPlaybooks().some((b) => b.id === p.id && b.version === p.version) ? "bundled" : "registered";
}

/** The newest version of a playbook — what `plan.create` pins when it names no version. */
export function latestPlaybook(id: string): Playbook | undefined {
  let best: Playbook | undefined;
  for (const p of allPlaybooks()) if (p.id === id && (!best || p.version > best.version)) best = p;
  return best;
}

export function findPlaybook(id: string, version: number): Playbook | undefined {
  return allPlaybooks().find((p) => p.id === id && p.version === version);
}

/**
 * Why a parsed playbook is not whole, one sentence each (empty = whole): ids that repeat, a slot kind
 * drawn in a group the playbook does not declare, a part made in a stage it does not declare, a part
 * that waits for a part its slot kind does not make, a default model for something that is not a part.
 */
export function playbookFaults(pb: Playbook): string[] {
  const out: string[] = [];
  const unique = (what: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) out.push(`Two ${what} share the id "${id}".`);
      seen.add(id);
    }
  };
  unique("stages", pb.stages.map((s) => s.id));
  unique("groups", pb.groups.map((g) => g.id));
  unique("slot kinds", pb.slotKinds.map((k) => k.id));
  const stages = new Set(pb.stages.map((s) => s.id));
  const groups = new Set(pb.groups.map((g) => g.id));
  for (const kind of pb.slotKinds) {
    if (!groups.has(kind.group)) out.push(`Slot kind "${kind.id}" is drawn in the group "${kind.group}", which the playbook does not declare.`);
    unique(`parts of slot kind "${kind.id}"`, kind.parts.map((p) => p.kind));
    for (const part of kind.parts) {
      if (!stages.has(part.stage)) out.push(`Part "${kind.id}.${part.kind}" is made in the stage "${part.stage}", which the playbook does not declare.`);
      for (const before of part.after) {
        if (before === part.kind) out.push(`Part "${kind.id}.${part.kind}" waits for itself.`);
        else if (!kind.parts.some((p) => p.kind === before)) out.push(`Part "${kind.id}.${part.kind}" waits for "${before}", which slot kind "${kind.id}" does not make.`);
      }
    }
  }
  for (const k of Object.keys(pb.models)) if (!(PART_KINDS as readonly string[]).includes(k)) out.push(`The default models name "${k}", which is not a part kind.`);
  return out;
}

/**
 * Add a playbook at run time (the user's folder, a test); returns the disposer that removes it.
 * Refused: a file that is not `playbook/1` or not whole (BAD_PARAMS), and an id + version that ships
 * with the app (REJECTED — a version never changes once it exists). Registering an id + version that
 * was registered before replaces it (the user's folder read again).
 */
export function registerPlaybook(p: unknown): () => void {
  const r = PlaybookSchema.safeParse(p);
  if (!r.success) throw new KernelError("BAD_PARAMS", "The playbook does not match playbook/1.", z.prettifyError(r.error));
  const pb = r.data;
  const faults = playbookFaults(pb);
  if (faults.length > 0) throw new KernelError("BAD_PARAMS", `The playbook "${pb.id}" version ${pb.version} is not whole.`, faults.join("\n"));
  if (playbookOrigin(pb) === "bundled") {
    throw new KernelError("REJECTED", `The playbook "${pb.id}" version ${pb.version} ships with the app.`, "A version never changes once it exists: give the changed playbook the next version number.");
  }
  const key = keyOf(pb.id, pb.version);
  const frozen = deepFreeze(pb);
  registered.set(key, frozen);
  return () => {
    if (registered.get(key) === frozen) registered.delete(key);
  };
}

/** One playbook file of the user's folder. */
export interface PlaybookFile {
  name: string;
  read(): Promise<string>;
}
/** Lists the user's playbook files; the default reads `<appData>/playbooks/*.json` with plugin-fs inside the desktop app. */
export type PlaybookFolder = () => Promise<PlaybookFile[]>;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function appDataPlaybookFolder(): Promise<PlaybookFile[]> {
  const [{ appDataDir, join }, fs] = await Promise.all([import("@tauri-apps/api/path"), import("@tauri-apps/plugin-fs")]);
  const dir = await join(await appDataDir(), "playbooks");
  if (!(await fs.exists(dir))) return [];
  const entries = (await fs.readDir(dir)).filter((e) => e.isFile && e.name.toLowerCase().endsWith(".json")).sort((a, b) => a.name.localeCompare(b.name));
  return Promise.all(
    entries.map(async (e) => {
      const path = await join(dir, e.name);
      return { name: e.name, read: () => fs.readTextFile(path) };
    }),
  );
}

/**
 * The user's own playbooks, parsed and checked (registering them is the caller's step). Outside the
 * desktop app there is no folder: the answer is empty. A file that cannot be read, is not JSON, is not
 * `playbook/1` or is not whole is reported through `warn` and skipped — never fatal.
 */
export async function userPlaybooks(o: { folder?: PlaybookFolder; warn?: (text: string, detail?: string) => void } = {}): Promise<Playbook[]> {
  const folder = o.folder ?? (isTauri ? appDataPlaybookFolder : null);
  if (!folder) return [];
  let files: PlaybookFile[];
  try {
    files = await folder();
  } catch (e) {
    o.warn?.("could not read the playbooks folder — only the bundled playbooks are available", message(e));
    return [];
  }
  const out: Playbook[] = [];
  for (const f of files) {
    try {
      const r = PlaybookSchema.safeParse(JSON.parse(await f.read()));
      if (!r.success) {
        o.warn?.(`the playbook file ${f.name} does not match playbook/1 — skipped`, z.prettifyError(r.error));
        continue;
      }
      const faults = playbookFaults(r.data);
      if (faults.length > 0) {
        o.warn?.(`the playbook file ${f.name} is not whole — skipped`, faults.join("\n"));
        continue;
      }
      out.push(r.data);
    } catch (e) {
      o.warn?.(`the playbook file ${f.name} could not be read — skipped`, message(e));
    }
  }
  return out;
}

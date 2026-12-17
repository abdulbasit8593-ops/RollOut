/**
 * The real CheckIO: the Python worker's jobs (src/worker/pythonJobs.ts) and
 * the two folders under `<appData>/verify/` for evidence pictures and seeded
 * known-bad clips. Only inside the desktop app: in a browser it throws, and
 * the runner turns that into NOT_CHECKED ("the worker is not running").
 * Loaded lazily — activation never touches Tauri.
 */
import { KernelError } from "../../kernel/protocol/errors";
import type { CheckIO } from "./checks";

let memo: Promise<CheckIO> | null = null;

export function workerIO(): Promise<CheckIO> {
  if (!memo) {
    const p = build();
    memo = p;
    p.catch(() => {
      if (memo === p) memo = null;
    });
  }
  return memo;
}

async function build(): Promise<CheckIO> {
  let appDataDir: () => Promise<string>, join: (...p: string[]) => Promise<string>;
  let fs: typeof import("@tauri-apps/plugin-fs");
  try {
    ({ appDataDir, join } = await import("@tauri-apps/api/path"));
    fs = await import("@tauri-apps/plugin-fs");
  } catch {
    throw new KernelError("WORKER_UNAVAILABLE", "The Python worker is not running.", "Workers need the desktop app.");
  }
  let evidence: string, examples: string;
  try {
    const root = await join(await appDataDir(), "verify");
    evidence = await join(root, "evidence");
    examples = await join(root, "examples");
    for (const d of [evidence, examples]) if (!(await fs.exists(d))) await fs.mkdir(d, { recursive: true });
  } catch (e) {
    throw new KernelError("WORKER_UNAVAILABLE", "The Python worker is not running.", e instanceof Error ? e.message : String(e));
  }
  const jobs = await import("../../worker/pythonJobs");
  return {
    compareImages: jobs.compareImages,
    scanVideo: jobs.scanVideo,
    transcribeFile: (p, o) => jobs.transcribeFile(p, o),
    seedFault: jobs.seedFault,
    evidenceDir: () => evidence,
    examplesDir: () => examples,
  };
}

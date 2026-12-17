/** The experiment spawns the Python worker and copies files, so it needs a few more Node names than tests/node-fs.d.ts gives; declared here, not as @types/node (the app build never sees Node). */
declare module "node:fs" {
  export function existsSync(path: string): boolean;
  export function copyFileSync(from: string, to: string): void;
  export function mkdirSync(path: string, opts?: { recursive?: boolean }): void;
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, opts?: { recursive?: boolean; force?: boolean }): void;
  export function writeFileSync(path: string, data: string): void;
}
declare module "node:os" {
  export function tmpdir(): string;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
}
declare module "node:child_process" {
  interface Chunk { toString(encoding: string): string }
  interface Readable { on(event: "data", fn: (d: Chunk) => void): void }
  interface Writable { write(s: string): void; end(): void }
  export interface ChildProcessWithoutNullStreams { stdout: Readable; stderr: Readable; stdin: Writable; kill(): void }
  export function spawn(cmd: string, args: string[], opts: { stdio: string[]; windowsHide?: boolean }): ChildProcessWithoutNullStreams;
}
declare const process: { env: Record<string, string | undefined>; stdout: { write(s: string): void } };

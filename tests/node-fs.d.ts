/** The tests may read repo files through node:fs without pulling every Node type into the app build (the app never touches fs). */
declare module "node:fs" {
  export function readFileSync(path: string | URL, encoding: "utf8"): string;
}

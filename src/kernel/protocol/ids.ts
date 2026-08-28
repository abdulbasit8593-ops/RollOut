/**
 * Ids. The app's `newId(prefix)` (timestamp + random suffix) is the one id
 * factory; the kernel only adds the prefixes it owns.
 */
export { newId } from "../../utils/ids";

export const ID_PREFIXES = {
  command: "cmd",
  run: "run",
  event: "evt",
  plugin: "plg",
} as const;

/**
 * Strip a redundant "<projectName> · " prefix (and optional trailing " (plan)")
 * from a canvas label so tabs stay short and readable for both newly created
 * and previously imported projects.
 */
export function displayCanvasName(name: string, projectName?: string | null): string {
  let out = name.trim();
  const proj = projectName?.trim();
  if (proj && out.length > proj.length && out.toLowerCase().startsWith(proj.toLowerCase())) {
    const rest = out.slice(proj.length);
    const sep = rest.match(/^\s*(?:·|•|—|–|-|:|\|)\s*/);
    if (sep) {
      const stripped = rest.slice(sep[0].length).trim();
      if (stripped) out = stripped;
    }
  }
  if (out.endsWith(" (plan)") && out.length > " (plan)".length) {
    out = out.slice(0, -" (plan)".length).trim();
  }
  return out || name;
}

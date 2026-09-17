/**
 * Menu shortcut hints (2026-09-17, pure): the shortcut leaves the label and
 * is drawn small and dim at the row's right edge (tests/menuHint.test.ts).
 */
/** a key combo as menus write it: "Ctrl+B", "Alt+Shift+G", "Del", "Q", "F2" */
const KEY_HINT = /^(?:(?:Ctrl|Alt|Shift|Cmd|Meta)\+)*(?:[A-Z0-9]|F\d{1,2}|Del|Delete|Enter|Esc|Space|Tab|Backspace|Home|End|Up|Down|Left|Right|[+\-=\[\],./\\`])$/;

/**
 * 2026-09-17: the shortcut leaves the label — "Split here (Ctrl+B)" becomes
 * label "Split here" + hint "Ctrl+B", drawn dim at the row's right edge.
 * An explicit `hint` wins; parentheses that are not a key combo stay.
 */
export function splitHint(label: string, hint?: string): { label: string; hint?: string } {
  if (hint) return { label, hint };
  const m = label.match(/^(.*?)\s*\(([^()]+)\)$/);
  if (m && KEY_HINT.test(m[2].trim())) return { label: m[1], hint: m[2].trim() };
  return { label };
}

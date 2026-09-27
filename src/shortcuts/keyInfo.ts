/**
 * A KeyboardEvent → the router's DOM-free KeyInfo, and the event target →
 * TargetInfo (is it a text field, does it own its keys). Everything is
 * duck-typed (tagName, type, isContentEditable, closest) so the rules run in
 * Node tests with plain objects.
 */
import type { KeyInfo, TargetInfo } from "../kernel/registry/surfaces";

/** input types that take no typing — a slider, a checkbox, a button keep the keyboard shortcuts (Ctrl+Z after a drag, FP1-2 fix) */
const NON_TEXT_INPUTS = new Set(["range", "checkbox", "radio", "button", "submit", "reset", "color", "file", "image"]);

interface TargetLike {
  tagName?: unknown;
  type?: unknown;
  isContentEditable?: unknown;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

function isEditableElement(t: TargetLike | null): boolean {
  if (!t || typeof t.tagName !== "string") return false;
  const tag = t.tagName;
  if (tag === "INPUT") return !(typeof t.type === "string" && NON_TEXT_INPUTS.has(t.type.toLowerCase()));
  return tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable === true;
}

/** true when the event target is a place people TYPE. (Duck-typed so it's testable outside a browser.) */
export function isEditableTarget(e: { target: unknown } | Event): boolean {
  return isEditableElement((e as { target: unknown }).target as TargetLike | null);
}

function closest(t: TargetLike, selector: string): boolean {
  try {
    return typeof t.closest === "function" && !!t.closest(selector);
  } catch {
    return false;
  }
}

/** what the target is, as far as keys are concerned */
export function targetInfoOf(target: unknown): TargetInfo {
  const t = target as TargetLike | null;
  if (!t || typeof t.tagName !== "string") return { editable: false, owns: "none", inTextarea: false, inFormControl: false };
  const isRange = t.tagName === "INPUT" && typeof t.type === "string" && t.type.toLowerCase() === "range";
  const owns: TargetInfo["owns"] = closest(t, '[data-keys="all"]') ? "all" : closest(t, '[data-keys="own"]') ? "own" : isRange || closest(t, '[role="slider"]') ? "nav" : "none";
  return {
    editable: isEditableElement(t),
    owns,
    inTextarea: t.tagName === "TEXTAREA" || closest(t, "textarea"),
    inFormControl: ["INPUT", "SELECT", "BUTTON"].includes(t.tagName) || closest(t, "input, select, button"),
  };
}

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  target?: unknown;
}

export function keyInfoOf(e: KeyEventLike): KeyInfo {
  return {
    key: e.key ?? "",
    code: e.code ?? "",
    ctrl: e.ctrlKey || e.metaKey,
    shift: e.shiftKey,
    alt: e.altKey,
    repeat: e.repeat === true,
    composing: e.isComposing === true,
    target: targetInfoOf(e.target ?? null),
  };
}

/** the router's identity for a physical key (holds, consumed keyups): the code, else the key */
export const keyId = (k: { code: string; key: string }): string => k.code || k.key;

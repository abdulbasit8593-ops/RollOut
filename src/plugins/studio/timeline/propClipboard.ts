/**
 * The properties clipboard (2026-09-17): what "Copy speed", "Copy transform",
 * "Copy the whole grade" … remember, and what a paste applies to one clip or
 * to every selected clip. Every copied property is a PATCH the `studio.setClip`
 * family takes; copies merge (copy the speed, then the opacity — both ride),
 * a paste deep-merges them into one patch. Session-only module state with a
 * zustand mirror for the menus. Pure helpers are tested headless.
 */
import { create } from "zustand";
import { defaultAdjust, mergeAdjust, type AdjustParams, type AdjustPatch } from "../../../media/grade/schema";
import type { Clip } from "./model";

/** a clip patch as the commands take it (the same shape as studio.setClip's patch) */
export interface ClipPropPatch {
  speed?: number;
  volume?: number;
  muted?: boolean;
  opacity?: number;
  transform?: Partial<Clip["transform"]>;
  transitionIn?: Clip["transitionIn"] | null;
  adjust?: AdjustPatch | null;
}

export interface CopiedProp {
  /** what the menu calls it ("Speed", "Transform › X", "Grade › Color") */
  label: string;
  patch: ClipPropPatch;
}

interface PropClipboardState {
  items: CopiedProp[];
  add: (items: CopiedProp[]) => void;
  clear: () => void;
}

export const usePropClipboard = create<PropClipboardState>((set) => ({
  items: [],
  add: (items) => set((s) => ({ items: [...s.items.filter((x) => !items.some((y) => y.label === x.label)), ...items] })),
  clear: () => set({ items: [] }),
}));

/** the one patch a paste applies: every copied patch deep-merged in copy order */
export function mergePatches(items: readonly CopiedProp[]): ClipPropPatch {
  const out: ClipPropPatch = {};
  let adjust: AdjustParams | null = null;
  let adjustCleared = false;
  for (const { patch } of items) {
    if (patch.speed !== undefined) out.speed = patch.speed;
    if (patch.volume !== undefined) out.volume = patch.volume;
    if (patch.muted !== undefined) out.muted = patch.muted;
    if (patch.opacity !== undefined) out.opacity = patch.opacity;
    if (patch.transform) out.transform = { ...out.transform, ...patch.transform };
    if (patch.transitionIn !== undefined) out.transitionIn = patch.transitionIn;
    if (patch.adjust === null) {
      adjust = null;
      adjustCleared = true;
    } else if (patch.adjust) {
      adjust = mergeAdjust(adjust ?? defaultAdjust(), patch.adjust);
      adjustCleared = false;
    }
  }
  if (adjustCleared) out.adjust = null;
  else if (adjust) out.adjust = adjust;
  return out;
}

/** every property of a clip as copyable items (what "Copy every property" takes) */
export function allPropsOf(clip: Clip): CopiedProp[] {
  const items: CopiedProp[] = [];
  if (clip.kind !== "text" && clip.kind !== "image") {
    items.push({ label: "Speed", patch: { speed: clip.speed } });
    items.push({ label: "Volume", patch: { volume: clip.volume, muted: clip.muted } });
  }
  if (clip.kind !== "audio") {
    items.push({ label: "Opacity", patch: { opacity: clip.opacity } });
    items.push({ label: "Transform", patch: { transform: { ...clip.transform } } });
    items.push({ label: "Transition in", patch: { transitionIn: clip.transitionIn ?? null } });
    items.push({ label: "Grade", patch: { adjust: clip.adjust ? structuredClone(clip.adjust) : null } });
  }
  return items;
}

/** the patch a clip can take: a speed never lands on an image / text, a picture property never on audio */
export function applicablePatch(clip: Clip, patch: ClipPropPatch): ClipPropPatch {
  const out: ClipPropPatch = { ...patch };
  if (clip.kind === "text" || clip.kind === "image") {
    delete out.speed;
    delete out.volume;
    delete out.muted;
  }
  if (clip.kind === "audio") {
    delete out.opacity;
    delete out.transform;
    delete out.transitionIn;
    delete out.adjust;
  }
  return out;
}

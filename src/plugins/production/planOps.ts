/**
 * Plan edits as data (pure). `PlanOp` is one small change to a plan's slots
 * or references; `applyOps` applies a list of them in order to a copy and
 * renumbers `order` (1, 2, 3 …) after every op. Nothing here stores
 * anything: `plan.patch` applies the ops, validates the result and stores it
 * only when it is valid.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { ReferenceSchema, SlotRefSchema, SlotSchema, type Reference, type Slot } from "../../kernel/protocol/harness";

/** the slot fields a setSlot may change (each optional; `null` clears motion, start, seconds and lineId; prompts, models and refs are REPLACED whole) */
export const SlotFieldsSchema = z
  .object({
    section: z.string().describe("the script section id this slot belongs to"),
    kind: z.string().describe("a slot kind id of the plan's playbook"),
    words: z.string().describe("the words of the script this slot covers"),
    idea: z.string().describe("what we want, in plain words"),
    why: z.string().describe("why this shot"),
    motion: z.enum(["still", "move", "change"]).nullable().describe("still, move or change (change needs an end frame prompt); null clears it"),
    product: z.boolean().describe("the product is on screen"),
    start: z.number().nonnegative().nullable().describe("seconds from the start of the ad; null clears it"),
    seconds: z.number().nonnegative().nullable().describe("how long the slot lasts; null clears it"),
    refs: z.array(SlotRefSchema).describe("the references this slot uses, replacing the old list"),
    prompts: z.record(z.string(), z.string()).describe("part kind to prompt, replacing the old record"),
    models: z.record(z.string(), z.string()).describe("part kind to app model id, replacing the old record"),
    lineId: z.string().nullable().describe("the script line this slot covers; null clears it"),
  })
  .partial();
export type SlotFields = z.infer<typeof SlotFieldsSchema>;

export const PlanOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("setSlot"), slotId: z.string().describe("the slot to change"), fields: SlotFieldsSchema.describe("the fields to change; the others stay") }),
  z.object({
    op: z.literal("addSlot"),
    slot: SlotSchema.omit({ order: true }).describe("the new slot (its order is assigned)"),
    after: z.string().optional().describe("put it after this slot id; absent = at the end"),
  }),
  z.object({ op: z.literal("removeSlot"), slotId: z.string().describe("the slot to remove from the plan") }),
  z.object({ op: z.literal("moveSlot"), slotId: z.string().describe("the slot to move"), toIndex: z.number().int().min(0).describe("its new place, counted from 0") }),
  z.object({ op: z.literal("setReference"), ref: ReferenceSchema.describe("a reference to add, or to replace when the id exists") }),
  z.object({ op: z.literal("removeReference"), refId: z.string().describe("the reference to remove") }),
]);
export type PlanOp = z.infer<typeof PlanOpSchema>;

export interface Editable {
  slots: Slot[];
  references: Reference[];
}

const renumber = (slots: Slot[]): Slot[] => slots.map((s, i) => ({ ...s, order: i + 1 }));
const missing = (slotId: string): KernelError => new KernelError("BAD_PARAMS", `The plan has no slot "${slotId}".`, "Read the plan (plan.get) for its slot ids.");

/** sorts by `order` (stable) and numbers from 1 — the shape every stored plan has */
export function renumberSlots(slots: Slot[]): Slot[] {
  return renumber([...slots].sort((a, b) => a.order - b.order));
}

/**
 * The flags the APP keeps on a plan — a slot's `needsPerson` (plan.repair) and a reference's `faulty`
 * (plan.markReferenceFaulty) — are not plan edits: a proposal, a patch or an undo never sets or clears them. This copies
 * them from what is stored (`prev`) onto `next`, by id; a slot or reference that is new has none.
 */
export function carryAppFlags<T extends Editable>(prev: Editable, next: T): T {
  const slotFlag = new Map(prev.slots.map((s) => [s.id, s.needsPerson]));
  const refFlag = new Map(prev.references.map((r) => [r.id, r.faulty]));
  const slots = next.slots.map((s) => {
    const { needsPerson: _drop, ...rest } = s;
    const flag = slotFlag.get(s.id);
    return flag ? { ...rest, needsPerson: structuredClone(flag) } : (rest as Slot);
  });
  const references = next.references.map((r) => {
    const { faulty: _drop, ...rest } = r;
    const flag = refFlag.get(r.id);
    return flag ? { ...rest, faulty: structuredClone(flag) } : (rest as Reference);
  });
  return { ...next, slots, references };
}

/** JSON with sorted keys: two values with the same entries compare equal whatever their key order */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** the ids of the slots an edit adds, removes or changes (its place in the order and the app's flags do not count) */
export function changedSlotIds(before: readonly Slot[], after: readonly Slot[]): string[] {
  const body = (s: Slot): string => {
    const { order: _o, needsPerson: _n, ...rest } = s;
    return stableJson(rest);
  };
  const was = new Map(before.map((s) => [s.id, body(s)]));
  const now = new Map(after.map((s) => [s.id, body(s)]));
  const out = new Set<string>();
  for (const [id, b] of now) if (was.get(id) !== b) out.add(id);
  for (const id of was.keys()) if (!now.has(id)) out.add(id);
  return [...out];
}

/** a copy of `plan` with the ops applied in order; throws BAD_PARAMS for an op that names a slot the plan does not have */
export function applyOps<T extends Editable>(plan: T, ops: PlanOp[]): T {
  let slots = structuredClone(plan.slots);
  let references = structuredClone(plan.references);
  for (const op of ops) {
    switch (op.op) {
      case "setSlot": {
        const i = slots.findIndex((s) => s.id === op.slotId);
        if (i < 0) throw missing(op.slotId);
        const next: Record<string, unknown> = { ...slots[i] };
        for (const [k, v] of Object.entries(op.fields)) {
          if (v === undefined) continue;
          if (v === null) delete next[k];
          else next[k] = structuredClone(v);
        }
        slots[i] = SlotSchema.parse({ ...next, id: op.slotId });
        break;
      }
      case "addSlot": {
        const slot = SlotSchema.parse({ ...structuredClone(op.slot), order: 0 });
        let at = slots.length;
        if (op.after !== undefined) {
          const i = slots.findIndex((s) => s.id === op.after);
          if (i < 0) throw missing(op.after);
          at = i + 1;
        }
        slots.splice(at, 0, slot);
        break;
      }
      case "removeSlot": {
        if (!slots.some((s) => s.id === op.slotId)) throw missing(op.slotId);
        slots = slots.filter((s) => s.id !== op.slotId);
        break;
      }
      case "moveSlot": {
        const i = slots.findIndex((s) => s.id === op.slotId);
        if (i < 0) throw missing(op.slotId);
        const [s] = slots.splice(i, 1);
        slots.splice(Math.min(op.toIndex, slots.length), 0, s);
        break;
      }
      case "setReference": {
        const i = references.findIndex((r) => r.id === op.ref.id);
        if (i >= 0) references[i] = structuredClone(op.ref);
        else references.push(structuredClone(op.ref));
        break;
      }
      case "removeReference": {
        if (!references.some((r) => r.id === op.refId)) throw new KernelError("BAD_PARAMS", `The plan has no reference "${op.refId}".`, "Read the plan (plan.get) for its reference ids.");
        references = references.filter((r) => r.id !== op.refId);
        break;
      }
    }
    slots = renumber(slots);
  }
  return { ...plan, slots, references };
}

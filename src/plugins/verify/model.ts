/** The verify plugin's own records: known examples and calibrations (verdicts are protocol). */
import { z } from "zod";
import { CHECK_ANSWERS, CheckSubjectSchema, VerdictSchema } from "../../kernel/protocol/harness";

export const EXAMPLE_KINDS = ["seeded", "flagged", "approved"] as const;
export const ExampleSchema = z.object({
  id: z.string(),
  checkId: z.string(),
  kind: z.enum(EXAMPLE_KINDS).describe("seeded = a clip with a fault planted; flagged = a fault an imported kit marked; approved = a take a person approved"),
  expected: z.enum(CHECK_ANSWERS).describe("the answer the check should give"),
  subject: CheckSubjectSchema,
  note: z.string().optional(),
  sourceTakeId: z.string().optional(),
  createdAt: z.number(),
});
export type Example = z.infer<typeof ExampleSchema>;

export const CalibrationSchema = z.object({
  id: z.string(),
  checkId: z.string(),
  version: z.number().int(),
  at: z.number(),
  good: z.object({ right: z.number().int(), total: z.number().int() }),
  bad: z.object({ right: z.number().int(), total: z.number().int() }),
  unsure: z.number().int().describe("examples the check answered UNSURE"),
  notChecked: z.number().int().describe("examples the check could not judge"),
  letThrough: z.array(z.string()).describe("ids of the known bad examples the check answered PASS"),
  complete: z.boolean().default(true).describe("false = nothing was really checked (no examples, no worker, cancelled): never shown as the check's accuracy"),
  reason: z.string().optional().describe("why an incomplete calibration is incomplete"),
});
export type Calibration = z.infer<typeof CalibrationSchema>;

export const CheckInfoSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  title: z.string(),
  appliesTo: z.string(),
  notCovered: z.array(z.string()),
  accuracy: CalibrationSchema.optional().describe("the latest COMPLETE calibration; absent = never measured"),
  lastAttempt: CalibrationSchema.optional().describe("a newer calibration that could not check anything (see its reason and notChecked); it never replaces the accuracy"),
});
export type CheckInfo = z.infer<typeof CheckInfoSchema>;

export { VerdictSchema };

import { z } from "zod";

/**
 * The form engine (docs/MVP-COMPLETION-PLAN.md › M2.2). A template is plain JSON, validated here, so packs
 * and (later) clinics can define forms without code. The same template drives the editor, the read view and
 * the validation of what is stored.
 */

const text = z.string().trim().min(1).max(200);
const key = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);

const optionSchema = z.object({ value: key, labelAr: text, labelEn: text });
/** `measurement` copies the signed value into the patient's tracked measurements (src/features/measurements). */
const base = {
  key,
  measurement: key.optional(),
  /** Only asked of patients of this sex. Still shown when the sex isn't recorded or the field already has a value. */
  forSex: z.enum(["female", "male"]).optional(),
  labelAr: text,
  labelEn: text,
  required: z.boolean().optional(),
  hintAr: z.string().max(200).optional(),
  hintEn: z.string().max(200).optional(),
};

export const fieldSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("text"), maxLength: z.number().int().min(1).max(500).optional() }),
  z.object({ ...base, type: z.literal("longtext"), maxLength: z.number().int().min(1).max(5000).optional() }),
  z.object({
    ...base,
    type: z.literal("number"),
    unit: z.string().max(20).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    decimals: z.number().int().min(0).max(3).optional(),
  }),
  /** An integer on a fixed scale, such as a pain score 0–10. */
  z.object({ ...base, type: z.literal("scale"), min: z.number().int(), max: z.number().int() }),
  z.object({ ...base, type: z.literal("boolean") }),
  z.object({ ...base, type: z.literal("select"), options: z.array(optionSchema).min(2).max(30) }),
  z.object({ ...base, type: z.literal("multiselect"), options: z.array(optionSchema).min(2).max(30) }),
  z.object({ ...base, type: z.literal("date") }),
]);
export type Field = z.infer<typeof fieldSchema>;

export const templateSchema = z
  .object({
    key,
    version: z.number().int().min(1),
    titleAr: text,
    titleEn: text,
    sections: z
      .array(z.object({ titleAr: text, titleEn: text, fields: z.array(fieldSchema).min(1).max(40) }))
      .min(1)
      .max(12),
  })
  .superRefine((t, ctx) => {
    const seen = new Set<string>();
    for (const f of t.sections.flatMap((s) => s.fields)) {
      if (seen.has(f.key)) ctx.addIssue({ code: "custom", message: `duplicate field ${f.key}` });
      seen.add(f.key);
      if (f.type === "scale" && f.min >= f.max)
        ctx.addIssue({ code: "custom", message: `bad scale ${f.key}` });
    }
  });
export type FormTemplate = z.infer<typeof templateSchema>;

export type FormValues = Record<string, unknown>;

/** Whether to ask this field of this patient (see `forSex`). */
export const asks = (f: Field, sex: string | null | undefined, value: unknown): boolean =>
  !f.forSex || !sex || f.forSex === sex || value !== undefined;

export const fieldsOf = (t: FormTemplate): Field[] => t.sections.flatMap((s) => s.fields);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The zod schema for one field's value. Empty values are dropped before validation (see `cleanValues`). */
function valueSchema(f: Field): z.ZodType {
  switch (f.type) {
    case "text":
      return z.string().max(f.maxLength ?? 200);
    case "longtext":
      return z.string().max(f.maxLength ?? 2000);
    case "number": {
      let n = z.number().finite();
      if (f.min !== undefined) n = n.min(f.min);
      if (f.max !== undefined) n = n.max(f.max);
      return n;
    }
    case "scale":
      return z.number().int().min(f.min).max(f.max);
    case "boolean":
      return z.boolean();
    case "select":
      return z.enum(f.options.map((o) => o.value) as [string, ...string[]]);
    case "multiselect":
      return z.array(z.enum(f.options.map((o) => o.value) as [string, ...string[]])).max(f.options.length);
    case "date":
      return z
        .string()
        .regex(DATE_RE)
        .refine((v) => !Number.isNaN(Date.parse(v)));
  }
}

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

export type FormIssue = { field: string; code: "invalid" | "unknown" | "required" };

/**
 * Validates submitted values against a template. Unknown keys are refused, empty values are dropped, and a
 * draft may be partial; `requireComplete` (used when signing) also demands every required field.
 */
export function validateValues(
  template: FormTemplate,
  raw: unknown,
  opts: { requireComplete?: boolean } = {},
): { ok: true; values: FormValues } | { ok: false; issues: FormIssue[] } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, issues: [{ field: "", code: "invalid" }] };
  }
  const fields = new Map(fieldsOf(template).map((f) => [f.key, f]));
  const values: FormValues = {};
  const issues: FormIssue[] = [];
  for (const [k, v] of Object.entries(raw)) {
    const f = fields.get(k);
    if (!f) {
      issues.push({ field: k, code: "unknown" });
      continue;
    }
    if (isEmpty(v)) continue;
    const parsed = valueSchema(f).safeParse(v);
    if (parsed.success) values[k] = parsed.data;
    else issues.push({ field: k, code: "invalid" });
  }
  if (opts.requireComplete) {
    for (const f of fields.values()) {
      if (f.required && values[f.key] === undefined && f.type !== "boolean")
        issues.push({ field: f.key, code: "required" });
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, values };
}

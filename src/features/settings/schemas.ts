import { z } from "zod";
import { parseMoneyToFils } from "@/lib/format";

const toBool = z.boolean();

/** Service input. Price arrives as typed JD text ("35.5", "٣٥") and is stored as integer fils. */
export const serviceSchema = z.object({
  nameAr: z.string().trim().min(2, "nameRequired").max(120),
  nameEn: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => (v ? v : null)),
  durationMin: z.coerce
    .number("durationInvalid")
    .int("durationInvalid")
    .min(5, "durationInvalid")
    .max(480, "durationInvalid"),
  price: z.string().transform((v, ctx) => {
    // An empty box is a free service (a free check-up).
    const fils = v.trim() === "" ? 0 : parseMoneyToFils(v);
    if (fils === null || fils > 100_000_000) ctx.addIssue({ code: "custom", message: "priceInvalid" });
    return fils ?? 0;
  }),
  isBookableOnline: toBool.default(true),
});

export const updateServiceSchema = serviceSchema.extend({ id: z.uuid() });
export const setActiveSchema = z.object({ id: z.uuid(), active: z.boolean() });

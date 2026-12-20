"use server";

import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { parseMoneyToFils } from "@/lib/format";
import { runStaff } from "@/server/action";
import { withTenant } from "@/server/db";
import { MAX_BUNDLE_LINES, billBundle, endPlan, endQuote, saveBundle, setBundleActive } from "./service";

const money = z
  .string()
  .max(20)
  .transform((v, ctx) => {
    const fils = v.trim() === "" ? 0 : parseMoneyToFils(v);
    if (fils === null) ctx.addIssue({ code: "custom", message: "invalid" });
    return fils ?? 0;
  });

const bundle = z.object({
  id: z.uuid().optional(),
  nameAr: z.string().trim().min(2).max(120),
  nameEn: z
    .string()
    .trim()
    .max(120)
    .transform((v) => v || null),
  price: money,
  lines: z
    .array(z.object({ serviceId: z.uuid(), sessions: z.number().int().min(1).max(100) }))
    .min(1)
    .max(MAX_BUNDLE_LINES),
  validDays: z.number().int().min(1).max(1000).nullable(),
  isBookableOnline: z.boolean(),
});

const invalid = { ok: false as const, error: "invalid" as const };

export async function saveBundleAction(raw: unknown) {
  const p = bundle.safeParse(raw);
  if (!p.success) return invalid;
  const { id, price, ...rest } = p.data;
  return runStaff("bundles", (a) =>
    withTenant(a.clinicId, (tx) => saveBundle(tx, a, { ...rest, priceFils: price }, id)),
  );
}

export async function setBundleActiveAction(raw: unknown) {
  const p = z.object({ id: z.uuid(), active: z.boolean() }).safeParse(raw);
  if (!p.success) return invalid;
  return runStaff("bundles", (a) =>
    withTenant(a.clinicId, async (tx) =>
      (await setBundleActive(tx, a, p.data.id, p.data.active)) ? { ok: true as const } : invalid,
    ),
  );
}

export async function billBundleAction(raw: unknown) {
  const p = z.object({ patientId: z.uuid(), bundleId: z.uuid() }).safeParse(raw);
  if (!p.success) return invalid;
  return runStaff("bundles", (a) => withTenant(a.clinicId, (tx) => billBundle(tx, a, p.data)));
}

export async function endQuoteAction(packageId: unknown) {
  const id = z.uuid().safeParse(packageId);
  if (!id.success) return invalid;
  return runStaff(
    "bundles",
    (a) =>
      withTenant(a.clinicId, async (tx) => {
        const quote = await endQuote(tx, a, id.data);
        return quote ? { ok: true as const, quote } : invalid;
      }),
    { write: false },
  );
}

export async function endPlanAction(raw: unknown) {
  const p = z
    .object({ packageId: z.uuid(), refund: money, waive: money, method: z.enum(["cash", "card", "cliq"]) })
    .safeParse(raw);
  if (!p.success) return { ok: false as const, error: "invalid_amount" as const };
  const { packageId, refund, waive, method } = p.data;
  const t = await getTranslations({ locale: "ar", namespace: "Bundles" });
  return runStaff("bundles", (a) =>
    withTenant(a.clinicId, (tx) =>
      endPlan(tx, a, { packageId, refundFils: refund, waiveFils: waive, method, label: t("endLine") }),
    ),
  );
}

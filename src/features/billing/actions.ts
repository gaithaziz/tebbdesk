"use server";

import { z } from "zod";
import { withTenant } from "@/server/db";
import { runStaff, type StaffActor } from "@/server/action";
import { parseMoneyToFils } from "@/lib/format";
import { dateKeyOf } from "@/lib/tz";
import {
  addVisitService,
  closeCashBox,
  collectPayment,
  deleteReceipt,
  getCollection,
  reopenCashBox,
  voidInvoice,
} from "./service";

const run = <T>(fn: (a: StaffActor) => Promise<T>) => runStaff("billing", fn);
const runRead = <T>(fn: (a: StaffActor) => Promise<T>) => runStaff("billing", fn, { write: false });

export async function getCollectionAction(patientId: unknown) {
  const id = z.uuid().safeParse(patientId);
  if (!id.success) return { ok: false as const, error: "invalid" as const };
  return runRead(async (a) => {
    const data = await withTenant(a.clinicId, (tx) => getCollection(tx, a, id.data));
    return data ? { ok: true as const, data } : { ok: false as const, error: "invalid" as const };
  });
}

const collectInput = z.object({
  patientId: z.uuid(),
  includePrevious: z.boolean(),
  /** Discount in fils, already worked out by the dialog (it may be typed as an amount or a percentage). */
  discountFils: z.number().int().min(0),
  discountReason: z.string().trim().max(200).nullish(),
  method: z.enum(["cash", "card", "cliq", "insurance"]),
  /** JD typed by staff, e.g. "31.5" or "٣١٫٥". */
  amount: z.string().transform((v, ctx) => {
    const fils = parseMoneyToFils(v);
    if (fils === null) ctx.addIssue({ code: "custom", message: "invalid_amount" });
    return fils ?? 0;
  }),
});

export async function collectPaymentAction(input: unknown) {
  const parsed = collectInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid_amount" as const };
  const { amount, ...rest } = parsed.data;
  return run((a) =>
    withTenant(a.clinicId, (tx) =>
      collectPayment(tx, a, { ...rest, amountFils: amount }, dateKeyOf(new Date())),
    ),
  );
}

export async function closeCashBoxAction(counted: unknown) {
  const parsed = z.string().safeParse(counted);
  const fils = parsed.success ? parseMoneyToFils(parsed.data) : null;
  if (fils === null) return { ok: false as const, error: "invalid_amount" as const };
  return run((a) => withTenant(a.clinicId, (tx) => closeCashBox(tx, a, dateKeyOf(new Date()), fils)));
}

/** Owner: opens today's closed box again. */
export async function reopenCashBoxAction(reason: unknown) {
  const parsed = z.string().trim().min(1).max(200).safeParse(reason);
  if (!parsed.success) return { ok: false as const, error: "reason_required" as const };
  return run((a) => withTenant(a.clinicId, (tx) => reopenCashBox(tx, a, dateKeyOf(new Date()), parsed.data)));
}

export async function voidInvoiceAction(input: unknown) {
  const parsed = z.object({ id: z.uuid(), reason: z.string().trim().min(1).max(200) }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "reason_required" as const };
  return run((a) => withTenant(a.clinicId, (tx) => voidInvoice(tx, a, parsed.data.id, parsed.data.reason)));
}

/** Adds another service done in today's visit to the patient's bill (payment window). */
export async function addVisitServiceAction(input: unknown) {
  const parsed = z.object({ patientId: z.uuid(), serviceId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "service_not_found" as const };
  return run((a) => withTenant(a.clinicId, (tx) => addVisitService(tx, a, parsed.data)));
}

/** Owner (`payments.delete`): deletes a receipt, either reopening its bills or taking them away too. */
export async function deleteReceiptAction(input: unknown) {
  const parsed = z
    .object({
      paymentId: z.uuid(),
      mode: z.enum(["reopen", "with_bill"]),
      reason: z.string().trim().min(1).max(200),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "reason_required" as const };
  const { paymentId, mode, reason } = parsed.data;
  return run((a) => withTenant(a.clinicId, (tx) => deleteReceipt(tx, a, paymentId, mode, reason)));
}

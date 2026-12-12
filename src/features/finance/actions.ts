"use server";

import { z } from "zod";
import { parseMoneyToFils } from "@/lib/format";
import { runStaff } from "@/server/action";
import { withTenant } from "@/server/db";
import { EXPENSE_CATEGORIES } from "@/server/db/schema";
import { isStorageConfigured, objectSize, signedDownloadUrl, signedUploadUrl } from "@/server/storage";
import { eq } from "drizzle-orm";
import { files } from "@/server/db/schema";
import {
  authorizeReceipt,
  confirmReceipt,
  requestReceipt,
  addExpense,
  addRecurring,
  recordRecurring,
  setRecurringActive,
  voidExpense,
} from "./service";
import { setShare } from "./shares";

const expense = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.string().transform((v, ctx) => {
    const fils = parseMoneyToFils(v);
    if (fils === null) ctx.addIssue({ code: "custom", message: "invalid" });
    return fils ?? 0;
  }),
  /** Sales tax included in the amount; empty = none. */
  tax: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v?.trim()) return 0;
      const fils = parseMoneyToFils(v);
      if (fils === null) ctx.addIssue({ code: "custom", message: "invalid" });
      return fils ?? 0;
    }),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().max(300).nullable(),
  fromCash: z.boolean().default(false),
});

export async function addExpenseAction(raw: unknown) {
  const p = expense.safeParse(raw);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  const { amount, tax, ...rest } = p.data;
  return runStaff("expenses", (a) =>
    withTenant(a.clinicId, (tx) => addExpense(tx, a, { ...rest, amountFils: amount, taxFils: tax })),
  );
}

const voidInput = z.object({ id: z.uuid(), reason: z.string().max(200) });

export async function voidExpenseAction(raw: unknown) {
  const p = voidInput.safeParse(raw);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  return runStaff("expenses", (a) =>
    withTenant(a.clinicId, (tx) => voidExpense(tx, a, p.data.id, p.data.reason)),
  );
}

const recurring = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.string().transform((v, ctx) => {
    const fils = parseMoneyToFils(v);
    if (fils === null) ctx.addIssue({ code: "custom", message: "invalid" });
    return fils ?? 0;
  }),
  dayOfMonth: z.number().int().min(1).max(28),
  note: z.string().min(1).max(120),
});

export async function addRecurringAction(raw: unknown) {
  const p = recurring.safeParse(raw);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  const { amount, ...rest } = p.data;
  return runStaff("recurring", (a) =>
    withTenant(a.clinicId, (tx) => addRecurring(tx, a, { ...rest, amountFils: amount })),
  );
}

const toggle = z.object({ id: z.uuid(), active: z.boolean() });

export async function setRecurringActiveAction(raw: unknown) {
  const p = toggle.safeParse(raw);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  return runStaff("recurring", (a) =>
    withTenant(a.clinicId, async (tx) => {
      const r = await setRecurringActive(tx, a, p.data.id, p.data.active);
      return r.ok ? r : { ok: false as const, error: "not_found" as const };
    }),
  );
}

const record = z.object({ id: z.uuid(), month: z.string().regex(/^\d{4}-\d{2}$/) });

export async function recordRecurringAction(raw: unknown) {
  const p = record.safeParse(raw);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  return runStaff("recurring", (a) =>
    withTenant(a.clinicId, (tx) => recordRecurring(tx, a, p.data.id, p.data.month)),
  );
}

const receiptInput = z.object({
  expenseId: z.uuid(),
  mime: z.string().max(100),
  sizeBytes: z.number().int().positive(),
  originalName: z.string().max(200).nullish(),
});

/** Step 1: permission and limits, then a short-lived signed PUT URL. */
export async function requestReceiptAction(raw: unknown) {
  const p = receiptInput.safeParse(raw);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  if (!isStorageConfigured()) return { ok: false as const, error: "unavailable" as const };
  return runStaff("receipts", (a) =>
    withTenant(a.clinicId, async (tx) => {
      const res = await requestReceipt(tx, a, p.data.expenseId, p.data);
      if (!res.ok) return res;
      return {
        ok: true as const,
        fileId: res.fileId,
        uploadUrl: await signedUploadUrl(res.storageKey, p.data.mime, p.data.sizeBytes),
      };
    }),
  );
}

/** Step 2: the browser finished the PUT; verify the object is really there with the declared size. */
export async function confirmReceiptAction(fileId: unknown) {
  const p = z.uuid().safeParse(fileId);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  return runStaff("receipts", async (a) => {
    const key = await withTenant(a.clinicId, async (tx) => {
      const [row] = await tx.select({ key: files.storageKey }).from(files).where(eq(files.id, p.data));
      return row?.key ?? null;
    });
    const size = key ? await objectSize(key) : null;
    return withTenant(a.clinicId, (tx) => confirmReceipt(tx, a, p.data, size));
  });
}

/** A signed GET URL (5 minutes) after the permission check and its audit row. */
export async function receiptUrlAction(fileId: unknown) {
  const p = z.uuid().safeParse(fileId);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  if (!isStorageConfigured()) return { ok: false as const, error: "unavailable" as const };
  return runStaff(
    "receipts",
    async (a) => {
      const auth = await withTenant(a.clinicId, (tx) => authorizeReceipt(tx, a, p.data));
      if (!auth.ok) return auth;
      return { ok: true as const, url: await signedDownloadUrl(auth.storageKey, auth.mime) };
    },
    { write: false },
  );
}

/** A practitioner's share rate (default or per service) from a month on. */
export async function setShareAction(input: unknown) {
  const parsed = z
    .object({
      memberId: z.uuid(),
      serviceId: z.uuid().nullable(),
      sharePct: z.number().min(0).max(100),
      fromMonth: z.string().regex(/^\d{4}-\d{2}$/),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runStaff("finance", (a) => withTenant(a.clinicId, (tx) => setShare(tx, a, parsed.data)));
}

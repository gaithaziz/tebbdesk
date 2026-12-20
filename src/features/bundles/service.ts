import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { addInvoiceItem, getOrCreateCashBox } from "@/features/billing/service";
import { invoiceTotal, statusAfterPayment } from "@/features/billing/money";
import { audit } from "@/server/audit";
import type { Tx } from "@/server/db";
import {
  appointments,
  bundles,
  invoiceItems,
  invoices,
  packages,
  payments,
  services,
  type BundleLine,
  type PaymentMethod,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { can } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { addDays, dateKeyOf } from "@/lib/tz";

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

const base = (a: Actor) => ({ clinicId: a.clinicId, actorUserId: a.userId, actorRole: a.role });
const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });

export const MAX_BUNDLE_LINES = 12;

/** A plan line with sessions left, not ended and not expired. */
const usable = (today: string) =>
  and(
    isNull(packages.cancelledAt),
    lt(packages.sessionsUsed, packages.sessionsTotal),
    or(isNull(packages.expiresOn), gte(packages.expiresOn, today)),
  );

// ───────────────────────── setting up ─────────────────────────

export type BundleInput = {
  nameAr: string;
  nameEn: string | null;
  priceFils: number;
  lines: BundleLine[];
  validDays: number | null;
  isBookableOnline: boolean;
};

export type SaveBundleResult = { ok: true; id: string } | { ok: false; error: "invalid" | "not_found" };

function validBundle(i: BundleInput): boolean {
  const ids = i.lines.map((l) => l.serviceId);
  return (
    i.nameAr.trim().length >= 2 &&
    i.nameAr.length <= 120 &&
    Number.isInteger(i.priceFils) &&
    i.priceFils >= 0 &&
    i.priceFils <= 100_000_000 &&
    i.lines.length >= 1 &&
    i.lines.length <= MAX_BUNDLE_LINES &&
    new Set(ids).size === ids.length &&
    i.lines.every((l) => Number.isInteger(l.sessions) && l.sessions >= 1 && l.sessions <= 100) &&
    (i.validDays === null || (Number.isInteger(i.validDays) && i.validDays >= 1 && i.validDays <= 1000))
  );
}

/** Creates or (with `id`) changes a bundle. Plans already started keep what they were sold at. `settings.manage`. */
export async function saveBundle(
  tx: Tx,
  a: Actor,
  input: BundleInput,
  id?: string,
): Promise<SaveBundleResult> {
  if (!can(asMember(a), "settings.manage", { mode: "write" })) throw new ForbiddenError();
  if (!validBundle(input)) return { ok: false, error: "invalid" };
  const found = await tx
    .select({ id: services.id })
    .from(services)
    .where(
      inArray(
        services.id,
        input.lines.map((l) => l.serviceId),
      ),
    );
  if (found.length !== input.lines.length) return { ok: false, error: "invalid" };
  const values = {
    nameAr: input.nameAr.trim(),
    nameEn: input.nameEn,
    priceFils: input.priceFils,
    lines: input.lines,
    validDays: input.validDays,
    isBookableOnline: input.isBookableOnline,
  };
  const [row] = id
    ? await tx.update(bundles).set(values).where(eq(bundles.id, id)).returning({ id: bundles.id })
    : await tx
        .insert(bundles)
        .values({ ...values, clinicId: a.clinicId, createdBy: a.memberId })
        .returning({ id: bundles.id });
  if (!row) return { ok: false, error: "not_found" };
  await audit(tx, {
    ...base(a),
    action: id ? "settings.bundle.update" : "settings.bundle.create",
    entity: "bundle",
    entityId: row.id,
  });
  return { ok: true, id: row.id };
}

export async function setBundleActive(tx: Tx, a: Actor, id: string, active: boolean): Promise<boolean> {
  if (!can(asMember(a), "settings.manage", { mode: "write" })) throw new ForbiddenError();
  const done = await tx
    .update(bundles)
    .set({ active })
    .where(eq(bundles.id, id))
    .returning({ id: bundles.id });
  if (done.length === 0) return false;
  await audit(tx, {
    ...base(a),
    action: active ? "settings.bundle.activate" : "settings.bundle.deactivate",
    entity: "bundle",
    entityId: id,
  });
  return true;
}

export type BundleView = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  priceFils: number;
  validDays: number | null;
  isBookableOnline: boolean;
  active: boolean;
  lines: (BundleLine & { nameAr: string; nameEn: string | null; durationMin: number; active: boolean })[];
};

/** Every bundle with its services' names, newest last. Reference data: no permission of its own. */
export async function listBundles(tx: Tx): Promise<BundleView[]> {
  const rows = await tx.select().from(bundles).orderBy(desc(bundles.active), asc(bundles.nameAr));
  if (rows.length === 0) return [];
  const svc = await tx.select().from(services);
  const byId = new Map(svc.map((s) => [s.id, s]));
  return rows.map((b) => ({
    id: b.id,
    nameAr: b.nameAr,
    nameEn: b.nameEn,
    priceFils: b.priceFils,
    validDays: b.validDays,
    isBookableOnline: b.isBookableOnline,
    active: b.active,
    lines: b.lines.flatMap((l) => {
      const s = byId.get(l.serviceId);
      return s
        ? [{ ...l, nameAr: s.nameAr, nameEn: s.nameEn, durationMin: s.durationMin, active: s.active }]
        : [];
    }),
  }));
}

/** Bundles that can be booked now: switched on, with every service in them still offered. */
export async function bookableBundles(tx: Tx): Promise<BundleView[]> {
  return (await listBundles(tx)).filter(
    (b) => b.active && b.lines.length > 0 && b.lines.every((l) => l.active),
  );
}

// ───────────────────────── a patient's bundle ─────────────────────────

/** The service ids of the patient's running plan from this bundle that still have a session; empty when none. */
export async function bundleLeft(
  tx: Tx,
  patientId: string,
  bundleId: string,
  now = new Date(),
): Promise<string[]> {
  const rows = await tx
    .select({ serviceId: packages.serviceId })
    .from(packages)
    .where(and(eq(packages.patientId, patientId), eq(packages.bundleId, bundleId), usable(dateKeyOf(now))));
  return rows.map((r) => r.serviceId);
}

/** The bundle's one price split over its lines by what each would cost alone; the last line takes the remainder. */
export function splitPrice(priceFils: number, weights: number[]): number[] {
  const total = weights.reduce((s, w) => s + w, 0);
  let given = 0;
  return weights.map((w, i) => {
    if (i === weights.length - 1) return priceFils - given;
    const share = Math.floor(total > 0 ? (priceFils * w) / total : priceFils / weights.length);
    given += share;
    return share;
  });
}

/**
 * Puts the bundle on the patient's file and its price on their bill, unless a plan from it is already running. Called
 * when the desk collects ahead and when a bundle visit ends; callers check permissions.
 */
export async function startBundle(
  tx: Tx,
  a: Actor,
  patientId: string,
  bundleId: string,
  now = new Date(),
): Promise<boolean> {
  // Two starts at once (desk and end of visit) must not bill twice.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${patientId + ":" + bundleId}))`);
  if ((await bundleLeft(tx, patientId, bundleId, now)).length > 0) return false;
  const [bundle] = await tx.select().from(bundles).where(eq(bundles.id, bundleId));
  if (!bundle) return false;
  const svc = await tx
    .select()
    .from(services)
    .where(
      inArray(
        services.id,
        bundle.lines.map((l) => l.serviceId),
      ),
    );
  const lines = bundle.lines.flatMap((l) => {
    const s = svc.find((x) => x.id === l.serviceId);
    return s ? [{ ...l, service: s }] : [];
  });
  if (lines.length === 0) return false;
  const prices = splitPrice(
    bundle.priceFils,
    lines.map((l) => l.service.priceFils * l.sessions),
  );
  const planId = uuidv7();
  for (const [i, l] of lines.entries()) {
    const invoiceId = await addInvoiceItem(tx, a, {
      patientId,
      serviceId: null,
      appointmentId: null,
      description: `${bundle.nameAr}: ${l.service.nameAr} × ${l.sessions}`,
      qty: 1,
      unitPriceFils: prices[i],
    });
    const [row] = await tx
      .insert(packages)
      .values({
        clinicId: a.clinicId,
        patientId,
        serviceId: l.serviceId,
        sessionsTotal: l.sessions,
        priceFils: prices[i],
        expiresOn: bundle.validDays ? addDays(dateKeyOf(now), bundle.validDays) : null,
        invoiceId,
        planId,
        planTitle: bundle.nameAr,
        bundleId,
        billMode: "upfront",
        createdBy: a.memberId,
      })
      .returning({ id: packages.id });
    await audit(tx, {
      ...base(a),
      action: "package.sell",
      entity: "package",
      entityId: row.id,
      patientId,
      reason: `bundle ${prices[i]} fils`,
    });
  }
  return true;
}

export type PendingBundle = { bundleId: string; name: string; priceFils: number };

/** Bundles this patient has booked but not started: what the desk can collect ahead. */
export async function pendingBundles(tx: Tx, patientId: string, now = new Date()): Promise<PendingBundle[]> {
  const rows = await tx
    .selectDistinct({ bundleId: bundles.id, name: bundles.nameAr, priceFils: bundles.priceFils })
    .from(appointments)
    .innerJoin(bundles, eq(bundles.id, appointments.bundleId))
    .where(
      and(
        eq(appointments.patientId, patientId),
        isNull(appointments.deletedAt),
        eq(appointments.pendingApproval, false),
        inArray(appointments.status, ["booked", "confirmed", "arrived", "in_session"]),
      ),
    );
  const out = [];
  for (const r of rows) if ((await bundleLeft(tx, patientId, r.bundleId, now)).length === 0) out.push(r);
  return out;
}

/** The desk adds a booked bundle to the bill before the first visit. Whoever takes payments. */
export async function billBundle(
  tx: Tx,
  a: Actor,
  input: { patientId: string; bundleId: string },
  now = new Date(),
): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  if (!can(asMember(a), "payments.collect", { mode: "write" })) throw new ForbiddenError();
  const booked = await pendingBundles(tx, input.patientId, now);
  if (!booked.some((b) => b.bundleId === input.bundleId)) return { ok: false, error: "not_found" };
  await startBundle(tx, a, input.patientId, input.bundleId, now);
  return { ok: true };
}

// ───────────────────────── ending a plan early ─────────────────────────

export type EndQuote = {
  priceFils: number;
  used: number;
  total: number;
  /** The most that can be handed back. */
  maxRefundFils: number;
  /** Still owed on this plan's bill: the most that can be cancelled. */
  owedFils: number;
};

/** The lines of one plan (or a single package) that are still running, with their bills locked. */
async function openPlan(tx: Tx, packageId: string) {
  const [first] = await tx.select().from(packages).where(eq(packages.id, packageId));
  if (!first) return null;
  const rows = await tx
    .select()
    .from(packages)
    .where(
      and(
        first.planId ? eq(packages.planId, first.planId) : eq(packages.id, first.id),
        isNull(packages.cancelledAt),
      ),
    )
    .for("update");
  if (rows.length === 0 || rows.every((r) => r.sessionsUsed >= r.sessionsTotal)) return null;
  const ids = [...new Set(rows.flatMap((r) => (r.invoiceId ? [r.invoiceId] : [])))];
  const bills = ids.length
    ? await tx
        .select()
        .from(invoices)
        .where(and(inArray(invoices.id, ids), isNull(invoices.deletedAt), sql`${invoices.status} <> 'void'`))
        .orderBy(asc(invoices.issuedAt))
        .for("update")
    : [];
  return { patientId: first.patientId, bundleId: first.bundleId, rows, bills };
}

function quoteOf(plan: NonNullable<Awaited<ReturnType<typeof openPlan>>>): EndQuote {
  // Only money the plan put on a bill can come back; a per-visit plan has billed just the sessions that happened.
  const price = plan.rows.filter((r) => r.billMode === "upfront").reduce((s, r) => s + r.priceFils, 0);
  const paid = plan.bills.reduce((s, b) => s + b.paidFils, 0);
  const owed = plan.bills.reduce((s, b) => s + b.totalFils - b.paidFils, 0);
  return {
    priceFils: price,
    used: plan.rows.reduce((s, r) => s + r.sessionsUsed, 0),
    total: plan.rows.reduce((s, r) => s + r.sessionsTotal, 0),
    maxRefundFils: Math.min(price, paid),
    owedFils: Math.min(price, owed),
  };
}

/** Who may end a plan and hand money back: the same people who may delete a receipt. */
export const canEndPlan = (a: Actor) => can(asMember(a), "payments.delete", { mode: "write" });

export async function endQuote(tx: Tx, a: Actor, packageId: string): Promise<EndQuote | null> {
  if (!canEndPlan(a)) throw new ForbiddenError();
  const plan = await openPlan(tx, packageId);
  return plan ? quoteOf(plan) : null;
}

export type EndPlanResult =
  { ok: true } | { ok: false; error: "not_found" | "invalid_amount" | "cash_box_closed" | "no_branch" };

/**
 * «إنهاء الباقة»: the remaining sessions are cancelled. Money handed back is a negative payment in today's cash box,
 * and what is no longer owed comes off the bill as a negative line, so every total follows by itself.
 */
export async function endPlan(
  tx: Tx,
  a: Actor,
  input: {
    packageId: string;
    refundFils: number;
    waiveFils: number;
    method: PaymentMethod;
    /** What the line on the bill says, before the bundle's name. */
    label: string;
  },
  now = new Date(),
): Promise<EndPlanResult> {
  if (!canEndPlan(a)) throw new ForbiddenError();
  const plan = await openPlan(tx, input.packageId);
  if (!plan) return { ok: false, error: "not_found" };
  const q = quoteOf(plan);
  const { refundFils: refund, waiveFils: waive } = input;
  if (
    !Number.isInteger(refund) ||
    !Number.isInteger(waive) ||
    refund < 0 ||
    waive < 0 ||
    refund > q.maxRefundFils ||
    waive > q.owedFils ||
    refund + waive > q.priceFils
  )
    return { ok: false, error: "invalid_amount" };

  let box = null;
  if (refund > 0) {
    box = await getOrCreateCashBox(tx, a.clinicId, dateKeyOf(now));
    if (!box) return { ok: false, error: "no_branch" };
    if (box.closedAt) return { ok: false, error: "cash_box_closed" };
  }

  let refundLeft = refund;
  let waiveLeft = waive;
  const name = plan.rows[0].planTitle;
  for (const b of plan.bills) {
    const back = Math.min(refundLeft, b.paidFils);
    const off = Math.min(waiveLeft, b.totalFils - b.paidFils);
    if (back + off === 0) continue;
    refundLeft -= back;
    waiveLeft -= off;
    const subtotal = b.subtotalFils - back - off;
    const total = invoiceTotal(subtotal, b.discountFils);
    const paid = b.paidFils - back;
    await tx.insert(invoiceItems).values({
      clinicId: a.clinicId,
      invoiceId: b.id,
      description: name ? `${input.label}: ${name}` : input.label,
      qty: 1,
      unitPriceFils: -(back + off),
    });
    await tx
      .update(invoices)
      .set({
        subtotalFils: subtotal,
        totalFils: total,
        paidFils: paid,
        status: statusAfterPayment(total, paid),
      })
      .where(eq(invoices.id, b.id));
    if (back > 0)
      await tx.insert(payments).values({
        clinicId: a.clinicId,
        invoiceId: b.id,
        patientId: plan.patientId,
        amountFils: -back,
        method: input.method,
        receivedBy: a.memberId,
        cashBoxId: box!.id,
      });
  }
  if (refundLeft > 0 || waiveLeft > 0) throw new Error("end plan: could not place the amounts on the bills");

  await tx
    .update(packages)
    .set({ cancelledAt: now })
    .where(
      inArray(
        packages.id,
        plan.rows.map((r) => r.id),
      ),
    );
  // Visits still booked under the bundle must not start (and bill) it again.
  if (plan.bundleId)
    await tx
      .update(appointments)
      .set({ bundleId: null })
      .where(
        and(
          eq(appointments.patientId, plan.patientId),
          eq(appointments.bundleId, plan.bundleId),
          inArray(appointments.status, ["booked", "confirmed", "arrived", "in_session"]),
        ),
      );
  await audit(tx, {
    ...base(a),
    action: "package.end",
    entity: "package",
    entityId: plan.rows[0].id,
    patientId: plan.patientId,
    reason: `refund ${refund} fils, cancelled ${waive} fils`,
  });
  return { ok: true };
}

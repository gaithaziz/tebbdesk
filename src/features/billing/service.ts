import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, sql, ne } from "drizzle-orm";
import { dateKeyOf, dayBounds } from "@/lib/tz";
import { audit } from "@/server/audit";
import { mainBranch } from "@/server/branch";
import type { Tx } from "@/server/db";
import {
  appointments,
  cashBoxes,
  expenses,
  invoiceItems,
  invoices,
  members,
  packages,
  patients,
  payments,
  services,
  users,
  type PaymentMethod,
} from "@/server/db/schema";
import { can, grantOf } from "@/server/permissions/can";
import type { RoleKey } from "@/server/permissions/matrix";
import {
  allocate,
  discountFor,
  invoiceTotal,
  outstanding,
  receiptIsOnlyMoney,
  statusAfterPayment,
  visitLines,
} from "./money";

export type Actor = {
  clinicId: string;
  userId: string;
  memberId: string;
  role: RoleKey;
  discountLimitPct?: number | null;
};

import { ForbiddenError } from "@/server/permissions/errors";

export { ForbiddenError };

const asMember = (a: Actor) => ({ id: a.memberId, role: a.role, discountLimitPct: a.discountLimitPct });
const base = (a: Pick<Actor, "clinicId" | "userId" | "role">) => ({
  clinicId: a.clinicId,
  actorUserId: a.userId,
  actorRole: a.role,
});

const OPEN = ["issued", "partially_paid"] as const;

/** Largest discount % this member may give (0 = none), from their grant and per-member limit. */
export function discountLimitFor(a: Actor): number {
  const grant = grantOf(asMember(a), "payments.discount");
  if (!grant) return 0;
  if (grant.level === "limit") return a.discountLimitPct ?? grant.maxPct;
  return 100;
}

async function nextInvoiceNumber(tx: Tx, clinicId: string): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${clinicId + ":invoice"}))`);
  const [{ next }] = await tx
    .select({ next: sql<number>`coalesce(max(${invoices.number}), 0) + 1` })
    .from(invoices);
  return Number(next);
}

/**
 * Ending a session bills the visit: adds the service price to the patient's open invoice, or opens
 * one. System behaviour of the flow, so it needs no payment permission; a visit is billed once.
 */
export async function addVisitToInvoice(
  tx: Tx,
  who: Pick<Actor, "clinicId" | "userId" | "role" | "memberId">,
  visit: { appointmentId: string; patientId: string; serviceId: string },
): Promise<void> {
  const [already] = await tx
    .select({ id: invoiceItems.id })
    .from(invoiceItems)
    .where(
      and(
        eq(invoiceItems.appointmentId, visit.appointmentId),
        eq(invoiceItems.serviceId, visit.serviceId),
        eq(invoiceItems.extra, false),
        isNull(invoiceItems.removedAt),
      ),
    );
  if (already) return;
  const [service] = await tx.select().from(services).where(eq(services.id, visit.serviceId));
  if (!service) return;
  await addInvoiceItem(tx, who, {
    patientId: visit.patientId,
    serviceId: service.id,
    appointmentId: visit.appointmentId,
    description: service.nameAr,
    qty: 1,
    unitPriceFils: service.priceFils,
  });
}

/**
 * Un-ending a session takes its lines off the bill; an invoice left with nothing on it is voided. Returns false, and
 * changes nothing, once someone has worked on that bill (money or a discount taken, or a service added at checkout):
 * the receipt has to be deleted first.
 */
export async function removeVisitFromInvoice(
  tx: Tx,
  who: Pick<Actor, "clinicId" | "userId" | "role">,
  visit: { appointmentId: string; patientId: string },
  now = new Date(),
): Promise<boolean> {
  const lines = await tx
    .select()
    .from(invoiceItems)
    .where(and(eq(invoiceItems.appointmentId, visit.appointmentId), isNull(invoiceItems.removedAt)));
  if (lines.length === 0) return true;
  if (lines.some((l) => l.extra)) return false;
  // Usually one invoice; check them all before changing any.
  const changes = [];
  for (const id of new Set(lines.map((l) => l.invoiceId))) {
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id)).for("update");
    const mine = lines.filter((l) => l.invoiceId === id);
    const subtotal = inv.subtotalFils - mine.reduce((s, l) => s + l.qty * l.unitPriceFils, 0);
    const total = invoiceTotal(subtotal, inv.discountFils);
    const discountedSince = inv.discountedAt && mine.some((l) => inv.discountedAt! >= l.createdAt);
    if (inv.status !== "void" && (total < inv.paidFils || discountedSince)) return false;
    changes.push({ inv, mine, subtotal, total });
  }
  for (const { inv, mine, subtotal, total } of changes) {
    await tx
      .update(invoiceItems)
      .set({ removedAt: now })
      .where(
        inArray(
          invoiceItems.id,
          mine.map((l) => l.id),
        ),
      );
    if (inv.status === "void") continue;
    const [other] = await tx
      .select({ id: invoiceItems.id })
      .from(invoiceItems)
      .where(and(eq(invoiceItems.invoiceId, inv.id), isNull(invoiceItems.removedAt)))
      .limit(1);
    await tx
      .update(invoices)
      .set({
        subtotalFils: subtotal,
        totalFils: total,
        status: other ? statusAfterPayment(total, inv.paidFils) : "void",
      })
      .where(eq(invoices.id, inv.id));
    await audit(tx, {
      ...base(who),
      action: other ? "invoice.reduce" : "invoice.void",
      entity: "invoice",
      entityId: inv.id,
      patientId: visit.patientId,
      reason: "session un-ended",
    });
  }
  return true;
}

/**
 * Adds a line to the patient's open invoice, or opens one (a zero total is issued as already paid). Used by visits
 * and by selling a session package. Callers do their own permission and duplicate checks.
 */
export async function addInvoiceItem(
  tx: Tx,
  who: Pick<Actor, "clinicId" | "userId" | "role" | "memberId">,
  item: {
    patientId: string;
    serviceId: string | null;
    appointmentId: string | null;
    description: string;
    qty: number;
    unitPriceFils: number;
    /** A service added at checkout to a visit that is already billed. */
    extra?: boolean;
  },
): Promise<string> {
  const amount = item.qty * item.unitPriceFils;
  const [open] = await tx
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.patientId, item.patientId),
        inArray(invoices.status, [...OPEN]),
        isNull(invoices.deletedAt),
      ),
    )
    .orderBy(desc(invoices.issuedAt))
    .limit(1);

  let invoiceId: string;
  if (open) {
    invoiceId = open.id;
    const subtotal = open.subtotalFils + amount;
    const total = invoiceTotal(subtotal, open.discountFils);
    await tx
      .update(invoices)
      .set({ subtotalFils: subtotal, totalFils: total, status: statusAfterPayment(total, open.paidFils) })
      .where(eq(invoices.id, open.id));
  } else {
    const [row] = await tx
      .insert(invoices)
      .values({
        clinicId: who.clinicId,
        number: await nextInvoiceNumber(tx, who.clinicId),
        patientId: item.patientId,
        status: amount === 0 ? "paid" : "issued",
        subtotalFils: amount,
        totalFils: amount,
        createdBy: who.memberId,
      })
      .returning({ id: invoices.id });
    invoiceId = row.id;
  }
  await tx.insert(invoiceItems).values({
    clinicId: who.clinicId,
    invoiceId,
    serviceId: item.serviceId,
    appointmentId: item.appointmentId,
    description: item.description,
    qty: item.qty,
    unitPriceFils: item.unitPriceFils,
    extra: item.extra ?? false,
  });
  await audit(tx, {
    ...base(who),
    action: open ? "invoice.extend" : "invoice.create",
    entity: "invoice",
    entityId: invoiceId,
    patientId: item.patientId,
  });
  return invoiceId;
}

/**
 * Money a patient already owed before the clinic started using the app (or with no visit behind it): a loose line on
 * their bill, no service and no sessions. Whoever takes payments can enter it.
 */
export async function addOldBalance(
  tx: Tx,
  a: Actor,
  input: { patientId: string; fils: number; description: string },
): Promise<{ ok: true } | { ok: false; error: "invalid_amount" | "invalid" }> {
  if (!can(asMember(a), "payments.collect", { mode: "write" })) throw new ForbiddenError();
  if (!Number.isInteger(input.fils) || input.fils <= 0 || input.fils > 100_000_000)
    return { ok: false, error: "invalid_amount" };
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(and(eq(patients.id, input.patientId), isNull(patients.deletedAt)));
  if (!patient) return { ok: false, error: "invalid" };
  await addInvoiceItem(tx, a, {
    patientId: patient.id,
    serviceId: null,
    appointmentId: null,
    description: input.description,
    qty: 1,
    unitPriceFils: input.fils,
  });
  return { ok: true };
}

/**
 * What "this visit" is worth on an open invoice: the latest visit's lines (its own service plus any added at
 * checkout), capped at what is still owed. A line without a visit (a package sale) counts alone. The rest of the
 * outstanding amount is the previous balance (earlier visits on the same invoice).
 */
export function visitShare(inv: Pick<OpenInvoice, "items" | "outstandingFils">): number {
  const lines = visitLines(inv.items);
  const worth = lines.reduce((s, i) => s + i.qty * i.unitPriceFils, 0);
  return lines.length ? Math.min(inv.outstandingFils, worth) : inv.outstandingFils;
}

/**
 * Who was billed for something since `since` that is still unpaid (places completed visits in «للدفع»). An older debt
 * alone doesn't count: it shows as the patient's balance, not as someone waiting at the desk.
 */
export async function patientsToPay(tx: Tx, patientIds: string[], since: Date): Promise<Set<string>> {
  if (patientIds.length === 0) return new Set();
  const rows = await tx
    .select({ patientId: invoices.patientId })
    .from(invoices)
    .innerJoin(invoiceItems, eq(invoiceItems.invoiceId, invoices.id))
    .where(
      and(
        isNull(invoiceItems.removedAt),
        gte(invoiceItems.createdAt, since),
        inArray(invoices.patientId, patientIds),
        inArray(invoices.status, [...OPEN]),
        isNull(invoices.deletedAt),
      ),
    )
    .groupBy(invoices.patientId);
  return new Set(rows.map((r) => r.patientId));
}

/**
 * What the payment window asks for first, per patient of `patientsToPay`: this visit's share of the newest open bill
 * (see `getCollection`). One query per waiting patient, and only a few wait at a time.
 */
export async function amountsToPay(tx: Tx, patientIds: string[], since: Date): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const id of await patientsToPay(tx, [...new Set(patientIds)], since)) {
    const newest = (await openInvoices(tx, id)).at(-1);
    if (newest) out.set(id, visitShare(newest));
  }
  return out;
}

/** The amount a patient owes: Σ (total − paid) over issued and partially paid invoices. */
export async function patientBalance(tx: Tx, patientId: string): Promise<number> {
  const [row] = await tx
    .select({ balance: sql<number>`coalesce(sum(${invoices.totalFils} - ${invoices.paidFils}), 0)` })
    .from(invoices)
    .where(
      and(eq(invoices.patientId, patientId), inArray(invoices.status, [...OPEN]), isNull(invoices.deletedAt)),
    );
  return Number(row.balance);
}

export type OpenInvoice = {
  id: string;
  number: number;
  subtotalFils: number;
  discountFils: number;
  totalFils: number;
  paidFils: number;
  outstandingFils: number;
  issuedAt: Date;
  items: { description: string; qty: number; unitPriceFils: number; appointmentId: string | null }[];
};

async function openInvoices(tx: Tx, patientId: string): Promise<OpenInvoice[]> {
  const rows = await tx
    .select()
    .from(invoices)
    .where(
      and(eq(invoices.patientId, patientId), inArray(invoices.status, [...OPEN]), isNull(invoices.deletedAt)),
    )
    .orderBy(asc(invoices.issuedAt), asc(invoices.number));
  if (rows.length === 0) return [];
  const items = await tx
    .select()
    .from(invoiceItems)
    .where(
      and(
        isNull(invoiceItems.removedAt),
        inArray(
          invoiceItems.invoiceId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(asc(invoiceItems.createdAt));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    subtotalFils: r.subtotalFils,
    discountFils: r.discountFils,
    totalFils: r.totalFils,
    paidFils: r.paidFils,
    outstandingFils: outstanding(r.totalFils, r.paidFils),
    issuedAt: r.issuedAt,
    items: items
      .filter((i) => i.invoiceId === r.id)
      .map((i) => ({
        description: i.description,
        qty: i.qty,
        unitPriceFils: i.unitPriceFils,
        appointmentId: i.appointmentId,
      })),
  }));
}

/** Data for the collect-payment dialog. The newest open invoice is "this visit"; older ones are the previous balance. */
export async function getCollection(tx: Tx, a: Actor, patientId: string, now = new Date()) {
  if (!can(asMember(a), "payments.collect", { mode: "read" })) throw new ForbiddenError();
  const [patient] = await tx
    .select({ nameAr: patients.nameAr, nameEn: patients.nameEn })
    .from(patients)
    .where(and(eq(patients.id, patientId), isNull(patients.deletedAt)));
  if (!patient) return null;
  const list = await openInvoices(tx, patientId);
  const current = list.at(-1) ?? null;
  const previous = list.slice(0, -1);
  return {
    patient,
    current,
    previous,
    /** This visit's share of the newest invoice (see visitShare). */
    visitShareFils: current ? visitShare(current) : 0,
    totalOutstandingFils: list.reduce((s, i) => s + i.outstandingFils, 0),
    /** Owed beyond this visit: earlier visits on the open invoice plus any older open invoices. */
    previousOutstandingFils:
      previous.reduce((s, i) => s + i.outstandingFils, 0) +
      (current ? current.outstandingFils - visitShare(current) : 0),
    maxDiscountPct: discountLimitFor(a),
    /** The part of each amount this member may waive with no percentage limit: their own work (the doctor's price). */
    freeDiscountFils: await freeDiscount(tx, a, patientId, current),
    /** Today's finished visit, which services can be added to at checkout (null: nothing to add to). */
    visit: await todaysVisit(tx, patientId, now),
    /** What can be added: the clinic's active services at their price. Empty for members who only read. */
    services: can(asMember(a), "payments.collect", { mode: "write" }) ? await activeServices(tx) : [],
  };
}

/** The patient's latest visit that ended today (Asia/Amman), or null. */
async function todaysVisit(tx: Tx, patientId: string, now: Date) {
  const { start, end } = dayBounds(dateKeyOf(now));
  const [row] = await tx
    .select({ id: appointments.id, practitionerId: appointments.practitionerId })
    .from(appointments)
    .where(
      and(
        eq(appointments.patientId, patientId),
        eq(appointments.status, "completed"),
        isNull(appointments.deletedAt),
        gte(appointments.endedAt, start),
        lt(appointments.endedAt, end),
      ),
    )
    .orderBy(desc(appointments.endedAt))
    .limit(1);
  return row ?? null;
}

export type AddServiceResult = { ok: true } | { ok: false; error: "no_visit" | "service_not_found" };

/**
 * Services done in today's visit on top of what was booked (a filling on top of the check-up): a line each at the
 * service's price, tied to the visit so it counts for the visit's doctor. Added by whoever takes payments, or by the
 * doctor of that visit. Discounts are a separate step, so the price here is always the service's own.
 */
export async function addVisitService(
  tx: Tx,
  a: Actor,
  input: { patientId: string; serviceIds: string[] },
  now = new Date(),
): Promise<AddServiceResult> {
  const visit = await todaysVisit(tx, input.patientId, now);
  if (!canAddServices(a, visit)) throw new ForbiddenError();
  if (!visit) return { ok: false, error: "no_visit" };
  const ids = [...new Set(input.serviceIds)];
  const found = await tx
    .select()
    .from(services)
    .where(and(inArray(services.id, ids), eq(services.active, true)));
  if (ids.length === 0 || found.length !== ids.length) return { ok: false, error: "service_not_found" };
  for (const service of found) {
    await addInvoiceItem(tx, a, {
      patientId: input.patientId,
      serviceId: service.id,
      appointmentId: visit.id,
      description: service.nameAr,
      qty: 1,
      unitPriceFils: service.priceFils,
      extra: true,
    });
  }
  // Something new to pay: back to «للدفع».
  await tx.update(appointments).set({ checkedOutAt: null }).where(eq(appointments.id, visit.id));
  return { ok: true };
}

const canAddServices = (a: Actor, visit: { practitionerId: string } | null) =>
  can(asMember(a), "payments.collect", { mode: "write" }) ||
  (visit?.practitionerId === a.memberId &&
    can(asMember(a), "appointments.view_book", { mode: "write", ownedByMember: true }));

function activeServices(tx: Tx) {
  return tx
    .select({
      id: services.id,
      nameAr: services.nameAr,
      nameEn: services.nameEn,
      priceFils: services.priceFils,
    })
    .from(services)
    .where(eq(services.active, true))
    .orderBy(asc(services.nameAr));
}

/**
 * What the doctor may set a price on: the unpaid amount of their own visits, and of package or plan bills of their
 * patients. Members with an unlimited discount (owner, accountant) may set it on everything owed.
 */
async function priceScope(tx: Tx, a: Actor, patientId: string) {
  const grant = grantOf(asMember(a), "payments.discount");
  if (!grant) throw new ForbiddenError();
  const list = await openInvoices(tx, patientId);
  const mine = new Set(
    (
      await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.patientId, patientId),
            eq(appointments.practitionerId, a.memberId),
            ne(appointments.status, "cancelled"),
            isNull(appointments.deletedAt),
          ),
        )
    ).map((r) => r.id),
  );
  const all = grant.level !== "limit";
  const eligible = (i: OpenInvoice["items"][number]) =>
    all || (i.appointmentId ? mine.has(i.appointmentId) : mine.size > 0);
  const scoped = list.map((inv) => {
    const lines = inv.items.filter(eligible);
    const worth = lines.reduce((s, i) => s + i.qty * i.unitPriceFils, 0);
    return { inv, lines, outstandingFils: Math.min(inv.outstandingFils, worth) };
  });
  return {
    scoped,
    eligibleFils: scoped.reduce((s, i) => s + i.outstandingFils, 0),
    owedFils: list.reduce((s, i) => s + i.outstandingFils, 0),
  };
}

/**
 * How much of «this visit» and of «everything owed» a member with a limited discount may still waive in full: the
 * unpaid amount of their own work. Members with no limit, or none at all, get zero (their percentage covers it).
 */
async function freeDiscount(tx: Tx, a: Actor, patientId: string, current: OpenInvoice | null) {
  if (!current || grantOf(asMember(a), "payments.discount")?.level !== "limit") return { visit: 0, all: 0 };
  const { scoped, eligibleFils } = await priceScope(tx, a, patientId);
  const newest = scoped.find((s) => s.inv.id === current.id)?.outstandingFils ?? 0;
  return { visit: Math.min(newest, visitShare(current)), all: eligibleFils };
}

/** For screens: how much this member may set a price on here (0 = show no button; the payment window does it). */
export async function priceableFils(tx: Tx, a: Actor, patientId: string): Promise<number> {
  const grant = grantOf(asMember(a), "payments.discount");
  if (!grant) return 0;
  if (grant.level !== "limit" && can(asMember(a), "payments.collect", { mode: "write" })) return 0;
  return (await priceScope(tx, a, patientId)).eligibleFils;
}

export async function getPriceView(tx: Tx, a: Actor, patientId: string, now = new Date()) {
  const [patient] = await tx
    .select({ nameAr: patients.nameAr, nameEn: patients.nameEn })
    .from(patients)
    .where(and(eq(patients.id, patientId), isNull(patients.deletedAt)));
  if (!patient) return null;
  const { scoped, eligibleFils, owedFils } = await priceScope(tx, a, patientId);
  const visit = await todaysVisit(tx, patientId, now);
  return {
    patient,
    lines: scoped.flatMap((s) =>
      s.outstandingFils > 0
        ? s.lines.map((l) => ({ description: l.description, fils: l.qty * l.unitPriceFils }))
        : [],
    ),
    eligibleFils,
    /** Owed for other people's visits: shown, not changeable here. */
    otherFils: owedFils - eligibleFils,
    services: visit && canAddServices(a, visit) ? await activeServices(tx) : [],
  };
}

/** Two people waiving or paying the same bill take turns. */
async function lockOpenInvoices(tx: Tx, patientId: string) {
  await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.patientId, patientId), inArray(invoices.status, [...OPEN])))
    .for("update");
}

export type SetPriceResult = { ok: true } | { ok: false; error: "no_invoice" | "invalid_amount" };

/**
 * «The patient pays 70 instead of 100»: the difference becomes a discount on the unpaid bills, oldest first. No
 * percentage limit (the owner's decision, 2026-12-19); taking the discount permission away from a role switches it
 * off. No money moves, and money already paid is never touched.
 */
export async function setAgreedPrice(
  tx: Tx,
  a: Actor,
  input: { patientId: string; priceFils: number; note?: string | null },
): Promise<SetPriceResult> {
  await lockOpenInvoices(tx, input.patientId);
  const { scoped, eligibleFils } = await priceScope(tx, a, input.patientId);
  if (eligibleFils === 0) return { ok: false, error: "no_invoice" };
  const price = input.priceFils;
  if (!Number.isInteger(price) || price < 0 || price >= eligibleFils)
    return { ok: false, error: "invalid_amount" };
  const spread = allocate(
    scoped
      .filter((s) => s.outstandingFils > 0)
      .map((s) => ({ id: s.inv.id, outstandingFils: s.outstandingFils })),
    eligibleFils - price,
  )!;
  const note = input.note?.trim().slice(0, 200);
  for (const d of spread) {
    const { inv } = scoped.find((s) => s.inv.id === d.id)!;
    await discountInvoice(tx, a, input.patientId, inv, d.amountFils, {
      basis: eligibleFils,
      why: note ? `agreed price: ${note}` : "agreed price",
    });
  }
  return { ok: true };
}

async function discountInvoice(
  tx: Tx,
  a: Actor,
  patientId: string,
  inv: OpenInvoice,
  fils: number,
  { basis, why }: { basis: number; why: string },
) {
  inv.discountFils += fils;
  inv.totalFils = invoiceTotal(inv.subtotalFils, inv.discountFils);
  inv.outstandingFils -= fils;
  await tx
    .update(invoices)
    .set({
      discountFils: inv.discountFils,
      discountedAt: sql`now()`,
      totalFils: inv.totalFils,
      status: statusAfterPayment(inv.totalFils, inv.paidFils),
    })
    .where(eq(invoices.id, inv.id));
  await audit(tx, {
    ...base(a),
    action: "payment.discount",
    entity: "invoice",
    entityId: inv.id,
    patientId,
    reason: `${fils} fils of ${basis}: ${why}`,
  });
}

export type CollectInput = {
  patientId: string;
  includePrevious: boolean;
  /** Discount in fils, off what is being collected (this visit, or the whole balance). 0 = none. */
  discountFils: number;
  discountReason?: string | null;
  method: PaymentMethod;
  /** May be 0 only with a discount: the whole amount forgiven, nothing paid. */
  amountFils: number;
};

export type CollectResult =
  | { ok: true; paidFils: number; remainingFils: number; receiptPaymentId: string | null }
  | {
      ok: false;
      error:
        | "no_invoice"
        | "invalid_amount"
        | "discount_over_limit"
        | "discount_reason_required"
        | "cash_box_closed"
        | "no_branch";
    };

export async function getOrCreateCashBox(tx: Tx, clinicId: string, dateKey: string) {
  const branch = await mainBranch(tx);
  if (!branch) return null;
  await tx
    .insert(cashBoxes)
    .values({ clinicId, branchId: branch.id, date: dateKey })
    .onConflictDoNothing({ target: [cashBoxes.clinicId, cashBoxes.branchId, cashBoxes.date] });
  const [box] = await tx
    .select()
    .from(cashBoxes)
    .where(and(eq(cashBoxes.branchId, branch.id), eq(cashBoxes.date, dateKey)));
  return box ?? null;
}

/**
 * Takes a payment, with an optional discount given as an amount (the dialog may type it as a percentage). The limit
 * is checked here: a discount may not exceed the member's percentage of what is being collected. A discount can
 * cover the whole rest ("forgive the rest"), and with nothing paid it closes the bill with no payment row. Discounts
 * are spread over the open invoices oldest first, like payments, and audited with the amount and reason.
 */
export async function collectPayment(
  tx: Tx,
  a: Actor,
  input: CollectInput,
  dateKey: string,
  now = new Date(),
): Promise<CollectResult> {
  if (!can(asMember(a), "payments.collect", { mode: "write" })) throw new ForbiddenError();
  await lockOpenInvoices(tx, input.patientId);
  const list = await openInvoices(tx, input.patientId);
  const current = list.at(-1);
  if (!current) return { ok: false, error: "no_invoice" };

  // "This visit only" touches the newest invoice alone; "everything" all open ones.
  const scope = input.includePrevious ? list : [current];
  const basis = input.includePrevious ? list.reduce((s, i) => s + i.outstandingFils, 0) : visitShare(current);
  const owed = list.reduce((s, i) => s + i.outstandingFils, 0);
  const discount = input.discountFils;
  if (!Number.isInteger(discount) || discount < 0 || discount > basis)
    return { ok: false, error: "invalid_amount" };
  if (!Number.isInteger(input.amountFils) || input.amountFils < 0 || input.amountFils > owed - discount)
    return { ok: false, error: "invalid_amount" };
  if (input.amountFils === 0 && discount === 0) return { ok: false, error: "invalid_amount" };

  // Past the percentage limit only on the member's own work, and then only those bills are lowered.
  let ownOnly: { id: string; outstandingFils: number }[] | null = null;
  if (discount > 0) {
    if (!grantOf(asMember(a), "payments.discount")) throw new ForbiddenError();
    if (discount > discountFor(basis, discountLimitFor(a))) {
      const free = await freeDiscount(tx, a, input.patientId, current);
      if (discount > (input.includePrevious ? free.all : free.visit))
        return { ok: false, error: "discount_over_limit" };
      const { scoped } = await priceScope(tx, a, input.patientId);
      ownOnly = scoped
        .filter((s) => s.outstandingFils > 0 && scope.some((i) => i.id === s.inv.id))
        .map((s) => ({ id: s.inv.id, outstandingFils: s.outstandingFils }));
    }
    if (!input.discountReason?.trim()) return { ok: false, error: "discount_reason_required" };
  }

  const box = await getOrCreateCashBox(tx, a.clinicId, dateKey);
  if (!box) return { ok: false, error: "no_branch" };
  if (box.closedAt) return { ok: false, error: "cash_box_closed" };

  if (discount > 0) {
    // Within "this visit", the share is capped at the newest invoice's outstanding, so it always fits.
    const spread = allocate(
      ownOnly ?? scope.map((i) => ({ id: i.id, outstandingFils: i.outstandingFils })),
      discount,
    )!;
    const why = input.discountReason!.trim().slice(0, 200);
    for (const d of spread) {
      const inv = list.find((i) => i.id === d.id)!;
      await discountInvoice(tx, a, input.patientId, inv, d.amountFils, { basis, why });
    }
  }

  let lastPaymentId: string | null = null;
  if (input.amountFils > 0) {
    const allocations = allocate(
      list.map((i) => ({ id: i.id, outstandingFils: i.outstandingFils })),
      input.amountFils,
    );
    if (!allocations) return { ok: false, error: "invalid_amount" };
    for (const al of allocations) {
      const inv = list.find((i) => i.id === al.id)!;
      const paid = inv.paidFils + al.amountFils;
      const [p] = await tx
        .insert(payments)
        .values({
          clinicId: a.clinicId,
          invoiceId: al.id,
          patientId: input.patientId,
          amountFils: al.amountFils,
          method: input.method,
          receivedBy: a.memberId,
          cashBoxId: box.id,
        })
        .returning({ id: payments.id });
      lastPaymentId = p.id;
      await tx
        .update(invoices)
        .set({ paidFils: paid, status: statusAfterPayment(inv.totalFils, paid) })
        .where(eq(invoices.id, al.id));
      await audit(tx, {
        ...base(a),
        action: "payment.collect",
        entity: "payment",
        entityId: p.id,
        patientId: input.patientId,
      });
    }
  }
  // The desk is done with today's finished visits, even if part of the bill stays as a debt. `now()` is the same
  // instant as the payment's `received_at`, which is how deleting the receipt finds them again.
  const { start, end } = dayBounds(dateKeyOf(now));
  await tx
    .update(appointments)
    .set({ checkedOutAt: sql`now()` })
    .where(
      and(
        eq(appointments.patientId, input.patientId),
        eq(appointments.status, "completed"),
        isNull(appointments.deletedAt),
        isNull(appointments.checkedOutAt),
        gte(appointments.endedAt, start),
        lt(appointments.endedAt, end),
      ),
    );
  return {
    ok: true,
    paidFils: input.amountFils,
    remainingFils: await patientBalance(tx, input.patientId),
    receiptPaymentId: lastPaymentId,
  };
}

export type CashBoxView = {
  date: string;
  closed: boolean;
  totals: Record<PaymentMethod, number>;
  collectedFils: number;
  /** Cash taken out of the box for expenses that day. */
  cashSpentFils: number;
  /** Cash collected less cash spent. */
  expectedCashFils: number;
  countedCashFils: number | null;
  differenceFils: number | null;
  closedAt: Date | null;
};

function assertCashbox(a: Actor) {
  if (!can(asMember(a), "cashbox.manage", { mode: "write" })) throw new ForbiddenError();
}

/** What a day's box should hold: cash collected less the (live) expenses paid from it. */
async function cashInBox(tx: Tx, branchId: string, dateKey: string) {
  const [got] = await tx
    .select({ fils: sql<number>`coalesce(sum(${payments.amountFils}), 0)` })
    .from(payments)
    .innerJoin(cashBoxes, eq(cashBoxes.id, payments.cashBoxId))
    .where(
      and(
        eq(cashBoxes.branchId, branchId),
        eq(cashBoxes.date, dateKey),
        eq(payments.method, "cash"),
        isNull(payments.deletedAt),
      ),
    );
  const [spent] = await tx
    .select({ fils: sql<number>`coalesce(sum(${expenses.amountFils}), 0)` })
    .from(expenses)
    .where(
      and(
        eq(expenses.branchId, branchId),
        eq(expenses.date, dateKey),
        eq(expenses.fromCash, true),
        isNull(expenses.voidedAt),
      ),
    );
  return { spentFils: Number(spent.fils), expectedFils: Number(got.fils) - Number(spent.fils) };
}

/** Takings for a day, by method, and the close state. Doesn't create the box. */
export async function getCashBox(tx: Tx, a: Actor, dateKey: string): Promise<CashBoxView> {
  assertCashbox(a);
  const branch = await mainBranch(tx);
  const [box] = branch
    ? await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.branchId, branch.id), eq(cashBoxes.date, dateKey)))
    : [];
  const totals: Record<PaymentMethod, number> = { cash: 0, card: 0, cliq: 0, insurance: 0, bank: 0 };
  if (box) {
    const rows = await tx
      .select({ method: payments.method, sum: sql<number>`sum(${payments.amountFils})` })
      .from(payments)
      .where(and(eq(payments.cashBoxId, box.id), isNull(payments.deletedAt)))
      .groupBy(payments.method);
    for (const r of rows) totals[r.method] = Number(r.sum);
  }
  const collected = Object.values(totals).reduce((s, v) => s + v, 0);
  const counted = box?.countedCashFils ?? null;
  const cash = branch ? await cashInBox(tx, branch.id, dateKey) : { spentFils: 0, expectedFils: 0 };
  return {
    date: dateKey,
    closed: Boolean(box?.closedAt),
    totals,
    collectedFils: collected,
    // Always what the books say now: a receipt deleted after the day closed shows up as a difference.
    cashSpentFils: cash.spentFils,
    expectedCashFils: cash.expectedFils,
    countedCashFils: counted,
    differenceFils: counted === null ? null : counted - cash.expectedFils,
    closedAt: box?.closedAt ?? null,
  };
}

/** Total collected today, for the Today summary (cash box roles only). */
export async function collectedOn(tx: Tx, a: Actor, dateKey: string): Promise<number | null> {
  if (!can(asMember(a), "cashbox.manage", { mode: "read" })) return null;
  return (await getCashBox(tx, a, dateKey)).collectedFils;
}

export type CloseResult =
  | { ok: true; differenceFils: number }
  | { ok: false; error: "already_closed" | "invalid_amount" | "no_branch" };

/** Closes the day's cash box: counted vs expected cash, audited with the difference. */
export async function closeCashBox(
  tx: Tx,
  a: Actor,
  dateKey: string,
  countedFils: number,
): Promise<CloseResult> {
  assertCashbox(a);
  if (!Number.isInteger(countedFils) || countedFils < 0) return { ok: false, error: "invalid_amount" };
  const box = await getOrCreateCashBox(tx, a.clinicId, dateKey);
  if (!box) return { ok: false, error: "no_branch" };
  if (box.closedAt) return { ok: false, error: "already_closed" };
  const { expectedFils: expected } = await cashInBox(tx, box.branchId, dateKey);
  await tx
    .update(cashBoxes)
    .set({
      expectedCashFils: expected,
      countedCashFils: countedFils,
      closedBy: a.memberId,
      closedAt: new Date(),
    })
    .where(and(eq(cashBoxes.id, box.id), isNull(cashBoxes.closedAt)));
  const difference = countedFils - expected;
  await audit(tx, {
    ...base(a),
    action: "cashbox.close",
    entity: "cash_box",
    entityId: box.id,
    reason: `difference ${difference} fils (expected ${expected}, counted ${countedFils})`,
  });
  return { ok: true, differenceFils: difference };
}

export type ReopenResult = { ok: true } | { ok: false; error: "not_closed" | "reason_required" };

/**
 * Opens a closed day again so payments can be taken and the cash recounted. Only `settings.manage` (owner, co-owner),
 * never whoever counted the cash, with a reason. The audit row keeps the count being replaced.
 */
export async function reopenCashBox(
  tx: Tx,
  a: Actor,
  dateKey: string,
  reason: string,
): Promise<ReopenResult> {
  assertCashbox(a);
  if (!can(asMember(a), "settings.manage", { mode: "write" })) throw new ForbiddenError();
  const why = reason.trim().slice(0, 200);
  if (!why) return { ok: false, error: "reason_required" };
  const branch = await mainBranch(tx);
  const [box] = branch
    ? await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.branchId, branch.id), eq(cashBoxes.date, dateKey)))
        .for("update")
    : [];
  if (!box?.closedAt) return { ok: false, error: "not_closed" };
  await tx
    .update(cashBoxes)
    .set({ expectedCashFils: null, countedCashFils: null, closedBy: null, closedAt: null })
    .where(eq(cashBoxes.id, box.id));
  await audit(tx, {
    ...base(a),
    action: "cashbox.reopen",
    entity: "cash_box",
    entityId: box.id,
    reason: `was counted ${box.countedCashFils} of ${box.expectedCashFils} fils: ${why}`,
  });
  return { ok: true };
}

export type CashBoxEntry = {
  /** A payment of the receipt, for the link to it. */
  paymentId: string;
  at: Date;
  patientNameAr: string;
  patientNameEn: string | null;
  method: PaymentMethod;
  amountFils: number;
  receivedByName: string;
};

/** Every receipt taken on a day, newest first (one receipt may be several payment rows). */
export async function cashBoxReceipts(tx: Tx, a: Actor, dateKey: string): Promise<CashBoxEntry[]> {
  assertCashbox(a);
  const branch = await mainBranch(tx);
  if (!branch) return [];
  const rows = await tx
    .select({
      paymentId: sql<string>`(array_agg(${payments.id}))[1]`,
      at: payments.receivedAt,
      patientNameAr: patients.nameAr,
      patientNameEn: patients.nameEn,
      method: payments.method,
      amountFils: sql<number>`sum(${payments.amountFils})`,
      receivedByName: users.name,
    })
    .from(payments)
    .innerJoin(cashBoxes, eq(cashBoxes.id, payments.cashBoxId))
    .innerJoin(patients, eq(patients.id, payments.patientId))
    .innerJoin(members, eq(members.id, payments.receivedBy))
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(cashBoxes.branchId, branch.id), eq(cashBoxes.date, dateKey), isNull(payments.deletedAt)))
    .groupBy(payments.receivedAt, payments.method, patients.id, members.id, users.id)
    .orderBy(desc(payments.receivedAt));
  return rows.map((r) => ({ ...r, amountFils: Number(r.amountFils) }));
}

export type VoidResult =
  { ok: true } | { ok: false; error: "not_found" | "invalid_state" | "reason_required" };

/** Owner only (`settings.manage`): voids an unpaid or part-paid invoice. The reason is required and audited. */
export async function voidInvoice(tx: Tx, a: Actor, invoiceId: string, reason: string): Promise<VoidResult> {
  if (!can(asMember(a), "settings.manage", { mode: "write" })) throw new ForbiddenError();
  const why = reason.trim();
  if (!why) return { ok: false, error: "reason_required" };
  const [inv] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), isNull(invoices.deletedAt)));
  if (!inv) return { ok: false, error: "not_found" };
  if (inv.status !== "issued" && inv.status !== "partially_paid")
    return { ok: false, error: "invalid_state" };
  await tx.update(invoices).set({ status: "void" }).where(eq(invoices.id, invoiceId));
  await audit(tx, {
    ...base(a),
    action: "invoice.void",
    entity: "invoice",
    entityId: invoiceId,
    patientId: inv.patientId,
    reason: `paid ${inv.paidFils} of ${inv.totalFils} fils: ${why.slice(0, 200)}`,
  });
  return { ok: true };
}

/** The patient's open invoices, for the owner's "void" control. */
export async function listOpenInvoices(tx: Tx, a: Actor, patientId: string) {
  if (!can(asMember(a), "settings.manage", { mode: "read" })) throw new ForbiddenError();
  return (await openInvoices(tx, patientId)).map((i) => ({
    id: i.id,
    number: i.number,
    outstandingFils: i.outstandingFils,
  }));
}

export type AccountItem = {
  description: string;
  /** The visit's day, or the day the line was billed (a package sale). */
  date: Date;
  amountFils: number;
  /** What is still unpaid on this line (payments and discounts are counted against lines oldest first). */
  leftFils: number;
};
export type AccountCollection = {
  /** The last payment of the collection: its receipt shows the whole collection. */
  receiptId: string;
  receivedAt: Date;
  amountFils: number;
  method: PaymentMethod;
  receivedByName: string;
  invoiceNumbers: number[];
  /** What the money went to: the lines of those invoices. */
  forItems: string[];
  /** Deleting it may also remove its bill (it is the only money on every bill it paid, no package session used). */
  canDeleteWithBill: boolean;
};
export type PatientAccount = {
  billedFils: number;
  discountFils: number;
  paidFils: number;
  owedFils: number;
  /** Open invoices, oldest first, with the lines still unpaid. */
  owing: { id: string; number: number; issuedAt: Date; outstandingFils: number; items: AccountItem[] }[];
  /** Every collection, newest first. */
  collections: AccountCollection[];
  voidedCount: number;
  /** This person may delete receipts (`payments.delete`). */
  canDelete: boolean;
};

/** Which of these invoices carry a package that already had a session used (its bill can't be taken away). */
async function invoicesWithUsedPackage(tx: Tx, invoiceIds: string[]): Promise<Set<string>> {
  if (invoiceIds.length === 0) return new Set();
  const rows = await tx
    .select({ invoiceId: packages.invoiceId })
    .from(packages)
    .where(
      and(
        inArray(packages.invoiceId, invoiceIds),
        gt(packages.sessionsUsed, 0),
        isNull(packages.cancelledAt),
      ),
    );
  return new Set(rows.flatMap((r) => (r.invoiceId ? [r.invoiceId] : [])));
}

/** `perInvoice`: what this one receipt paid on each invoice. See `receiptIsOnlyMoney`. */
function canDeleteWithBill(
  bills: { id: string; status: string; paidFils: number }[],
  perInvoice: Map<string, number>,
  usedPackages: Set<string>,
): boolean {
  return (
    receiptIsOnlyMoney(bills.map((b) => ({ ...b, receiptFils: perInvoice.get(b.id) ?? 0 }))) &&
    !bills.some((b) => b.status !== "void" && usedPackages.has(b.id))
  );
}

/** Spreads what has been covered (paid + discount) over an invoice's lines oldest first; returns what is left on each. */
export function leftPerLine(amounts: number[], coveredFils: number): number[] {
  let covered = Math.max(0, coveredFils);
  return amounts.map((a) => {
    const take = Math.min(a, covered);
    covered -= take;
    return a - take;
  });
}

/**
 * A patient's account: billed, discounted, paid and still owed; what is owed for (open invoices and their unpaid
 * lines); and every payment with when, how much, how, who took it and what it was for. For whoever takes payments
 * (`payments.collect`) or sees the full finance; the view is audited.
 */
export async function patientAccount(tx: Tx, a: Actor, patientId: string): Promise<PatientAccount> {
  const member = asMember(a);
  if (!can(member, "payments.collect", { mode: "read" }) && grantOf(member, "finance.view")?.level !== "full")
    throw new ForbiddenError();
  const invs = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.patientId, patientId), isNull(invoices.deletedAt)))
    .orderBy(asc(invoices.issuedAt), asc(invoices.number));
  const ids = invs.map((i) => i.id);
  const lines = ids.length
    ? await tx
        .select({
          invoiceId: invoiceItems.invoiceId,
          description: invoiceItems.description,
          qty: invoiceItems.qty,
          unitPriceFils: invoiceItems.unitPriceFils,
          createdAt: invoiceItems.createdAt,
          startsAt: appointments.startsAt,
        })
        .from(invoiceItems)
        .leftJoin(appointments, eq(appointments.id, invoiceItems.appointmentId))
        .where(and(inArray(invoiceItems.invoiceId, ids), isNull(invoiceItems.removedAt)))
        .orderBy(asc(invoiceItems.createdAt))
    : [];
  const pays = ids.length
    ? await tx
        .select({
          id: payments.id,
          invoiceId: payments.invoiceId,
          amountFils: payments.amountFils,
          method: payments.method,
          receivedAt: payments.receivedAt,
          receivedBy: payments.receivedBy,
          // Exact to the microsecond: payments of one collection share it (see getReceipt).
          at: sql<string>`${payments.receivedAt}::text`,
          receivedByName: users.name,
        })
        .from(payments)
        .innerJoin(members, eq(members.id, payments.receivedBy))
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(inArray(payments.invoiceId, ids), isNull(payments.deletedAt)))
        .orderBy(desc(payments.receivedAt), desc(payments.id))
    : [];

  const live = invs.filter((i) => i.status !== "void");
  const owing = live
    .filter((i) => OPEN.includes(i.status as (typeof OPEN)[number]))
    .map((i) => {
      const mine = lines.filter((l) => l.invoiceId === i.id);
      // A negative line (a bundle ended early) covers part of the others rather than showing as something owed.
      const amounts = mine.map((l) => Math.max(0, l.qty * l.unitPriceFils));
      const takenBack = mine.reduce((s, l) => s - Math.min(0, l.qty * l.unitPriceFils), 0);
      const left = leftPerLine(amounts, i.paidFils + i.discountFils + takenBack);
      return {
        id: i.id,
        number: i.number,
        issuedAt: i.issuedAt,
        outstandingFils: outstanding(i.totalFils, i.paidFils),
        items: mine
          .map((l, k) => ({
            description: l.description,
            date: l.startsAt ?? l.createdAt,
            amountFils: amounts[k],
            leftFils: left[k],
          }))
          .filter((l) => l.leftFils > 0),
      };
    });

  const groups = new Map<
    string,
    Omit<AccountCollection, "canDeleteWithBill"> & {
      invoiceIds: Set<string>;
      perInvoice: Map<string, number>;
    }
  >();
  for (const p of pays) {
    const key = `${p.at}|${p.receivedBy}`;
    const g = groups.get(key);
    if (g) {
      g.amountFils += p.amountFils;
      g.invoiceIds.add(p.invoiceId);
      g.perInvoice.set(p.invoiceId, (g.perInvoice.get(p.invoiceId) ?? 0) + p.amountFils);
    } else
      groups.set(key, {
        receiptId: p.id,
        receivedAt: p.receivedAt,
        amountFils: p.amountFils,
        method: p.method,
        receivedByName: p.receivedByName,
        invoiceNumbers: [],
        forItems: [],
        invoiceIds: new Set([p.invoiceId]),
        perInvoice: new Map([[p.invoiceId, p.amountFils]]),
      });
  }
  const usedPackages = await invoicesWithUsedPackage(tx, ids);
  const collections = [...groups.values()].map(({ invoiceIds, perInvoice, ...c }) => ({
    ...c,
    invoiceNumbers: invs.filter((i) => invoiceIds.has(i.id)).map((i) => i.number),
    forItems: [...new Set(lines.filter((l) => invoiceIds.has(l.invoiceId)).map((l) => l.description))],
    canDeleteWithBill: canDeleteWithBill(
      invs.filter((i) => invoiceIds.has(i.id)),
      perInvoice,
      usedPackages,
    ),
  }));

  await audit(tx, {
    ...base(a),
    action: "patient.account.view",
    entity: "patient",
    entityId: patientId,
    patientId,
  });
  return {
    billedFils: live.reduce((s, i) => s + i.subtotalFils, 0),
    discountFils: live.reduce((s, i) => s + i.discountFils, 0),
    paidFils: pays.reduce((s, p) => s + p.amountFils, 0),
    owedFils: owing.reduce((s, i) => s + i.outstandingFils, 0),
    owing,
    collections,
    voidedCount: invs.length - live.length,
    canDelete: can(member, "payments.delete", { mode: "write" }),
  };
}

export type Receipt = {
  paymentId: string;
  /** Everything taken in this one collection (it may have been spread over several invoices). */
  amountFils: number;
  method: PaymentMethod;
  receivedAt: Date;
  invoiceNumbers: number[];
  /** Discounts on those invoices, and what is still owed on them. */
  discountFils: number;
  /** Paid on those invoices before this collection, so the receipt's lines add up. */
  paidBeforeFils: number;
  remainingFils: number;
  patient: {
    id: string;
    nameAr: string;
    nameEn: string | null;
    phone: string;
    whatsappOptIn: boolean;
    fileNo: number;
    allergies: string[];
  };
  receivedByName: string;
  items: { description: string; qty: number; unitPriceFils: number }[];
  /** This person may delete it (`payments.delete`), and whether its bill may go with it. */
  canDelete: boolean;
  canDeleteWithBill: boolean;
};

/**
 * What the printed or WhatsApp receipt shows for one collection. Needs `payments.collect`; the view is audited. A
 * collection spread over several invoices writes one payment per invoice in one transaction, so they share the
 * patient, the person and `received_at` (the transaction's time): the receipt gathers them all.
 */
export async function getReceipt(tx: Tx, a: Actor, paymentId: string): Promise<Receipt | null> {
  if (!can(asMember(a), "payments.collect", { mode: "read" })) throw new ForbiddenError();
  const [row] = await tx
    .select({ payment: payments, patient: patients, receivedByName: users.name })
    .from(payments)
    .innerJoin(patients, eq(patients.id, payments.patientId))
    .innerJoin(members, eq(members.id, payments.receivedBy))
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(payments.id, paymentId), isNull(payments.deletedAt), gt(payments.amountFils, 0)));
  if (!row) return null;
  const group = await tx
    .select({ payment: payments, invoice: invoices })
    .from(payments)
    .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
    .where(
      and(
        eq(payments.patientId, row.payment.patientId),
        eq(payments.receivedBy, row.payment.receivedBy),
        isNull(payments.deletedAt),
        // Compared in SQL: a JS Date would drop the microseconds Postgres keeps.
        sql`${payments.receivedAt} = (select received_at from payments where id = ${paymentId})`,
      ),
    )
    .orderBy(asc(invoices.number));
  const invs = [...new Map(group.map((g) => [g.invoice.id, g.invoice])).values()];
  const items = await tx
    .select()
    .from(invoiceItems)
    .where(
      and(
        isNull(invoiceItems.removedAt),
        inArray(
          invoiceItems.invoiceId,
          invs.map((i) => i.id),
        ),
      ),
    )
    .orderBy(asc(invoiceItems.createdAt));
  await audit(tx, {
    ...base(a),
    action: "payment.receipt.view",
    entity: "payment",
    entityId: paymentId,
    patientId: row.patient.id,
  });
  const amountFils = group.reduce((s, g) => s + g.payment.amountFils, 0);
  const perInvoice = new Map<string, number>();
  for (const g of group)
    perInvoice.set(g.invoice.id, (perInvoice.get(g.invoice.id) ?? 0) + g.payment.amountFils);
  const usedPackages = await invoicesWithUsedPackage(
    tx,
    invs.map((i) => i.id),
  );
  return {
    paymentId,
    amountFils,
    method: row.payment.method,
    receivedAt: row.payment.receivedAt,
    invoiceNumbers: invs.map((i) => i.number),
    discountFils: invs.reduce((s, i) => s + i.discountFils, 0),
    // Payments made after this one count here too; a receipt is normally opened right after collecting.
    paidBeforeFils: invs.reduce((s, i) => s + i.paidFils, 0) - amountFils,
    remainingFils: invs.reduce((s, i) => s + (i.status === "void" ? 0 : i.totalFils - i.paidFils), 0),
    patient: {
      id: row.patient.id,
      nameAr: row.patient.nameAr,
      nameEn: row.patient.nameEn,
      phone: row.patient.phone,
      whatsappOptIn: row.patient.whatsappOptIn,
      fileNo: row.patient.fileNo,
      allergies: row.patient.alerts.allergies,
    },
    receivedByName: row.receivedByName,
    items: items.map((i) => ({ description: i.description, qty: i.qty, unitPriceFils: i.unitPriceFils })),
    canDelete: can(asMember(a), "payments.delete", { mode: "write" }),
    canDeleteWithBill: canDeleteWithBill(invs, perInvoice, usedPackages),
  };
}

export type DeleteReceiptMode = "reopen" | "with_bill";
export type DeleteReceiptResult =
  | { ok: true; amountFils: number; patientId: string }
  | { ok: false; error: "reason_required" | "not_found" | "bill_has_other_payments" | "package_used" };

/**
 * Deletes a whole receipt (one collection, possibly spread over several invoices; docs/DOMAIN.md › Deleting a receipt).
 * Never a real DELETE: the rows keep `deleted_at`, who and why, and drop out of every total. `reopen`: the bills it
 * paid go back to unpaid or part-paid, so the patient owes that money again. `with_bill`: the bills are voided too, so
 * the patient owes nothing; allowed only when the receipt is the only money on them and no package session was used
 * (an unused package sold on them is cancelled). Needs `payments.delete`; the reason is required and audited.
 */
export async function deleteReceipt(
  tx: Tx,
  a: Actor,
  paymentId: string,
  mode: DeleteReceiptMode,
  reason: string,
): Promise<DeleteReceiptResult> {
  if (!can(asMember(a), "payments.delete", { mode: "write" })) throw new ForbiddenError();
  const why = reason.trim().slice(0, 200);
  if (!why) return { ok: false, error: "reason_required" };
  const [first] = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.id, paymentId), isNull(payments.deletedAt)));
  // Money handed back when a bundle ended is not a receipt that can be deleted.
  if (!first || first.amountFils < 0) return { ok: false, error: "not_found" };
  // Locked, so two deletes of the same receipt at once can't both take its money off the bill.
  const rows = await tx
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.patientId, first.patientId),
        eq(payments.receivedBy, first.receivedBy),
        isNull(payments.deletedAt),
        sql`${payments.receivedAt} = (select received_at from payments where id = ${paymentId})`,
      ),
    )
    .for("update");
  if (rows.length === 0) return { ok: false, error: "not_found" };
  const perInvoice = new Map<string, number>();
  for (const r of rows) perInvoice.set(r.invoiceId, (perInvoice.get(r.invoiceId) ?? 0) + r.amountFils);
  const bills = await tx
    .select()
    .from(invoices)
    .where(inArray(invoices.id, [...perInvoice.keys()]))
    .for("update");
  const liveIds = bills.filter((b) => b.status !== "void").map((b) => b.id);
  if (mode === "with_bill") {
    if (!receiptIsOnlyMoney(bills.map((b) => ({ ...b, receiptFils: perInvoice.get(b.id) ?? 0 }))))
      return { ok: false, error: "bill_has_other_payments" };
    if ((await invoicesWithUsedPackage(tx, liveIds)).size > 0) return { ok: false, error: "package_used" };
  }

  // Part of this money was already handed back: taking the whole receipt off would leave less than nothing paid.
  if (bills.some((b) => b.paidFils < (perInvoice.get(b.id) ?? 0)))
    return { ok: false, error: "bill_has_other_payments" };
  for (const b of bills) {
    const paid = b.paidFils - (perInvoice.get(b.id) ?? 0);
    const status =
      mode === "with_bill" || b.status === "void" ? "void" : statusAfterPayment(b.totalFils, paid);
    await tx.update(invoices).set({ paidFils: paid, status }).where(eq(invoices.id, b.id));
    if (mode === "with_bill" && b.status !== "void")
      await audit(tx, {
        ...base(a),
        action: "invoice.void",
        entity: "invoice",
        entityId: b.id,
        patientId: first.patientId,
        reason: `with its receipt: ${why}`,
      });
  }
  if (mode === "with_bill" && liveIds.length > 0)
    await tx
      .update(packages)
      .set({ cancelledAt: new Date() })
      .where(and(inArray(packages.invoiceId, liveIds), isNull(packages.cancelledAt)));

  const boxes = await tx
    .select({ closedAt: cashBoxes.closedAt })
    .from(cashBoxes)
    .where(
      inArray(
        cashBoxes.id,
        rows.map((r) => r.cashBoxId),
      ),
    );
  const amountFils = rows.reduce((s, r) => s + r.amountFils, 0);
  // The visit this receipt checked out is waiting to pay again.
  await tx
    .update(appointments)
    .set({ checkedOutAt: null })
    .where(
      and(
        eq(appointments.patientId, first.patientId),
        sql`${appointments.checkedOutAt} = (select received_at from payments where id = ${paymentId})`,
      ),
    );
  await tx
    .update(payments)
    .set({ deletedAt: new Date(), deletedBy: a.memberId, deleteReason: why })
    .where(
      inArray(
        payments.id,
        rows.map((r) => r.id),
      ),
    );
  await audit(tx, {
    ...base(a),
    action: "payment.delete",
    entity: "payment",
    entityId: paymentId,
    patientId: first.patientId,
    reason: `${mode} ${amountFils} fils${boxes.some((b) => b.closedAt) ? " (cash box already closed)" : ""}: ${why}`,
  });
  return { ok: true, amountFils, patientId: first.patientId };
}

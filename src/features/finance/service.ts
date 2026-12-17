import { bounds, type Period } from "./period";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { getCashBox } from "@/features/billing/service";
import { addDays, addMonths, dateKeyOf, dayBounds, daysInMonth, isDateKey } from "@/lib/tz";
import { audit } from "@/server/audit";
import { mainBranch } from "@/server/branch";
import type { Tx } from "@/server/db";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  appointments,
  cashBoxes,
  clinics,
  expenses,
  files,
  invoiceItems,
  invoices,
  members,
  patients,
  payments,
  recurringExpenses,
  users,
} from "@/server/db/schema";
import { csvCell } from "@/lib/csv";
import { exceedsQuota } from "@/features/clinical/quota";
import { storageUsedBytes } from "@/features/subscription/storage-use";
import { grantOf } from "@/server/permissions/can";
import { ALLOWED_MIME, receiptKey } from "@/server/storage";
import { uuidv7 } from "@/server/db/uuid";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });
const base = (a: Actor) => ({ clinicId: a.clinicId, actorUserId: a.userId, actorRole: a.role });
const OPEN = ["issued", "partially_paid"] as const;
/** A constant, not a bind parameter: Postgres must see the same expression in SELECT and GROUP BY. */
const TZ = sql.raw("'Asia/Amman'");
/** A Date as a typed literal for raw SQL fragments. */
const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

/** Owner and accountant: the whole book. */
function assertFull(a: Actor) {
  if (grantOf(asMember(a), "finance.view")?.level !== "full") throw new ForbiddenError();
}

/** The month key `YYYY-MM` for a free-form input, or this month's. */
export function monthKeyOf(input: string | undefined, now: Date): string {
  const current = dateKeyOf(now).slice(0, 7);
  if (!input || !/^\d{4}-\d{2}$/.test(input) || !isDateKey(`${input}-01`)) return current;
  return input > current ? current : input;
}

const monthStart = (month: string) => `${month}-01`;
const nextMonthStart = (month: string) => addMonths(monthStart(month), 1);
const instants = (month: string) => ({
  from: dayBounds(monthStart(month)).start,
  to: dayBounds(nextMonthStart(month)).start,
});

// ───────────────────────── expenses ─────────────────────────

export type ExpenseInput = {
  category: ExpenseCategory;
  amountFils: number;
  /** Sales tax included in the amount. Optional, 0 when none. */
  taxFils?: number;
  date: string;
  note: string | null;
  /** Paid with cash from that day's cash box: the box expects that much less. */
  fromCash?: boolean;
};
export type ExpenseResult =
  { ok: true; id: string } | { ok: false; error: "invalid" | "no_branch" | "future_date" };

/** Records money spent. Owner and accountant only. Dates are Amman calendar days and can't be in the future. */
export async function addExpense(
  tx: Tx,
  a: Actor,
  input: ExpenseInput,
  now = new Date(),
  recurringId: string | null = null,
): Promise<ExpenseResult> {
  assertFull(a);
  if (!EXPENSE_CATEGORIES.includes(input.category)) return { ok: false, error: "invalid" };
  if (!Number.isInteger(input.amountFils) || input.amountFils < 1 || input.amountFils > 10_000_000_000)
    return { ok: false, error: "invalid" };
  const taxFils = input.taxFils ?? 0;
  if (!Number.isInteger(taxFils) || taxFils < 0 || taxFils > input.amountFils)
    return { ok: false, error: "invalid" };
  if (!isDateKey(input.date) || new Date(`${input.date}T00:00:00Z`).toISOString().slice(0, 10) !== input.date)
    return { ok: false, error: "invalid" };
  if (input.date > dateKeyOf(now)) return { ok: false, error: "future_date" };
  const note = input.note?.trim().slice(0, 300) || null;
  const branch = await mainBranch(tx);
  if (!branch) return { ok: false, error: "no_branch" };
  const [row] = await tx
    .insert(expenses)
    .values({
      clinicId: a.clinicId,
      branchId: branch.id,
      category: input.category,
      amountFils: input.amountFils,
      taxFils,
      date: input.date,
      note,
      fromCash: input.fromCash ?? false,
      recurringId,
      createdBy: a.memberId,
    })
    .returning({ id: expenses.id });
  await audit(tx, {
    ...base(a),
    action: recurringId ? "expense.recurring_record" : "expense.create",
    entity: "expense",
    entityId: row.id,
  });
  return { ok: true, id: row.id };
}

export type VoidExpenseResult =
  { ok: true } | { ok: false; error: "not_found" | "reason_required" | "already_void" };

/** A mistaken entry is voided with a reason, never deleted. It drops out of the totals. */
export async function voidExpense(tx: Tx, a: Actor, id: string, reason: string): Promise<VoidExpenseResult> {
  assertFull(a);
  const why = reason.trim().slice(0, 200);
  if (!why) return { ok: false, error: "reason_required" };
  const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
  if (!row) return { ok: false, error: "not_found" };
  if (row.voidedAt) return { ok: false, error: "already_void" };
  await tx.update(expenses).set({ voidedAt: new Date(), voidReason: why }).where(eq(expenses.id, id));
  await audit(tx, {
    ...base(a),
    action: "expense.void",
    entity: "expense",
    entityId: id,
    reason: `${row.amountFils} fils: ${why}`,
  });
  return { ok: true };
}

// ───────────────────────── billed revenue by practitioner ─────────────────────────

export type DoctorRevenue = { memberId: string | null; name: string | null; visits: number; fils: number };

/**
 * What the clinic billed for visits that started in the range, by the practitioner who saw the patient. Voided
 * invoices don't count; discounts are not spread over the lines, so this is the list-price value of the visits.
 * Lines without a visit (selling a package) belong to nobody and show as one "other" row (memberId null).
 */
async function billedByPractitioner(
  tx: Tx,
  month: string,
  only?: string,
  period?: Period,
): Promise<DoctorRevenue[]> {
  const { from, to } = bounds(month, period);
  const amount = sql<number>`sum(${invoiceItems.qty} * ${invoiceItems.unitPriceFils})`;
  const rows = await tx
    .select({
      memberId: appointments.practitionerId,
      name: users.name,
      visits: sql<number>`count(distinct ${appointments.id})`,
      fils: amount,
    })
    .from(invoiceItems)
    .innerJoin(invoices, eq(invoices.id, invoiceItems.invoiceId))
    .leftJoin(appointments, eq(appointments.id, invoiceItems.appointmentId))
    .leftJoin(members, eq(members.id, appointments.practitionerId))
    .leftJoin(users, eq(users.id, members.userId))
    .where(
      and(
        isNull(invoices.deletedAt),
        isNull(invoiceItems.removedAt),
        sql`${invoices.status} <> 'void'`,
        // A visit counts in the month it happened; a loose line (package) in the month it was invoiced.
        sql`coalesce(${appointments.startsAt}, ${invoices.issuedAt}) >= ${ts(from)} and coalesce(${appointments.startsAt}, ${invoices.issuedAt}) < ${ts(to)}`,
        only ? eq(appointments.practitionerId, only) : undefined,
      ),
    )
    .groupBy(appointments.practitionerId, users.name);
  return rows
    .map((r) => ({ memberId: r.memberId, name: r.name, visits: Number(r.visits), fils: Number(r.fils) }))
    .sort((x, y) => y.fils - x.fils);
}

export type OwnIncome = { month: string; visits: number; fils: number };

/** A doctor's own revenue from their own visits only. `finance.view` own (the owner and accountant may also ask). */
export async function ownIncome(tx: Tx, a: Actor, month: string, period?: Period): Promise<OwnIncome> {
  const level = grantOf(asMember(a), "finance.view")?.level;
  if (level !== "own" && level !== "full") throw new ForbiddenError();
  const [mine] = await billedByPractitioner(tx, month, a.memberId, period);
  return { month, visits: mine?.visits ?? 0, fils: mine?.fils ?? 0 };
}

// ───────────────────────── the month ─────────────────────────

export type MonthPoint = { month: string; incomeFils: number; expensesFils: number };
export type DebtRow = { patientId: string; name: string; fileNo: number; fils: number; since: Date };

export type FinanceMonth = {
  month: string;
  incomeFils: number;
  expensesFils: number;
  /** Sales tax included in this month's (non-voided) expenses. */
  expensesTaxFils: number;
  /** The month before. While `month` is still running, only its first days up to today's date (like with like). */
  prevIncomeFils: number;
  prevExpensesFils: number;
  /** The comparison above covers only part of the previous month. */
  prevIsPartial: boolean;
  /** The 12 months ending with `month`, oldest first. */
  series: MonthPoint[];
  debts: { totalFils: number; overdueFils: number; recentFils: number; list: DebtRow[] };
  /** One entry per day of the month (1…n): what came in and what went out that day. */
  days: { date: string; incomeFils: number; expensesFils: number }[];
  /** This month's takings by payment method, biggest first. */
  byMethod: { method: string; fils: number }[];
  /** This month's (non-voided) spending by category, biggest first. */
  byCategory: { category: string; fils: number }[];
  /** Invoiced this month (voided left out): what was billed, to set against what was collected. */
  billedFils: number;
  byDoctor: DoctorRevenue[];
  recentExpenses: {
    id: string;
    /** A receipt file is attached and uploaded. */
    receiptFileId: string | null;
    category: ExpenseCategory;
    amountFils: number;
    taxFils: number;
    date: string;
    note: string | null;
    fromCash: boolean;
    voided: boolean;
  }[];
  cashToday: { expectedFils: number; closed: boolean };
};

const sumFils = (rows: { fils: unknown }[]) => rows.reduce((s, r) => s + Number(r.fils), 0);

/** Takings and spending of one month, with the 12-month trend, debts, doctors and today's cash. Owner and accountant. */
export async function financeMonth(
  tx: Tx,
  a: Actor,
  month: string,
  now = new Date(),
  period?: Period,
): Promise<FinanceMonth> {
  assertFull(a);
  const series = period ? [] : await monthSeries(tx, month);
  const { from, to, first, after } = bounds(month, period);

  const dayCol = sql<string>`to_char(${payments.receivedAt} at time zone ${TZ}, 'YYYY-MM-DD')`;
  const paidByDay = await tx
    .select({ day: dayCol, fils: sql<number>`sum(${payments.amountFils})` })
    .from(payments)
    .where(and(gte(payments.receivedAt, from), lt(payments.receivedAt, to), isNull(payments.deletedAt)))
    .groupBy(dayCol);
  const spentByDay = await tx
    .select({
      day: expenses.date,
      fils: sql<number>`sum(${expenses.amountFils})`,
      tax: sql<number>`sum(${expenses.taxFils})`,
    })
    .from(expenses)
    .where(and(isNull(expenses.voidedAt), gte(expenses.date, first), lt(expenses.date, after)))
    .groupBy(expenses.date);
  const paid = new Map(paidByDay.map((r) => [r.day, Number(r.fils)]));
  const spent = new Map(spentByDay.map((r) => [r.day, Number(r.fils)]));
  // Use month buckets for long ranges, including zero months between transactions.
  const monthly = addDays(first, 62) < after;
  const perDay: FinanceMonth["days"] = [];
  if (monthly) {
    const buckets = new Map<string, MonthPoint>();
    for (const date of new Set([...paid.keys(), ...spent.keys()])) {
      const key = date.slice(0, 7);
      const point = buckets.get(key) ?? { month: key, incomeFils: 0, expensesFils: 0 };
      point.incomeFils += paid.get(date) ?? 0;
      point.expensesFils += spent.get(date) ?? 0;
      buckets.set(key, point);
    }
    const keys = [...buckets.keys()].sort();
    if (keys.length)
      for (let key = keys[0]; key <= keys[keys.length - 1]; key = addMonths(key + "-01", 1).slice(0, 7))
        series.push(buckets.get(key) ?? { month: key, incomeFils: 0, expensesFils: 0 });
  } else {
    for (let date = first; date < after; date = addDays(date, 1))
      perDay.push({ date, incomeFils: paid.get(date) ?? 0, expensesFils: spent.get(date) ?? 0 });
  }
  const byMethod = await tx
    .select({ method: payments.method, fils: sql<number>`sum(${payments.amountFils})` })
    .from(payments)
    .where(and(gte(payments.receivedAt, from), lt(payments.receivedAt, to), isNull(payments.deletedAt)))
    .groupBy(payments.method);
  const byCategory = await tx
    .select({ category: expenses.category, fils: sql<number>`sum(${expenses.amountFils})` })
    .from(expenses)
    .where(and(isNull(expenses.voidedAt), gte(expenses.date, first), lt(expenses.date, after)))
    .groupBy(expenses.category);
  const [billed] = await tx
    .select({ fils: sql<number>`coalesce(sum(${invoices.totalFils}), 0)` })
    .from(invoices)
    .where(
      and(
        isNull(invoices.deletedAt),
        sql`${invoices.status} <> 'void'`,
        gte(invoices.issuedAt, from),
        lt(invoices.issuedAt, to),
      ),
    );

  const recent = await tx
    .select({ e: expenses, receiptUploaded: files.uploadedAt })
    .from(expenses)
    .leftJoin(files, eq(files.id, expenses.receiptFileId))
    .where(and(gte(expenses.date, first), lt(expenses.date, after)))
    .orderBy(desc(expenses.date), desc(expenses.createdAt))
    .limit(8);

  const today = dateKeyOf(now);
  const prevIsPartial = !period && today.slice(0, 7) === month;
  const prev = period
    ? { incomeFils: 0, expensesFils: 0 }
    : prevIsPartial
      ? await upToDay(tx, month, Number(today.slice(8, 10)))
      : series[series.length - 2];

  const box = await getCashBox(tx, { ...a, discountLimitPct: null }, today);

  return {
    month,
    incomeFils: sumFils(paidByDay),
    expensesFils: sumFils(spentByDay),
    expensesTaxFils: spentByDay.reduce((s, r) => s + Number(r.tax), 0),
    prevIncomeFils: prev.incomeFils,
    prevExpensesFils: prev.expensesFils,
    prevIsPartial,
    series,
    debts: await debts(tx, now),
    days: perDay,
    byMethod: byMethod
      .map((r) => ({ method: r.method, fils: Number(r.fils) }))
      .sort((x, y) => y.fils - x.fils),
    byCategory: byCategory
      .map((r) => ({ category: r.category, fils: Number(r.fils) }))
      .sort((x, y) => y.fils - x.fils),
    billedFils: Number(billed.fils),
    byDoctor: await billedByPractitioner(tx, month, undefined, period),
    recentExpenses: recent.map(({ e, receiptUploaded }) => ({
      id: e.id,
      receiptFileId: receiptUploaded ? e.receiptFileId : null,
      category: e.category,
      amountFils: e.amountFils,
      taxFils: e.taxFils,
      date: e.date,
      note: e.note,
      fromCash: e.fromCash,
      voided: Boolean(e.voidedAt),
    })),
    cashToday: { expectedFils: box.expectedCashFils, closed: box.closed },
  };
}

async function monthSeries(tx: Tx, month: string): Promise<MonthPoint[]> {
  const first = addMonths(monthStart(month), -11);
  const keys = Array.from({ length: 12 }, (_, i) => addMonths(first, i).slice(0, 7));
  const monthCol = sql<string>`to_char(${payments.receivedAt} at time zone ${TZ}, 'YYYY-MM')`;
  const paid = await tx
    .select({ m: monthCol, fils: sql<number>`sum(${payments.amountFils})` })
    .from(payments)
    .where(
      and(
        gte(payments.receivedAt, dayBounds(first).start),
        lt(payments.receivedAt, instants(month).to),
        isNull(payments.deletedAt),
      ),
    )
    .groupBy(monthCol);
  const spentCol = sql<string>`to_char(${expenses.date}, 'YYYY-MM')`;
  const spent = await tx
    .select({ m: spentCol, fils: sql<number>`sum(${expenses.amountFils})` })
    .from(expenses)
    .where(
      and(isNull(expenses.voidedAt), gte(expenses.date, first), lt(expenses.date, nextMonthStart(month))),
    )
    .groupBy(spentCol);
  return keys.map((k) => ({
    month: k,
    incomeFils: sumFils(paid.filter((r) => r.m === k)),
    expensesFils: sumFils(spent.filter((r) => r.m === k)),
  }));
}

/** The month before `month`, from its first day through the same day number (or its last day, if it is shorter). */
async function upToDay(tx: Tx, month: string, day: number) {
  const first = addMonths(monthStart(month), -1);
  const last = `${first.slice(0, 7)}-${String(Math.min(day, daysInMonth(first))).padStart(2, "0")}`;
  const [paid] = await tx
    .select({ fils: sql<number>`coalesce(sum(${payments.amountFils}), 0)` })
    .from(payments)
    .where(
      and(
        gte(payments.receivedAt, dayBounds(first).start),
        lt(payments.receivedAt, dayBounds(last).end),
        isNull(payments.deletedAt),
      ),
    );
  const [spent] = await tx
    .select({ fils: sql<number>`coalesce(sum(${expenses.amountFils}), 0)` })
    .from(expenses)
    .where(and(isNull(expenses.voidedAt), gte(expenses.date, first), lte(expenses.date, last)));
  return { incomeFils: Number(paid.fils), expensesFils: Number(spent.fils) };
}

/** Money patients still owe on open invoices, split by whether the invoice is older than 30 days. */
export async function debts(tx: Tx, now: Date, limit = 8) {
  const cutoff = new Date(now.getTime() - 30 * 86_400_000);
  const rows = await tx
    .select({
      patientId: invoices.patientId,
      name: patients.nameAr,
      fileNo: patients.fileNo,
      fils: sql<number>`sum(${invoices.totalFils} - ${invoices.paidFils})`,
      overdue: sql<number>`sum(case when ${invoices.issuedAt} < ${ts(cutoff)} then ${invoices.totalFils} - ${invoices.paidFils} else 0 end)`,
      since: sql<Date>`min(${invoices.issuedAt})`,
    })
    .from(invoices)
    .innerJoin(patients, eq(patients.id, invoices.patientId))
    .where(and(inArray(invoices.status, [...OPEN]), isNull(invoices.deletedAt)))
    .groupBy(invoices.patientId, patients.nameAr, patients.fileNo)
    .orderBy(asc(sql`min(${invoices.issuedAt})`));
  const total = rows.reduce((s, r) => s + Number(r.fils), 0);
  const overdue = rows.reduce((s, r) => s + Number(r.overdue), 0);
  return {
    totalFils: total,
    overdueFils: overdue,
    recentFils: total - overdue,
    list: rows.slice(0, limit).map((r) => ({
      patientId: r.patientId,
      name: r.name,
      fileNo: r.fileNo,
      fils: Number(r.fils),
      since: new Date(r.since),
    })),
  };
}

/** Every patient who still owes, oldest first, for the full debts page. Owner and accountant. */
export async function allDebts(tx: Tx, a: Actor, now = new Date()) {
  assertFull(a);
  return debts(tx, now, 1000);
}

// ───────────────────────── recurring bills and salaries ─────────────────────────

export type Recurring = {
  id: string;
  category: ExpenseCategory;
  amountFils: number;
  dayOfMonth: number;
  note: string;
  active: boolean;
};
export type RecurringInput = Pick<Recurring, "category" | "amountFils" | "dayOfMonth" | "note">;
export type RecurringResult = { ok: true; id: string } | { ok: false; error: "invalid" };

/** Saves a bill or salary that repeats every month. */
export async function addRecurring(tx: Tx, a: Actor, input: RecurringInput): Promise<RecurringResult> {
  assertFull(a);
  const note = input.note.trim().slice(0, 120);
  if (
    !EXPENSE_CATEGORIES.includes(input.category) ||
    !Number.isInteger(input.amountFils) ||
    input.amountFils < 1 ||
    input.amountFils > 10_000_000_000 ||
    !Number.isInteger(input.dayOfMonth) ||
    input.dayOfMonth < 1 ||
    input.dayOfMonth > 28 ||
    !note
  )
    return { ok: false, error: "invalid" };
  const [row] = await tx
    .insert(recurringExpenses)
    .values({
      clinicId: a.clinicId,
      category: input.category,
      amountFils: input.amountFils,
      dayOfMonth: input.dayOfMonth,
      note,
      createdBy: a.memberId,
    })
    .returning({ id: recurringExpenses.id });
  await audit(tx, {
    ...base(a),
    action: "recurring_expense.create",
    entity: "recurring_expense",
    entityId: row.id,
  });
  return { ok: true, id: row.id };
}

/** Stops or resumes a recurring bill. Past records stay. */
export async function setRecurringActive(
  tx: Tx,
  a: Actor,
  id: string,
  active: boolean,
): Promise<{ ok: boolean }> {
  assertFull(a);
  const rows = await tx
    .update(recurringExpenses)
    .set({ active })
    .where(eq(recurringExpenses.id, id))
    .returning({ id: recurringExpenses.id });
  if (rows.length === 0) return { ok: false };
  await audit(tx, {
    ...base(a),
    action: active ? "recurring_expense.resume" : "recurring_expense.stop",
    entity: "recurring_expense",
    entityId: id,
  });
  return { ok: true };
}

export type RecurringDue = Recurring & {
  /** The day it falls due in this month (`YYYY-MM-DD`). */
  dueDate: string;
  /** Recorded already this month. */
  recorded: boolean;
  /** Not recorded and the due day has passed. */
  late: boolean;
};

/** All recurring bills with whether each was recorded for `month`. Stopped ones are listed last and never "late". */
export async function recurringFor(
  tx: Tx,
  a: Actor,
  month: string,
  now = new Date(),
): Promise<RecurringDue[]> {
  assertFull(a);
  const bills = await tx.select().from(recurringExpenses).orderBy(asc(recurringExpenses.dayOfMonth));
  const done = await tx
    .select({ rid: expenses.recurringId })
    .from(expenses)
    .where(
      and(
        isNull(expenses.voidedAt),
        sql`${expenses.recurringId} is not null`,
        gte(expenses.date, monthStart(month)),
        lt(expenses.date, nextMonthStart(month)),
      ),
    );
  const recorded = new Set(done.map((d) => d.rid));
  const today = dateKeyOf(now);
  return bills
    .map((b) => {
      const dueDate = `${month}-${String(b.dayOfMonth).padStart(2, "0")}`;
      const isRecorded = recorded.has(b.id);
      return {
        id: b.id,
        category: b.category,
        amountFils: b.amountFils,
        dayOfMonth: b.dayOfMonth,
        note: b.note,
        active: b.active,
        dueDate,
        recorded: isRecorded,
        late: b.active && !isRecorded && dueDate < today,
      };
    })
    .sort((x, y) => Number(y.active) - Number(x.active));
}

export type RecordRecurringResult =
  { ok: true } | { ok: false; error: "not_found" | "inactive" | "already_recorded" | "invalid" };

/** Records a recurring bill as paid for `month`, dated on its due day (or today when that day hasn't come). */
export async function recordRecurring(
  tx: Tx,
  a: Actor,
  id: string,
  month: string,
  now = new Date(),
): Promise<RecordRecurringResult> {
  assertFull(a);
  if (month !== monthKeyOf(month, now)) return { ok: false, error: "invalid" };
  const [bill] = await tx.select().from(recurringExpenses).where(eq(recurringExpenses.id, id));
  if (!bill) return { ok: false, error: "not_found" };
  if (!bill.active) return { ok: false, error: "inactive" };
  const due = `${month}-${String(bill.dayOfMonth).padStart(2, "0")}`;
  const today = dateKeyOf(now);
  const [dup] = await tx
    .select({ id: expenses.id })
    .from(expenses)
    .where(
      and(
        eq(expenses.recurringId, id),
        isNull(expenses.voidedAt),
        gte(expenses.date, monthStart(month)),
        lt(expenses.date, nextMonthStart(month)),
      ),
    );
  if (dup) return { ok: false, error: "already_recorded" };
  const res = await addExpense(
    tx,
    a,
    {
      category: bill.category,
      amountFils: bill.amountFils,
      date: due < today ? due : today,
      note: bill.note,
    },
    now,
    bill.id,
  );
  return res.ok ? { ok: true } : { ok: false, error: "invalid" };
}

// ───────────────────────── reports ─────────────────────────

export type Reports = {
  month: string;
  cashCloses: { date: string; expectedFils: number; countedFils: number; differenceFils: number }[];
  byService: { name: string; qty: number; fils: number }[];
  completed: number;
  noShows: number;
  newPatients: number;
};

/** The owner's monthly numbers (PLAN §4.6): cash closes, revenue by service, no-shows, new patients. */
export async function reports(tx: Tx, a: Actor, month: string, period?: Period): Promise<Reports> {
  assertFull(a);
  const { from, to, first, after } = bounds(month, period);
  const closes = await tx
    .select()
    .from(cashBoxes)
    .where(and(sql`${cashBoxes.closedAt} is not null`, gte(cashBoxes.date, first), lt(cashBoxes.date, after)))
    .orderBy(desc(cashBoxes.date));
  const when = sql`coalesce(${appointments.startsAt}, ${invoices.issuedAt})`;
  const byService = await tx
    .select({
      name: invoiceItems.description,
      qty: sql<number>`sum(${invoiceItems.qty})`,
      fils: sql<number>`sum(${invoiceItems.qty} * ${invoiceItems.unitPriceFils})`,
    })
    .from(invoiceItems)
    .innerJoin(invoices, eq(invoices.id, invoiceItems.invoiceId))
    .leftJoin(appointments, eq(appointments.id, invoiceItems.appointmentId))
    .where(
      and(
        isNull(invoices.deletedAt),
        isNull(invoiceItems.removedAt),
        sql`${invoices.status} <> 'void'`,
        sql`${when} >= ${ts(from)} and ${when} < ${ts(to)}`,
      ),
    )
    .groupBy(invoiceItems.description)
    .orderBy(desc(sql`sum(${invoiceItems.qty} * ${invoiceItems.unitPriceFils})`))
    .limit(15);
  const visits = await tx
    .select({ status: appointments.status, n: sql<number>`count(*)` })
    .from(appointments)
    .where(
      and(
        gte(appointments.startsAt, from),
        lt(appointments.startsAt, to),
        inArray(appointments.status, ["completed", "no_show"]),
      ),
    )
    .groupBy(appointments.status);
  const [fresh] = await tx
    .select({ n: sql<number>`count(*)` })
    .from(patients)
    .where(and(isNull(patients.deletedAt), gte(patients.createdAt, from), lt(patients.createdAt, to)));
  const count = (s: string) => Number(visits.find((v) => v.status === s)?.n ?? 0);
  return {
    month,
    cashCloses: closes.map((c) => ({
      date: c.date,
      expectedFils: c.expectedCashFils ?? 0,
      countedFils: c.countedCashFils ?? 0,
      differenceFils: (c.countedCashFils ?? 0) - (c.expectedCashFils ?? 0),
    })),
    byService: byService.map((r) => ({ name: r.name, qty: Number(r.qty), fils: Number(r.fils) })),
    completed: count("completed"),
    noShows: count("no_show"),
    newPatients: Number(fresh.n),
  };
}

// ───────────────────────── CSV export ─────────────────────────

const jd = (fils: number) => (fils / 1000).toFixed(3);

/**
 * The month's takings and spending as CSV (UTF-8 with BOM so Excel shows Arabic). No patient names: payments are
 * listed by invoice number. Audited, because it leaves the app.
 */
export async function exportMonthCsv(tx: Tx, a: Actor, month: string, period?: Period): Promise<string> {
  assertFull(a);
  const { from, to, first, after } = bounds(month, period);
  const incomeRows = await tx
    .select({
      at: payments.receivedAt,
      method: payments.method,
      fils: payments.amountFils,
      invoice: invoices.number,
    })
    .from(payments)
    .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
    .where(and(gte(payments.receivedAt, from), lt(payments.receivedAt, to), isNull(payments.deletedAt)))
    .orderBy(asc(payments.receivedAt));
  const spent = await tx
    .select()
    .from(expenses)
    .where(and(isNull(expenses.voidedAt), gte(expenses.date, first), lt(expenses.date, after)))
    .orderBy(asc(expenses.date));
  const lines = [["date", "type", "category_or_method", "amount_jd", "tax_jd", "reference", "note"]];
  for (const r of incomeRows)
    lines.push([dateKeyOf(r.at), "income", r.method, jd(r.fils), "", `INV-${r.invoice}`, ""]);
  for (const e of spent)
    lines.push([e.date, "expense", e.category, jd(e.amountFils), jd(e.taxFils), "", e.note ?? ""]);
  lines.sort((x, y) => (x[0] === "date" ? -1 : y[0] === "date" ? 1 : x[0].localeCompare(y[0])));
  await audit(tx, {
    ...base(a),
    action: "finance.export",
    entity: "finance",
    reason: period ? period.start + ".." + period.end : month,
  });
  return `﻿${lines.map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

// ───────────────────────── receipts ─────────────────────────

export type ReceiptRequest =
  | { ok: true; fileId: string; storageKey: string }
  | {
      ok: false;
      error: "not_found" | "voided" | "has_receipt" | "unsupported_type" | "too_large" | "quota_exceeded";
    };

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

/** Step 1 of attaching a receipt to an expense: the file record (pending) and its storage key. One receipt per expense. */
export async function requestReceipt(
  tx: Tx,
  a: Actor,
  expenseId: string,
  input: { mime: string; sizeBytes: number; originalName?: string | null },
): Promise<ReceiptRequest> {
  assertFull(a);
  if (!ALLOWED_MIME.includes(input.mime)) return { ok: false, error: "unsupported_type" };
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > MAX_RECEIPT_BYTES)
    return { ok: false, error: "too_large" };
  const [row] = await tx
    .select({ e: expenses, uploaded: files.uploadedAt })
    .from(expenses)
    .leftJoin(files, eq(files.id, expenses.receiptFileId))
    .where(eq(expenses.id, expenseId));
  if (!row) return { ok: false, error: "not_found" };
  if (row.e.voidedAt) return { ok: false, error: "voided" };
  if (row.e.receiptFileId && row.uploaded) return { ok: false, error: "has_receipt" };
  const [clinic] = await tx
    .select({ plan: clinics.plan, storageLimitGb: clinics.storageLimitGb })
    .from(clinics)
    .where(eq(clinics.id, a.clinicId));
  const used = await storageUsedBytes(tx);
  if (clinic && exceedsQuota(clinic.plan, clinic.storageLimitGb, used, input.sizeBytes))
    return { ok: false, error: "quota_exceeded" };
  const fileId = uuidv7();
  const storageKey = receiptKey(a.clinicId, fileId, input.mime);
  await tx.insert(files).values({
    id: fileId,
    clinicId: a.clinicId,
    patientId: null,
    kind: "other",
    storageKey,
    mime: input.mime,
    sizeBytes: input.sizeBytes,
    originalName: input.originalName?.slice(0, 120) ?? null,
    uploadedBy: a.memberId,
  });
  await tx.update(expenses).set({ receiptFileId: fileId }).where(eq(expenses.id, expenseId));
  return { ok: true, fileId, storageKey };
}

/** Step 2: the browser finished the upload; the stored size must match what was declared. */
export async function confirmReceipt(
  tx: Tx,
  a: Actor,
  fileId: string,
  actualSize: number | null,
  now = new Date(),
): Promise<{ ok: true } | { ok: false; error: "not_found" | "size_mismatch" }> {
  assertFull(a);
  const [file] = await tx
    .select()
    .from(files)
    .where(
      and(
        eq(files.id, fileId),
        eq(files.uploadedBy, a.memberId),
        isNull(files.uploadedAt),
        isNull(files.patientId),
      ),
    );
  if (!file) return { ok: false, error: "not_found" };
  if (actualSize === null || actualSize !== file.sizeBytes) return { ok: false, error: "size_mismatch" };
  await tx.update(files).set({ uploadedAt: now }).where(eq(files.id, fileId));
  await audit(tx, { ...base(a), action: "expense.receipt_upload", entity: "file", entityId: fileId });
  return { ok: true };
}

/** Permission and audit row before a receipt is opened; the caller then signs the URL. */
export async function authorizeReceipt(
  tx: Tx,
  a: Actor,
  fileId: string,
): Promise<{ ok: true; storageKey: string; mime: string } | { ok: false; error: "not_found" }> {
  assertFull(a);
  const [row] = await tx
    .select({ f: files })
    .from(expenses)
    .innerJoin(files, eq(files.id, expenses.receiptFileId))
    .where(and(eq(files.id, fileId), isNull(files.deletedAt)));
  if (!row || !row.f.uploadedAt) return { ok: false, error: "not_found" };
  await audit(tx, { ...base(a), action: "expense.receipt_view", entity: "file", entityId: fileId });
  return { ok: true, storageKey: row.f.storageKey, mime: row.f.mime };
}

import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { appointments } from "./appointments";
import { deletedAt, id, removal, tenantIsolation, timestamps } from "./_helpers";
import { files } from "./clinical";
import { branches, clinics, members, patients } from "./clinics";
import { services, bundles } from "./services";

/** docs/DOMAIN.md › Invoice. Money is integer fils everywhere. */
export type InvoiceStatus = "draft" | "issued" | "partially_paid" | "paid" | "void";
export type PaymentMethod = "cash" | "card" | "cliq" | "insurance" | "bank";

export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    /** Per-clinic sequence. */
    number: integer("number").notNull(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    status: text("status").$type<InvoiceStatus>().notNull().default("issued"),
    subtotalFils: bigint("subtotal_fils", { mode: "number" }).notNull().default(0),
    discountFils: bigint("discount_fils", { mode: "number" }).notNull().default(0),
    /** When a discount was last given: a visit billed before it can no longer be un-ended. */
    discountedAt: timestamp("discounted_at", { withTimezone: true }),
    totalFils: bigint("total_fils", { mode: "number" }).notNull().default(0),
    paidFils: bigint("paid_fils", { mode: "number" }).notNull().default(0),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (t) => [
    unique("invoices_clinic_number_uq").on(t.clinicId, t.number),
    index("invoices_clinic_patient_idx").on(t.clinicId, t.patientId),
    check(
      "invoices_amounts",
      sql`${t.subtotalFils} >= 0 and ${t.discountFils} >= 0 and ${t.paidFils} >= 0 and ${t.totalFils} = ${t.subtotalFils} - ${t.discountFils} and ${t.paidFils} <= ${t.totalFils}`,
    ),
    tenantIsolation(),
  ],
);

export const invoiceItems = pgTable(
  "invoice_items",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    serviceId: uuid("service_id").references(() => services.id),
    appointmentId: uuid("appointment_id").references(() => appointments.id),
    description: text("description").notNull(),
    qty: integer("qty").notNull().default(1),
    unitPriceFils: bigint("unit_price_fils", { mode: "number" }).notNull(),
    /** A service added at checkout to a visit already billed (same appointment, its own service and price). */
    extra: boolean("extra").notNull().default(false),
    /** The session was un-ended (docs/DOMAIN.md › Undo): the line no longer counts anywhere. Never hard-deleted. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("invoice_items_invoice_idx").on(t.clinicId, t.invoiceId),
    // Each booked service of a visit is billed once; services added at checkout are extra lines on the same visit.
    uniqueIndex("invoice_items_visit_uq")
      .on(t.appointmentId, t.serviceId)
      .where(sql`not ${t.extra} and ${t.removedAt} is null`),
    tenantIsolation(),
  ],
);

/** One per branch per day. Closing it (counted cash vs expected) and an owner reopening it are audited. */
export const cashBoxes = pgTable(
  "cash_boxes",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    /** Local (Asia/Amman) calendar day. */
    date: date("date").notNull(),
    expectedCashFils: bigint("expected_cash_fils", { mode: "number" }),
    countedCashFils: bigint("counted_cash_fils", { mode: "number" }),
    closedBy: uuid("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique("cash_boxes_branch_date_uq").on(t.clinicId, t.branchId, t.date), tenantIsolation()],
);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    amountFils: bigint("amount_fils", { mode: "number" }).notNull(),
    method: text("method").$type<PaymentMethod>().notNull(),
    receivedBy: uuid("received_by")
      .notNull()
      .references(() => members.id),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    cashBoxId: uuid("cash_box_id")
      .notNull()
      .references(() => cashBoxes.id),
    /** An owner deleted this receipt (docs/DOMAIN.md › Deleting a receipt): hidden from every screen and total. */
    ...removal(),
    ...timestamps,
  },
  (t) => [
    index("payments_clinic_box_idx").on(t.clinicId, t.cashBoxId),
    index("payments_clinic_invoice_idx").on(t.clinicId, t.invoiceId),
    /* Negative: money handed back when a bundle is ended early. */
    check("payments_nonzero", sql`${t.amountFils} <> 0`),
    tenantIsolation(),
  ],
);

/**
 * A prepaid course of sessions for one service (physio, laser…). Selling one adds an invoice line; finishing a visit
 * for that service then uses a session instead of billing it. Financial record: never hard-deleted.
 */
export const packages = pgTable(
  "packages",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    sessionsTotal: integer("sessions_total").notNull(),
    sessionsUsed: integer("sessions_used").notNull().default(0),
    priceFils: bigint("price_fils", { mode: "number" }).notNull(),
    /** Last valid day (Amman calendar day), or null for no expiry. */
    expiresOn: date("expires_on"),
    invoiceId: uuid("invoice_id").references(() => invoices.id),
    /** Lines of one mixed plan share a plan id (reception sells several services at once); null for a single package. */
    planId: uuid("plan_id"),
    planTitle: text("plan_title"),
    /** Set when the plan came from a ready bundle. */
    bundleId: uuid("bundle_id").references(() => bundles.id),
    /** `upfront`: the price went on the invoice at sale. `per_visit`: each visit bills its share when it ends. */
    billMode: text("bill_mode").$type<"upfront" | "per_visit">().notNull().default("upfront"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t) => [
    index("packages_clinic_patient_idx").on(t.clinicId, t.patientId),
    check(
      "packages_sessions_chk",
      sql`${t.sessionsTotal} > 0 and ${t.sessionsUsed} >= 0 and ${t.sessionsUsed} <= ${t.sessionsTotal}`,
    ),
    tenantIsolation(),
  ],
);

/** One session used, tied to the appointment it came from (an appointment uses at most one). */
export const packageUses = pgTable(
  "package_uses",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    packageId: uuid("package_id")
      .notNull()
      .references(() => packages.id),
    appointmentId: uuid("appointment_id")
      .notNull()
      .references(() => appointments.id),
    /** The session was un-ended and went back to the package. */
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("package_uses_appointment_uq")
      .on(t.appointmentId, t.packageId)
      .where(sql`${t.undoneAt} is null`),
    tenantIsolation(),
  ],
);

export const EXPENSE_CATEGORIES = ["rent", "salaries", "materials", "lab", "utilities", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/**
 * Money the clinic spent (docs/DOMAIN.md › Entities). Financial record: never hard-deleted. A mistaken
 * entry is voided with a reason and drops out of the totals, but stays in the book.
 */
/** A bill or salary that repeats every month. Never deleted: stop it instead. */
export const recurringExpenses = pgTable(
  "recurring_expenses",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    category: text("category").$type<ExpenseCategory>().notNull(),
    amountFils: bigint("amount_fils", { mode: "number" }).notNull(),
    /** Day of the month it falls due (1–28, so every month has it). */
    dayOfMonth: integer("day_of_month").notNull(),
    /** What it is, e.g. "الإيجار" or an employee's name for a salary. */
    note: text("note").notNull(),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").notNull(),
    ...timestamps,
  },
  (t) => [
    index("recurring_expenses_clinic_idx").on(t.clinicId),
    check("recurring_positive", sql`${t.amountFils} > 0 and ${t.dayOfMonth} between 1 and 28`),
    tenantIsolation(),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    category: text("category").$type<ExpenseCategory>().notNull(),
    amountFils: bigint("amount_fils", { mode: "number" }).notNull(),
    /** Sales tax included in `amount_fils` (what the supplier's invoice shows), 0 when none. */
    taxFils: bigint("tax_fils", { mode: "number" }).notNull().default(0),
    /** Local (Asia/Amman) calendar day the money was spent. */
    date: date("date").notNull(),
    note: text("note"),
    /** Paid with cash taken out of that day's cash box, so the box expects that much less. */
    fromCash: boolean("from_cash").notNull().default(false),
    /** Set when it was recorded from a recurring bill; at most one live entry per bill per month. */
    recurringId: uuid("recurring_id").references((): AnyPgColumn => recurringExpenses.id),
    /** A photo or PDF of the receipt (a `files` row without a patient). */
    receiptFileId: uuid("receipt_file_id").references(() => files.id),
    createdBy: uuid("created_by").notNull(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    ...timestamps,
  },
  (t) => [
    index("expenses_clinic_date_idx").on(t.clinicId, t.date),
    check("expenses_positive", sql`${t.amountFils} > 0`),
    check("expenses_tax", sql`${t.taxFils} >= 0 and ${t.taxFils} <= ${t.amountFils}`),
    tenantIsolation(),
  ],
);

export const DEBT_DIRECTIONS = ["payable", "receivable"] as const;
/** payable: the clinic owes someone (a lab, a supplier, a loan). receivable: someone who isn't a patient owes the clinic. */
export type DebtDirection = (typeof DEBT_DIRECTIONS)[number];

/**
 * A debt that isn't a patient's invoice (docs/DOMAIN.md › Entities). Financial record: never hard-deleted and the
 * amount can't change; a wrong one is cancelled with a reason. Paid off through `debt_payments`.
 */
export const debts = pgTable(
  "debts",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    direction: text("direction").$type<DebtDirection>().notNull(),
    /** Who: the lab, the supplier, the insurer, the person. */
    party: text("party").notNull(),
    /** For a payable: the expense category its payments are booked under. Null for a receivable. */
    category: text("category").$type<ExpenseCategory>(),
    amountFils: bigint("amount_fils", { mode: "number" }).notNull(),
    /** Amman calendar day it falls due, if agreed. */
    dueDate: date("due_date"),
    note: text("note"),
    createdBy: uuid("created_by").notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    ...timestamps,
  },
  (t) => [
    index("debts_clinic_idx").on(t.clinicId, t.direction),
    check("debts_positive", sql`${t.amountFils} > 0`),
    check("debts_direction", sql`${t.direction} in ('payable', 'receivable')`),
    check("debts_category", sql`(${t.direction} = 'payable') = (${t.category} is not null)`),
    tenantIsolation(),
  ],
);

/**
 * Money paid against a debt. For a payable it also records an expense (`expense_id`), so the month's spending stays
 * right; voiding the payment voids that expense. Never hard-deleted.
 */
export const debtPayments = pgTable(
  "debt_payments",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    debtId: uuid("debt_id")
      .notNull()
      .references(() => debts.id),
    amountFils: bigint("amount_fils", { mode: "number" }).notNull(),
    /** Amman calendar day the money moved. */
    date: date("date").notNull(),
    expenseId: uuid("expense_id").references(() => expenses.id),
    createdBy: uuid("created_by").notNull(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    ...timestamps,
  },
  (t) => [
    index("debt_payments_clinic_debt_idx").on(t.clinicId, t.debtId),
    check("debt_payments_positive", sql`${t.amountFils} > 0`),
    tenantIsolation(),
  ],
);

/**
 * A practitioner's share of the money collected for their visits (docs/PLANS-PRO-ADMIN-PLAN.md phase 7, every
 * plan). In basis points (3550 = 35.5%). `service_id` null = their default; a row for a service overrides it. The
 * row with the latest `effective_from` (first day of a month) not after the month being calculated applies. Rows
 * are never edited or deleted: a new rate is a new row, so past months keep the rate they had.
 */
export const practitionerShares = pgTable(
  "practitioner_shares",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id),
    serviceId: uuid("service_id").references(() => services.id),
    shareBp: integer("share_bp").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("practitioner_shares_clinic_idx").on(t.clinicId, t.memberId, t.effectiveFrom),
    check("practitioner_shares_bp", sql`${t.shareBp} >= 0 and ${t.shareBp} <= 10000`),
    tenantIsolation(),
  ],
);

import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import {
  appointments,
  auditLog,
  branches,
  cashBoxes,
  clinics,
  expenses,
  invoiceItems,
  invoices,
  members,
  patients,
  payments,
  services,
  users,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import {
  addExpense,
  addRecurring,
  allDebts,
  authorizeReceipt,
  confirmReceipt,
  exportMonthCsv,
  financeMonth,
  monthKeyOf,
  ownIncome,
  recordRecurring,
  requestReceipt,
  recurringFor,
  reports,
  setRecurringActive,
  voidExpense,
  type Actor,
} from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;
const NOW = new Date("2030-03-10T09:00:00Z");

describe.skipIf(!appUrl || !ownerUrl)("finance (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const ids = { own: uuidv7(), acc: uuidv7(), rec: uuidv7(), d1: uuidv7(), d2: uuidv7() };
  const userIds = Object.fromEntries(Object.keys(ids).map((k) => [k, uuidv7()])) as Record<
    keyof typeof ids,
    string
  >;
  const roles: Record<keyof typeof ids, RoleKey> = {
    own: "owner",
    acc: "accountant",
    rec: "receptionist",
    d1: "doctor",
    d2: "doctor",
  };
  const actor = (k: keyof typeof ids, clinicId = clinicA): Actor => ({
    clinicId,
    userId: userIds[k],
    memberId: ids[k],
    role: roles[k],
  });
  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);
  const patient = uuidv7();
  const service = uuidv7();
  let branchId = "";

  /** A visit at 2030-02-`day` with a doctor, billed 50 JD of which 20 JD paid on `payDay`. */
  let n = 0;
  async function billedVisit(
    doc: keyof typeof ids,
    day: number,
    opts: { paidFils?: number; status?: "issued" | "void" } = {},
  ) {
    n++;
    const start = new Date(Date.UTC(2030, 1, day, 7, n));
    const appointmentId = uuidv7();
    await owner.insert(appointments).values({
      id: appointmentId,
      clinicId: clinicA,
      branchId,
      patientId: patient,
      practitionerId: ids[doc],
      serviceId: service,
      status: "completed",
      startsAt: start,
      endsAt: new Date(start.getTime() + 600_000),
    });
    const [inv] = await owner
      .insert(invoices)
      .values({
        clinicId: clinicA,
        number: n,
        patientId: patient,
        status: opts.status ?? "issued",
        subtotalFils: 50_000,
        totalFils: 50_000,
        paidFils: opts.paidFils ?? 0,
        issuedAt: start,
      })
      .returning();
    await owner.insert(invoiceItems).values({
      clinicId: clinicA,
      invoiceId: inv.id,
      appointmentId,
      description: "جلسة",
      unitPriceFils: 50_000,
    });
    if (opts.paidFils) {
      const [box] = await owner
        .insert(cashBoxes)
        .values({ clinicId: clinicA, branchId, date: `2030-02-${String(day).padStart(2, "0")}` })
        .returning();
      await owner.insert(payments).values({
        clinicId: clinicA,
        invoiceId: inv.id,
        patientId: patient,
        amountFils: opts.paidFils,
        method: "cash",
        receivedBy: ids.rec,
        receivedAt: start,
        cashBoxId: box.id,
      });
    }
  }

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      { id: clinicA, slug: `fa-${clinicA.slice(-8)}`, nameAr: "أ" },
      { id: clinicB, slug: `fb-${clinicB.slice(-8)}`, nameAr: "ب" },
    ]);
    [{ id: branchId }] = await owner
      .insert(branches)
      .values({ clinicId: clinicA, name: "ف" })
      .returning({ id: branches.id });
    await owner
      .insert(users)
      .values(Object.entries(userIds).map(([k, id]) => ({ id, name: `د ${k}`, email: `${id}@test.test` })));
    await owner.insert(members).values(
      (Object.keys(ids) as (keyof typeof ids)[]).map((k) => ({
        id: ids[k],
        clinicId: clinicA,
        userId: userIds[k],
        role: roles[k],
        isPractitioner: k.startsWith("d") || k === "own",
        status: "active" as const,
      })),
    );
    await owner.insert(patients).values({
      id: patient,
      clinicId: clinicA,
      fileNo: 1,
      nameAr: "مريض سري",
      phone: "+962793000001",
      phoneKey: "793000001",
    });
    await owner
      .insert(services)
      .values({ id: service, clinicId: clinicA, nameAr: "جلسة", durationMin: 10, priceFils: 50_000 });
    await billedVisit("d1", 5, { paidFils: 20_000 });
    await billedVisit("d1", 6);
    await billedVisit("d2", 7, { paidFils: 50_000 });
    await billedVisit("d2", 8, { status: "void" });
  });

  afterAll(async () => {
    await owner.execute(sql`delete from payments where clinic_id = ${clinicA}`);
  });

  it("chooses a month, never a future one", () => {
    expect(monthKeyOf("2030-02", NOW)).toBe("2030-02");
    expect(monthKeyOf("2031-01", NOW)).toBe("2030-03");
    expect(monthKeyOf("garbage", NOW)).toBe("2030-03");
    expect(monthKeyOf(undefined, NOW)).toBe("2030-03");
  });

  it("lets the owner and accountant record expenses, nobody else", async () => {
    const input = { category: "rent" as const, amountFils: 300_000, date: "2030-02-01", note: "إيجار شباط" };
    for (const k of ["own", "acc"] as const) {
      const r = await as(clinicA, (tx) => addExpense(tx, actor(k), input, NOW));
      expect(r.ok).toBe(true);
    }
    for (const k of ["rec", "d1"] as const)
      await expect(as(clinicA, (tx) => addExpense(tx, actor(k), input, NOW))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
  });

  it("validates expenses", async () => {
    const bad = (over: object) =>
      as(clinicA, (tx) =>
        addExpense(
          tx,
          actor("own"),
          { category: "rent", amountFils: 1000, date: "2030-02-01", note: null, ...over },
          NOW,
        ),
      );
    expect(await bad({ amountFils: 0 })).toEqual({ ok: false, error: "invalid" });
    expect(await bad({ amountFils: 1.5 })).toEqual({ ok: false, error: "invalid" });
    expect(await bad({ category: "yacht" })).toEqual({ ok: false, error: "invalid" });
    expect(await bad({ date: "2030-02-31" })).toEqual({ ok: false, error: "invalid" });
    expect(await bad({ date: "2030-03-11" })).toEqual({ ok: false, error: "future_date" });
  });

  it("records the sales tax inside an expense, sums it for the month and exports it", async () => {
    const add = (over: object) =>
      as(clinicA, (tx) =>
        addExpense(
          tx,
          actor("acc"),
          {
            category: "materials",
            amountFils: 116_000,
            taxFils: 16_000,
            date: "2029-12-05",
            note: null,
            ...over,
          },
          NOW,
        ),
      );
    expect(await add({ taxFils: -1 })).toEqual({ ok: false, error: "invalid" });
    expect(await add({ taxFils: 116_001 })).toEqual({ ok: false, error: "invalid" });
    expect(await add({ taxFils: 0.5 })).toEqual({ ok: false, error: "invalid" });
    expect((await add({})).ok).toBe(true);
    expect((await add({ amountFils: 50_000, taxFils: undefined })).ok).toBe(true);
    const m = await as(clinicA, (tx) => financeMonth(tx, actor("own"), "2029-12", NOW));
    expect(m.expensesFils).toBe(166_000);
    expect(m.expensesTaxFils).toBe(16_000);
    expect(m.recentExpenses.map((e) => e.taxFils).sort()).toEqual([0, 16_000]);
    const csv = await as(clinicA, (tx) => exportMonthCsv(tx, actor("own"), "2029-12"));
    expect(csv).toContain("tax_jd");
    expect(csv).toContain("116.000,16.000");
    const [row] = await owner.select().from(expenses).where(eq(expenses.taxFils, 16_000)).limit(1);
    await expect(
      as(clinicA, (tx) => tx.update(expenses).set({ taxFils: 0 }).where(eq(expenses.id, row.id))),
    ).rejects.toThrow();
  });

  it("voids with a reason, drops it from totals, keeps the row, audits without the note", async () => {
    const add = await as(clinicA, (tx) =>
      addExpense(
        tx,
        actor("own"),
        { category: "other", amountFils: 77_000, date: "2030-02-02", note: "سر" },
        NOW,
      ),
    );
    if (!add.ok) throw new Error("setup");
    expect(await as(clinicA, (tx) => voidExpense(tx, actor("own"), add.id, "  "))).toEqual({
      ok: false,
      error: "reason_required",
    });
    expect(await as(clinicA, (tx) => voidExpense(tx, actor("own"), add.id, "خطأ في الإدخال"))).toEqual({
      ok: true,
    });
    expect(await as(clinicA, (tx) => voidExpense(tx, actor("own"), add.id, "مرة ثانية"))).toEqual({
      ok: false,
      error: "already_void",
    });
    await expect(as(clinicA, (tx) => voidExpense(tx, actor("rec"), add.id, "x"))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const month = await as(clinicA, (tx) => financeMonth(tx, actor("own"), "2030-02", NOW));
    expect(month.expensesFils).toBe(600_000); // the two rent entries, not the voided one
    expect(month.recentExpenses.some((e) => e.voided)).toBe(true);
    const log = await owner.select().from(auditLog).where(eq(auditLog.clinicId, clinicA));
    expect(JSON.stringify(log)).not.toContain("سر");
  });

  it("never lets the app edit amounts or delete expenses", async () => {
    const [row] = await owner.select().from(expenses).where(eq(expenses.clinicId, clinicA)).limit(1);
    await expect(
      as(clinicA, (tx) => tx.update(expenses).set({ amountFils: 1 }).where(eq(expenses.id, row.id))),
    ).rejects.toThrow();
    await expect(as(clinicA, (tx) => tx.delete(expenses).where(eq(expenses.id, row.id)))).rejects.toThrow();
  });

  it("sums the month: income, expenses, net, debts by age, doctors", async () => {
    const m = await as(clinicA, (tx) => financeMonth(tx, actor("acc"), "2030-02", NOW));
    expect(m.incomeFils).toBe(70_000);
    expect(m.expensesFils).toBe(600_000);
    expect(m.series).toHaveLength(12);
    expect(m.series.at(-1)).toMatchObject({ month: "2030-02", incomeFils: 70_000 });
    // Open invoices: visit 5 (30k left), visit 6 (50k) — both issued in February, so older than 30 days at NOW.
    expect(m.debts.totalFils).toBe(80_000);
    expect(m.debts.overdueFils).toBe(80_000);
    expect(m.debts.list[0]).toMatchObject({ fils: 80_000 });
    // 150 JD billed by visits that count: d1 100, d2 50 (the voided invoice is left out).
    expect(m.byDoctor.map((d) => d.fils)).toEqual([100_000, 50_000]);
    expect(m.days.reduce((s, w) => s + w.incomeFils, 0)).toBe(70_000);
    expect(m.days.reduce((s, w) => s + w.expensesFils, 0)).toBe(600_000);
  });

  it("bounds collections, expenses, own visits and CSV to inclusive Amman dates", async () => {
    const period = { start: "2030-01-31", end: "2030-02-05" };
    const m = await as(clinicA, (tx) => financeMonth(tx, actor("acc"), "2030-02", NOW, period));
    expect(m.days).toHaveLength(6);
    expect(m.days.at(-1)).toMatchObject({ date: period.end, incomeFils: 20000 });
    expect(m.incomeFils).toBe(20000);
    expect(m.expensesFils).toBe(600000);
    const own = await as(clinicA, (tx) => ownIncome(tx, actor("d1"), "2030-02", period));
    expect(own.visits).toBe(1);
    const csv = await as(clinicA, (tx) => exportMonthCsv(tx, actor("acc"), "2030-02", period));
    expect(csv).toContain("2030-02-05,income");
    expect(csv).not.toContain("2030-02-07");
    const long = await as(clinicA, (tx) =>
      financeMonth(tx, actor("acc"), "2030-03", NOW, { start: "2029-12-01", end: "2030-03-01" }),
    );
    expect(long.series.find((p) => p.month === "2030-02")?.incomeFils).toBe(70000);
  });

  it("keeps finance away from reception and doctors", async () => {
    for (const k of ["rec", "d1"] as const) {
      await expect(as(clinicA, (tx) => financeMonth(tx, actor(k), "2030-02", NOW))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(as(clinicA, (tx) => reports(tx, actor(k), "2030-02"))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(as(clinicA, (tx) => exportMonthCsv(tx, actor(k), "2030-02"))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    }
  });

  it("compares a month still running with the same days of the month before, and a finished one in full", async () => {
    const on = (month: string, now: string) =>
      as(clinicA, (tx) => financeMonth(tx, actor("own"), month, new Date(now)));
    // February took 20 JD on the 5th and 50 JD on the 7th.
    expect(await on("2030-03", "2030-03-05T09:00:00Z")).toMatchObject({
      prevIsPartial: true,
      prevIncomeFils: 20_000,
    });
    expect(await on("2030-03", "2030-03-07T09:00:00Z")).toMatchObject({ prevIncomeFils: 70_000 });
    // The 31st has no match in February: the whole month counts.
    expect(await on("2030-03", "2030-03-31T09:00:00Z")).toMatchObject({ prevIncomeFils: 70_000 });
    expect(await on("2030-03", "2030-04-02T09:00:00Z")).toMatchObject({
      prevIsPartial: false,
      prevIncomeFils: 70_000,
    });
  });

  it("shows a doctor only the value of their own visits", async () => {
    const d1 = await as(clinicA, (tx) => ownIncome(tx, actor("d1"), "2030-02"));
    const d2 = await as(clinicA, (tx) => ownIncome(tx, actor("d2"), "2030-02"));
    expect(d1).toEqual({ month: "2030-02", visits: 2, fils: 100_000 });
    expect(d2).toEqual({ month: "2030-02", visits: 1, fils: 50_000 });
    await expect(as(clinicA, (tx) => ownIncome(tx, actor("rec"), "2030-02"))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("reports services, visits and new patients", async () => {
    const r = await as(clinicA, (tx) => reports(tx, actor("own"), "2030-02"));
    expect(r.byService).toEqual([{ name: "جلسة", qty: 3, fils: 150_000 }]);
    expect(r.completed).toBe(4);
    expect(r.noShows).toBe(0);
  });

  it("exports a CSV with a BOM, no patient names, and formula-safe cells; and audits it", async () => {
    await as(clinicA, (tx) =>
      addExpense(
        tx,
        actor("own"),
        { category: "other", amountFils: 1000, date: "2030-02-03", note: '=HYPERLINK("x")' },
        NOW,
      ),
    );
    const csv = await as(clinicA, (tx) => exportMonthCsv(tx, actor("own"), "2030-02"));
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("income,cash,20.000,,INV-1");
    expect(csv).toContain("expense,rent,300.000");
    expect(csv).not.toContain("مريض");
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    const rows = await owner.select().from(auditLog).where(eq(auditLog.action, "finance.export"));
    expect(rows.length).toBeGreaterThan(0);
  });

  it("is isolated between clinics", async () => {
    const [row] = await owner.select().from(expenses).where(eq(expenses.clinicId, clinicA)).limit(1);
    const bUser = actor("own", clinicB);
    expect(await as(clinicB, (tx) => voidExpense(tx, bUser, row.id, "x"))).toEqual({
      ok: false,
      error: "not_found",
    });
    const m = await as(clinicB, (tx) => financeMonth(tx, bUser, "2030-02", NOW));
    expect(m.incomeFils).toBe(0);
    expect(m.expensesFils).toBe(0);
    expect(m.debts.totalFils).toBe(0);
    expect(await as(clinicB, (tx) => tx.select().from(expenses))).toEqual([]);
  });
  it("keeps recurring bills: owner and accountant only, validated", async () => {
    const ok = { category: "salaries" as const, amountFils: 500_000, dayOfMonth: 25, note: "رهف" };
    expect((await as(clinicA, (tx) => addRecurring(tx, actor("acc"), ok))).ok).toBe(true);
    for (const bad of [
      { dayOfMonth: 29 },
      { dayOfMonth: 0 },
      { amountFils: 0 },
      { note: "  " },
      { category: "x" },
    ])
      expect(
        await as(clinicA, (tx) => addRecurring(tx, actor("own"), { ...ok, ...bad } as typeof ok)),
      ).toEqual({
        ok: false,
        error: "invalid",
      });
    await expect(as(clinicA, (tx) => addRecurring(tx, actor("rec"), ok))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(as(clinicA, (tx) => recurringFor(tx, actor("d1"), "2030-02"))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("records a recurring bill once a month, dated on its due day, and lets a voided one be redone", async () => {
    const add = await as(clinicA, (tx) =>
      addRecurring(tx, actor("own"), {
        category: "rent",
        amountFils: 250_000,
        dayOfMonth: 5,
        note: "إيجار شهري",
      }),
    );
    if (!add.ok) throw new Error("setup");
    let list = await as(clinicA, (tx) => recurringFor(tx, actor("own"), "2030-02", NOW));
    expect(list.find((b) => b.id === add.id)).toMatchObject({
      recorded: false,
      late: true,
      dueDate: "2030-02-05",
    });
    expect(await as(clinicA, (tx) => recordRecurring(tx, actor("own"), add.id, "2030-02", NOW))).toEqual({
      ok: true,
    });
    expect(await as(clinicA, (tx) => recordRecurring(tx, actor("own"), add.id, "2030-02", NOW))).toEqual({
      ok: false,
      error: "already_recorded",
    });
    list = await as(clinicA, (tx) => recurringFor(tx, actor("own"), "2030-02", NOW));
    expect(list.find((b) => b.id === add.id)).toMatchObject({ recorded: true, late: false });
    const [row] = await owner.select().from(expenses).where(eq(expenses.recurringId, add.id));
    expect(row).toMatchObject({ date: "2030-02-05", amountFils: 250_000, note: "إيجار شهري" });
    // A different month is a separate entry; a future due day records as today.
    expect(await as(clinicA, (tx) => recordRecurring(tx, actor("own"), add.id, "2030-03", NOW))).toEqual({
      ok: true,
    });
    const all = await owner.select().from(expenses).where(eq(expenses.recurringId, add.id));
    expect(all.some((e) => e.date === "2030-03-05")).toBe(true);
    // Voiding frees the month again.
    await as(clinicA, (tx) => voidExpense(tx, actor("own"), row.id, "خطأ"));
    expect(await as(clinicA, (tx) => recordRecurring(tx, actor("own"), add.id, "2030-02", NOW))).toEqual({
      ok: true,
    });
    // A future month can't be recorded.
    expect(await as(clinicA, (tx) => recordRecurring(tx, actor("own"), add.id, "2030-04", NOW))).toEqual({
      ok: false,
      error: "invalid",
    });
    // Stopped bills can't be recorded and aren't late.
    await as(clinicA, (tx) => setRecurringActive(tx, actor("own"), add.id, false));
    expect(await as(clinicA, (tx) => recordRecurring(tx, actor("own"), add.id, "2030-01", NOW))).toEqual({
      ok: false,
      error: "inactive",
    });
    // Another clinic can't see or touch it.
    expect(
      await as(clinicB, (tx) => recordRecurring(tx, actor("own", clinicB), add.id, "2030-01", NOW)),
    ).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await as(clinicB, (tx) => recurringFor(tx, actor("own", clinicB), "2030-02", NOW))).toEqual([]);
  });

  it("lists every debt, oldest first, owner and accountant only", async () => {
    const d = await as(clinicA, (tx) => allDebts(tx, actor("acc"), NOW));
    expect(d.totalFils).toBe(80_000);
    expect(d.list).toHaveLength(1);
    expect(d.list[0].name).toBe("مريض سري");
    await expect(as(clinicA, (tx) => allDebts(tx, actor("rec"), NOW))).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("attaches a receipt to an expense: owner and accountant only, one per expense, checked and audited", async () => {
    const add = await as(clinicA, (tx) =>
      addExpense(
        tx,
        actor("own"),
        { category: "materials", amountFils: 12_000, date: "2030-02-04", note: "قفازات" },
        NOW,
      ),
    );
    if (!add.ok) throw new Error("setup");
    const png = { mime: "image/png", sizeBytes: 5000, originalName: "r.png" };
    await expect(as(clinicA, (tx) => requestReceipt(tx, actor("rec"), add.id, png))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(as(clinicA, (tx) => requestReceipt(tx, actor("d1"), add.id, png))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(
      await as(clinicA, (tx) => requestReceipt(tx, actor("acc"), add.id, { ...png, mime: "text/html" })),
    ).toEqual({ ok: false, error: "unsupported_type" });
    expect(
      await as(clinicA, (tx) =>
        requestReceipt(tx, actor("acc"), add.id, { ...png, sizeBytes: 11 * 1024 * 1024 }),
      ),
    ).toEqual({ ok: false, error: "too_large" });
    expect(await as(clinicA, (tx) => requestReceipt(tx, actor("acc"), uuidv7(), png))).toEqual({
      ok: false,
      error: "not_found",
    });
    const first = await as(clinicA, (tx) => requestReceipt(tx, actor("acc"), add.id, png));
    if (!first.ok) throw new Error("setup");
    expect(first.storageKey).toContain(`clinics/${clinicA}/receipts/`);
    expect(first.storageKey).not.toContain("r.png");
    // Not viewable until the upload is confirmed; a wrong size or someone else can't confirm it.
    expect(await as(clinicA, (tx) => authorizeReceipt(tx, actor("own"), first.fileId))).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await as(clinicA, (tx) => confirmReceipt(tx, actor("acc"), first.fileId, 4999))).toEqual({
      ok: false,
      error: "size_mismatch",
    });
    expect(await as(clinicA, (tx) => confirmReceipt(tx, actor("own"), first.fileId, 5000))).toEqual({
      ok: false,
      error: "not_found",
    });
    // An abandoned upload can be retried.
    const retry = await as(clinicA, (tx) => requestReceipt(tx, actor("acc"), add.id, png));
    if (!retry.ok) throw new Error("retry");
    expect(await as(clinicA, (tx) => confirmReceipt(tx, actor("acc"), retry.fileId, 5000))).toEqual({
      ok: true,
    });
    expect(await as(clinicA, (tx) => requestReceipt(tx, actor("acc"), add.id, png))).toEqual({
      ok: false,
      error: "has_receipt",
    });
    const listed = await as(clinicA, (tx) => financeMonth(tx, actor("own"), "2030-02", NOW));
    expect(listed.recentExpenses.find((e) => e.id === add.id)?.receiptFileId).toBe(retry.fileId);
    const url = await as(clinicA, (tx) => authorizeReceipt(tx, actor("own"), retry.fileId));
    expect(url).toMatchObject({ ok: true, mime: "image/png" });
    await expect(
      as(clinicA, (tx) => authorizeReceipt(tx, actor("rec"), retry.fileId)),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await as(clinicB, (tx) => authorizeReceipt(tx, actor("own", clinicB), retry.fileId))).toEqual({
      ok: false,
      error: "not_found",
    });
    const audits = await owner.select().from(auditLog).where(eq(auditLog.entityId, retry.fileId));
    expect(audits.map((a) => a.action).sort()).toEqual(["expense.receipt_upload", "expense.receipt_view"]);
    // A voided expense takes no new receipt.
    const voided = await as(clinicA, (tx) =>
      addExpense(
        tx,
        actor("own"),
        { category: "other", amountFils: 1000, date: "2030-02-04", note: null },
        NOW,
      ),
    );
    if (!voided.ok) throw new Error("setup");
    await as(clinicA, (tx) => voidExpense(tx, actor("own"), voided.id, "خطأ"));
    expect(await as(clinicA, (tx) => requestReceipt(tx, actor("own"), voided.id, png))).toEqual({
      ok: false,
      error: "voided",
    });
  });
});

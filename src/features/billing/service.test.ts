import { listDiscounts } from "@/features/finance/discounts";
import { clearRememberedGrants, rememberGrants } from "@/server/permissions/custom-grants";
import { DEFAULT_MATRIX } from "@/server/permissions/matrix";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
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
import type { RoleKey } from "@/server/permissions/matrix";
import {
  addOldBalance,
  addVisitService,
  addVisitToInvoice,
  getPriceView,
  priceableFils,
  setAgreedPrice,
  cashBoxReceipts,
  closeCashBox,
  collectPayment,
  discountLimitFor,
  ForbiddenError,
  getCashBox,
  getCollection,
  getReceipt,
  listOpenInvoices,
  patientAccount,
  patientBalance,
  reopenCashBox,
  leftPerLine,
  voidInvoice,
  type Actor,
  type CollectInput,
} from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;
const DAY = "2030-01-06";

describe.skipIf(!appUrl || !ownerUrl)("billing (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const ids = { rec: uuidv7(), doc: uuidv7(), acc: uuidv7(), own: uuidv7() };
  const userIds = Object.fromEntries(Object.keys(ids).map((k) => [k, uuidv7()])) as Record<
    keyof typeof ids,
    string
  >;
  const patientId = uuidv7();
  const patient2 = uuidv7();
  /** The cash box tests pay for this one, so the account test's totals stay put. */
  const boxPatient = uuidv7();
  const serviceId = uuidv7();
  let branchId = "";
  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);
  const actor = (k: keyof typeof ids, role: RoleKey, clinicId = clinicA): Actor => ({
    clinicId,
    userId: userIds[k],
    memberId: ids[k],
    role,
  });
  const rec = actor("rec", "receptionist");
  const acc = actor("acc", "accountant");
  const own = actor("own", "owner");

  let seq = 0;
  // A completed visit for a patient, billed through the same function the Today flow uses.
  async function visit(forPatient: string) {
    const [row] = await owner
      .insert(appointments)
      .values({
        clinicId: clinicA,
        branchId,
        patientId: forPatient,
        practitionerId: ids.doc,
        serviceId,
        startsAt: new Date(Date.UTC(2031, 0, 1, 6) + seq * 3_600_000),
        endsAt: new Date(Date.UTC(2031, 0, 1, 6, 30) + seq++ * 3_600_000),
        status: "completed",
      })
      .returning();
    await as(clinicA, (tx) =>
      addVisitToInvoice(tx, rec, { appointmentId: row.id, patientId: forPatient, serviceId }),
    );
    return row.id;
  }

  const input = (over: Partial<CollectInput> = {}): CollectInput => ({
    patientId,
    includePrevious: true,
    discountFils: 0,
    method: "cash",
    amountFils: 35_000,
    ...over,
  });
  const collect = (a: Actor, i: CollectInput, day = DAY) =>
    as(a.clinicId, (tx) => collectPayment(tx, a, i, day));

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      { id: clinicA, slug: `ba-${clinicA.slice(-8)}`, nameAr: "عيادة أ" },
      { id: clinicB, slug: `bb-${clinicB.slice(-8)}`, nameAr: "عيادة ب" },
    ]);
    [{ id: branchId }] = await owner
      .insert(branches)
      .values({ clinicId: clinicA, name: "الفرع" })
      .returning({ id: branches.id });
    await owner
      .insert(users)
      .values(Object.entries(userIds).map(([k, id]) => ({ id, name: k, email: `${id}@test.test` })));
    const roles: Record<keyof typeof ids, RoleKey> = {
      rec: "receptionist",
      doc: "doctor",
      acc: "accountant",
      own: "owner",
    };
    await owner.insert(members).values(
      (Object.keys(ids) as (keyof typeof ids)[]).map((k) => ({
        id: ids[k],
        clinicId: clinicA,
        userId: userIds[k],
        role: roles[k],
        isPractitioner: k === "doc",
        status: "active" as const,
      })),
    );
    await owner.insert(patients).values(
      [patientId, patient2, boxPatient].map((id, i) => ({
        id,
        clinicId: clinicA,
        fileNo: i + 1,
        nameAr: `مريض ${i}`,
        phone: `+96279100010${i}`,
        phoneKey: `79100010${i}`,
      })),
    );
    await owner
      .insert(services)
      .values({ id: serviceId, clinicId: clinicA, nameAr: "حشوة", durationMin: 30, priceFils: 35_000 });
  });

  afterAll(async () => {
    if (!owner) return;
    const c = sql`clinic_id in (${clinicA}, ${clinicB})`;
    await owner.delete(auditLog).where(c);
    await owner.execute(sql`delete from payments where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.execute(sql`delete from expenses where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.execute(sql`delete from cash_boxes where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.execute(sql`delete from invoice_items where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.execute(sql`delete from invoices where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.execute(sql`delete from appointments where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.delete(services).where(c);
    await owner.delete(patients).where(c);
    await owner.delete(members).where(c);
    await owner.delete(branches).where(c);
    await owner.delete(users).where(sql`id in ${Object.values(userIds)}`);
    await owner.delete(clinics).where(sql`id in (${clinicA}, ${clinicB})`);
    await owner.$client.end();
    await app.$client.end();
  });

  it("bills a visit once, numbers invoices per clinic and extends the open invoice", async () => {
    const first = await visit(patientId);
    expect(await as(clinicA, (tx) => patientBalance(tx, patientId))).toBe(35_000);
    // Billing the same visit again changes nothing.
    await as(clinicA, (tx) => addVisitToInvoice(tx, rec, { appointmentId: first, patientId, serviceId }));
    expect(await as(clinicA, (tx) => patientBalance(tx, patientId))).toBe(35_000);
    await visit(patientId);
    expect(await as(clinicA, (tx) => patientBalance(tx, patientId))).toBe(70_000);
    const rows = await owner
      .select()
      .from(invoices)
      .where(sql`patient_id = ${patientId}`);
    expect(rows).toHaveLength(1);
    expect(rows[0].number).toBe(1);
    await visit(patient2);
    const [other] = await owner
      .select()
      .from(invoices)
      .where(sql`patient_id = ${patient2}`);
    expect(other.number).toBe(2);
  });

  it("a partial payment leaves the right balance, the rest closes the invoice", async () => {
    const res = await collect(rec, input({ includePrevious: true, amountFils: 20_000 }));
    expect(res).toMatchObject({ ok: true, paidFils: 20_000, remainingFils: 50_000 });
    const [inv] = await owner
      .select()
      .from(invoices)
      .where(sql`patient_id = ${patientId}`);
    expect(inv.status).toBe("partially_paid");
    expect(inv.paidFils).toBe(20_000);
    expect(await collect(rec, input({ amountFils: 50_001 }))).toEqual({ ok: false, error: "invalid_amount" });
    expect(await collect(rec, input({ amountFils: 0 }))).toEqual({ ok: false, error: "invalid_amount" });
    expect(await collect(rec, input({ amountFils: 50_000, method: "card" }))).toMatchObject({
      ok: true,
      remainingFils: 0,
    });
    const [paid] = await owner
      .select()
      .from(invoices)
      .where(sql`patient_id = ${patientId}`);
    expect(paid.status).toBe("paid");
  });

  it("refuses a discount over the member's limit on the server; allows one within it", async () => {
    await visit(patientId); // new open invoice of 35 000
    expect(discountLimitFor(rec)).toBe(10);
    expect(await collect(rec, input({ discountFils: 3_501, discountReason: "x", amountFils: 1000 }))).toEqual(
      {
        ok: false,
        error: "discount_over_limit",
      },
    );
    expect(await collect(rec, input({ discountFils: 3_500, amountFils: 1000 }))).toEqual({
      ok: false,
      error: "discount_reason_required",
    });
    const [untouched] = await owner
      .select()
      .from(invoices)
      .where(sql`patient_id = ${patientId} and status <> 'paid'`);
    expect(untouched.discountFils).toBe(0);
    // 10% of 35 000 = 3 500 → 31 500 to pay.
    const ok = await collect(
      rec,
      input({ discountFils: 3_500, discountReason: "عميل دائم", amountFils: 31_500 }),
    );
    expect(ok).toMatchObject({ ok: true, paidFils: 31_500, remainingFils: 0 });
    const [inv] = await owner
      .select()
      .from(invoices)
      .where(sql`id = ${untouched.id}`);
    expect(inv).toMatchObject({ discountFils: 3_500, totalFils: 31_500, paidFils: 31_500, status: "paid" });
    const [log] = await owner
      .select()
      .from(auditLog)
      .where(sql`action = 'payment.discount' and clinic_id = ${clinicA}`);
    expect(log.reason).toContain("3500 fils");
  });

  it("owner and accountant may discount any amount; a doctor may not collect or discount", async () => {
    expect(discountLimitFor(acc)).toBe(100);
    expect(discountLimitFor(own)).toBe(100);
    await visit(patientId);
    expect(
      await collect(acc, input({ discountFils: 17_500, discountReason: "إعفاء", amountFils: 17_500 })),
    ).toMatchObject({ ok: true });
    await expect(collect(actor("doc", "doctor"), input())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      as(clinicA, (tx) => getCollection(tx, actor("doc", "doctor"), patientId)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("collecting only this visit uses its share, leaving earlier visits as the previous balance", async () => {
    await visit(patient2); // now 70 000 owed on one invoice
    const c = await as(clinicA, (tx) => getCollection(tx, rec, patient2));
    expect(c?.current?.outstandingFils).toBe(70_000);
    expect(c?.previousOutstandingFils).toBe(35_000);
    // 10% of this visit only (3 500), not of the whole 70 000: 3 501 is over the receptionist's limit.
    expect(
      await collect(rec, {
        ...input({ patientId: patient2 }),
        includePrevious: false,
        discountFils: 3_501,
        discountReason: "x",
        amountFils: 31_499,
      }),
    ).toEqual({ ok: false, error: "discount_over_limit" });
    const r = await collect(rec, {
      ...input({ patientId: patient2 }),
      includePrevious: false,
      discountFils: 3_500,
      discountReason: "x",
      amountFils: 31_500,
    });
    expect(r).toMatchObject({ ok: true, remainingFils: 35_000 });
  });

  it("adds another service to today's visit: tied to the visit, counted in its share, permission-checked", async () => {
    const p3 = uuidv7();
    const extraId = uuidv7();
    const oldId = uuidv7();
    await owner.insert(patients).values({
      id: p3,
      clinicId: clinicA,
      fileNo: 30,
      nameAr: "مريض ٣",
      phone: "+962791000130",
      phoneKey: "791000130",
    });
    await owner.insert(services).values([
      { id: extraId, clinicId: clinicA, nameAr: "تنظيف", durationMin: 20, priceFils: 15_000 },
      { id: oldId, clinicId: clinicA, nameAr: "قديمة", durationMin: 20, priceFils: 9_000, active: false },
    ]);
    const now = new Date(Date.UTC(2031, 5, 3, 9)); // 12:00 in Amman
    const add = (a: Actor, serviceId = extraId, at = now) =>
      as(a.clinicId, (tx) => addVisitService(tx, a, { patientId: p3, serviceIds: [serviceId] }, at));

    // No visit ended today yet.
    expect(await add(rec)).toEqual({ ok: false, error: "no_visit" });
    const [appt] = await owner
      .insert(appointments)
      .values({
        clinicId: clinicA,
        branchId,
        patientId: p3,
        practitionerId: ids.doc,
        serviceId,
        startsAt: new Date(now.getTime() - 3_600_000),
        endsAt: new Date(now.getTime() - 1_800_000),
        endedAt: new Date(now.getTime() - 1_800_000),
        status: "completed",
      })
      .returning();
    await as(clinicA, (tx) =>
      addVisitToInvoice(tx, rec, { appointmentId: appt.id, patientId: p3, serviceId }),
    );

    // Only the desk or the visit's own doctor adds; an inactive service can't be; another clinic sees no visit.
    await expect(add(actor("rec", "assistant"))).rejects.toBeInstanceOf(ForbiddenError);
    expect(await add(rec, oldId)).toEqual({ ok: false, error: "service_not_found" });
    expect(await add(actor("rec", "receptionist", clinicB))).toEqual({ ok: false, error: "no_visit" });
    // Tomorrow it's no longer today's visit.
    expect(await add(rec, extraId, new Date(now.getTime() + 24 * 3_600_000))).toEqual({
      ok: false,
      error: "no_visit",
    });

    expect(await add(rec)).toEqual({ ok: true });
    const lines = await owner.execute<{ appointment_id: string; extra: boolean; unit_price_fils: string }>(
      sql`select appointment_id, extra, unit_price_fils from invoice_items where clinic_id = ${clinicA} and appointment_id = ${appt.id} order by created_at`,
    );
    expect(lines.map((l) => [l.extra, Number(l.unit_price_fils)])).toEqual([
      [false, 35_000],
      [true, 15_000],
    ]);
    // The visit is still billed once, however often ending it is retried.
    await as(clinicA, (tx) =>
      addVisitToInvoice(tx, rec, { appointmentId: appt.id, patientId: p3, serviceId }),
    );
    const c = await as(clinicA, (tx) => getCollection(tx, rec, p3, now));
    expect(c?.visitShareFils).toBe(50_000);
    expect(c?.previousOutstandingFils).toBe(0);
    expect(c?.visit?.id).toBe(appt.id);
    expect(c?.services.map((x) => x.id)).not.toContain(oldId);
  });

  it("the owner can take part and forgive the rest, or forgive it all with no payment", async () => {
    // patient2 still owes 35 000 from the earlier visit.
    expect(await as(clinicA, (tx) => patientBalance(tx, patient2))).toBe(35_000);
    // A receptionist can't forgive 15 000 of 35 000 (over 10%).
    expect(
      await collect(
        rec,
        input({ patientId: patient2, discountFils: 15_000, discountReason: "x", amountFils: 20_000 }),
      ),
    ).toEqual({ ok: false, error: "discount_over_limit" });
    const part = await collect(
      own,
      input({ patientId: patient2, discountFils: 15_000, discountReason: "ظرف خاص", amountFils: 20_000 }),
    );
    expect(part).toMatchObject({ ok: true, paidFils: 20_000, remainingFils: 0 });
    expect(await as(clinicA, (tx) => patientBalance(tx, patient2))).toBe(0);

    // A new visit forgiven in full: the bill closes and no payment is recorded.
    await visit(patient2);
    expect(await collect(rec, input({ patientId: patient2, amountFils: 0 }))).toEqual({
      ok: false,
      error: "invalid_amount",
    });
    const all = await collect(
      own,
      input({ patientId: patient2, discountFils: 35_000, discountReason: "مجانًا", amountFils: 0 }),
    );
    expect(all).toEqual({ ok: true, paidFils: 0, remainingFils: 0, receiptPaymentId: null });
    const [inv] = await owner
      .select()
      .from(invoices)
      .where(sql`patient_id = ${patient2}`)
      .orderBy(sql`number desc`)
      .limit(1);
    expect(inv).toMatchObject({ status: "paid", totalFils: 0, discountFils: 35_000, paidFils: 0 });
    expect(
      await owner
        .select()
        .from(payments)
        .where(sql`invoice_id = ${inv.id}`),
    ).toHaveLength(0);
    // A discount bigger than what's owed is refused.
    await visit(patient2);
    expect(
      await collect(
        own,
        input({ patientId: patient2, discountFils: 35_001, discountReason: "x", amountFils: 0 }),
      ),
    ).toEqual({ ok: false, error: "invalid_amount" });
    await collect(own, input({ patientId: patient2, amountFils: 35_000 }));
  });

  it("closes the cash box once, with the difference audited; no payments after closing", async () => {
    const day = "2030-02-03";
    await visit(patientId);
    await collect(rec, input({ amountFils: 10_000, method: "cash" }), day);
    await collect(rec, input({ amountFils: 5_000, method: "card" }), day);
    const before = await as(clinicA, (tx) => getCashBox(tx, rec, day));
    expect(before).toMatchObject({ closed: false, collectedFils: 15_000, expectedCashFils: 10_000 });
    expect(before.totals).toMatchObject({ cash: 10_000, card: 5_000, cliq: 0 });
    expect(await as(clinicA, (tx) => closeCashBox(tx, rec, day, 9_500))).toEqual({
      ok: true,
      differenceFils: -500,
    });
    expect(await as(clinicA, (tx) => closeCashBox(tx, rec, day, 9_500))).toEqual({
      ok: false,
      error: "already_closed",
    });
    expect(await collect(rec, input({ amountFils: 1_000 }), day)).toEqual({
      ok: false,
      error: "cash_box_closed",
    });
    const after = await as(clinicA, (tx) => getCashBox(tx, rec, day));
    expect(after).toMatchObject({ closed: true, countedCashFils: 9_500, differenceFils: -500 });
    const [log] = await owner
      .select()
      .from(auditLog)
      .where(sql`action = 'cashbox.close' and clinic_id = ${clinicA}`);
    expect(log.reason).toContain("difference -500");
    const boxes = await owner
      .select()
      .from(cashBoxes)
      .where(sql`date = ${day}`);
    expect(boxes).toHaveLength(1); // one per branch per day
  });

  it("expects less cash after an expense paid from the box, and ignores other or voided expenses", async () => {
    const day = "2030-02-04";
    await visit(boxPatient);
    await collect(rec, input({ patientId: boxPatient, amountFils: 20_000, method: "cash" }), day);
    const spend = async (over: object) => {
      const [row] = await owner
        .insert(expenses)
        .values({
          clinicId: clinicA,
          branchId,
          category: "materials",
          amountFils: 6_000,
          date: day,
          fromCash: true,
          createdBy: ids.own,
          ...over,
        })
        .returning({ id: expenses.id });
      return row.id;
    };
    await spend({});
    await spend({ fromCash: false });
    await spend({ voidedAt: new Date() });
    await spend({ date: "2030-02-05" });
    expect(await as(clinicA, (tx) => getCashBox(tx, rec, day))).toMatchObject({
      collectedFils: 20_000,
      cashSpentFils: 6_000,
      expectedCashFils: 14_000,
    });
    expect(await as(clinicA, (tx) => closeCashBox(tx, rec, day, 14_000))).toEqual({
      ok: true,
      differenceFils: 0,
    });
  });

  it("only the owner reopens a closed box, with a reason; payments work again and the old count is logged", async () => {
    const day = "2030-02-06";
    await visit(boxPatient);
    await collect(rec, input({ patientId: boxPatient, amountFils: 1_000, method: "cash" }), day);
    const reopen = (a: Actor, why = "دفعة متأخرة") => as(clinicA, (tx) => reopenCashBox(tx, a, day, why));
    expect(await reopen(own)).toEqual({ ok: false, error: "not_closed" });
    await as(clinicA, (tx) => closeCashBox(tx, rec, day, 900));
    await expect(reopen(rec)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(reopen(acc)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await reopen(own, " ")).toEqual({ ok: false, error: "reason_required" });
    expect(await reopen(own)).toEqual({ ok: true });
    expect((await collect(rec, input({ patientId: boxPatient, amountFils: 1_000 }), day)).ok).toBe(true);
    expect(await as(clinicA, (tx) => closeCashBox(tx, rec, day, 2_000))).toEqual({
      ok: true,
      differenceFils: 0,
    });
    const [log] = await owner
      .select()
      .from(auditLog)
      .where(sql`action = 'cashbox.reopen' and clinic_id = ${clinicA}`);
    expect(log.reason).toContain("was counted 900 of 1000");
  });

  it("lists the day's receipts: one row per receipt, none deleted, none from another day or clinic", async () => {
    const day = "2030-02-07";
    await visit(boxPatient);
    await collect(rec, input({ patientId: boxPatient, amountFils: 3_000, method: "cash" }), day);
    await collect(rec, input({ patientId: boxPatient, amountFils: 2_000, method: "cliq" }), day);
    const rows = await as(clinicA, (tx) => cashBoxReceipts(tx, rec, day));
    expect(rows.map((r) => [r.method, r.amountFils])).toEqual([
      ["cliq", 2_000],
      ["cash", 3_000],
    ]);
    await owner.update(payments).set({ deletedAt: new Date() }).where(eq(payments.id, rows[0].paymentId));
    expect(await as(clinicA, (tx) => cashBoxReceipts(tx, rec, day))).toHaveLength(1);
    expect(await as(clinicB, (tx) => cashBoxReceipts(tx, { ...rec, clinicId: clinicB }, day))).toEqual([]);
    await expect(
      as(clinicA, (tx) => cashBoxReceipts(tx, actor("doc", "doctor"), day)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("only cash-box roles may see or close it", async () => {
    await expect(as(clinicA, (tx) => getCashBox(tx, actor("doc", "doctor"), DAY))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      as(clinicA, (tx) => closeCashBox(tx, actor("doc", "doctor"), DAY, 0)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("isolates clinics and never hard-deletes financial rows", async () => {
    const b = actor("own", "owner", clinicB);
    expect(await as(clinicB, (tx) => tx.select().from(invoices))).toEqual([]);
    expect(await as(clinicB, (tx) => tx.select().from(payments))).toEqual([]);
    expect(await as(clinicB, (tx) => tx.select().from(cashBoxes))).toEqual([]);
    expect(await as(clinicB, (tx) => tx.select().from(invoiceItems))).toEqual([]);
    expect(await as(clinicB, (tx) => patientBalance(tx, patientId))).toBe(0);
    expect(await as(clinicB, (tx) => getCollection(tx, b, patientId))).toBeNull();
    for (const t of [invoices, invoiceItems, payments, cashBoxes]) {
      await expect(as(clinicA, (tx) => tx.delete(t))).rejects.toThrow();
    }
    await expect(
      as(clinicB, (tx) =>
        tx
          .insert(invoices)
          .values({ clinicId: clinicA, number: 99, patientId, subtotalFils: 0, totalFils: 0 }),
      ),
    ).rejects.toThrow();
  });

  it("voids an open invoice only as the owner, with a reason, and it leaves the balance", async () => {
    const p3 = uuidv7();
    await owner.insert(patients).values({
      id: p3,
      clinicId: clinicA,
      fileNo: 33,
      nameAr: "للإلغاء",
      phone: "+962791000303",
      phoneKey: "791000303",
    });
    await visit(p3);
    expect(await as(clinicA, (tx) => patientBalance(tx, p3))).toBe(35_000);
    const [open] = await as(clinicA, (tx) => listOpenInvoices(tx, own, p3));
    await expect(as(clinicA, (tx) => voidInvoice(tx, rec, open.id, "x"))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(as(clinicA, (tx) => listOpenInvoices(tx, rec, p3))).rejects.toBeInstanceOf(ForbiddenError);
    expect(await as(clinicA, (tx) => voidInvoice(tx, own, open.id, "  "))).toEqual({
      ok: false,
      error: "reason_required",
    });
    expect(await as(clinicA, (tx) => voidInvoice(tx, own, open.id, "خطأ في الإدخال"))).toEqual({ ok: true });
    expect(await as(clinicA, (tx) => patientBalance(tx, p3))).toBe(0);
    expect(await as(clinicA, (tx) => voidInvoice(tx, own, open.id, "again"))).toEqual({
      ok: false,
      error: "invalid_state",
    });
    const [log] = await owner
      .select()
      .from(auditLog)
      .where(sql`action = 'invoice.void' and entity_id = ${open.id}`);
    expect(log.reason).toContain("خطأ في الإدخال");
  });

  it("builds a receipt for a payment (collectors only) and audits the view", async () => {
    await visit(patientId);
    const paid = await collect(rec, input({ amountFils: 12_000 }));
    if (!paid.ok || !paid.receiptPaymentId) throw new Error("setup");
    const paymentId: string = paid.receiptPaymentId;
    const receipt = await as(clinicA, (tx) => getReceipt(tx, rec, paymentId));
    expect(receipt).toMatchObject({
      amountFils: 12_000,
      method: "cash",
    });
    expect(receipt!.invoiceNumbers.length).toBe(1);
    expect(receipt?.items.length).toBeGreaterThan(0);
    await expect(
      as(clinicA, (tx) => getReceipt(tx, actor("doc", "doctor"), paymentId)),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await as(clinicB, (tx) => getReceipt(tx, actor("own", "owner", clinicB), paymentId))).toBeNull();
    const views = await owner
      .select()
      .from(auditLog)
      .where(sql`action = 'payment.receipt.view' and entity_id = ${paid.receiptPaymentId}`);
    expect(views).toHaveLength(1);

    // One payment spread over two invoices gives one receipt for the whole amount.
    await owner.insert(invoices).values({
      clinicId: clinicA,
      patientId,
      number: 900,
      subtotalFils: 5_000,
      totalFils: 5_000,
      issuedAt: new Date(Date.UTC(2020, 0, 1)),
    });
    const owed = await as(clinicA, (tx) => patientBalance(tx, patientId));
    const both = await collect(rec, input({ amountFils: owed }));
    if (!both.ok || !both.receiptPaymentId) throw new Error("setup");
    const whole = both.receiptPaymentId;
    const r2 = await as(clinicA, (tx) => getReceipt(tx, rec, whole));
    expect(r2).toMatchObject({ amountFils: owed, remainingFils: 0 });
    expect(r2!.invoiceNumbers).toHaveLength(2);
    expect(r2!.invoiceNumbers).toContain(900);
  });

  it("shows a patient's account: totals add up, what is owed per line, every collection", async () => {
    await visit(patientId);
    await collect(rec, input({ amountFils: 10_000 }));
    const acc = await as(clinicA, (tx) => patientAccount(tx, rec, patientId));
    expect(acc.billedFils - acc.discountFils - acc.paidFils).toBe(acc.owedFils);
    expect(acc.owedFils).toBe(await as(clinicA, (tx) => patientBalance(tx, patientId)));
    // The open invoice's unpaid lines add up to what it still owes.
    for (const inv of acc.owing)
      expect(inv.items.reduce((s, l) => s + l.leftFils, 0)).toBe(inv.outstandingFils);
    expect(acc.collections[0]).toMatchObject({ amountFils: 10_000, method: "cash", forItems: ["حشوة"] });
    await expect(
      as(clinicA, (tx) => patientAccount(tx, actor("doc", "doctor"), patientId)),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(leftPerLine([35_000, 35_000], 40_000)).toEqual([0, 30_000]);
  });
  it("the doctor sets what the patient pays, past the percentage limit, on their own work only", async () => {
    const p = uuidv7();
    await owner.insert(patients).values({
      id: p,
      clinicId: clinicA,
      fileNo: 70,
      nameAr: "مريض السعر",
      phone: "+962791000170",
      phoneKey: "791000170",
    });
    const doc = actor("doc", "doctor");
    const set = (a: Actor, priceFils: number) =>
      as(a.clinicId, (tx) => setAgreedPrice(tx, a, { patientId: p, priceFils }));
    expect(await set(doc, 0)).toEqual({ ok: false, error: "no_invoice" });
    await visit(p);
    await visit(p); // two visits, 70 JD

    // The desk (no visits of its own) has nothing to reprice, and keeps its 10% in the payment window.
    expect(await set(rec, 10_000)).toEqual({ ok: false, error: "no_invoice" });
    expect(await as(clinicA, (tx) => priceableFils(tx, rec, p))).toBe(0);
    expect(await as(clinicA, (tx) => priceableFils(tx, doc, p))).toBe(70_000);
    await expect(set(actor("rec", "assistant"), 1)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(set(actor("doc", "doctor", clinicB), 1)).resolves.toMatchObject({ ok: false });

    expect(await set(doc, 70_000)).toEqual({ ok: false, error: "invalid_amount" });
    expect(await set(doc, -1)).toEqual({ ok: false, error: "invalid_amount" });
    expect(await set(doc, 40_000)).toEqual({ ok: true });
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(40_000);
    const view = await as(clinicA, (tx) => getPriceView(tx, doc, p));
    expect(view).toMatchObject({ eligibleFils: 40_000, otherFils: 0 });
    // No money moved.
    expect(
      await owner
        .select()
        .from(payments)
        .where(sql`patient_id = ${p}`),
    ).toEqual([]);
    expect(await set(doc, 0)).toEqual({ ok: true });
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(0);
  });
  it("a doctor who collects can waive past their limit on their own work while taking the payment", async () => {
    const p = uuidv7();
    await owner.insert(patients).values({
      id: p,
      clinicId: clinicA,
      fileNo: 71,
      nameAr: "مريض التحصيل",
      phone: "+962791000171",
      phoneKey: "791000171",
    });
    await visit(p); // the doctor's own, 35 JD
    const doc = actor("doc", "doctor");
    // The clinic gives the doctor role «collect payments» (recorded per member, as the staff context does).
    rememberGrants(doc.memberId, { ...DEFAULT_MATRIX.doctor, "payments.collect": { level: "full" } });
    try {
      const allowed = await as(clinicA, async (tx) => ({
        view: await getCollection(tx, doc, p),
        // 30 of 35 waived: far past the doctor's 20%.
        result: await collectPayment(
          tx,
          doc,
          input({ patientId: p, discountFils: 30_000, discountReason: "سعر متفق عليه", amountFils: 5_000 }),
          DAY,
        ),
      }));
      expect(allowed.view?.freeDiscountFils).toEqual({ visit: 35_000, all: 35_000 });
      expect(allowed.result).toMatchObject({ ok: true, paidFils: 5_000, remainingFils: 0 });
      // The owner sees it under Finance › Discounts with who and why; a doctor can't open that list.
      const month = new Date().toISOString().slice(0, 7);
      const list = await as(clinicA, (tx) => listDiscounts(tx, own, month));
      expect(list.rows.find((r) => r.patientId === p)).toMatchObject({
        fils: 30_000,
        by: "doc",
        note: "سعر متفق عليه",
      });
      await expect(as(clinicA, (tx) => listDiscounts(tx, doc, month))).rejects.toThrow();
    } finally {
      clearRememberedGrants();
    }
  });

  it("adds an old balance to the bill, only for whoever takes payments and only in their clinic", async () => {
    const id = uuidv7();
    await owner.insert(patients).values({
      id,
      clinicId: clinicA,
      fileNo: 90,
      nameAr: "مريض رصيد",
      phone: "+962791000990",
      phoneKey: "791000990",
    });
    const add = (a: Actor, fils: number) =>
      as(a.clinicId, (tx) => addOldBalance(tx, a, { patientId: id, fils, description: "رصيد سابق" }));
    expect(await add(rec, 50_000)).toEqual({ ok: true });
    expect(await as(clinicA, (tx) => patientBalance(tx, id))).toBe(50_000);
    expect(await add(rec, 0)).toEqual({ ok: false, error: "invalid_amount" });
    await expect(add(actor("doc", "doctor"), 1_000)).rejects.toThrow(ForbiddenError);
    expect(await add({ ...rec, clinicId: clinicB }, 1_000)).toEqual({ ok: false, error: "invalid" });
  });
});

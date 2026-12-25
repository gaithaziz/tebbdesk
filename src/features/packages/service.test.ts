import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flowAppointment, leaveWithoutVisit, undoFlow } from "@/features/appointments/service";
import {
  addVisitService,
  collectPayment,
  deleteReceipt,
  patientBalance,
  setAgreedPrice,
  patientsToPay,
  amountsToPay,
  getCollection,
} from "@/features/billing/service";
import { createDb, runAsTenant, type Db } from "@/server/db";
import {
  appointments,
  auditLog,
  branches,
  clinics,
  invoiceItems,
  invoices,
  members,
  packageUses,
  packages,
  patients,
  services,
  users,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { consumePackageSession, listPackages, sellPlan, sessionShare, type Actor } from "./service";

/** One-line plan = the old single package. */
const sellPackage = (
  tx: Parameters<typeof sellPlan>[0],
  a: Actor,
  i: { patientId: string; serviceId: string; sessions: number; priceFils: number; validDays: number | null },
  now?: Date,
) =>
  sellPlan(
    tx,
    a,
    {
      patientId: i.patientId,
      title: null,
      billMode: "upfront",
      validDays: i.validDays,
      lines: [{ serviceId: i.serviceId, sessions: i.sessions, priceFils: i.priceFils }],
    },
    now,
  );

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

describe.skipIf(!appUrl || !ownerUrl)("session packages (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const ids = { own: uuidv7(), rec: uuidv7(), doc: uuidv7() };
  const userIds = Object.fromEntries(Object.keys(ids).map((k) => [k, uuidv7()])) as Record<
    keyof typeof ids,
    string
  >;
  const patient = uuidv7();
  const service = uuidv7();
  const other = uuidv7();
  const actor = (k: keyof typeof ids, role: RoleKey): Actor => ({
    clinicId: clinicA,
    userId: userIds[k],
    memberId: ids[k],
    role,
  });
  const own = actor("own", "owner");
  const rec = actor("rec", "receptionist");
  const doc = actor("doc", "doctor");
  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);
  let branchId = "";

  let slot = 0;
  const appt = async (status = "in_session", serviceId = service) => {
    const id = uuidv7();
    const start = new Date(Date.UTC(2030, 0, 6, 6) + slot++ * 3_600_000);
    await owner.insert(appointments).values({
      id,
      clinicId: clinicA,
      branchId,
      patientId: patient,
      practitionerId: ids.own,
      serviceId,
      status: status as "in_session",
      startsAt: start,
      endsAt: new Date(start.getTime() + 1_800_000),
    });
    return id;
  };

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      { id: clinicA, slug: `pa-${clinicA.slice(-8)}`, nameAr: "أ" },
      { id: clinicB, slug: `pb-${clinicB.slice(-8)}`, nameAr: "ب" },
    ]);
    [{ id: branchId }] = await owner
      .insert(branches)
      .values({ clinicId: clinicA, name: "ف" })
      .returning({ id: branches.id });
    await owner
      .insert(users)
      .values(Object.entries(userIds).map(([k, id]) => ({ id, name: `م ${k}`, email: `${id}@test.test` })));
    const roles: Record<keyof typeof ids, RoleKey> = { own: "owner", rec: "receptionist", doc: "doctor" };
    await owner.insert(members).values(
      (Object.keys(ids) as (keyof typeof ids)[]).map((k) => ({
        id: ids[k],
        clinicId: clinicA,
        userId: userIds[k],
        role: roles[k],
        isPractitioner: k !== "rec",
        status: "active" as const,
      })),
    );
    await owner.insert(patients).values({
      id: patient,
      clinicId: clinicA,
      fileNo: 1,
      nameAr: "مريض",
      phone: "+962793000001",
      phoneKey: "793000001",
    });
    await owner.insert(services).values([
      { id: service, clinicId: clinicA, nameAr: "جلسة", durationMin: 30, priceFils: 20_000 },
      { id: other, clinicId: clinicA, nameAr: "أخرى", durationMin: 30, priceFils: 10_000 },
    ]);
  });

  afterAll(async () => {
    if (!owner) return;
    const c = sql`clinic_id in (${clinicA}, ${clinicB})`;
    await owner.delete(auditLog).where(c);
    await owner.execute(sql`delete from package_uses where ${c}`);
    await owner.execute(sql`delete from packages where ${c}`);
    await owner.execute(sql`delete from payments where ${c}`);
    await owner.execute(sql`delete from cash_boxes where ${c}`);
    await owner.execute(sql`delete from invoice_items where ${c}`);
    await owner.execute(sql`delete from invoices where ${c}`);
    await owner.execute(sql`delete from appointments where ${c}`);
    await owner.execute(sql`delete from services where ${c}`);
    await owner.execute(sql`delete from patients where ${c}`);
    await owner.execute(sql`delete from members where ${c}`);
    await owner.execute(sql`delete from branches where ${c}`);
    await owner.execute(sql`delete from clinics where id in (${clinicA}, ${clinicB})`);
    await owner.delete(users).where(
      sql`id in (${sql.join(
        Object.values(userIds).map((u) => sql`${u}`),
        sql`, `,
      )})`,
    );
    await Promise.all([owner.$client.end(), app.$client.end()]);
  });

  it("only people who collect payments can sell, with sane numbers", async () => {
    const base = { patientId: patient, serviceId: service, sessions: 2, priceFils: 30_000, validDays: null };
    await expect(as(clinicA, (tx) => sellPackage(tx, doc, base))).rejects.toBeInstanceOf(ForbiddenError);
    expect(await as(clinicA, (tx) => sellPackage(tx, rec, { ...base, sessions: 0 }))).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await as(clinicA, (tx) => sellPackage(tx, rec, { ...base, serviceId: uuidv7() }))).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("selling puts the price on the patient's invoice; the visit that follows uses a session instead of billing", async () => {
    const sold = await as(clinicA, (tx) =>
      sellPackage(
        tx,
        rec,
        { patientId: patient, serviceId: service, sessions: 2, priceFils: 30_000, validDays: 30 },
        new Date("2030-01-01T09:00:00Z"),
      ),
    );
    expect(sold.ok).toBe(true);
    const items = await owner.select().from(invoiceItems).where(eq(invoiceItems.clinicId, clinicA));
    expect(items).toHaveLength(1);
    expect(items[0].unitPriceFils).toBe(30_000);
    const a1 = await appt();
    await as(clinicA, (tx) => flowAppointment(tx, own, a1, "end_session", new Date("2030-01-06T07:00:00Z")));
    // still only the package line: the visit was covered by the package
    expect(await owner.select().from(invoiceItems).where(eq(invoiceItems.clinicId, clinicA))).toHaveLength(1);
    const [pkg] = await owner.select().from(packages).where(eq(packages.clinicId, clinicA));
    expect(pkg.sessionsUsed).toBe(1);
    expect(pkg.expiresOn).toBe("2030-01-31");
  });

  it("uses each appointment once, stops at zero, then bills normally", async () => {
    const [{ id: a1 }] = await owner
      .select({ id: packageUses.appointmentId })
      .from(packageUses)
      .limit(1)
      .then((r) => r.map((x) => ({ id: x.id })));
    expect(
      await as(clinicA, (tx) =>
        consumePackageSession(tx, own, { appointmentId: a1, patientId: patient, serviceId: service }),
      ),
    ).toBe(true);
    const [pkg1] = await owner.select().from(packages).where(eq(packages.clinicId, clinicA));
    expect(pkg1.sessionsUsed).toBe(1);
    const a2 = await appt();
    await as(clinicA, (tx) => flowAppointment(tx, own, a2, "end_session", new Date("2030-01-07T07:00:00Z")));
    expect((await owner.select().from(packages).where(eq(packages.clinicId, clinicA)))[0].sessionsUsed).toBe(
      2,
    );
    const a3 = await appt();
    await as(clinicA, (tx) => flowAppointment(tx, own, a3, "end_session", new Date("2030-01-08T07:00:00Z")));
    const lines = await owner.select().from(invoiceItems).where(eq(invoiceItems.clinicId, clinicA));
    expect(lines).toHaveLength(2); // package + the third, billed visit
    expect(lines.some((l) => l.appointmentId === a3)).toBe(true);
  });

  it("an expired or other-service package isn't used", async () => {
    const stale = await as(clinicA, (tx) =>
      sellPackage(
        tx,
        rec,
        { patientId: patient, serviceId: service, sessions: 5, priceFils: 1000, validDays: 1 },
        new Date("2020-01-01T09:00:00Z"),
      ),
    );
    expect(stale.ok).toBe(true);
    const a4 = await appt();
    expect(
      await as(clinicA, (tx) =>
        consumePackageSession(
          tx,
          own,
          { appointmentId: a4, patientId: patient, serviceId: service },
          new Date("2030-02-01T09:00:00Z"),
        ),
      ),
    ).toBe(false);
    expect(
      await as(clinicA, (tx) =>
        consumePackageSession(tx, own, { appointmentId: a4, patientId: patient, serviceId: other }),
      ),
    ).toBe(false);
    const view = await as(clinicA, (tx) => listPackages(tx, patient, new Date("2030-02-01T09:00:00Z")));
    expect(view.find((p) => p.sessionsTotal === 5)?.expired).toBe(true);
  });

  it("is isolated per clinic and can't be hard-deleted or have uses rewritten by the app", async () => {
    expect(await as(clinicB, (tx) => tx.select().from(packages))).toEqual([]);
    await expect(as(clinicA, (tx) => tx.delete(packages))).rejects.toThrow();
    await expect(as(clinicA, (tx) => tx.update(packageUses).set({ packageId: uuidv7() }))).rejects.toThrow();
    // the database never lets a package go over its total
    await expect(
      owner.update(packages).set({ sessionsUsed: 99 }).where(eq(packages.clinicId, clinicA)),
    ).rejects.toThrow();
    expect((await owner.select().from(invoices).where(eq(invoices.clinicId, clinicA))).length).toBe(1);
  });

  it("splits a line's price over its sessions, the last one taking the remainder", () => {
    expect([0, 1, 2].map((u) => sessionShare(100_000, 3, u))).toEqual([33_333, 33_333, 33_334]);
    expect(sessionShare(5000, 1, 0)).toBe(5000);
    expect(sessionShare(0, 4, 0)).toBe(0);
  });

  it("a mixed plan with several services bills now, as one invoice with a line per service", async () => {
    const before = (await owner.select().from(invoiceItems).where(eq(invoiceItems.clinicId, clinicA))).length;
    const sold = await as(clinicA, (tx) =>
      sellPlan(tx, rec, {
        patientId: patient,
        title: "Back course",
        billMode: "upfront",
        validDays: null,
        lines: [
          { serviceId: service, sessions: 4, priceFils: 80_000 },
          { serviceId: other, sessions: 2, priceFils: 50_000 },
        ],
      }),
    );
    expect(sold.ok).toBe(true);
    if (!sold.ok) return;
    expect(sold.ids).toHaveLength(2);
    const after = await owner.select().from(invoiceItems).where(eq(invoiceItems.clinicId, clinicA));
    expect(after.length - before).toBe(2);
    const pk = await owner.select().from(packages).where(eq(packages.planId, sold.planId));
    expect(pk.map((p) => p.planTitle)).toEqual(["Back course", "Back course"]);
    const view = await as(clinicA, (tx) => listPackages(tx, patient));
    expect(view.filter((v) => v.planId === sold.planId)).toHaveLength(2);
  });

  it("a per-visit plan puts nothing on the invoice at sale; each visit bills its line's share", async () => {
    const before = (await owner.select().from(invoiceItems).where(eq(invoiceItems.clinicId, clinicA))).length;
    const sold = await as(clinicA, (tx) =>
      sellPlan(tx, rec, {
        patientId: patient,
        title: null,
        billMode: "per_visit",
        validDays: null,
        lines: [{ serviceId: other, sessions: 3, priceFils: 100_000 }],
      }),
    );
    expect(sold.ok && sold.invoiceId).toBe(null);
    expect((await owner.select().from(invoiceItems).where(eq(invoiceItems.clinicId, clinicA))).length).toBe(
      before,
    );
    // the earlier mixed plan also has an `other` line with sessions left and expires first: use it up first
    const billed: number[] = [];
    for (let i = 0; i < 5; i++) {
      const id = await appt("in_session", other);
      await as(clinicA, (tx) =>
        flowAppointment(tx, own, id, "end_session", new Date("2030-02-0" + (i + 1) + "T07:00:00Z")),
      );
      const [line] = await owner.select().from(invoiceItems).where(eq(invoiceItems.appointmentId, id));
      billed.push(line ? line.unitPriceFils : -1);
    }
    // 2 sessions of the upfront line (already paid for: no new line), then 3 per-visit shares
    expect(billed.slice(0, 2)).toEqual([-1, -1]);
    expect(billed.slice(2)).toEqual([33_333, 33_333, 33_334]);
  });

  // ── Undo (docs/DOMAIN.md › Undo). Each test uses its own patient so bills don't mix.
  const newPatient = async (n: number) => {
    const id = uuidv7();
    await owner.insert(patients).values({
      id,
      clinicId: clinicA,
      fileNo: 100 + n,
      nameAr: "مريض",
      phone: `+9627930001${String(n).padStart(2, "0")}`,
      phoneKey: `7930001${String(n).padStart(2, "0")}`,
    });
    return id;
  };
  const visitOf = async (patientId: string, status = "in_session") => {
    const id = await appt(status, other);
    await owner.update(appointments).set({ patientId }).where(eq(appointments.id, id));
    return id;
  };
  const statusOf = async (id: string) =>
    (await owner.select().from(appointments).where(eq(appointments.id, id)))[0].status;
  const end = (id: string) => as(clinicA, (tx) => flowAppointment(tx, rec, id, "end_session"));
  const undo = (id: string, from: "arrived" | "in_session" | "completed" | "no_show", a = rec) =>
    as(clinicA, (tx) => undoFlow(tx, a, id, from));
  const startOfToday = new Date(Date.now() - 60_000);

  it("un-ending a session takes the visit off the bill, and ending it again bills it once", async () => {
    const p = await newPatient(1);
    const id = await visitOf(p);
    await end(id);
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(10_000);
    expect(await undo(id, "completed")).toEqual({ ok: true });
    expect(await statusOf(id)).toBe("in_session");
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(0);
    // Nothing left on that invoice, so it is void rather than an empty open bill.
    const [inv] = await owner.select().from(invoices).where(eq(invoices.patientId, p));
    expect(inv).toMatchObject({ status: "void", totalFils: 0 });
    await end(id);
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(10_000);
  });

  it("un-ending leaves an earlier debt on the same bill untouched", async () => {
    const p = await newPatient(2);
    await end(await visitOf(p));
    const second = await visitOf(p);
    await end(second);
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(20_000);
    expect(await undo(second, "completed")).toEqual({ ok: true });
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(10_000);
  });

  it("un-ending gives the session back to its package", async () => {
    const p = await newPatient(3);
    const sold = await as(clinicA, (tx) =>
      sellPackage(tx, rec, {
        patientId: p,
        serviceId: other,
        sessions: 2,
        priceFils: 18_000,
        validDays: null,
      }),
    );
    if (!sold.ok) throw new Error("setup");
    const used = async () => (await as(clinicA, (tx) => listPackages(tx, p)))[0].sessionsUsed;
    const id = await visitOf(p);
    await end(id);
    expect(await used()).toBe(1);
    expect(await undo(id, "completed")).toEqual({ ok: true });
    expect(await used()).toBe(0);
    await end(id);
    expect(await used()).toBe(1);
  });

  it("refuses to un-end once the bill was paid or added to; deleting the receipt allows it again", async () => {
    const p = await newPatient(4);
    const id = await visitOf(p);
    await end(id);
    await as(clinicA, (tx) => addVisitService(tx, rec, { patientId: p, serviceIds: [service] }));
    expect(await undo(id, "completed")).toEqual({ ok: false, error: "undo_billed" });

    const p2 = await newPatient(5);
    const paidVisit = await visitOf(p2);
    await end(paidVisit);
    const paid = await as(clinicA, (tx) =>
      collectPayment(
        tx,
        rec,
        { patientId: p2, includePrevious: true, discountFils: 0, method: "cash", amountFils: 4_000 },
        "2030-05-01",
      ),
    );
    if (!paid.ok) throw new Error("setup");
    expect(await undo(paidVisit, "completed")).toEqual({ ok: false, error: "undo_billed" });
    expect(await statusOf(paidVisit)).toBe("completed");
    await as(clinicA, (tx) => deleteReceipt(tx, own, paid.receiptPaymentId!, "reopen", "خطأ"));
    expect(await undo(paidVisit, "completed")).toEqual({ ok: true });
  });

  it("walks back step by step, keeps a confirmation, and ignores a click on an old status", async () => {
    const p = await newPatient(6);
    const id = await visitOf(p, "confirmed");
    await owner.update(appointments).set({ confirmedAt: new Date() }).where(eq(appointments.id, id));
    await as(clinicA, (tx) => flowAppointment(tx, rec, id, "arrive"));
    await as(clinicA, (tx) => flowAppointment(tx, rec, id, "call_in"));
    expect(await undo(id, "arrived")).toEqual({ ok: false, error: "invalid_state" });
    expect(await undo(id, "in_session")).toEqual({ ok: true });
    expect(await undo(id, "arrived")).toEqual({ ok: true });
    expect(await statusOf(id)).toBe("confirmed");
    const [row] = await owner.select().from(appointments).where(eq(appointments.id, id));
    expect([row.arrivedAt, row.startedAt]).toEqual([null, null]);
    expect(await undo(id, "arrived")).toEqual({ ok: false, error: "invalid_state" });
  });

  it("only the same day, and only for who may run that doctor's flow", async () => {
    const p = await newPatient(7);
    const id = await visitOf(p, "arrived");
    await owner
      .update(appointments)
      .set({ arrivedAt: new Date(Date.now() - 2 * 86_400_000) })
      .where(eq(appointments.id, id));
    expect(await undo(id, "arrived")).toEqual({ ok: false, error: "undo_too_late" });
    await expect(undo(id, "arrived", doc)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a no-show can come back, unless the slot was given away", async () => {
    const p = await newPatient(8);
    const today = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    const slotOf = { startsAt: today, endsAt: new Date(today.getTime() + 600_000) };
    const id = await visitOf(p, "no_show");
    await owner.update(appointments).set(slotOf).where(eq(appointments.id, id));
    const taken = await visitOf(p, "booked");
    await owner.update(appointments).set(slotOf).where(eq(appointments.id, taken));
    expect(await undo(id, "no_show")).toEqual({ ok: false, error: "overlap" });
    await owner.update(appointments).set({ status: "cancelled" }).where(eq(appointments.id, taken));
    expect(await undo(id, "no_show")).toEqual({ ok: true });
    expect(await statusOf(id)).toBe("booked");
  });

  it("a patient who arrived can leave without being seen, and is not billed", async () => {
    const p = await newPatient(9);
    const id = await visitOf(p, "arrived");
    await expect(
      as(clinicA, (tx) => leaveWithoutVisit(tx, { ...rec, role: "assistant" }, id)),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await as(clinicA, (tx) => leaveWithoutVisit(tx, rec, id))).toEqual({ ok: true });
    expect(await statusOf(id)).toBe("cancelled");
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(0);
    const started = await visitOf(p, "in_session");
    expect(await as(clinicA, (tx) => leaveWithoutVisit(tx, rec, started))).toEqual({
      ok: false,
      error: "invalid_state",
    });
  });

  it("«to pay» means something from today is unpaid, not any old debt; paying checks the visit out", async () => {
    const p = await newPatient(10);
    const toPay = async () => (await as(clinicA, (tx) => patientsToPay(tx, [p], startOfToday))).has(p);
    await end(await visitOf(p));
    // Make that bill an old debt.
    await owner
      .update(invoiceItems)
      .set({ createdAt: new Date(Date.now() - 5 * 86_400_000) })
      .where(sql`invoice_id in (select id from invoices where patient_id = ${p})`);
    expect(await toPay()).toBe(false);
    const id = await visitOf(p);
    await end(id);
    expect(await toPay()).toBe(true);
    // Today's list shows what the payment window opens with: this visit's share, not the older debt with it.
    const shown = await as(clinicA, (tx) => amountsToPay(tx, [p], startOfToday));
    const window = await as(clinicA, (tx) => getCollection(tx, rec, p));
    expect(shown.get(p)).toBe(window!.visitShareFils);
    expect(shown.get(p)).toBeGreaterThan(0);
    const checkedOut = async () =>
      (await owner.select().from(appointments).where(eq(appointments.id, id)))[0].checkedOutAt;
    expect(await checkedOut()).toBeNull();
    const paid = await as(clinicA, (tx) =>
      collectPayment(
        tx,
        rec,
        { patientId: p, includePrevious: false, discountFils: 0, method: "cash", amountFils: 10_000 },
        "2030-05-02",
      ),
    );
    if (!paid.ok) throw new Error("setup");
    expect(await checkedOut()).toBeInstanceOf(Date); // still owes 10 JD from before, but is done at the desk
    await as(clinicA, (tx) => deleteReceipt(tx, own, paid.receiptPaymentId!, "reopen", "خطأ"));
    expect(await checkedOut()).toBeNull();
  });

  it("an empty plan, too many lines, or a bad mode is refused", async () => {
    const b = { patientId: patient, title: null, billMode: "upfront" as const, validDays: null };
    expect(await as(clinicA, (tx) => sellPlan(tx, rec, { ...b, lines: [] }))).toEqual({
      ok: false,
      error: "invalid",
    });
    const many = Array.from({ length: 13 }, () => ({ serviceId: service, sessions: 1, priceFils: 1 }));
    expect(await as(clinicA, (tx) => sellPlan(tx, rec, { ...b, lines: many }))).toEqual({
      ok: false,
      error: "invalid",
    });
    await expect(
      as(clinicA, (tx) =>
        sellPlan(tx, doc, { ...b, lines: [{ serviceId: service, sessions: 1, priceFils: 1 }] }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("a visit with two services bills both (or uses a package session for one), and undoes as a whole", async () => {
    const p = await newPatient(20);
    await as(clinicA, (tx) =>
      sellPackage(tx, rec, {
        patientId: p,
        serviceId: other,
        sessions: 2,
        priceFils: 18_000,
        validDays: null,
      }),
    );
    const id = await visitOf(p); // booked for `other`
    await owner
      .update(appointments)
      .set({ extraServiceIds: [service] })
      .where(eq(appointments.id, id));
    const balance = () => as(clinicA, (tx) => patientBalance(tx, p));
    const sold = await balance();
    await end(id);
    // `other` came out of the package; `service` is billed at its own price.
    const [{ priceFils }] = await owner.select().from(services).where(eq(services.id, service));
    expect(await balance()).toBe(sold + priceFils);
    const used = async () => (await as(clinicA, (tx) => listPackages(tx, p)))[0].sessionsUsed;
    expect(await used()).toBe(1);
    expect(await undo(id, "completed")).toEqual({ ok: true });
    expect(await balance()).toBe(sold);
    expect(await used()).toBe(0);
  });

  it("a doctor's price on a finished visit blocks un-ending it", async () => {
    const p = await newPatient(21);
    const id = await visitOf(p);
    await end(id);
    // These visits are the owner's own.
    expect(await as(clinicA, (tx) => setAgreedPrice(tx, own, { patientId: p, priceFils: 5_000 }))).toEqual({
      ok: true,
    });
    expect(await undo(id, "completed")).toEqual({ ok: false, error: "undo_billed" });
    expect(await as(clinicA, (tx) => patientBalance(tx, p))).toBe(5_000);
  });
});

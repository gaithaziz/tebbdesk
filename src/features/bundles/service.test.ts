import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppointment, flowAppointment } from "@/features/appointments/service";
import { patientBalance } from "@/features/billing/service";
import { sharesFor } from "@/features/finance/shares";
import { createDb, runAsTenant, type Db } from "@/server/db";
import {
  appointments,
  auditLog,
  branches,
  bundles,
  clinics,
  members,
  packages,
  patients,
  payments,
  services,
  users,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { billBundle, endPlan, endQuote, pendingBundles, saveBundle, splitPrice, type Actor } from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

describe.skipIf(!appUrl || !ownerUrl)("bundles (real Postgres)", () => {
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
  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);
  let branchId = "";

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      { id: clinicA, slug: `bu-${clinicA.slice(-8)}`, nameAr: "أ" },
      { id: clinicB, slug: `bv-${clinicB.slice(-8)}`, nameAr: "ب" },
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
      phone: "+962793100001",
      phoneKey: "793100001",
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
    await owner.execute(sql`delete from bundles where ${c}`);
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

  const setUp = () =>
    as(clinicA, (tx) =>
      saveBundle(tx, own, {
        nameAr: "باقة ١٠",
        nameEn: null,
        priceFils: 180_000,
        lines: [{ serviceId: service, sessions: 10 }],
        validDays: null,
        isBookableOnline: true,
      }),
    );
  const balance = () => as(clinicA, (tx) => patientBalance(tx, patient));

  it("splits one price over the lines to the last fils", () => {
    expect(splitPrice(100_000, [1, 1, 1])).toEqual([33_333, 33_333, 33_334]);
    expect(splitPrice(180_000, [160_000, 20_000])).toEqual([160_000, 20_000]);
    expect(splitPrice(5_000, [0, 0])).toEqual([2_500, 2_500]);
  });

  it("lets only the owner set bundles up, and keeps them inside the clinic", async () => {
    await expect(
      as(clinicA, (tx) =>
        saveBundle(tx, rec, {
          nameAr: "تسلل",
          nameEn: null,
          priceFils: 1,
          lines: [{ serviceId: service, sessions: 1 }],
          validDays: null,
          isBookableOnline: false,
        }),
      ),
    ).rejects.toThrow(ForbiddenError);
    const made = await setUp();
    expect(made.ok).toBe(true);
    expect(await as(clinicB, (tx) => tx.select().from(bundles))).toEqual([]);
    await expect(as(clinicA, (tx) => tx.delete(bundles))).rejects.toThrow();
  });

  it("charges nothing at booking, then once: collected ahead or at the first visit's end", async () => {
    const [bundle] = await owner.select().from(bundles).where(eq(bundles.clinicId, clinicA));
    const book = (hour: number) =>
      as(clinicA, (tx) =>
        createAppointment(tx, own, {
          patientId: patient,
          serviceId: service,
          bundleId: bundle.id,
          practitionerId: ids.own,
          startsAt: new Date(Date.UTC(2031, 2, 10, hour)),
        }),
      );
    const first = await book(6);
    if (!first.ok) throw new Error(first.error);
    expect(await balance()).toBe(0);
    expect((await as(clinicA, (tx) => pendingBundles(tx, patient))).map((b) => b.bundleId)).toEqual([
      bundle.id,
    ]);
    expect(
      await as(clinicA, (tx) => billBundle(tx, rec, { patientId: patient, bundleId: bundle.id })),
    ).toEqual({
      ok: true,
    });
    expect(await balance()).toBe(180_000);

    await owner.update(appointments).set({ status: "in_session" }).where(eq(appointments.id, first.id));
    await as(clinicA, (tx) => flowAppointment(tx, own, first.id, "end_session"));
    expect(await balance()).toBe(180_000);
    const rows = await owner.select().from(packages).where(eq(packages.clinicId, clinicA));
    expect(rows.map((p) => [p.sessionsUsed, p.sessionsTotal])).toEqual([[1, 10]]);

    // Booked again while sessions are left: an ordinary visit that uses one.
    const second = await book(8);
    if (!second.ok) throw new Error(second.error);
    const [row] = await owner.select().from(appointments).where(eq(appointments.id, second.id));
    expect(row.bundleId).toBeNull();
  });

  it("counts an up-front session for the doctor who did it", async () => {
    // One session of ten done: a tenth of the 180 JD is that doctor's work, nothing collected on it yet.
    const [row] = (await as(clinicA, (tx) => sharesFor(tx, own, "2031-03"))).filter(
      (r) => r.memberId === ids.own,
    );
    expect(row).toMatchObject({ visitsFils: 18_000, collectedFils: 0 });
  });

  it("ends a bundle: hands money back through the cash box and drops the rest of the debt", async () => {
    const [pkg] = await owner.select().from(packages).where(eq(packages.clinicId, clinicA));
    // Paid 100 of the 180.
    const invoiceId = pkg.invoiceId!;
    await owner.execute(
      sql`insert into cash_boxes (id, clinic_id, branch_id, date) values (${uuidv7()}, ${clinicA}, ${branchId}, '2030-01-01')`,
    );
    await owner.execute(sql`insert into payments (id, clinic_id, invoice_id, patient_id, amount_fils, method, received_by, cash_box_id)
      select ${uuidv7()}, ${clinicA}, ${invoiceId}, ${patient}, 100000, 'cash', ${ids.rec}, id from cash_boxes where clinic_id = ${clinicA} limit 1`);
    await owner.execute(
      sql`update invoices set paid_fils = 100000, status = 'partially_paid' where id = ${invoiceId}`,
    );

    await expect(as(clinicA, (tx) => endQuote(tx, rec, pkg.id))).rejects.toThrow(ForbiddenError);
    expect(await as(clinicA, (tx) => endQuote(tx, own, pkg.id))).toMatchObject({
      used: 1,
      total: 10,
      maxRefundFils: 100_000,
      owedFils: 80_000,
    });
    const end = (refundFils: number, waiveFils: number) =>
      as(clinicA, (tx) =>
        endPlan(tx, own, { packageId: pkg.id, refundFils, waiveFils, method: "cash", label: "إنهاء" }),
      );
    expect(await end(100_001, 0)).toEqual({ ok: false, error: "invalid_amount" });
    expect(await end(60_000, 80_000)).toEqual({ ok: true });
    expect(await balance()).toBe(0);
    const paid = await owner.select().from(payments).where(eq(payments.clinicId, clinicA));
    expect(paid.map((p) => p.amountFils).sort((a, b) => a - b)).toEqual([-60_000, 100_000]);
    expect(await end(0, 0)).toEqual({ ok: false, error: "not_found" });
  });
});

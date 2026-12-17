import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import {
  appointments,
  branches,
  clinics,
  invoiceItems,
  invoices,
  members,
  patients,
  practitionerShares,
  services,
  users,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { ForbiddenError } from "@/server/permissions/errors";
import { moneyByBranch, ownShare, setShare, sharesFor } from "./shares";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

describe.skipIf(!appUrl || !ownerUrl)("doctor shares and money by branch (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicId = uuidv7();
  const [b1, b2] = [uuidv7(), uuidv7()];
  const [docUser, ownerUser] = [uuidv7(), uuidv7()];
  const [doc, own] = [uuidv7(), uuidv7()];
  const [exam, xray] = [uuidv7(), uuidv7()];
  const patient = uuidv7();
  const asOwner = { clinicId, userId: ownerUser, memberId: own, role: "owner" as const };
  const asDoc = { clinicId, userId: docUser, memberId: doc, role: "doctor" as const };
  const inClinic = <T>(fn: Parameters<typeof runAsTenant<T>>[2]) => runAsTenant(app, clinicId, fn);
  const month = "2026-11";

  /** One visit in `branch` with one invoice line; the invoice subtotal, paid and status as given. */
  let day = 0;
  async function visit(o: { branch: string; service: string; line: number; paid: number; void?: boolean }) {
    const apptId = uuidv7();
    day += 1;
    const start = new Date(Date.UTC(2026, 10, 2 + day, 7, 0));
    await owner.insert(appointments).values({
      id: apptId,
      clinicId,
      branchId: o.branch,
      patientId: patient,
      practitionerId: doc,
      serviceId: o.service,
      startsAt: start,
      endsAt: new Date(start.getTime() + 1_800_000),
      status: "completed",
    });
    const invId = uuidv7();
    await owner.insert(invoices).values({
      id: invId,
      clinicId,
      patientId: patient,
      number: Math.floor(Math.random() * 1e9),
      status: o.void ? "void" : o.paid >= o.line ? "paid" : "partially_paid",
      subtotalFils: o.line,
      discountFils: 0,
      totalFils: o.line,
      paidFils: o.paid,
    });
    await owner.insert(invoiceItems).values({
      clinicId,
      invoiceId: invId,
      serviceId: o.service,
      appointmentId: apptId,
      description: "زيارة",
      qty: 1,
      unitPriceFils: o.line,
    });
  }

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 1 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values({ id: clinicId, slug: `sh-${clinicId.slice(-8)}`, nameAr: "عيادة" });
    await owner.insert(branches).values([
      { id: b1, clinicId, name: "الأول" },
      { id: b2, clinicId, name: "الثاني" },
    ]);
    await owner.insert(users).values([
      { id: docUser, name: "د. سامي", email: `${docUser}@t.test` },
      { id: ownerUser, name: "مالك", email: `${ownerUser}@t.test` },
    ]);
    await owner.insert(members).values([
      { id: doc, clinicId, userId: docUser, role: "doctor", isPractitioner: true, status: "active" },
      { id: own, clinicId, userId: ownerUser, role: "owner", status: "active" },
    ]);
    await owner.insert(services).values([
      { id: exam, clinicId, nameAr: "كشف", durationMin: 30, priceFils: 20_000 },
      { id: xray, clinicId, nameAr: "أشعة", durationMin: 15, priceFils: 10_000 },
    ]);
    await owner.insert(patients).values({
      id: patient,
      clinicId,
      fileNo: 1,
      nameAr: "مريض",
      phone: "+962791000001",
      phoneKey: "791000001",
    });
    await visit({ branch: b1, service: exam, line: 20_000, paid: 20_000 }); // fully paid
    await visit({ branch: b2, service: exam, line: 20_000, paid: 10_000 }); // half paid
    await visit({ branch: b1, service: xray, line: 10_000, paid: 10_000 }); // per-service rate
    await visit({ branch: b1, service: exam, line: 50_000, paid: 50_000, void: true }); // void: nothing
  });

  afterAll(async () => {
    for (const t of [
      "practitioner_shares",
      "invoice_items",
      "invoices",
      "appointments",
      "patients",
      "services",
      "audit_log",
    ])
      await owner.execute(sql`delete from ${sql.identifier(t)} where clinic_id = ${clinicId}`);
    await owner.execute(sql`delete from members where clinic_id = ${clinicId}`);
    await owner.execute(sql`delete from branches where clinic_id = ${clinicId}`);
    await owner.delete(clinics).where(eq(clinics.id, clinicId));
    await owner.execute(sql`delete from users where id in (${docUser}, ${ownerUser})`);
    await Promise.all([owner.$client.end(), app.$client.end()]);
  });

  it("collected = line × paid ÷ subtotal, void invoices count for nothing; no rate means no share", async () => {
    const [row] = await inClinic((tx) => sharesFor(tx, asOwner, month));
    expect(row.collectedFils).toBe(20_000 + 10_000 + 10_000);
    expect(row.shareFils).toBe(0);
    expect(await inClinic((tx) => ownShare(tx, asDoc, month))).toBeNull();
  });

  it("applies the rate in force that month, with per-service rates; past months keep theirs", async () => {
    expect(
      await inClinic((tx) =>
        setShare(tx, asOwner, { memberId: doc, serviceId: null, sharePct: 40, fromMonth: "2026-11" }),
      ),
    ).toEqual({ ok: true });
    expect(
      await inClinic((tx) =>
        setShare(tx, asOwner, { memberId: doc, serviceId: xray, sharePct: 12.5, fromMonth: "2026-11" }),
      ),
    ).toEqual({ ok: true });
    // A later rate doesn't change November.
    await inClinic((tx) =>
      setShare(tx, asOwner, { memberId: doc, serviceId: null, sharePct: 90, fromMonth: "2026-12" }),
    );
    const [row] = await inClinic((tx) => sharesFor(tx, asOwner, month));
    const period = { start: "2026-11-01", end: "2026-12-15" };
    const [cross] = await inClinic((tx) => sharesFor(tx, asOwner, "2026-12", period));
    expect(cross.shareFils).toBe(13250);
    expect((await inClinic((tx) => ownShare(tx, asDoc, "2026-12", period)))?.shareFils).toBe(13250);
    expect(row.baseBp).toBe(4000);
    expect(row.shareFils).toBe(8_000 + 4_000 + 1_250);
    expect(await inClinic((tx) => ownShare(tx, asDoc, month))).toEqual({
      collectedFils: 40_000,
      shareFils: 13_250,
      baseBp: 4000,
    });
  });

  it("only full finance access sees everyone's shares or sets rates; rates are never edited from the app", async () => {
    await expect(inClinic((tx) => sharesFor(tx, asDoc, month))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      inClinic((tx) =>
        setShare(tx, asDoc, { memberId: doc, serviceId: null, sharePct: 99, fromMonth: month }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await inClinic((tx) =>
        setShare(tx, asOwner, { memberId: doc, serviceId: null, sharePct: 101, fromMonth: month }),
      ),
    ).toEqual({
      ok: false,
      error: "invalid",
    });
    await expect(inClinic((tx) => tx.update(practitionerShares).set({ shareBp: 1 }))).rejects.toThrow();
    await expect(inClinic((tx) => tx.delete(practitionerShares))).rejects.toThrow();
  });

  it("money by branch is Pro and only with several branches", async () => {
    expect(await inClinic((tx) => moneyByBranch(tx, asOwner, month))).toBeNull();
    await owner.update(clinics).set({ plan: "pro" }).where(eq(clinics.id, clinicId));
    const rows = await inClinic((tx) => moneyByBranch(tx, asOwner, month));
    expect(rows?.find((r) => r.branchId === b1)).toMatchObject({ collectedFils: 30_000, visits: 3 });
    expect(rows?.find((r) => r.branchId === b2)).toMatchObject({
      collectedFils: 10_000,
      visitsFils: 20_000,
      visits: 1,
    });
  });
});

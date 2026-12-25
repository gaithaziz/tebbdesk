import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import {
  appointments,
  auditLog,
  branches,
  clinics,
  invoices,
  members,
  patients,
  services,
  users,
} from "@/server/db/schema";
import { purgeClinics } from "@/server/db/test-cleanup";
import { uuidv7 } from "@/server/db/uuid";
import type { RoleKey } from "@/server/permissions/matrix";
import { createPatientSchema } from "./schemas";
import {
  createPatient,
  ForbiddenError,
  listPatients,
  listPractitioners,
  openPatient,
  patientListExtras,
  softDeletePatient,
  updatePatient,
  type Actor,
} from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

describe.skipIf(!appUrl || !ownerUrl)("patients service (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const actor = (clinicId: string, role: RoleKey): Actor => ({
    clinicId,
    userId: "user-1",
    memberId: uuidv7(),
    role,
  });
  const input = (over: Record<string, unknown> = {}) =>
    createPatientSchema.parse({
      nameAr: "مريض تجريبي",
      phone: "0791234567",
      allergies: ["بنسلين"],
      dataConsent: true,
      ...over,
    });

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      { id: clinicA, slug: `pa-${clinicA.slice(-8)}`, nameAr: "عيادة أ" },
      { id: clinicB, slug: `pb-${clinicB.slice(-8)}`, nameAr: "عيادة ب" },
    ]);
  });

  afterAll(async () => {
    if (!owner) return;
    await purgeClinics(owner, [clinicA, clinicB]);
    await owner.delete(users).where(sql`email like ${`%@treat-${clinicA.slice(-8)}.test`}`);
    await owner.$client.end();
    await app.$client.end();
  });

  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);

  it("creates patients with sequential per-clinic file numbers", async () => {
    const a = actor(clinicA, "receptionist");
    const first = await as(clinicA, (tx) => createPatient(tx, a, input()));
    const second = await as(clinicA, (tx) => createPatient(tx, a, input({ phone: "0795551111" })));
    const inB = await as(clinicB, (tx) => createPatient(tx, actor(clinicB, "doctor"), input()));
    expect(first.ok && second.ok && inB.ok).toBe(true);
    const rows = await as(clinicA, (tx) => tx.select({ n: patients.fileNo }).from(patients));
    expect(rows.map((r) => r.n).sort()).toEqual([1, 2]);
    const rowsB = await as(clinicB, (tx) => tx.select({ n: patients.fileNo }).from(patients));
    expect(rowsB.map((r) => r.n)).toEqual([1]);
  });

  it("catches a duplicate phone, also typed with Arabic-Indic digits and +962", async () => {
    const a = actor(clinicA, "receptionist");
    const res = await as(clinicA, (tx) => createPatient(tx, a, input({ phone: "٠٧٩١٢٣٤٥٦٧" })));
    expect(res.ok).toBe(false);
    expect(res).toMatchObject({
      error: "duplicate",
      existing: { alerts: expect.any(Object), whatsappOptIn: expect.any(Boolean) },
    });
    if (!res.ok)
      expect(Object.keys(res.existing).sort()).toEqual(["alerts", "fileNo", "id", "nameAr", "whatsappOptIn"]);
    const res2 = await as(clinicA, (tx) => createPatient(tx, a, input({ phone: "+962 79 123 4567" })));
    expect(res2.ok).toBe(false);
  });

  it("assigns unique file numbers under concurrent creates", async () => {
    const a = actor(clinicB, "receptionist");
    const results = await Promise.all(
      [1, 2, 3, 4].map((i) => as(clinicB, (tx) => createPatient(tx, a, input({ phone: `079700000${i}` })))),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const rows = await as(clinicB, (tx) => tx.select({ n: patients.fileNo }).from(patients));
    expect(new Set(rows.map((r) => r.n)).size).toBe(rows.length);
  });

  it("searches by name and by phone (last 9 digits), newest first", async () => {
    const a = actor(clinicA, "doctor");
    await as(clinicA, (tx) => createPatient(tx, a, input({ nameAr: "ليلى الحسن", phone: "0786000111" })));
    const byName = await as(clinicA, (tx) => listPatients(tx, a, { q: "ليلى" }));
    expect(byName.rows.map((r) => r.nameAr)).toEqual(["ليلى الحسن"]);
    const byPhone = await as(clinicA, (tx) => listPatients(tx, a, { q: "٠٧٨٦٠٠٠١١١" }));
    expect(byPhone.rows).toHaveLength(1);
    const all = await as(clinicA, (tx) => listPatients(tx, a, {}));
    expect(all.rows[0].nameAr).toBe("ليلى الحسن");
  });

  it("paginates 30 per page", async () => {
    const a = actor(clinicA, "receptionist");
    for (let i = 0; i < 31; i++) {
      await as(clinicA, (tx) =>
        createPatient(tx, a, input({ nameAr: `صفحة ${i}`, phone: `07880${String(i).padStart(5, "0")}` })),
      );
    }
    const p1 = await as(clinicA, (tx) => listPatients(tx, a, { page: 1 }));
    const p2 = await as(clinicA, (tx) => listPatients(tx, a, { page: 2 }));
    expect(p1.rows).toHaveLength(30);
    expect(p1.hasNext).toBe(true);
    expect(p2.rows.length).toBeGreaterThan(0);
  });

  it("updates details and refuses a phone that belongs to someone else", async () => {
    const a = actor(clinicA, "doctor");
    const list = await as(clinicA, (tx) => listPatients(tx, a, { q: "ليلى" }));
    const id = list.rows[0].id;
    const { dataConsent: _dc, ...rest } = input({
      nameAr: "ليلى الحسن",
      phone: "0786000111",
      allergies: ["لاتكس"],
      insurance: "نات هيلث",
      emergencyName: "سارة",
      emergencyPhone: "0795555123",
      emergencyRelation: "الأخت",
    });
    void _dc;
    expect((await as(clinicA, (tx) => updatePatient(tx, a, id, rest))).ok).toBe(true);
    const [saved] = await as(clinicA, (tx) => tx.select().from(patients).where(eq(patients.id, id)));
    expect(saved).toMatchObject({
      insurance: "نات هيلث",
      emergencyContact: { name: "سارة", phone: "+962795555123", relation: "الأخت" },
    });
    const clash = await as(clinicA, (tx) => updatePatient(tx, a, id, { ...rest, phone: "+962791234567" }));
    expect(clash.ok).toBe(false);
  });

  it("refuses roles without patients.manage (accountant) on every operation", async () => {
    const acc = actor(clinicA, "accountant");
    await expect(as(clinicA, (tx) => listPatients(tx, acc, {}))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      as(clinicA, (tx) => createPatient(tx, acc, input({ phone: "0790009999" }))),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(as(clinicA, (tx) => openPatient(tx, acc, uuidv7()))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("lets only the owner soft-delete, and the patient disappears from lists", async () => {
    const rec = actor(clinicA, "receptionist");
    const created = await as(clinicA, (tx) =>
      createPatient(tx, rec, input({ nameAr: "للحذف", phone: "0790001234" })),
    );
    if (!created.ok) throw new Error("setup failed");
    await expect(as(clinicA, (tx) => softDeletePatient(tx, rec, created.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const done = await as(clinicA, (tx) => softDeletePatient(tx, actor(clinicA, "owner"), created.id));
    expect(done).toBe(true);
    const found = await as(clinicA, (tx) => listPatients(tx, rec, { q: "للحذف" }));
    expect(found.rows).toEqual([]);
    // The row is still there (never hard-deleted).
    const raw = await owner
      .select()
      .from(patients)
      .where(sql`id = ${created.id}`);
    expect(raw[0].deletedAt).not.toBeNull();
  });

  it("isolates clinics: B can't list or open A's patients", async () => {
    const aActor = actor(clinicA, "receptionist");
    const bActor = actor(clinicB, "receptionist");
    const [aPatient] = (await as(clinicA, (tx) => listPatients(tx, aActor, {}))).rows;
    const seenByB = await as(clinicB, (tx) => listPatients(tx, bActor, { q: aPatient.nameAr }));
    expect(seenByB.rows.find((r) => r.id === aPatient.id)).toBeUndefined();
    expect(await as(clinicB, (tx) => openPatient(tx, bActor, aPatient.id))).toBeNull();
  });

  it("writes audit rows for create, view, update and delete", async () => {
    const rows = await owner
      .select()
      .from(auditLog)
      .where(sql`clinic_id = ${clinicA}`);
    const actions = new Set(rows.map((r) => r.action));
    for (const action of ["patient.create", "patient.update", "patient.delete"])
      expect(actions.has(action)).toBe(true);
    const a = actor(clinicA, "doctor");
    const [p] = (await as(clinicA, (tx) => listPatients(tx, a, {}))).rows;
    await as(clinicA, (tx) => openPatient(tx, a, p.id));
    const views = await owner
      .select()
      .from(auditLog)
      .where(sql`clinic_id = ${clinicA} and action = 'patient.view' and entity_id = ${p.id}`);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ actorRole: "doctor", patientId: p.id });
  });

  it("audits a patient view once per person per 10 minutes, then again after", async () => {
    const a = actor(clinicA, "doctor");
    const [p] = (await as(clinicA, (tx) => listPatients(tx, a, {}))).rows;
    const t0 = new Date(); // audit rows are stamped by the database clock
    const count = async () =>
      (
        await owner
          .select()
          .from(auditLog)
          .where(sql`action = 'patient.view' and entity_id = ${p.id} and actor_user_id = 'dedupe-user'`)
      ).length;
    const who = { ...a, userId: "dedupe-user" };
    await as(clinicA, (tx) => openPatient(tx, who, p.id, t0));
    await as(clinicA, (tx) => openPatient(tx, who, p.id, new Date(t0.getTime() + 60_000)));
    expect(await count()).toBe(1);
    await as(clinicA, (tx) => openPatient(tx, who, p.id, new Date(t0.getTime() + 11 * 60_000)));
    expect(await count()).toBe(2);
  });

  it("finds a patient from a partial local number typed with the leading 0, or in Arabic digits", async () => {
    const a = actor(clinicA, "receptionist");
    await as(clinicA, (tx) => createPatient(tx, a, input({ nameAr: "بحث جزئي", phone: "0773456789" })));
    for (const q of ["07734", "٠٧٧٣٤٥", "+962 77 34", "773456789"]) {
      const found = await as(clinicA, (tx) => listPatients(tx, a, { q }));
      expect(found.rows.map((r) => r.nameAr)).toContain("بحث جزئي");
    }
  });

  it("finds a patient by the whole file number, before phones that contain it", async () => {
    const a = actor(clinicA, "receptionist");
    const target = await as(clinicA, (tx) =>
      createPatient(tx, a, input({ nameAr: "صاحب الملف", phone: "0776600001" })),
    );
    if (!target.ok) throw new Error("not created");
    const [{ fileNo }] = await owner
      .update(patients)
      .set({ fileNo: 4321 })
      .where(eq(patients.id, target.id))
      .returning({ fileNo: patients.fileNo });
    // Newer, and its phone contains the same digits.
    await as(clinicA, (tx) =>
      createPatient(tx, a, input({ nameAr: "هاتف يحوي الرقم", phone: "0774321999" })),
    );
    for (const q of [String(fileNo), "٤٣٢١"]) {
      const found = await as(clinicA, (tx) => listPatients(tx, a, { q }));
      expect(found.rows.map((r) => r.nameAr)).toEqual(["صاحب الملف", "هاتف يحوي الرقم"]);
    }
    // Part of a file number is not a match, and another clinic never sees the file.
    const names = async (clinic: string, q: string) =>
      (await as(clinic, (tx) => listPatients(tx, actor(clinic, "receptionist"), { q }))).rows.map(
        (r) => r.nameAr,
      );
    expect(await names(clinicA, "43")).not.toContain("صاحب الملف");
    expect(await names(clinicB, "4321")).toEqual([]);
  });

  it("keeps a treating doctor, filters by it, and refuses one who isn't a doctor of this clinic", async () => {
    const tag = `treat-${clinicA.slice(-8)}`;
    const [u1, u2, u3] = await owner
      .insert(users)
      .values(
        ["د. أ", "د. ب", "استقبال"].map((name, i) => ({ id: uuidv7(), name, email: `${i}@${tag}.test` })),
      )
      .returning({ id: users.id });
    const [docA, docB, rec] = await owner
      .insert(members)
      .values([
        { clinicId: clinicA, userId: u1.id, role: "doctor", status: "active", isPractitioner: true },
        { clinicId: clinicA, userId: u2.id, role: "doctor", status: "active", isPractitioner: true },
        { clinicId: clinicA, userId: u3.id, role: "receptionist", status: "active" },
      ] as const)
      .returning({ id: members.id });
    const a = actor(clinicA, "receptionist");
    expect((await as(clinicA, (tx) => listPractitioners(tx))).map((p) => p.memberId).sort()).toEqual(
      [docA.id, docB.id].sort(),
    );

    const mine = await as(clinicA, (tx) =>
      createPatient(tx, a, input({ phone: "0790000101", nameAr: "مريض أ", treatingMemberId: docA.id })),
    );
    const booked = await as(clinicA, (tx) =>
      createPatient(tx, a, input({ phone: "0790000102", nameAr: "محجوز" })),
    );
    if (!mine.ok || !booked.ok) throw new Error("setup");
    // No treating doctor yet, but booked with doctor A: counts as A's until someone sets the field.
    const [branch] = await owner.insert(branches).values({ clinicId: clinicA, name: "الرئيسي" }).returning();
    const [service] = await owner
      .insert(services)
      .values({ clinicId: clinicA, nameAr: "كشف", durationMin: 20, priceFils: 10_000 })
      .returning();
    await owner.insert(appointments).values({
      clinicId: clinicA,
      branchId: branch.id,
      patientId: booked.id,
      practitionerId: docA.id,
      serviceId: service.id,
      startsAt: new Date("2030-01-01T08:00:00Z"),
      endsAt: new Date("2030-01-01T08:20:00Z"),
    });
    const ids = async (doctor: string) =>
      (await as(clinicA, (tx) => listPatients(tx, a, { doctor }))).rows.map((r) => r.nameAr).sort();
    expect(await ids(docA.id)).toEqual(["مريض أ", "محجوز"].sort());
    expect(await ids(docB.id)).toEqual([]);

    // Reassigning moves the patient; a booked patient given another doctor leaves A's list.
    const edit = (id: string, over: Record<string, unknown>) =>
      as(clinicA, (tx) => {
        const rest: Omit<ReturnType<typeof input>, "dataConsent"> & { dataConsent?: true } = input(over);
        delete rest.dataConsent;
        return updatePatient(tx, a, id, rest);
      });
    expect(await edit(mine.id, { phone: "0790000101", nameAr: "مريض أ", treatingMemberId: docB.id })).toEqual(
      { ok: true },
    );
    expect(
      await edit(booked.id, { phone: "0790000102", nameAr: "محجوز", treatingMemberId: docB.id }),
    ).toEqual({ ok: true });
    expect(await ids(docA.id)).toEqual([]);
    expect(await ids(docB.id)).toEqual(["مريض أ", "محجوز"].sort());
    // Leaving the field out keeps it.
    expect(await edit(mine.id, { phone: "0790000101", nameAr: "مريض أ" })).toEqual({ ok: true });
    expect(await ids(docB.id)).toContain("مريض أ");

    // A receptionist or another clinic's member can't be a treating doctor.
    await expect(
      as(clinicA, (tx) => createPatient(tx, a, input({ phone: "0790000103", treatingMemberId: rec.id }))),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      as(clinicB, (tx) =>
        createPatient(
          tx,
          actor(clinicB, "receptionist"),
          input({ phone: "0790000104", treatingMemberId: docA.id }),
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // The list's extra columns: own appointments only for a doctor, money only for who handles it.
    await owner.insert(appointments).values({
      clinicId: clinicA,
      branchId: branch.id,
      patientId: booked.id,
      practitionerId: docB.id,
      serviceId: service.id,
      status: "completed",
      startsAt: new Date("2029-01-01T08:00:00Z"),
      endsAt: new Date("2029-01-01T08:20:00Z"),
    });
    await owner.insert(invoices).values({
      clinicId: clinicA,
      number: 1,
      patientId: booked.id,
      status: "partially_paid",
      subtotalFils: 10_000,
      totalFils: 10_000,
      paidFils: 4_000,
      issuedAt: new Date("2029-01-01T08:20:00Z"),
    });
    const extras = async (who: Actor, clinicId = clinicA) =>
      (
        await as(clinicId, (tx) =>
          patientListExtras(tx, who, [booked.id, mine.id], new Date("2029-06-01T00:00:00Z")),
        )
      ).get(booked.id);
    const last = new Date("2029-01-01T08:00:00Z");
    const next = new Date("2030-01-01T08:00:00Z");
    expect(await extras(a)).toEqual({ last, next, balanceFils: 6_000 });
    const doctorA = { ...actor(clinicA, "doctor"), memberId: docA.id };
    expect(await extras(doctorA)).toEqual({ last: null, next, balanceFils: null });
    expect(await extras(actor(clinicB, "receptionist"), clinicB)).toEqual({
      last: null,
      next: null,
      balanceFils: 0,
    });
  });
});

import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findActiveMember } from "@/server/members";
import { createDb, runAsTenant, type Db } from "./index";
import { purgeClinics } from "./test-cleanup";
import {
  appointments,
  auditLog,
  calendarBlocks,
  rooms,
  whatsappConnections,
  whatsappTemplates,
  clinicRoles,
  practitionerShares,
  dentalConditions,
  fileFolders,
  branches,
  cashBoxes,
  clinicalNotes,
  clinics,
  dataExports,
  expenses,
  files,
  recurringExpenses,
  debts,
  debtPayments,
  invoiceItems,
  invoices,
  members,
  messages,
  orders,
  patients,
  payments,
  services,
  bundles,
  subscriptionPayments,
  supportGrants,
  users,
  visits,
} from "./schema";
import { uuidv7 } from "./uuid";

/**
 * Tenant isolation, proven against a real Postgres (CLAUDE.md › Non-negotiables).
 * Needs TEST_DATABASE_URL (app_user) and TEST_DATABASE_URL_MIGRATOR (owner) — see .env.example.
 * Every new tenant table must get a case here.
 */
const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

describe.skipIf(!appUrl || !ownerUrl)("row-level security", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const patientA = uuidv7();
  const patientB = uuidv7();
  const staffUser = uuidv7(); // active member of clinic A only
  const invitedUser = uuidv7(); // invited (not yet active) in clinic A

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });

    await owner.insert(clinics).values([
      { id: clinicA, slug: `a-${clinicA.slice(-8)}`, nameAr: "عيادة أ" },
      { id: clinicB, slug: `b-${clinicB.slice(-8)}`, nameAr: "عيادة ب" },
    ]);
    await owner.insert(patients).values([
      {
        id: patientA,
        clinicId: clinicA,
        fileNo: 1,
        nameAr: "مريض أ",
        phone: "+962791000001",
        phoneKey: "791000001",
      },
      {
        id: patientB,
        clinicId: clinicB,
        fileNo: 1,
        nameAr: "مريض ب",
        phone: "+962791000002",
        phoneKey: "791000002",
      },
    ]);
    await owner.insert(users).values([
      { id: staffUser, name: "موظف أ", email: `${staffUser}@test.test` },
      { id: invitedUser, name: "مدعو أ", email: `${invitedUser}@test.test` },
    ]);
    await owner.insert(members).values([
      { clinicId: clinicA, userId: staffUser, role: "receptionist", status: "active" },
      { clinicId: clinicA, userId: invitedUser, role: "doctor", status: "invited" },
    ]);
  });

  afterAll(async () => {
    if (!owner) return;
    await purgeClinics(owner, [clinicA, clinicB]);
    await owner.delete(users).where(sql`id in (${staffUser}, ${invitedUser})`);
    await owner.$client.end();
    await app.$client.end();
  });

  it("isolates services per clinic and refuses cross-clinic writes", async () => {
    const [svc] = await owner
      .insert(services)
      .values({ clinicId: clinicA, nameAr: "فحص", durationMin: 20, priceFils: 15000 })
      .returning();
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(services))).toEqual([]);
    expect((await runAsTenant(app, clinicA, (tx) => tx.select().from(services))).map((r) => r.id)).toEqual([
      svc.id,
    ]);
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx.insert(services).values({ clinicId: clinicA, nameAr: "تسلل", durationMin: 10, priceFils: 1 }),
      ),
    ).rejects.toThrow();
    await owner.delete(services).where(sql`clinic_id in (${clinicA}, ${clinicB})`);
  });

  it("isolates bundles per clinic and never deletes them", async () => {
    await owner.insert(bundles).values({ clinicId: clinicA, nameAr: "باقة", priceFils: 1, lines: [] });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(bundles))).toEqual([]);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(bundles))).toHaveLength(1);
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx.insert(bundles).values({ clinicId: clinicA, nameAr: "تسلل", priceFils: 1, lines: [] }),
      ),
    ).rejects.toThrow();
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(bundles))).rejects.toThrow();
    await owner.delete(bundles).where(sql`clinic_id = ${clinicA}`);
  });

  it("isolates appointments per clinic and refuses cross-clinic access", async () => {
    const [branch] = await owner.insert(branches).values({ clinicId: clinicA, name: "ف" }).returning();
    const [svc] = await owner
      .insert(services)
      .values({ clinicId: clinicA, nameAr: "فحص", durationMin: 20, priceFils: 15000 })
      .returning();
    const [doc] = await owner
      .select()
      .from(members)
      .where(sql`clinic_id = ${clinicA}`)
      .limit(1);
    const [appt] = await owner
      .insert(appointments)
      .values({
        clinicId: clinicA,
        branchId: branch.id,
        patientId: patientA,
        practitionerId: doc.id,
        serviceId: svc.id,
        startsAt: new Date("2030-01-06T06:00:00Z"),
        endsAt: new Date("2030-01-06T06:30:00Z"),
      })
      .returning();
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(appointments))).toEqual([]);
    expect(
      (await runAsTenant(app, clinicA, (tx) => tx.select().from(appointments))).map((r) => r.id),
    ).toEqual([appt.id]);
    const moved = await runAsTenant(app, clinicB, (tx) =>
      tx.update(appointments).set({ status: "cancelled" }).where(eq(appointments.id, appt.id)).returning(),
    );
    expect(moved).toEqual([]);
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(appointments))).rejects.toThrow();
    await owner.execute(sql`delete from appointments where clinic_id = ${clinicA}`);
    await owner.delete(services).where(sql`clinic_id = ${clinicA}`);
    await owner.delete(branches).where(sql`clinic_id = ${clinicA}`);
  });

  it("isolates invoices, items, payments and cash boxes per clinic; no hard deletes", async () => {
    const [branch] = await owner.insert(branches).values({ clinicId: clinicA, name: "ف" }).returning();
    const [member] = await owner
      .select()
      .from(members)
      .where(sql`clinic_id = ${clinicA}`)
      .limit(1);
    const [inv] = await owner
      .insert(invoices)
      .values({ clinicId: clinicA, number: 1, patientId: patientA, subtotalFils: 1000, totalFils: 1000 })
      .returning();
    await owner
      .insert(invoiceItems)
      .values({ clinicId: clinicA, invoiceId: inv.id, description: "x", unitPriceFils: 1000 });
    const [box] = await owner
      .insert(cashBoxes)
      .values({ clinicId: clinicA, branchId: branch.id, date: "2030-01-06" })
      .returning();
    await owner.insert(payments).values({
      clinicId: clinicA,
      invoiceId: inv.id,
      patientId: patientA,
      amountFils: 500,
      method: "cash",
      receivedBy: member.id,
      cashBoxId: box.id,
    });
    for (const table of [invoices, invoiceItems, cashBoxes, payments]) {
      expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(table))).toEqual([]);
      expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(table))).toHaveLength(1);
      await expect(runAsTenant(app, clinicA, (tx) => tx.delete(table))).rejects.toThrow();
    }
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx
          .insert(invoices)
          .values({ clinicId: clinicA, number: 2, patientId: patientA, subtotalFils: 0, totalFils: 0 }),
      ),
    ).rejects.toThrow();
    await owner.execute(sql`delete from payments where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from invoice_items where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from invoices where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from cash_boxes where clinic_id = ${clinicA}`);
    await owner.delete(branches).where(sql`clinic_id = ${clinicA}`);
  });

  it("isolates visits, notes, orders and files per clinic; no hard deletes", async () => {
    const [member] = await owner
      .select()
      .from(members)
      .where(sql`clinic_id = ${clinicA}`)
      .limit(1);
    const [visit] = await owner
      .insert(visits)
      .values({ clinicId: clinicA, patientId: patientA, practitionerId: member.id, date: "2030-01-06" })
      .returning();
    await owner
      .insert(clinicalNotes)
      .values({ clinicId: clinicA, visitId: visit.id, patientId: patientA, authorId: member.id, body: "x" });
    const [file] = await owner
      .insert(files)
      .values({
        clinicId: clinicA,
        patientId: patientA,
        kind: "pdf",
        storageKey: `k-${clinicA}`,
        mime: "application/pdf",
        sizeBytes: 1,
      })
      .returning();
    await owner
      .insert(orders)
      .values({ clinicId: clinicA, patientId: patientA, type: "lab", name: "x", resultFileId: file.id });
    for (const table of [visits, clinicalNotes, files, orders]) {
      expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(table))).toEqual([]);
      expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(table))).toHaveLength(1);
      await expect(runAsTenant(app, clinicA, (tx) => tx.delete(table))).rejects.toThrow();
    }
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx
          .insert(visits)
          .values({ clinicId: clinicA, patientId: patientA, practitionerId: member.id, date: "2030-01-07" }),
      ),
    ).rejects.toThrow();
    await owner.execute(sql`delete from orders where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from files where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from clinical_notes where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from visits where clinic_id = ${clinicA}`);
  });

  it("isolates reminder messages per clinic", async () => {
    await owner
      .insert(messages)
      .values({ clinicId: clinicA, patientId: patientA, templateKey: "appointment_reminder_24h" });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(messages))).toEqual([]);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(messages))).toHaveLength(1);
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx.insert(messages).values({ clinicId: clinicA, patientId: patientA, templateKey: "x" }),
      ),
    ).rejects.toThrow();
    const none = await runAsTenant(app, clinicB, (tx) =>
      tx.update(messages).set({ status: "failed" }).returning(),
    );
    expect(none).toEqual([]);
    await owner.execute(sql`delete from messages where clinic_id = ${clinicA}`);
  });

  it("isolates subscription payments and support grants per clinic", async () => {
    await owner.insert(subscriptionPayments).values({
      clinicId: clinicA,
      amountFils: 20_000,
      method: "cash",
      months: 1,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      recordedBy: staffUser,
    });
    await owner.insert(supportGrants).values({
      clinicId: clinicA,
      userId: staffUser,
      reason: "t",
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(subscriptionPayments))).toEqual([]);
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(supportGrants))).toEqual([]);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(subscriptionPayments))).toHaveLength(1);
    await owner.execute(sql`delete from subscription_payments where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from support_grants where clinic_id = ${clinicA}`);
  });

  it("shows a clinic only its own patients", async () => {
    const rows = await runAsTenant(app, clinicA, (tx) => tx.select().from(patients));
    expect(rows.map((r) => r.id)).toEqual([patientA]);
  });

  it("finds a staff member only in the clinic they belong to", async () => {
    const inA = await runAsTenant(app, clinicA, (tx) => findActiveMember(tx, staffUser));
    expect(inA?.role).toBe("receptionist");
    const inB = await runAsTenant(app, clinicB, (tx) => findActiveMember(tx, staffUser));
    expect(inB).toBeNull();
  });

  it("doesn't let invited (not yet active) members in", async () => {
    const member = await runAsTenant(app, clinicA, (tx) => findActiveMember(tx, invitedUser));
    expect(member).toBeNull();
  });

  it("refuses to add a member to another clinic", async () => {
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx.insert(members).values({ clinicId: clinicA, userId: staffUser, role: "owner", status: "active" }),
      ),
    ).rejects.toThrow();
  });

  it("returns nothing when no clinic is set", async () => {
    const rows = await app.select().from(patients);
    expect(rows).toEqual([]);
  });

  it("refuses to write a row into another clinic", async () => {
    await expect(
      runAsTenant(app, clinicA, (tx) =>
        tx.insert(patients).values({
          clinicId: clinicB,
          fileNo: 2,
          nameAr: "تسلل",
          phone: "+962791000003",
          phoneKey: "791000003",
        }),
      ),
    ).rejects.toThrow();
  });

  it("cannot update another clinic's patient (zero rows touched)", async () => {
    const updated = await runAsTenant(app, clinicA, (tx) =>
      tx.update(patients).set({ nameAr: "تغيير" }).where(eq(patients.id, patientB)).returning(),
    );
    expect(updated).toEqual([]);
  });

  it("cannot hard-delete patients (soft delete only)", async () => {
    await expect(
      runAsTenant(app, clinicA, (tx) => tx.delete(patients).where(eq(patients.id, patientA))),
    ).rejects.toThrow();
  });

  it("keeps the audit log append-only and per clinic", async () => {
    await runAsTenant(app, clinicA, (tx) =>
      tx
        .insert(auditLog)
        .values({ clinicId: clinicA, action: "patient.view", entity: "patient", entityId: patientA }),
    );
    const seenByB = await runAsTenant(app, clinicB, (tx) => tx.select().from(auditLog));
    expect(seenByB).toEqual([]);
    await expect(
      runAsTenant(app, clinicA, (tx) => tx.update(auditLog).set({ action: "edited" })),
    ).rejects.toThrow();
  });

  it("lets any clinic be looked up by slug but edited only by itself", async () => {
    const all = await app
      .select({ id: clinics.id })
      .from(clinics)
      .where(sql`id in (${clinicA}, ${clinicB})`);
    expect(all).toHaveLength(2);
    const changed = await runAsTenant(app, clinicA, (tx) =>
      tx.update(clinics).set({ nameAr: "تغيير" }).where(eq(clinics.id, clinicB)).returning(),
    );
    expect(changed).toEqual([]);
  });
  it("keeps expenses inside their clinic", async () => {
    const [branch] = await owner.insert(branches).values({ clinicId: clinicA, name: "ف" }).returning();
    await owner.insert(expenses).values({
      clinicId: clinicA,
      branchId: branch.id,
      category: "rent",
      amountFils: 1000,
      date: "2030-01-06",
      createdBy: uuidv7(),
    });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(expenses))).toEqual([]);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(expenses))).toHaveLength(1);
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(expenses))).rejects.toThrow();
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx.insert(expenses).values({
          clinicId: clinicA,
          branchId: branch.id,
          category: "rent",
          amountFils: 1,
          date: "2030-01-06",
          createdBy: uuidv7(),
        }),
      ),
    ).rejects.toThrow();
    await owner.execute(sql`delete from expenses where clinic_id = ${clinicA}`);
  });
  it("keeps other debts and their payments inside their clinic; never deleted or re-priced", async () => {
    const [debt] = await owner
      .insert(debts)
      .values({
        clinicId: clinicA,
        direction: "receivable",
        party: "تأمين",
        amountFils: 5000,
        createdBy: uuidv7(),
      })
      .returning();
    const [pay] = await owner
      .insert(debtPayments)
      .values({
        clinicId: clinicA,
        debtId: debt.id,
        amountFils: 1000,
        date: "2030-01-06",
        createdBy: uuidv7(),
      })
      .returning();
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(debts))).toEqual([]);
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(debtPayments))).toEqual([]);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(debts))).toHaveLength(1);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(debtPayments))).toHaveLength(1);
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(debts))).rejects.toThrow();
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(debtPayments))).rejects.toThrow();
    await expect(
      runAsTenant(app, clinicA, (tx) => tx.update(debts).set({ amountFils: 1 }).where(eq(debts.id, debt.id))),
    ).rejects.toThrow();
    await expect(
      runAsTenant(app, clinicA, (tx) =>
        tx.update(debtPayments).set({ amountFils: 1 }).where(eq(debtPayments.id, pay.id)),
      ),
    ).rejects.toThrow();
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx.insert(debts).values({
          clinicId: clinicA,
          direction: "receivable",
          party: "x",
          amountFils: 1,
          createdBy: uuidv7(),
        }),
      ),
    ).rejects.toThrow();
    await owner.execute(sql`delete from debt_payments where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from debts where clinic_id = ${clinicA}`);
  });
  it("keeps recurring bills inside their clinic and never deletes them", async () => {
    await owner.insert(recurringExpenses).values({
      clinicId: clinicA,
      category: "rent",
      amountFils: 1000,
      dayOfMonth: 1,
      note: "x",
      createdBy: uuidv7(),
    });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(recurringExpenses))).toEqual([]);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(recurringExpenses))).toHaveLength(1);
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(recurringExpenses))).rejects.toThrow();
    await owner.execute(sql`delete from recurring_expenses where clinic_id = ${clinicA}`);
  });
  it("keeps rooms and calendar blocks inside their clinic and never deletes them", async () => {
    const [branch] = await owner.insert(branches).values({ clinicId: clinicA, name: "ف" }).returning();
    await owner.insert(rooms).values({ clinicId: clinicA, branchId: branch.id, name: "غ" });
    await owner.insert(calendarBlocks).values({
      clinicId: clinicA,
      branchId: branch.id,
      kind: "weekly",
      reason: "x",
      weekday: "fri",
      fromMin: 0,
      toMin: 60,
      createdBy: uuidv7(),
    });
    for (const table of [rooms, calendarBlocks]) {
      expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(table))).toEqual([]);
      expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(table))).toHaveLength(1);
      await expect(runAsTenant(app, clinicA, (tx) => tx.delete(table))).rejects.toThrow();
    }
    await owner.execute(sql`delete from calendar_blocks where clinic_id = ${clinicA}`);
    await owner.execute(sql`delete from rooms where clinic_id = ${clinicA}`);
  });
  it("keeps data exports inside their clinic and never deletes them", async () => {
    const [m] = await owner
      .select({ id: members.id })
      .from(members)
      .where(eq(members.clinicId, clinicA))
      .limit(1);
    await owner.insert(dataExports).values({ clinicId: clinicA, requestedBy: m.id });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(dataExports))).toEqual([]);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(dataExports))).toHaveLength(1);
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(dataExports))).rejects.toThrow();
    await owner.execute(sql`delete from data_exports where clinic_id = ${clinicA}`);
  });
  it("lets a clinic change its own identity but not its plan, status, limits or address", async () => {
    await runAsTenant(app, clinicA, (tx) =>
      tx.update(clinics).set({ nameEn: "Renamed by the clinic" }).where(eq(clinics.id, clinicA)),
    );
    for (const forbidden of [
      { status: "active" as const },
      { plan: "pro" as const },
      { paidUntil: new Date("2099-01-01") },
      { trialEndsAt: new Date("2099-01-01") },
      { storageLimitGb: 9999 },
      { extraPractitioners: 99 },
      { slug: `taken-${clinicA.slice(-6)}` },
      { whatsappMode: "automatic" as const },
    ]) {
      await expect(
        runAsTenant(app, clinicA, (tx) => tx.update(clinics).set(forbidden).where(eq(clinics.id, clinicA))),
      ).rejects.toThrow();
    }
  });
  it("keeps a clinic's WhatsApp wording history inside that clinic, and never deletes it", async () => {
    await owner.execute(sql`insert into whatsapp_templates (id, clinic_id, kind, wording_hash, body, variable_order, provider_template_name)
      values (${uuidv7()}, ${clinicA}, 'reminder', 'h1', 'b', '[]'::jsonb, 'n1'), (${uuidv7()}, ${clinicB}, 'reminder', 'h1', 'b', '[]'::jsonb, 'n2')`);
    const seen = await runAsTenant(app, clinicA, (tx) => tx.select().from(whatsappTemplates));
    expect(seen.map((r) => r.providerTemplateName)).toEqual(["n1"]);
    await expect(
      runAsTenant(app, clinicA, (tx) =>
        tx.insert(whatsappTemplates).values({
          clinicId: clinicB,
          kind: "reminder",
          wordingHash: "h2",
          body: "x",
          variableOrder: [],
          providerTemplateName: "x",
        }),
      ),
    ).rejects.toThrow();
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(whatsappTemplates))).rejects.toThrow();
    await owner.execute(sql`delete from whatsapp_templates where clinic_id in (${clinicA}, ${clinicB})`);
  });
  it("keeps a clinic's WhatsApp connection inside that clinic", async () => {
    await owner.insert(whatsappConnections).values([
      { clinicId: clinicA, wabaId: "waba-a", phoneNumberId: "pn-a", tokenEncrypted: "v1.x.y.z" },
      { clinicId: clinicB, wabaId: "waba-b", phoneNumberId: "pn-b", tokenEncrypted: "v1.x.y.z" },
    ]);
    const seenByA = await runAsTenant(app, clinicA, (tx) => tx.select().from(whatsappConnections));
    expect(seenByA.map((r) => r.wabaId)).toEqual(["waba-a"]);
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(whatsappConnections))).toHaveLength(1);
    // A clinic can't write a connection for another clinic.
    await expect(
      runAsTenant(app, clinicA, (tx) =>
        tx
          .insert(whatsappConnections)
          .values({ clinicId: clinicB, wabaId: "x", phoneNumberId: "x", tokenEncrypted: "x" }),
      ),
    ).rejects.toThrow();
    await owner.execute(sql`delete from whatsapp_connections where clinic_id in (${clinicA}, ${clinicB})`);
  });

  it("keeps a clinic's own roles inside that clinic", async () => {
    await owner.insert(clinicRoles).values([
      { clinicId: clinicA, nameAr: "دور أ", baseRole: "receptionist" },
      { clinicId: clinicB, nameAr: "دور ب", baseRole: "doctor" },
    ]);
    const seenByA = await runAsTenant(app, clinicA, (tx) => tx.select().from(clinicRoles));
    expect(seenByA.map((r) => r.nameAr)).toEqual(["دور أ"]);
    await expect(
      runAsTenant(app, clinicA, (tx) =>
        tx.insert(clinicRoles).values({ clinicId: clinicB, nameAr: "x", baseRole: "assistant" }),
      ),
    ).rejects.toThrow();
    await owner.execute(sql`delete from clinic_roles where clinic_id in (${clinicA}, ${clinicB})`);
  });

  it("keeps doctor share rates inside the clinic and never lets the app edit or delete them", async () => {
    const [m] = await owner
      .select({ id: members.id })
      .from(members)
      .where(sql`clinic_id = ${clinicA} and user_id = ${invitedUser}`);
    await owner
      .insert(practitionerShares)
      .values({ clinicId: clinicA, memberId: m.id, shareBp: 4000, effectiveFrom: "2026-11-01" });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(practitionerShares))).toHaveLength(0);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(practitionerShares))).toHaveLength(1);
    await expect(runAsTenant(app, clinicA, (tx) => tx.delete(practitionerShares))).rejects.toThrow();
    await owner.execute(sql`delete from practitioner_shares where clinic_id = ${clinicA}`);
  });

  it("keeps a clinic's tooth conditions to itself", async () => {
    await owner.insert(dentalConditions).values({ clinicId: clinicA, name: "قشرة", colour: "#AA3366" });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(dentalConditions))).toHaveLength(0);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(dentalConditions))).toHaveLength(1);
    await expect(
      runAsTenant(app, clinicB, (tx) =>
        tx.insert(dentalConditions).values({ clinicId: clinicA, name: "x", colour: "#000000" }),
      ),
    ).rejects.toThrow();
    await owner.execute(sql`delete from dental_conditions where clinic_id = ${clinicA}`);
  });

  it("keeps a clinic's file folders to itself", async () => {
    await owner.insert(fileFolders).values({ clinicId: clinicA, name: "تقارير" });
    expect(await runAsTenant(app, clinicB, (tx) => tx.select().from(fileFolders))).toHaveLength(0);
    expect(await runAsTenant(app, clinicA, (tx) => tx.select().from(fileFolders))).toHaveLength(1);
    await expect(
      runAsTenant(app, clinicB, (tx) => tx.insert(fileFolders).values({ clinicId: clinicA, name: "x" })),
    ).rejects.toThrow();
    await owner.execute(sql`delete from file_folders where clinic_id = ${clinicA}`);
  });
});

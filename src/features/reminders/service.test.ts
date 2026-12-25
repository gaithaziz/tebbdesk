import { dateKeyOf } from "@/lib/tz";
import { draftFollowUp, listFollowUps, markFollowUpSent } from "./follow-up";
import PgBoss from "pg-boss";
import { can } from "@/server/permissions/can";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import {
  appointments,
  auditLog,
  branches,
  clinics,
  members,
  messages,
  patients,
  services,
  users,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import type { RoleKey } from "@/server/permissions/matrix";
import { localToUtc } from "@/lib/tz";
import { moveAppointment } from "@/features/appointments/service";
import {
  buildRemindersForAllClinics,
  ensureReminders,
  ForbiddenError,
  listReminders,
  markSentManual,
  saveMessageText,
  type Actor,
} from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;
const DAY = "2030-01-07";
const at = (hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return localToUtc(DAY, h * 60 + m);
};

describe.skipIf(!appUrl || !ownerUrl)("manual reminders and jobs (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const ids = { docA: uuidv7(), docB: uuidv7(), rec: uuidv7(), acc: uuidv7() };
  const userIds = Object.fromEntries(Object.keys(ids).map((k) => [k, uuidv7()])) as Record<
    keyof typeof ids,
    string
  >;
  const patientOk = uuidv7();
  const patientNoOptIn = uuidv7();
  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);
  const actor = (k: keyof typeof ids, role: RoleKey): Actor => ({
    clinicId: clinicA,
    userId: userIds[k],
    memberId: ids[k],
    role,
  });
  const rec = actor("rec", "receptionist");
  const docA = actor("docA", "doctor");
  let branchId = "";
  let serviceId = "";
  const appt: Record<string, string> = {};

  async function book(
    key: string,
    patientId: string,
    practitionerId: string,
    hm: string,
    status = "booked",
    optIn = true,
  ) {
    const [row] = await owner
      .insert(appointments)
      .values({
        clinicId: clinicA,
        branchId,
        patientId,
        practitionerId,
        serviceId,
        startsAt: at(hm),
        endsAt: new Date(at(hm).getTime() + 20 * 60_000),
        status: status as "booked",
        reminderOptIn: optIn,
      })
      .returning();
    appt[key] = row.id;
  }

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      { id: clinicA, slug: `ra-${clinicA.slice(-8)}`, nameAr: "عيادة أ", status: "active" },
      { id: clinicB, slug: `rb-${clinicB.slice(-8)}`, nameAr: "عيادة ب", status: "read_only" },
    ]);
    [{ id: branchId }] = await owner
      .insert(branches)
      .values({ clinicId: clinicA, name: "الفرع" })
      .returning({ id: branches.id });
    await owner
      .insert(users)
      .values(Object.entries(userIds).map(([k, id]) => ({ id, name: `م ${k}`, email: `${id}@test.test` })));
    const roles: Record<keyof typeof ids, RoleKey> = {
      docA: "doctor",
      docB: "doctor",
      rec: "receptionist",
      acc: "accountant",
    };
    await owner.insert(members).values(
      (Object.keys(ids) as (keyof typeof ids)[]).map((k) => ({
        id: ids[k],
        clinicId: clinicA,
        userId: userIds[k],
        role: roles[k],
        isPractitioner: k.startsWith("doc"),
        status: "active" as const,
      })),
    );
    await owner.insert(patients).values([
      {
        id: patientOk,
        clinicId: clinicA,
        fileNo: 1,
        nameAr: "مريض واتساب",
        phone: "+962791300001",
        phoneKey: "791300001",
        whatsappOptIn: true,
      },
      {
        id: patientNoOptIn,
        clinicId: clinicA,
        fileNo: 2,
        nameAr: "بلا موافقة",
        phone: "+962791300002",
        phoneKey: "791300002",
        whatsappOptIn: false,
      },
    ]);
    [{ id: serviceId }] = await owner
      .insert(services)
      .values({ clinicId: clinicA, nameAr: "فحص", durationMin: 20, priceFils: 15_000 })
      .returning({ id: services.id });
    await book("confirmed", patientOk, ids.docA, "09:00", "confirmed");
    await book("booked", patientOk, ids.docB, "10:00", "booked");
    await book("noOptIn", patientNoOptIn, ids.docA, "11:00");
    await book("reminderOff", patientOk, ids.docA, "12:00", "booked", false);
    await book("cancelled", patientOk, ids.docA, "13:00", "cancelled");
    await book("otherDay", patientOk, ids.docA, "14:00"); // moved to the next day just below
    await owner
      .update(appointments)
      .set({
        startsAt: new Date(at("09:00").getTime() + 86_400_000),
        endsAt: new Date(at("09:20").getTime() + 86_400_000),
      })
      .where(sql`id = ${appt.otherDay}`);
  });

  afterAll(async () => {
    if (!owner) return;
    const c = sql`clinic_id in (${clinicA}, ${clinicB})`;
    await owner.delete(auditLog).where(c);
    await owner.delete(messages).where(c);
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

  it("builds reminders only for active appointments that day whose patient and booking opted in, and is idempotent", async () => {
    expect(await as(clinicA, (tx) => ensureReminders(tx, clinicA, DAY))).toBe(2);
    expect(await as(clinicA, (tx) => ensureReminders(tx, clinicA, DAY))).toBe(0);
    const rows = await owner
      .select()
      .from(messages)
      .where(sql`clinic_id = ${clinicA}`);
    expect(rows.map((r) => r.appointmentId).sort()).toEqual([appt.booked, appt.confirmed].sort());
    expect(rows.every((r) => r.status === "pending_manual" && r.channel === "manual")).toBe(true);
  });

  it("the daily job covers every clinic that may still send, and skips read-only ones", async () => {
    await owner.insert(patients).values({
      id: uuidv7(),
      clinicId: clinicB,
      fileNo: 1,
      nameAr: "ب",
      phone: "+962791300009",
      phoneKey: "791300009",
      whatsappOptIn: true,
    });
    // Nothing new for clinic A (already built); the job runs for A without touching read-only B.
    expect(await buildRemindersForAllClinics(app, DAY)).toBeGreaterThanOrEqual(0);
    expect(
      await owner
        .select()
        .from(messages)
        .where(sql`clinic_id = ${clinicB}`),
    ).toEqual([]);
    // It walks every clinic in the (shared) test database, so it gets more time than a single-clinic test.
  }, 30_000);

  it("lists tomorrow's reminders for reception, soonest first, with confirmed and unconfirmed", async () => {
    const list = await as(clinicA, (tx) => listReminders(tx, rec, DAY));
    expect(list.map((r) => [r.appointmentStatus, r.patient.phone])).toEqual([
      ["confirmed", "+962791300001"],
      ["booked", "+962791300001"],
    ]);
  });

  it("a doctor sees only reminders of their own appointments; the accountant none", async () => {
    const mine = await as(clinicA, (tx) => listReminders(tx, docA, DAY));
    expect(mine).toHaveLength(1);
    expect(mine[0].appointmentStatus).toBe("confirmed");
    await expect(
      as(clinicA, (tx) => listReminders(tx, actor("acc", "accountant"), DAY)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects stale times, pending approvals and revoked consent after listing", async () => {
    const [m] = await as(clinicA, (tx) => listReminders(tx, rec, DAY));
    const confirm = (time = m.startsAt) => as(clinicA, (tx) => markSentManual(tx, rec, m.id, time));
    expect(await confirm(at("16:00"))).toEqual({ ok: false, error: "not_found" });
    try {
      await owner
        .update(appointments)
        .set({ pendingApproval: true })
        .where(sql`id = ${appt.confirmed}`);
      expect((await as(clinicA, (tx) => listReminders(tx, rec, DAY))).some((r) => r.id === m.id)).toBe(false);
      expect(await confirm()).toMatchObject({ ok: false });
      await owner
        .update(appointments)
        .set({ pendingApproval: false })
        .where(sql`id = ${appt.confirmed}`);
      await owner
        .update(patients)
        .set({ whatsappOptIn: false })
        .where(sql`id = ${patientOk}`);
      expect(await as(clinicA, (tx) => listReminders(tx, rec, DAY))).toHaveLength(0);
      expect(await confirm()).toMatchObject({ ok: false });
    } finally {
      await owner
        .update(appointments)
        .set({ pendingApproval: false })
        .where(sql`id = ${appt.confirmed}`);
      await owner
        .update(patients)
        .set({ whatsappOptIn: true })
        .where(sql`id = ${patientOk}`);
    }
  });
  it("marks a reminder sent_manual once, audited, and refuses other people's for own-scope doctors", async () => {
    const [m] = await owner
      .select()
      .from(messages)
      .where(sql`appointment_id = ${appt.booked}`);
    await expect(as(clinicA, (tx) => markSentManual(tx, docA, m.id, at("10:00")))).rejects.toBeInstanceOf(
      ForbiddenError,
    ); // docB's appointment
    expect(await as(clinicA, (tx) => markSentManual(tx, rec, m.id, at("10:00")))).toEqual({ ok: true });
    expect(await as(clinicA, (tx) => markSentManual(tx, rec, m.id, at("10:00")))).toEqual({ ok: true }); // idempotent
    const [after] = await owner
      .select()
      .from(messages)
      .where(sql`id = ${m.id}`);
    expect(after).toMatchObject({ status: "sent_manual", sentBy: ids.rec });
    expect(after.sentAt).not.toBeNull();
    const logs = await owner
      .select()
      .from(auditLog)
      .where(sql`action = 'reminder.sent_manual' and entity_id = ${m.id}`);
    expect(logs).toHaveLength(1);
    expect(await as(clinicA, (tx) => markSentManual(tx, rec, uuidv7(), at("10:00")))).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("isolates messages per clinic", async () => {
    expect(await as(clinicB, (tx) => tx.select().from(messages))).toEqual([]);
    await expect(
      as(clinicB, (tx) =>
        tx.insert(messages).values({
          clinicId: clinicA,
          patientId: patientOk,
          templateKey: "x",
          appointmentId: appt.confirmed,
        }),
      ),
    ).rejects.toThrow();
  });

  it("pg-boss runs against the app role: schema from the migration, a job is queued and worked", async () => {
    const boss = new PgBoss({
      connectionString: appUrl!,
      schema: "pgboss",
      migrate: false,
      max: 2,
    });
    boss.on("error", () => {});
    await boss.start();
    const queue = "test.queue"; // fixed name: queues are created once and kept (app role may create, not drop, them)
    await boss.createQueue(queue);
    const done = new Promise<string>((resolve) => {
      void boss.work(queue, { pollingIntervalSeconds: 0.5 }, async (jobs) =>
        resolve(String((jobs[0].data as { clinic: string }).clinic)),
      );
    });
    await boss.send(queue, { clinic: "ids-only" });
    expect(await done).toBe("ids-only");
    await boss.stop({ graceful: false, wait: false });
  }, 20_000);

  it("moving an appointment makes a sent reminder pending again (the time changed)", async () => {
    const [m] = await owner
      .select()
      .from(messages)
      .where(sql`appointment_id = ${appt.booked}`);
    expect(m.status).toBe("sent_manual"); // sent in the earlier test
    const res = await as(clinicA, (tx) =>
      moveAppointment(tx, actor("rec", "receptionist"), appt.booked, { startsAt: at("12:30") }),
    );
    expect(res).toEqual({ ok: true });
    const [after] = await owner
      .select()
      .from(messages)
      .where(sql`id = ${m.id}`);
    expect(after).toMatchObject({ status: "pending_manual", sentAt: null, sentBy: null });
    expect(
      await owner
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(sql`action = 'reminder.sent_manual' and entity_id = ${m.id}`),
    ).toHaveLength(1);
  });

  it("message texts: the clinic writes them while it sends by hand, never while sending is automatic", async () => {
    const ownerActor = actor("docA", "owner");
    const save = (who: Actor, text: string) =>
      as(clinicA, (tx) => saveMessageText(tx, who, "reminderText", text));
    const saved = async () => {
      const [row] = await owner.select({ s: clinics.settings }).from(clinics).where(eq(clinics.id, clinicA));
      return (row.s as { reminderText?: string } | null)?.reminderText;
    };

    await expect(save(rec, "{date} {time}")).rejects.toBeInstanceOf(ForbiddenError);
    expect(await save(ownerActor, "موعدك {patient}")).toEqual({ ok: false, error: "missing_required" });
    expect(await save(ownerActor, " موعدك {date} {time} ")).toEqual({ ok: true });
    expect(await saved()).toBe("موعدك {date} {time}");

    await owner.update(clinics).set({ whatsappMode: "automatic" }).where(eq(clinics.id, clinicA));
    await expect(save(ownerActor, "جديد {date} {time}")).rejects.toBeInstanceOf(ForbiddenError);
    expect(await saved()).toBe("موعدك {date} {time}");
    await owner.update(clinics).set({ whatsappMode: "manual" }).where(eq(clinics.id, clinicA));

    expect(await save(ownerActor, "")).toEqual({ ok: true });
    expect(await saved()).toBeUndefined();
  });

  it("follow-up: finished visits only, own patients for a doctor, one sent record, the next visit added", async () => {
    await owner.update(appointments).set({ status: "completed" }).where(eq(appointments.id, appt.booked));
    const [visit] = await owner.select().from(appointments).where(eq(appointments.id, appt.booked));
    const day = dateKeyOf(visit.startsAt);
    const defaults = {
      followupText: "شكرًا {patient}",
      followupNextLine: "القادم {date} {time}",
      followupMoneyLine: "المتبقي {amount}",
    };
    const rows = await as(clinicA, (tx) => listFollowUps(tx, rec, day));
    expect(rows.map((r) => [r.appointmentId, r.sent])).toContainEqual([appt.booked, false]);
    expect(await as(clinicB, (tx) => listFollowUps(tx, rec, day))).toEqual([]);
    const before = new Date(visit.startsAt.getTime() - 365 * 86_400_000);
    const draft = await as(clinicA, (tx) => draftFollowUp(tx, rec, appt.booked, defaults, before));
    expect(draft?.text).toMatch(/^شكرًا /);
    expect(draft?.money).toBeNull(); // nothing owed
    for (let i = 0; i < 2; i++)
      expect(await as(clinicA, (tx) => markFollowUpSent(tx, rec, appt.booked))).toBe(true);
    const sent = await owner
      .select()
      .from(messages)
      .where(sql`appointment_id = ${appt.booked} and template_key = 'visit_followup'`);
    expect(sent).toHaveLength(1);
    const other = visit.practitionerId === ids.docA ? actor("docB", "doctor") : docA;
    expect(await as(clinicA, (tx) => draftFollowUp(tx, other, appt.booked, defaults))).toBeNull();
    await expect(
      as(clinicA, (tx) => listFollowUps(tx, actor("acc", "accountant"), day)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("follow-up after a visit", () => {
  it("timing is for the owner and co-owner unless a role is given it", () => {
    expect(can({ id: "x", role: "owner" }, "messages.templates", { mode: "write" })).toBe(true);
    expect(can({ id: "x", role: "co_owner" }, "messages.templates", { mode: "write" })).toBe(true);
    expect(can({ id: "x", role: "receptionist" }, "messages.templates", { mode: "write" })).toBe(false);
  });
});

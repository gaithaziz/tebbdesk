import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import {
  appointments,
  auditLog,
  branches,
  clinics,
  members,
  messages,
  patients,
  providerEvents,
  providerMessageRoutes,
  services,
  users,
  whatsappConnections,
  whatsappTemplates,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { localToUtc } from "@/lib/tz";
import { FakeProvider } from "@/server/whatsapp/fake";
import { ProviderError } from "@/server/whatsapp/provider";
import { dispatchClinic } from "./dispatcher";
import { cancelStale, planClinic, releaseToManual, SECOND_REMINDER_KEY } from "./planner";
import { handleProviderEvents } from "./webhook";
import { buildTemplate } from "./templates";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;
const at = (day: string, hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return localToUtc(day, h * 60 + m);
};
const NOW = at("2030-01-05", "10:00");
const SEND_TIME = at("2030-01-05", "16:05");
const conn = { apiKey: "test-key-1234", displayPhone: null };

describe.skipIf(!appUrl || !ownerUrl)("automatic WhatsApp engine (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const userId = uuidv7();
  const memberId = uuidv7();
  const patientOk = uuidv7();
  const patientNo = uuidv7();
  const patientB = uuidv7();
  let branchId = "";
  let serviceId = "";
  const fake = new FakeProvider();
  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);

  async function book(patientId: string, day: string, hm: string, status = "booked") {
    const [row] = await owner
      .insert(appointments)
      .values({
        clinicId: clinicA,
        branchId,
        patientId,
        practitionerId: memberId,
        serviceId,
        startsAt: at(day, hm),
        endsAt: new Date(at(day, hm).getTime() + 20 * 60_000),
        status: status as "booked",
      })
      .returning();
    return row.id;
  }
  const rowsOf = (appointmentId: string) =>
    owner.select().from(messages).where(eq(messages.appointmentId, appointmentId));
  const setSettings = (messaging: Record<string, unknown>) =>
    owner.update(clinics).set({ settings: { messaging } }).where(eq(clinics.id, clinicA));

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 3 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      {
        id: clinicA,
        slug: `wa-${clinicA.slice(-8)}`,
        nameAr: "عيادة أ",
        status: "active",
        whatsappMode: "automatic",
      },
      { id: clinicB, slug: `wb-${clinicB.slice(-8)}`, nameAr: "عيادة ب", status: "active" },
    ]);
    [{ id: branchId }] = await owner
      .insert(branches)
      .values({ clinicId: clinicA, name: "الفرع" })
      .returning({ id: branches.id });
    await owner.insert(users).values({ id: userId, name: "د. سامي", email: `${userId}@test.test` });
    await owner.insert(members).values({
      id: memberId,
      clinicId: clinicA,
      userId,
      role: "doctor",
      isPractitioner: true,
      status: "active",
    });
    await owner.insert(patients).values([
      {
        id: patientOk,
        clinicId: clinicA,
        fileNo: 1,
        nameAr: "ليلى",
        phone: "+962791400001",
        phoneKey: "791400001",
        whatsappOptIn: true,
      },
      {
        id: patientNo,
        clinicId: clinicA,
        fileNo: 2,
        nameAr: "بلا موافقة",
        phone: "+962791400002",
        phoneKey: "791400002",
        whatsappOptIn: false,
      },
      {
        id: patientB,
        clinicId: clinicB,
        fileNo: 1,
        nameAr: "مريض ب",
        phone: "+962791400003",
        phoneKey: "791400003",
        whatsappOptIn: true,
      },
    ]);
    [{ id: serviceId }] = await owner
      .insert(services)
      .values({ clinicId: clinicA, nameAr: "فحص", durationMin: 20, priceFils: 15_000 })
      .returning({ id: services.id });
  });

  beforeEach(async () => {
    fake.reset();
    await owner.execute(sql`delete from provider_message_routes where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.execute(sql`delete from messages where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.execute(sql`delete from whatsapp_templates where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.execute(sql`delete from appointments where clinic_id in (${clinicA}, ${clinicB})`);
    await setSettings({});
  });

  afterAll(async () => {
    if (!owner) return;
    const c = sql`clinic_id in (${clinicA}, ${clinicB})`;
    await owner.delete(auditLog).where(c);
    await owner.delete(providerMessageRoutes).where(c);
    await owner.delete(messages).where(c);
    await owner.delete(whatsappTemplates).where(c);
    await owner.delete(whatsappConnections).where(c);
    await owner.execute(sql`delete from provider_events where provider = 'fake'`);
    await owner.execute(sql`delete from appointments where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.delete(services).where(c);
    await owner.delete(patients).where(c);
    await owner.delete(members).where(c);
    await owner.delete(branches).where(c);
    await owner.delete(users).where(eq(users.id, userId));
    await owner.delete(clinics).where(sql`id in (${clinicA}, ${clinicB})`);
    await owner.$client.end();
    await app.$client.end();
  });

  const plan = (now = NOW) => as(clinicA, (tx) => planClinic(tx, clinicA, now));
  const send = (now = SEND_TIME) => as(clinicA, (tx) => dispatchClinic(tx, clinicA, fake, conn, now));

  it("plans one reminder a day before at 16:00, once, only for patients who agreed", async () => {
    const ok = await book(patientOk, "2030-01-06", "11:00");
    const no = await book(patientNo, "2030-01-06", "12:00");
    await plan();
    await plan();
    const rows = await rowsOf(ok);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "scheduled",
      channel: "api",
      templateKey: "appointment_reminder_24h",
    });
    expect(rows[0].dueAt).toEqual(at("2030-01-05", "16:00"));
    expect(await rowsOf(no)).toHaveLength(0);
  });

  it("adds a second reminder when chosen, and nothing when reminders are off", async () => {
    const id = await book(patientOk, "2030-01-06", "15:00");
    await setSettings({ reminder: { second: 2 } });
    await plan();
    const keys = (await rowsOf(id)).map((r) => r.templateKey).sort();
    expect(keys).toEqual([SECOND_REMINDER_KEY, "appointment_reminder_24h"]);
    await owner.execute(sql`delete from messages where clinic_id = ${clinicA}`);
    await setSettings({ reminder: { enabled: false } });
    await plan();
    expect(await rowsOf(id)).toHaveLength(0);
  });

  it("re-plans a visit that moved, even after its reminder was sent", async () => {
    const id = await book(patientOk, "2030-01-06", "11:00");
    await plan();
    await owner.update(messages).set({ status: "sent", sentAt: NOW }).where(eq(messages.appointmentId, id));
    await owner
      .update(appointments)
      .set({ startsAt: at("2030-01-07", "11:00"), endsAt: at("2030-01-07", "11:20") })
      .where(eq(appointments.id, id));
    await plan();
    const [row] = await rowsOf(id);
    expect(row).toMatchObject({ status: "scheduled", attempts: 0 });
    expect(row.dueAt).toEqual(at("2030-01-06", "16:00"));
  });

  it("follows a changed timing choice", async () => {
    const id = await book(patientOk, "2030-01-06", "11:00");
    await plan();
    await setSettings({ reminder: { first: { kind: "hours", hours: 3 } } });
    await plan();
    const [row] = await rowsOf(id);
    expect(row.dueAt).toEqual(at("2030-01-06", "08:00"));
  });

  it("cancels waiting messages when the visit is cancelled or the patient withdraws", async () => {
    const a = await book(patientOk, "2030-01-06", "11:00");
    await plan();
    await owner.update(appointments).set({ status: "cancelled" }).where(eq(appointments.id, a));
    expect(await as(clinicA, (tx) => cancelStale(tx))).toBe(1);
    expect((await rowsOf(a))[0]).toMatchObject({ status: "cancelled", errorCode: "visit_changed" });
  });

  it("sends a due reminder once, with the wording's variables, and records the route", async () => {
    const id = await book(patientOk, "2030-01-06", "11:00");
    await plan();
    const result = await send();
    expect(result.sent).toBe(1);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({ to: "+962791400001", language: "ar" });
    expect(fake.sent[0].variables).toContain("ليلى");
    expect(fake.sent[0].variables).toContain("عيادة أ");
    const [row] = await rowsOf(id);
    expect(row.status).toBe("sent");
    expect(row.metaMessageId).toBe(fake.sent[0].providerMessageId);
    expect(
      await owner.select().from(providerMessageRoutes).where(eq(providerMessageRoutes.clinicId, clinicA)),
    ).toHaveLength(1);
    expect((await send()).sent).toBe(0); // run again: nothing more
    expect(fake.sent).toHaveLength(1);
  });

  it("does not send before the due time", async () => {
    await book(patientOk, "2030-01-06", "11:00");
    await plan();
    expect((await send(at("2030-01-05", "12:00"))).sent).toBe(0);
  });

  it("two workers at once send a message only once", async () => {
    await book(patientOk, "2030-01-06", "11:00");
    await plan();
    await Promise.all([send(), send(), send()]);
    expect(fake.sent).toHaveLength(1);
  });

  it("retries a temporary failure with a wait, then hands the reminder to the manual list", async () => {
    const id = await book(patientOk, "2030-01-06", "11:00");
    await plan();
    fake.script.onSend = () => {
      throw new ProviderError("timeout", true);
    };
    expect((await send()).retried).toBe(1);
    let [row] = await rowsOf(id);
    expect(row).toMatchObject({ status: "scheduled", attempts: 1, errorCode: "timeout" });
    expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(SEND_TIME.getTime());
    // Not yet time for the next try.
    expect((await send(SEND_TIME)).retried).toBe(0);
    await send(new Date(SEND_TIME.getTime() + 3 * 60_000));
    await send(new Date(SEND_TIME.getTime() + 10 * 60_000));
    [row] = await rowsOf(id);
    expect(row).toMatchObject({
      status: "pending_manual",
      channel: "manual",
      errorCode: "timeout",
      attempts: 3,
    });
  });

  it("a permanent failure goes straight to the manual list", async () => {
    const id = await book(patientOk, "2030-01-06", "11:00");
    await plan();
    fake.script.onSend = () => {
      throw new ProviderError("invalid_number", false);
    };
    expect((await send()).failed).toBe(1);
    expect((await rowsOf(id))[0]).toMatchObject({
      status: "pending_manual",
      channel: "manual",
      errorCode: "invalid_number",
    });
  });

  it("never sends wording WhatsApp has not approved, and sends it once it is approved", async () => {
    await book(patientOk, "2030-01-06", "11:00");
    await plan();
    fake.script.templateState = () => ({ status: "pending" });
    expect((await send()).sent).toBe(0);
    expect(fake.sent).toHaveLength(0);
    const [tpl] = await owner.select().from(whatsappTemplates).where(eq(whatsappTemplates.clinicId, clinicA));
    expect(tpl.status).toBe("pending");
    fake.script.templateState = () => ({ status: "approved" });
    expect((await send()).sent).toBe(1);
  });

  it("sends the standard wording under its fixed name, whatever the clinic wrote for manual sending", async () => {
    await owner
      .update(clinics)
      .set({ settings: { reminderText: "رسالة يدوية {date} {time}" } })
      .where(eq(clinics.id, clinicA));
    await book(patientOk, "2030-01-06", "11:00");
    await plan();
    await send();
    expect(fake.sent.at(-1)?.templateName).toBe("tebbdesk_reminder");
    expect(fake.sent.at(-1)?.variables).toHaveLength(buildTemplate("reminder").variableOrder.length);
  });

  it("builds templates that neither start nor end with a variable", () => {
    for (const kind of ["reminder", "followup"] as const) {
      const { body } = buildTemplate(kind);
      expect(body).not.toMatch(/^\{\{|\}\}$/);
    }
  });

  it("cancels at send time when the visit is no longer valid", async () => {
    const id = await book(patientOk, "2030-01-06", "11:00");
    await plan();
    await owner.update(appointments).set({ status: "cancelled" }).where(eq(appointments.id, id));
    expect((await send()).cancelled).toBe(1);
    expect(fake.sent).toHaveLength(0);
  });

  it("plans a follow-up after a finished visit and sends it with the next visit", async () => {
    await setSettings({ followup: { enabled: true } });
    const done = await book(patientOk, "2030-01-05", "09:00", "completed");
    await owner
      .update(appointments)
      .set({ endedAt: at("2030-01-05", "09:30") })
      .where(eq(appointments.id, done));
    await book(patientOk, "2030-01-12", "10:00");
    await plan(at("2030-01-05", "09:40"));
    const [row] = await rowsOf(done);
    expect(row).toMatchObject({ templateKey: "visit_followup", status: "scheduled" });
    expect(row.dueAt).toEqual(at("2030-01-05", "10:30"));
    await send(at("2030-01-05", "10:31"));
    const sent = fake.sent.find((s) => s.templateName.includes("followup"));
    expect(sent).toBeTruthy();
    // The last variable carries the next-visit line.
    expect(sent!.variables.at(-1)).toMatch(/١٢|12/);
  });

  it("does not back-send follow-ups for visits that ended long ago", async () => {
    await setSettings({ followup: { enabled: true } });
    const old = await book(patientOk, "2030-01-02", "09:00", "completed");
    await owner
      .update(appointments)
      .set({ endedAt: at("2030-01-02", "09:30") })
      .where(eq(appointments.id, old));
    await plan();
    expect(await rowsOf(old)).toHaveLength(0);
  });

  it("gives waiting messages back to the manual lists, and drops the ones with no manual list", async () => {
    const id = await book(patientOk, "2030-01-06", "11:00");
    await setSettings({ reminder: { second: 2 } });
    await plan();
    expect(await as(clinicA, (tx) => releaseToManual(tx))).toBe(2);
    const rows = await rowsOf(id);
    expect(rows.find((r) => r.templateKey === "appointment_reminder_24h")).toMatchObject({
      channel: "manual",
      status: "pending_manual",
    });
    expect(rows.find((r) => r.templateKey === SECOND_REMINDER_KEY)?.status).toBe("cancelled");
  });

  describe("webhook", () => {
    async function sentMessage() {
      const id = await book(patientOk, "2030-01-06", "11:00");
      await plan();
      await send();
      const [row] = await rowsOf(id);
      return { id, messageId: row.metaMessageId! };
    }
    const handle = (events: Parameters<typeof handleProviderEvents>[2]) =>
      handleProviderEvents(app, "fake", events, NOW);

    it("moves delivery states forward only, and ignores a repeated event", async () => {
      const { id, messageId } = await sentMessage();
      const ev = (n: string, status: "delivered" | "read" | "sent") => ({
        type: "status" as const,
        eventId: `${messageId}-${n}`,
        messageId,
        status,
        at: NOW,
      });
      expect(await handle([ev("a", "read")])).toBe(1);
      expect(await handle([ev("a", "read")])).toBe(0); // same event again
      expect(await handle([ev("b", "delivered")])).toBe(0); // older state
      expect((await rowsOf(id))[0].status).toBe("read");
    });

    it("records a failure only before delivery", async () => {
      const { id, messageId } = await sentMessage();
      await handle([
        {
          type: "status",
          eventId: `${messageId}-f`,
          messageId,
          status: "failed",
          at: NOW,
          errorCode: "blocked",
        },
      ]);
      expect((await rowsOf(id))[0]).toMatchObject({ status: "failed", errorCode: "blocked" });
    });

    it("a confirm button confirms the visit, once, with an audit row", async () => {
      const { id, messageId } = await sentMessage();
      const ev = {
        type: "button" as const,
        eventId: `${messageId}-c`,
        messageId,
        action: "confirm" as const,
      };
      expect(await handle([ev])).toBe(1);
      const [appt] = await owner.select().from(appointments).where(eq(appointments.id, id));
      expect(appt.status).toBe("confirmed");
      const audits = await owner.select().from(auditLog).where(eq(auditLog.entityId, id));
      expect(audits.map((a) => a.action)).toContain("appointment.whatsapp_confirm");
      expect(await handle([{ ...ev, eventId: `${messageId}-c2` }])).toBe(0); // already confirmed
    });

    it("a cancel button cancels a booked visit but not one already under way", async () => {
      const { id, messageId } = await sentMessage();
      await owner.update(appointments).set({ status: "arrived" }).where(eq(appointments.id, id));
      expect(await handle([{ type: "button", eventId: `${messageId}-x`, messageId, action: "cancel" }])).toBe(
        0,
      );
      await owner.update(appointments).set({ status: "booked" }).where(eq(appointments.id, id));
      expect(await handle([{ type: "button", eventId: `${messageId}-y`, messageId, action: "cancel" }])).toBe(
        1,
      );
      expect((await owner.select().from(appointments).where(eq(appointments.id, id)))[0].status).toBe(
        "cancelled",
      );
    });

    it("a reschedule request moves nothing, and a stop reply withdraws consent", async () => {
      const { id, messageId } = await sentMessage();
      await handle([{ type: "button", eventId: `${messageId}-r`, messageId, action: "reschedule" }]);
      expect((await rowsOf(id))[0].errorCode).toBe("reschedule_requested");
      await handle([{ type: "opt_out", eventId: `${messageId}-o`, messageId }]);
      const [p] = await owner.select().from(patients).where(eq(patients.id, patientOk));
      expect(p.whatsappOptIn).toBe(false);
      await owner.update(patients).set({ whatsappOptIn: true }).where(eq(patients.id, patientOk));
    });

    it("an unknown message id changes nothing", async () => {
      await sentMessage();
      expect(
        await handle([{ type: "status", eventId: "x1", messageId: "nope", status: "read", at: NOW }]),
      ).toBe(0);
      expect((await owner.select().from(providerEvents).where(eq(providerEvents.eventId, "x1"))).length).toBe(
        1,
      );
    });
  });

  it("isolates tenants: clinic B sees none of A's messages, templates or routes", async () => {
    await book(patientOk, "2030-01-06", "11:00");
    await plan();
    await send();
    expect(await as(clinicB, (tx) => tx.select().from(messages))).toEqual([]);
    expect(await as(clinicB, (tx) => tx.select().from(whatsappTemplates))).toEqual([]);
  });
});

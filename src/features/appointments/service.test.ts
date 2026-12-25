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
  patients,
  services,
  users,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import type { RoleKey } from "@/server/permissions/matrix";
import { localToUtc } from "@/lib/tz";
import {
  cancelAppointment,
  previewSchedule,
  createSchedule,
  cancelSeriesFrom,
  confirmAppointment,
  createAppointment,
  findSlots,
  flowAppointment,
  getAppointment,
  ForbiddenError,
  listDay,
  listPatientAppointments,
  markNoShow,
  moveAppointment,
  searchPatientsForBooking,
  type Actor,
} from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

// 2030-01-06 is a Sunday; the branch is open 09:00–13:00 Amman time.
const DAY = "2030-01-06";
const at = (hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return localToUtc(DAY, h * 60 + m);
};

describe.skipIf(!appUrl || !ownerUrl)("appointments service (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const memberIds = {
    docA: uuidv7(),
    docB: uuidv7(),
    rec: uuidv7(),
    acc: uuidv7(),
    asst: uuidv7(),
    own: uuidv7(),
  };
  const userIds = Object.fromEntries(Object.keys(memberIds).map((k) => [k, uuidv7()])) as Record<
    keyof typeof memberIds,
    string
  >;
  const patientId = uuidv7();
  const serviceId = uuidv7();
  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);
  const actor = (key: keyof typeof memberIds, role: RoleKey, clinicId = clinicA): Actor => ({
    clinicId,
    userId: userIds[key],
    memberId: memberIds[key],
    role,
  });
  const rec = actor("rec", "receptionist");
  const docA = actor("docA", "doctor");

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      { id: clinicA, slug: `ca-${clinicA.slice(-8)}`, nameAr: "عيادة أ" },
      { id: clinicB, slug: `cb-${clinicB.slice(-8)}`, nameAr: "عيادة ب" },
    ]);
    await owner.insert(branches).values({
      clinicId: clinicA,
      name: "الفرع",
      workingHours: { sun: [["09:00", "13:00"]] },
    });
    await owner
      .insert(users)
      .values(
        Object.entries(userIds).map(([k, id]) => ({ id, name: `مستخدم ${k}`, email: `${id}@test.test` })),
      );
    const roles: Record<keyof typeof memberIds, [RoleKey, boolean]> = {
      docA: ["doctor", true],
      docB: ["doctor", true],
      rec: ["receptionist", false],
      acc: ["accountant", false],
      asst: ["assistant", false],
      own: ["owner", false],
    };
    await owner.insert(members).values(
      (Object.keys(memberIds) as (keyof typeof memberIds)[]).map((k) => ({
        id: memberIds[k],
        clinicId: clinicA,
        userId: userIds[k],
        role: roles[k][0],
        isPractitioner: roles[k][1],
        status: "active" as const,
      })),
    );
    await owner.insert(patients).values({
      id: patientId,
      clinicId: clinicA,
      fileNo: 1,
      nameAr: "مريض الحجز",
      phone: "+962791000009",
      phoneKey: "791000009",
      alerts: { allergies: ["بنسلين"], conditions: [], medications: [] },
    });
    await owner
      .insert(services)
      .values({ id: serviceId, clinicId: clinicA, nameAr: "حشوة", durationMin: 30, priceFils: 35000 });
  });

  afterAll(async () => {
    if (!owner) return;
    const ids = sql`clinic_id in (${clinicA}, ${clinicB})`;
    await owner.delete(auditLog).where(ids);
    for (const table of ["payments", "cash_boxes", "invoice_items", "invoices"]) {
      await owner.execute(sql.raw(`delete from ${table} where clinic_id in ('${clinicA}', '${clinicB}')`));
    }
    await owner.execute(sql`delete from appointments where clinic_id in (${clinicA}, ${clinicB})`);
    await owner.delete(services).where(ids);
    await owner.delete(patients).where(ids);
    await owner.delete(members).where(ids);
    await owner.delete(branches).where(ids);
    await owner.delete(users).where(sql`id in ${Object.values(userIds)}`);
    await owner.delete(clinics).where(sql`id in (${clinicA}, ${clinicB})`);
    await owner.$client.end();
    await app.$client.end();
  });

  const book = (a: Actor, practitionerId: string, hm: string) =>
    as(a.clinicId, (tx) =>
      createAppointment(tx, a, { patientId, serviceId, practitionerId, startsAt: at(hm) }),
    );

  it("books, and refuses a double booking for the same practitioner (back-to-back is fine)", async () => {
    const first = await book(rec, memberIds.docA, "09:00");
    expect(first.ok).toBe(true);
    expect(await book(rec, memberIds.docA, "09:00")).toEqual({ ok: false, error: "overlap" });
    expect(await book(rec, memberIds.docA, "09:15")).toEqual({ ok: false, error: "overlap" });
    expect((await book(rec, memberIds.docA, "09:30")).ok).toBe(true); // starts when the first ends
    expect((await book(rec, memberIds.docB, "09:00")).ok).toBe(true); // another practitioner, same time
  });

  it("the database itself refuses overlapping rows (backstop for races)", async () => {
    const [existing] = await owner
      .select()
      .from(appointments)
      .where(sql`clinic_id = ${clinicA}`)
      .limit(1);
    await expect(
      owner.insert(appointments).values({
        clinicId: clinicA,
        branchId: existing.branchId,
        patientId,
        practitionerId: existing.practitionerId,
        serviceId,
        startsAt: new Date(existing.startsAt.getTime() + 60_000),
        endsAt: new Date(existing.endsAt.getTime() + 60_000),
      }),
    ).rejects.toThrow();
  });

  it("frees the slot when an appointment is cancelled", async () => {
    const r = await book(rec, memberIds.docA, "10:00");
    if (!r.ok) throw new Error("setup");
    expect(await as(clinicA, (tx) => cancelAppointment(tx, rec, r.id))).toEqual({ ok: true });
    expect((await book(rec, memberIds.docA, "10:00")).ok).toBe(true);
    expect(await as(clinicA, (tx) => cancelAppointment(tx, rec, r.id))).toEqual({
      ok: false,
      error: "invalid_state",
    });
  });

  it("doctors book only for themselves and see only their own appointments", async () => {
    await expect(book(docA, memberIds.docB, "11:00")).rejects.toBeInstanceOf(ForbiddenError);
    expect((await book(docA, memberIds.docA, "11:00")).ok).toBe(true);
    const day = await as(clinicA, (tx) => listDay(tx, docA, DAY));
    expect(day.length).toBeGreaterThan(0);
    expect(day.every((x) => x.practitionerId === memberIds.docA)).toBe(true);
    const all = await as(clinicA, (tx) => listDay(tx, rec, DAY));
    expect(new Set(all.map((x) => x.practitionerId)).size).toBe(2);
    // One appointment by its id follows the same rule: another doctor's reads as missing.
    const theirs = all.find((x) => x.practitionerId === memberIds.docB)!;
    expect(await as(clinicA, (tx) => getAppointment(tx, docA, theirs.id))).toBeNull();
    expect((await as(clinicA, (tx) => getAppointment(tx, docA, day[0].id)))?.id).toBe(day[0].id);
    expect((await as(clinicA, (tx) => getAppointment(tx, rec, theirs.id)))?.id).toBe(theirs.id);
    expect(
      await as(clinicB, (tx) => getAppointment(tx, actor("own", "owner", clinicB), theirs.id)),
    ).toBeNull();
  });

  it("moves an appointment, refuses overlaps and non-movable states, and keeps own scope", async () => {
    const r = await book(rec, memberIds.docB, "12:00");
    if (!r.ok) throw new Error("setup");
    expect(await as(clinicA, (tx) => moveAppointment(tx, rec, r.id, { startsAt: at("12:30") }))).toEqual({
      ok: true,
    });
    expect(await as(clinicA, (tx) => moveAppointment(tx, rec, r.id, { startsAt: at("09:00") }))).toEqual({
      ok: false,
      error: "overlap",
    });
    // docA may not move docB's appointment, nor move their own onto docB.
    await expect(
      as(clinicA, (tx) => moveAppointment(tx, docA, r.id, { startsAt: at("12:00") })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await owner
      .update(appointments)
      .set({ status: "arrived" })
      .where(sql`id = ${r.id}`);
    expect(await as(clinicA, (tx) => moveAppointment(tx, rec, r.id, { startsAt: at("12:00") }))).toEqual({
      ok: false,
      error: "invalid_state",
    });
  });

  it("moves to another practitioner", async () => {
    const r = await book(rec, memberIds.docA, "12:30");
    if (!r.ok) throw new Error("setup");
    expect(
      await as(clinicA, (tx) =>
        moveAppointment(tx, rec, r.id, { startsAt: at("12:30"), practitionerId: memberIds.docB }),
      ),
    ).toEqual({ ok: false, error: "overlap" });
    expect(
      await as(clinicA, (tx) =>
        moveAppointment(tx, rec, r.id, { startsAt: at("11:30"), practitionerId: memberIds.docB }),
      ),
    ).toEqual({ ok: true });
  });

  it("marks no-show only once the start time has passed", async () => {
    const r = await book(rec, memberIds.docB, "11:00");
    if (!r.ok) throw new Error("setup");
    expect(await as(clinicA, (tx) => markNoShow(tx, rec, r.id, at("10:59")))).toEqual({
      ok: false,
      error: "too_early",
    });
    expect(await as(clinicA, (tx) => markNoShow(tx, rec, r.id, at("11:20")))).toEqual({ ok: true });
    expect(await as(clinicA, (tx) => markNoShow(tx, rec, r.id, at("11:20")))).toEqual({
      ok: false,
      error: "invalid_state",
    });
  });

  it("accountant has no access; assistant may book but not cancel or move", async () => {
    const acc = actor("acc", "accountant");
    const asst = actor("asst", "assistant");
    await expect(as(clinicA, (tx) => listDay(tx, acc, DAY))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(book(acc, memberIds.docA, "09:00")).rejects.toBeInstanceOf(ForbiddenError);
    const ok = await book(asst, memberIds.docB, "10:30");
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    await expect(as(clinicA, (tx) => cancelAppointment(tx, asst, ok.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      as(clinicA, (tx) => moveAppointment(tx, asst, ok.id, { startsAt: at("10:45") })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects unknown or inactive references without writing", async () => {
    const bad = await as(clinicA, (tx) =>
      createAppointment(tx, rec, {
        patientId: uuidv7(),
        serviceId,
        practitionerId: memberIds.docA,
        startsAt: at("09:00"),
      }),
    );
    expect(bad).toEqual({ ok: false, error: "patient_not_found" });
    const notPractitioner = await as(clinicA, (tx) =>
      createAppointment(tx, rec, {
        patientId,
        serviceId,
        practitionerId: memberIds.rec,
        startsAt: at("09:00"),
      }),
    );
    expect(notPractitioner).toEqual({ ok: false, error: "practitioner_not_found" });
  });

  it("finds the nearest free slots around booked time", async () => {
    const slots = await as(clinicA, (tx) =>
      findSlots(tx, rec, { serviceId, practitionerId: memberIds.docA, from: at("08:00"), count: 3 }),
    );
    expect(slots).toHaveLength(3);
    // docA is busy 09:00–10:00 (two bookings) and 11:00–11:30, so the first free start is 10:00?
    expect(slots.every((s) => s.practitionerId === memberIds.docA)).toBe(true);
    for (const s of slots) {
      const clash = await owner
        .select()
        .from(appointments)
        .where(
          sql`practitioner_id = ${memberIds.docA} and status not in ('cancelled','no_show') and starts_at < ${s.end.toISOString()}::timestamptz and ends_at > ${s.start.toISOString()}::timestamptz`,
        );
      expect(clash).toEqual([]);
    }
  });

  it("walks arrive → call in → end session, stamping times, and refuses skipping steps", async () => {
    const r = await book(rec, memberIds.docB, "10:00");
    if (!r.ok) throw new Error("setup");
    const flow = (a: Actor, action: "arrive" | "call_in" | "end_session") =>
      as(clinicA, (tx) => flowAppointment(tx, a, r.id, action));
    expect(await flow(rec, "call_in")).toEqual({ ok: false, error: "invalid_state" });
    expect(await flow(rec, "arrive")).toEqual({ ok: true });
    await expect(flow(docA, "call_in")).rejects.toBeInstanceOf(ForbiddenError); // not docA's patient
    expect(await flow(actor("docB", "doctor"), "call_in")).toEqual({ ok: true });
    expect(await flow(rec, "end_session")).toEqual({ ok: true });
    const [row] = await owner
      .select()
      .from(appointments)
      .where(sql`id = ${r.id}`);
    expect(row.status).toBe("completed");
    expect(row.arrivedAt && row.startedAt && row.endedAt).toBeTruthy();
    await expect(flow(actor("acc", "accountant"), "arrive")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("searches patients for booking by name and phone", async () => {
    expect((await as(clinicA, (tx) => searchPatientsForBooking(tx, rec, "الحجز")))[0]?.allergies).toEqual([
      "بنسلين",
    ]);
    expect(await as(clinicA, (tx) => searchPatientsForBooking(tx, rec, "٠٧٩١٠٠٠٠٠٩"))).toHaveLength(1);
    expect(await as(clinicA, (tx) => searchPatientsForBooking(tx, rec, "ا"))).toEqual([]);
    // A file number, even of one digit.
    const [first] = await as(clinicA, (tx) => searchPatientsForBooking(tx, rec, "٠٧٩١٠٠٠٠٠٩"));
    const byFile = await as(clinicA, (tx) => searchPatientsForBooking(tx, rec, String(first.fileNo)));
    expect(byFile[0]?.id).toBe(first.id);
  });

  it("isolates clinics: B sees none of A's appointments and cannot act on them", async () => {
    const b = actor("own", "owner", clinicB);
    expect(await as(clinicB, (tx) => listDay(tx, b, DAY))).toEqual([]);
    const [row] = await owner
      .select()
      .from(appointments)
      .where(sql`clinic_id = ${clinicA}`)
      .limit(1);
    expect(await as(clinicB, (tx) => cancelAppointment(tx, b, row.id))).toEqual({
      ok: false,
      error: "not_found",
    });
    await expect(
      as(clinicB, (tx) =>
        tx.insert(appointments).values({
          clinicId: clinicA,
          branchId: row.branchId,
          patientId,
          practitionerId: memberIds.docA,
          serviceId,
          startsAt: at("12:45"),
          endsAt: at("13:00"),
        }),
      ),
    ).rejects.toThrow();
    await expect(as(clinicA, (tx) => tx.delete(appointments))).rejects.toThrow(); // DELETE is revoked
  });

  it("writes audit rows (ids only) for create, move, cancel and no-show", async () => {
    const rows = await owner
      .select()
      .from(auditLog)
      .where(sql`clinic_id = ${clinicA}`);
    const actions = new Set(rows.map((r) => r.action));
    for (const x of ["appointment.create", "appointment.move", "appointment.cancel", "appointment.no_show"]) {
      expect(actions.has(x)).toBe(true);
    }
    expect(rows.find((r) => r.action === "appointment.create")?.patientId).toBe(patientId);
  });

  it("confirms by hand (booked → confirmed) and a move resets it to booked for reconfirmation", async () => {
    const r = await book(rec, memberIds.docA, "12:00");
    if (!r.ok) throw new Error("setup");
    expect(await as(clinicA, (tx) => confirmAppointment(tx, rec, r.id))).toEqual({ ok: true });
    const [confirmed] = await owner
      .select()
      .from(appointments)
      .where(sql`id = ${r.id}`);
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.confirmedAt).not.toBeNull();
    expect(await as(clinicA, (tx) => confirmAppointment(tx, rec, r.id))).toEqual({
      ok: false,
      error: "invalid_state",
    });
    expect(await as(clinicA, (tx) => moveAppointment(tx, rec, r.id, { startsAt: at("12:15") }))).toEqual({
      ok: true,
    });
    const [moved] = await owner
      .select()
      .from(appointments)
      .where(sql`id = ${r.id}`);
    expect(moved.status).toBe("booked");
    expect(moved.confirmedAt).toBeNull();
    await expect(
      as(clinicA, (tx) => confirmAppointment(tx, actor("acc", "accountant"), r.id)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("lists a patient's appointments newest first for the panel; doctors see only their own; cancelled are hidden", async () => {
    const all = await as(clinicA, (tx) => listPatientAppointments(tx, rec, patientId));
    expect(all.length).toBeGreaterThan(2);
    expect(all.map((x) => x.startsAt.getTime())).toEqual(
      [...all].map((x) => x.startsAt.getTime()).sort((a, b) => b - a),
    );
    expect(all.every((x) => x.status !== "cancelled")).toBe(true);
    const mine = await as(clinicA, (tx) => listPatientAppointments(tx, docA, patientId));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThan(all.length);
    await expect(
      as(clinicA, (tx) => listPatientAppointments(tx, actor("acc", "accountant"), patientId)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("previews a service clash, skips an exception and cancels only the remaining series", async () => {
    const first = localToUtc("2033-01-02", 600);
    const clash = localToUtc("2033-01-09", 615);
    const input = {
      serviceId,
      practitionerId: memberIds.docA,
      startsAt: first,
      days: [{ day: "sun" as const, minutes: 600 }],
      end: { kind: "sessions" as const, sessions: 5 },
    };
    const separate = await as(clinicA, (tx) =>
      createAppointment(tx, rec, { patientId, serviceId, practitionerId: memberIds.docA, startsAt: clash }),
    );
    expect(separate.ok).toBe(true);
    const preview = await as(clinicA, (tx) => previewSchedule(tx, rec, input));
    expect(preview.ok && preview.visits.map((v) => v.problem)).toEqual([null, "overlap", null, null, null]);
    const saved = await as(clinicA, (tx) =>
      createSchedule(tx, rec, { ...input, patientId, skip: ["2033-01-16"] }),
    );
    if (!saved.ok || !separate.ok) throw new Error("Fixture booking failed");
    expect(saved.failed).toHaveLength(1);
    expect(saved.placed.map((x) => x.startsAt)).toEqual([
      first,
      localToUtc("2033-01-23", 600),
      localToUtc("2033-01-30", 600),
    ]);
    expect(await as(clinicA, (tx) => cancelSeriesFrom(tx, rec, saved.placed[1].id, first))).toEqual({
      ok: true,
      cancelled: 2,
    });
    const kept = await as(clinicA, (tx) =>
      tx
        .select({ status: appointments.status })
        .from(appointments)
        .where(sql`id in (${separate.id},${saved.placed[0].id})`),
    );
    expect(kept.map((a) => a.status)).toEqual(["booked", "booked"]);
  });
  it("books several services as one block, as long as all of them together", async () => {
    const second = uuidv7();
    await owner
      .insert(services)
      .values({ id: second, clinicId: clinicA, nameAr: "تنظيف", durationMin: 20, priceFils: 1000 });
    const res = await as(clinicA, (tx) =>
      createAppointment(tx, rec, {
        patientId,
        serviceId,
        extraServiceIds: [second, second, serviceId],
        practitionerId: memberIds.docA,
        startsAt: at("15:00"),
      }),
    );
    if (!res.ok) throw new Error(res.error);
    const [row] = await owner.select().from(appointments).where(eq(appointments.id, res.id));
    const [first] = await owner.select().from(services).where(eq(services.id, serviceId));
    expect(row.extraServiceIds).toEqual([second]);
    expect(row.endsAt.getTime() - row.startsAt.getTime()).toBe((first.durationMin + 20) * 60_000);
    const listed = await as(clinicA, (tx) => listPatientAppointments(tx, rec, patientId, 50));
    expect(listed.find((v) => v.id === res.id)?.serviceName).toBe(`${first.nameAr} + تنظيف`);
  });
});

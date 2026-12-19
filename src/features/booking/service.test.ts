import { flowAppointment, confirmAppointment } from "@/features/appointments/service";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addBlock } from "@/features/calendar/service";
import { localToUtc } from "@/lib/tz";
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
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { allow } from "./rate-limit";
import {
  approveBooking,
  availableDays,
  bookingByToken,
  cancelByToken,
  changeByToken,
  createOnlineBooking,
  daySlots,
  declineBooking,
  getBookingAdmin,
  loadPublicClinic,
  pendingApprovals,
  publicOptions,
  saveBookingSettings,
  setServiceBookable,
  verifyOnlinePatient,
  type Actor,
  type PublicClinic,
} from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

// Sunday 2031-03-02 is open 09:00–13:00; "now" is the Friday before, noon. The horizon is set to 90 days so every
// test can use its own Sunday.
const SUN = "2031-03-02";
const NOW = localToUtc("2031-02-28", 12 * 60);
const at = (hm: string, day = SUN) => {
  const [h, m] = hm.split(":").map(Number);
  return localToUtc(day, h * 60 + m);
};

describe.skipIf(!appUrl || !ownerUrl)("online booking (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const ids = { own: uuidv7(), rec: uuidv7(), d1: uuidv7(), d2: uuidv7() };
  const userIds = Object.fromEntries(Object.keys(ids).map((k) => [k, uuidv7()])) as Record<
    keyof typeof ids,
    string
  >;
  const roles: Record<keyof typeof ids, RoleKey> = {
    own: "owner",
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
  const svc = uuidv7();
  const hidden = uuidv7();
  let clinic: PublicClinic;
  let day = 0;
  let phoneN = 100;
  const sunday = () => new Date(Date.UTC(2031, 2, 2 + 7 * ++day)).toISOString().slice(0, 10);
  const phone = () => `0791${String(1000000 + phoneN++).slice(1)}`;

  const book = (over: Partial<Parameters<typeof createOnlineBooking>[2]> = {}, c: PublicClinic = clinic) =>
    as(clinicA, (tx) =>
      createOnlineBooking(
        tx,
        c,
        {
          serviceId: svc,
          startsAt: at("09:00"),
          name: "زائر الموقع",
          phone: phone(),
          consent: true,
          whatsappOptIn: true,
          ...over,
        },
        NOW,
      ),
    );

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      {
        id: clinicA,
        slug: `bk-${clinicA.slice(-8)}`,
        nameAr: "أ",
        settings: {
          booking: { enabled: true, minNoticeMin: 120, horizonDays: 90, bufferMin: 0, requireApproval: true },
        },
      },
      { id: clinicB, slug: `bl-${clinicB.slice(-8)}`, nameAr: "ب", settings: { booking: { enabled: true } } },
    ]);
    await owner.insert(branches).values([
      {
        clinicId: clinicA,
        name: "ف",
        workingHours: { sun: [["09:00", "13:00"]], mon: [["09:00", "13:00"]] },
      },
      { clinicId: clinicB, name: "ف", workingHours: { sun: [["09:00", "13:00"]] } },
    ]);
    await owner
      .insert(users)
      .values(Object.entries(userIds).map(([k, id]) => ({ id, name: `د ${k}`, email: `${id}@t.test` })));
    await owner.insert(members).values(
      (Object.keys(ids) as (keyof typeof ids)[]).map((k) => ({
        id: ids[k],
        clinicId: clinicA,
        userId: userIds[k],
        role: roles[k],
        isPractitioner: k.startsWith("d"),
        status: "active" as const,
      })),
    );
    await owner.insert(services).values([
      {
        id: svc,
        clinicId: clinicA,
        nameAr: "فحص",
        durationMin: 30,
        priceFils: 15_000,
        isBookableOnline: true,
      },
      {
        id: hidden,
        clinicId: clinicA,
        nameAr: "جراحة",
        durationMin: 60,
        priceFils: 90_000,
        isBookableOnline: false,
      },
    ]);
    clinic = (await loadPublicClinic(`bk-${clinicA.slice(-8)}`, app))!;
  });

  afterAll(async () => {
    await owner.delete(appointments).where(eq(appointments.clinicId, clinicA));
  });

  it("opens the page only for a clinic that is on, open for business and exists", async () => {
    expect(clinic).toMatchObject({ id: clinicA, settings: { enabled: true, minNoticeMin: 120 } });
    expect(await loadPublicClinic("nope-nope-nope", app)).toBeNull();
    await owner
      .update(clinics)
      .set({ settings: { booking: { enabled: false } } })
      .where(eq(clinics.id, clinicB));
    expect(await loadPublicClinic(`bl-${clinicB.slice(-8)}`, app)).toBeNull();
    await owner
      .update(clinics)
      .set({ settings: { booking: { enabled: true } }, status: "suspended" })
      .where(eq(clinics.id, clinicB));
    expect(await loadPublicClinic(`bl-${clinicB.slice(-8)}`, app)).toBeNull();
    await owner.update(clinics).set({ status: "trial" }).where(eq(clinics.id, clinicB));
    expect(await loadPublicClinic(`bl-${clinicB.slice(-8)}`, app)).not.toBeNull();
  });

  it("offers only bookable services and the practitioners open to online booking", async () => {
    const opts = await as(clinicA, (tx) => publicOptions(tx, clinic));
    expect(opts.services.map((s) => s.id)).toEqual([svc]);
    expect(opts.practitioners.map((p) => p.id).sort()).toEqual([ids.d1, ids.d2].sort());
    const only = { ...clinic, settings: { ...clinic.settings, practitionerIds: [ids.d1] } };
    expect((await as(clinicA, (tx) => publicOptions(tx, only))).practitioners.map((p) => p.id)).toEqual([
      ids.d1,
    ]);
  });

  it("lists free days and a day's grid: notice, hours, taken slots, blocks", async () => {
    const days = await as(clinicA, (tx) => availableDays(tx, clinic, { serviceId: svc }, NOW));
    expect(days).toContain(SUN);
    expect(days.every((d) => d <= "2031-05-29")).toBe(true); // 90-day horizon from Feb 28
    expect(days.some((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 3)).toBe(false); // Wednesday is closed
    const d = sunday();
    const grid = await as(clinicA, (tx) => daySlots(tx, clinic, { serviceId: svc }, d, NOW));
    expect(grid.free[0]).toBe(at("09:00", d).toISOString());
    expect(grid.free.at(-1)).toBe(at("12:30", d).toISOString());
    expect(grid.taken).toEqual([]);
    // Book one: with two doctors a start is still free; book both and it's taken.
    for (let i = 0; i < 2; i++) await book({ startsAt: at("10:00", d) });
    const after = await as(clinicA, (tx) => daySlots(tx, clinic, { serviceId: svc }, d, NOW));
    expect(after.taken).toContain(at("10:00", d).toISOString());
    expect(after.free).not.toContain(at("10:00", d).toISOString());
    expect(after.free).toContain(at("11:00", d).toISOString());
    // A practitioner filter narrows to that doctor only.
    const oneDoc = await as(clinicA, (tx) =>
      daySlots(tx, clinic, { serviceId: svc, practitionerId: ids.d1 }, d, NOW),
    );
    expect(oneDoc.free).not.toContain(at("10:00", d).toISOString());
    // The notice limit: with "now" an hour before opening, the first offer is two hours after it.
    const soon = new Date(at("09:00", d).getTime() - 3_600_000);
    expect((await as(clinicA, (tx) => daySlots(tx, clinic, { serviceId: svc }, d, soon))).free[0]).toBe(
      at("10:30", d).toISOString(),
    ); // 10:00 is taken, so the next one
    // Blocked time disappears.
    const d2 = sunday();
    await as(clinicA, (tx) =>
      addBlock(tx, actor("own"), {
        kind: "once",
        practitionerId: null,
        reason: "عطلة",
        startsAt: at("09:00", d2),
        endsAt: at("11:00", d2),
      }),
    );
    expect((await as(clinicA, (tx) => daySlots(tx, clinic, { serviceId: svc }, d2, NOW))).free[0]).toBe(
      at("11:00", d2).toISOString(),
    );
    // A service that isn't bookable online has no slots.
    expect(await as(clinicA, (tx) => daySlots(tx, clinic, { serviceId: hidden }, d2, NOW))).toEqual({
      free: [],
      taken: [],
    });
  });

  it("creates an unverified online patient and a pending booking; only the token's hash is stored", async () => {
    const d = sunday();
    const p = phone();
    const res = await book({ startsAt: at("09:00", d), phone: p, name: "  سلمى   أحمد " });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.pending).toBe(true);
    expect(
      await as(clinicA, (tx) => flowAppointment(tx, actor("rec"), res.appointmentId, "arrive")),
    ).toMatchObject({ ok: false, error: "invalid_state" });
    expect(await as(clinicA, (tx) => confirmAppointment(tx, actor("rec"), res.appointmentId))).toMatchObject({
      ok: false,
      error: "invalid_state",
    });
    const [row] = await owner.select().from(appointments).where(eq(appointments.id, res.appointmentId));
    expect(row).toMatchObject({
      source: "online",
      status: "booked",
      pendingApproval: true,
      confirmedAt: null,
      createdBy: null,
    });
    expect(row.manageTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.manageTokenHash).not.toContain(res.token);
    const [pt] = await owner.select().from(patients).where(eq(patients.id, row.patientId));
    expect(pt).toMatchObject({
      source: "online",
      nameAr: "سلمى أحمد",
      onlineVerifiedAt: null,
      whatsappOptIn: true,
    });
    expect(pt.dataConsentAt).toBeInstanceOf(Date);
    const log = await owner.select().from(auditLog).where(eq(auditLog.entityId, res.appointmentId));
    expect(log[0]).toMatchObject({
      action: "appointment.online_book",
      actorRole: "public",
      actorUserId: null,
    });
    expect(JSON.stringify(log)).not.toContain(p);
  });

  it("links to an existing patient by phone without changing or revealing anything, and auto-confirms when asked", async () => {
    const d = sunday();
    const known = uuidv7();
    await owner.insert(patients).values({
      id: known,
      clinicId: clinicA,
      fileNo: 9001,
      nameAr: "اسم قديم",
      phone: "+962790009001",
      phoneKey: "790009001",
      source: "staff",
    });
    const auto = { ...clinic, settings: { ...clinic.settings, requireApproval: false } };
    const res = await book({ startsAt: at("09:00", d), phone: "07 9000 9001", name: "اسم آخر" }, auto);
    if (!res.ok) throw new Error("setup");
    expect(res.pending).toBe(false);
    const [row] = await owner.select().from(appointments).where(eq(appointments.id, res.appointmentId));
    expect(row).toMatchObject({ patientId: known, status: "confirmed", pendingApproval: false });
    expect(row.confirmedAt).toBeInstanceOf(Date);
    const [pt] = await owner.select().from(patients).where(eq(patients.id, known));
    expect(pt).toMatchObject({ nameAr: "اسم قديم", source: "staff" });
  });

  it("shows reception the typed name when a phone match carries another name", async () => {
    const d = sunday();
    const known = uuidv7();
    await owner.insert(patients).values({
      id: known,
      clinicId: clinicA,
      fileNo: 9002,
      nameAr: "نور الهدى",
      phone: "+962790009002",
      phoneKey: "790009002",
      source: "staff",
    });
    const other = await book({ startsAt: at("11:00", d), phone: "07 9000 9002", name: "شخص آخر" });
    const same = await book({ startsAt: at("11:30", d), phone: "07 9000 9002", name: " نور  الهدى " });
    if (!other.ok || !same.ok) throw new Error("setup");
    const rows = await as(clinicA, (tx) => pendingApprovals(tx, actor("rec")));
    expect(rows.find((p) => p.id === other.appointmentId)?.bookedName).toBe("شخص آخر");
    expect(rows.find((p) => p.id === same.appointmentId)?.bookedName).toBeNull();
  });

  it("checks the form and the slot again on the server", async () => {
    const d = sunday();
    expect(await book({ name: "ا" })).toEqual({ ok: false, error: "invalid_name" });
    expect(await book({ phone: "12345" })).toEqual({ ok: false, error: "invalid_phone" });
    expect(await book({ consent: false })).toEqual({ ok: false, error: "consent_required" });
    const bad = (startsAt: Date, extra: object = {}) => book({ startsAt, ...extra });
    expect(await bad(at("08:00", d))).toEqual({ ok: false, error: "slot_taken" }); // before opening
    expect(await bad(at("09:10", d))).toEqual({ ok: false, error: "slot_taken" }); // off the grid
    expect(await bad(at("13:00", d))).toEqual({ ok: false, error: "slot_taken" }); // after closing
    expect(await bad(at("09:00", "2031-03-05"))).toEqual({ ok: false, error: "slot_taken" }); // Wednesday, closed
    expect(await bad(at("09:00", "2031-06-15"))).toEqual({ ok: false, error: "slot_taken" }); // past the horizon
    expect(await bad(new Date(NOW.getTime() + 3_600_000))).toEqual({ ok: false, error: "slot_taken" }); // inside notice
    expect(await bad(at("09:00", d), { serviceId: hidden })).toEqual({ ok: false, error: "slot_taken" });
    expect(await bad(at("09:00", d), { serviceId: uuidv7() })).toEqual({ ok: false, error: "slot_taken" });
    expect(await bad(at("09:00", d), { practitionerId: ids.rec })).toEqual({
      ok: false,
      error: "slot_taken",
    }); // not a practitioner
    const only = { ...clinic, settings: { ...clinic.settings, practitionerIds: [ids.d1] } };
    expect(await book({ startsAt: at("09:00", d), practitionerId: ids.d2 }, only)).toEqual({
      ok: false,
      error: "slot_taken",
    });
  });

  it("never double-books: the same start fills one doctor, then the other, then is taken", async () => {
    const d = sunday();
    const picks: string[] = [];
    for (let i = 0; i < 2; i++) {
      const r = await book({ startsAt: at("11:00", d) });
      if (!r.ok) throw new Error("setup");
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, r.appointmentId));
      picks.push(row.practitionerId);
    }
    expect(new Set(picks).size).toBe(2);
    expect(await book({ startsAt: at("11:00", d) })).toEqual({ ok: false, error: "slot_taken" });
  });

  it("allows at most two future online bookings per phone", async () => {
    const d = sunday();
    const p = phone();
    expect((await book({ startsAt: at("09:00", d), phone: p })).ok).toBe(true);
    expect((await book({ startsAt: at("09:30", d), phone: p })).ok).toBe(true);
    expect(await book({ startsAt: at("10:00", d), phone: p })).toEqual({
      ok: false,
      error: "too_many_bookings",
    });
    expect(await book({ startsAt: at("10:00", d), phone: p.replace(/^0791/, "0792") })).toMatchObject({
      ok: true,
    });
  });

  it("lets the patient see, change and cancel through the link, and not after the notice window", async () => {
    const d = sunday();
    const r = await book({ startsAt: at("09:00", d) });
    if (!r.ok) throw new Error("setup");
    const view = (token = r.token, now = NOW) => as(clinicA, (tx) => bookingByToken(tx, clinic, token, now));
    expect(await view("short")).toBeNull();
    expect(await view("x".repeat(32))).toBeNull();
    expect(await view()).toMatchObject({
      canChange: true,
      pending: true,
      status: "booked",
      serviceNameAr: "فحص",
    });
    // Another clinic can't read it.
    expect(
      await as(clinicB, (tx) => bookingByToken(tx, { ...clinic, id: clinicB }, r.token, NOW)),
    ).toBeNull();
    // Change to another slot; it stays pending, and a taken slot is refused.
    const change = (start: Date, now = NOW) =>
      as(clinicA, (tx) => changeByToken(tx, clinic, r.token, start, null, now));
    expect(await change(at("12:00", d))).toEqual({ ok: true });
    expect(await view()).toMatchObject({ startsAt: at("12:00", d), pending: true });
    expect(await change(at("08:00", d))).toEqual({ ok: false, error: "slot_taken" });
    await book({ startsAt: at("12:30", d) });
    await book({ startsAt: at("12:30", d) });
    expect(await change(at("12:30", d))).toEqual({ ok: false, error: "slot_taken" });
    const end = (await view())!.endsAt;
    expect(await view(r.token, new Date(end.getTime() - 1))).toMatchObject({ canChange: false });
    expect(await view(r.token, end)).toBeNull();
    expect(await view(r.token, new Date(end.getTime() + 1))).toBeNull();
    // Too late: inside the notice window before the visit.
    const late = new Date(at("12:00", d).getTime() - 60 * 60_000);
    expect(await view(r.token, late)).toMatchObject({ canChange: false });
    expect(await as(clinicA, (tx) => cancelByToken(tx, clinic, r.token, late))).toEqual({
      ok: false,
      error: "too_late",
    });
    expect(await change(at("11:30", d), late)).toEqual({ ok: false, error: "too_late" });
    // Cancel in time frees the slot.
    expect(await as(clinicA, (tx) => cancelByToken(tx, clinic, r.token, NOW))).toEqual({ ok: true });
    expect(await view()).toMatchObject({ status: "cancelled", canChange: false });
    expect(await as(clinicA, (tx) => cancelByToken(tx, clinic, r.token, NOW))).toEqual({
      ok: false,
      error: "too_late",
    });
    const free = await as(clinicA, (tx) => daySlots(tx, clinic, { serviceId: svc }, d, NOW));
    expect(free.free).toContain(at("12:00", d).toISOString());
  });

  it("lets staff approve or decline, and doctors only their own", async () => {
    const d = sunday();
    const a = await book({ startsAt: at("09:00", d), practitionerId: ids.d1 });
    const b = await book({ startsAt: at("09:00", d), practitionerId: ids.d2 });
    if (!a.ok || !b.ok) throw new Error("setup");
    const rec = await as(clinicA, (tx) => pendingApprovals(tx, actor("rec")));
    expect(rec.map((p) => p.id)).toEqual(expect.arrayContaining([a.appointmentId, b.appointmentId]));
    expect(rec.find((p) => p.id === a.appointmentId)?.newPatient).toBe(true);
    const doc = await as(clinicA, (tx) => pendingApprovals(tx, actor("d1")));
    expect(doc.some((p) => p.id === a.appointmentId)).toBe(true);
    expect(doc.some((p) => p.id === b.appointmentId)).toBe(false);
    await expect(as(clinicA, (tx) => pendingApprovals(tx, actor("own", clinicA)))).resolves.toBeDefined();
    await expect(
      as(clinicA, (tx) => approveBooking(tx, actor("d1"), b.appointmentId)),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await as(clinicA, (tx) => approveBooking(tx, actor("rec"), a.appointmentId, NOW))).toEqual({
      ok: true,
    });
    expect(await as(clinicA, (tx) => declineBooking(tx, actor("rec"), b.appointmentId))).toEqual({
      ok: true,
    });
    expect(await as(clinicA, (tx) => approveBooking(tx, actor("rec"), a.appointmentId))).toEqual({
      ok: false,
      error: "not_found",
    });
    const rows = await owner.select().from(appointments).where(eq(appointments.clinicId, clinicA));
    expect(rows.find((r) => r.id === a.appointmentId)).toMatchObject({
      status: "confirmed",
      pendingApproval: false,
    });
    expect(rows.find((r) => r.id === b.appointmentId)).toMatchObject({
      status: "cancelled",
      pendingApproval: false,
    });
    const audits = await owner.select().from(auditLog).where(eq(auditLog.entityId, a.appointmentId));
    expect(audits.map((x) => x.action)).toContain("appointment.online_approve");
  });

  it("lets reception mark an online patient verified, once", async () => {
    const d = sunday();
    const r = await book({ startsAt: at("09:00", d) });
    if (!r.ok) throw new Error("setup");
    const [row] = await owner.select().from(appointments).where(eq(appointments.id, r.appointmentId));
    await expect(as(clinicA, (tx) => verifyOnlinePatient(tx, actor("own"), row.patientId))).resolves.toEqual({
      ok: true,
    });
    expect(await as(clinicA, (tx) => verifyOnlinePatient(tx, actor("rec"), row.patientId))).toEqual({
      ok: false,
      error: "not_found",
    });
    const [pt] = await owner.select().from(patients).where(eq(patients.id, row.patientId));
    expect(pt.onlineVerifiedAt).toBeInstanceOf(Date);
  });

  it("owner-only settings: validated, saved, and the page follows them", async () => {
    await expect(
      as(clinicA, (tx) => saveBookingSettings(tx, actor("rec"), clinic.settings)),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(as(clinicA, (tx) => getBookingAdmin(tx, actor("d1")))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(
      await as(clinicA, (tx) =>
        saveBookingSettings(tx, actor("own"), { ...clinic.settings, horizonDays: 0 }),
      ),
    ).toEqual({ ok: false, error: "invalid" });
    expect(
      await as(clinicA, (tx) =>
        saveBookingSettings(tx, actor("own"), { ...clinic.settings, practitionerIds: [uuidv7()] }),
      ),
    ).toEqual({ ok: false, error: "practitioner_not_found" });
    expect(
      await as(clinicA, (tx) => saveBookingSettings(tx, actor("own"), { ...clinic.settings, bufferMin: 15 })),
    ).toEqual({ ok: true });
    const admin = await as(clinicA, (tx) => getBookingAdmin(tx, actor("own")));
    expect(admin.settings.bufferMin).toBe(15);
    expect(await as(clinicA, (tx) => setServiceBookable(tx, actor("own"), hidden, true))).toEqual({
      ok: true,
    });
    expect((await as(clinicA, (tx) => publicOptions(tx, clinic))).services.map((s) => s.id)).toContain(
      hidden,
    );
    await as(clinicA, (tx) => setServiceBookable(tx, actor("own"), hidden, false));
    await as(clinicA, (tx) => saveBookingSettings(tx, actor("own"), { ...clinic.settings, bufferMin: 0 }));
  });

  it("hides prices from patients per clinic: one clinic's switch never touches another", async () => {
    const r = await book({ startsAt: at("09:00", sunday()) });
    if (!r.ok) throw new Error("setup");
    const slugA = `bk-${clinicA.slice(-8)}`;
    const slugB = `bl-${clinicB.slice(-8)}`;
    expect(clinic.settings.showPrices).toBe(true);
    expect((await as(clinicA, (tx) => publicOptions(tx, clinic))).services[0].priceFils).not.toBeNull();

    expect(
      await as(clinicA, (tx) =>
        saveBookingSettings(tx, actor("own"), { ...clinic.settings, showPrices: false }),
      ),
    ).toEqual({ ok: true });
    const hiddenA = (await loadPublicClinic(slugA, app))!;
    expect(hiddenA.settings.showPrices).toBe(false);
    const opts = await as(clinicA, (tx) => publicOptions(tx, hiddenA));
    expect(opts.services.length).toBeGreaterThan(0);
    expect(opts.services.every((s) => s.priceFils === null)).toBe(true);
    expect((await as(clinicA, (tx) => bookingByToken(tx, hiddenA, r.token, NOW)))?.priceFils).toBeNull();
    // Clinic B keeps its own setting.
    expect((await loadPublicClinic(slugB, app))!.settings.showPrices).toBe(true);
    // Clinic A's owner can't write clinic B's row (RLS): B's settings stay untouched.
    await as(clinicA, (tx) =>
      tx
        .update(clinics)
        .set({ settings: { booking: { enabled: true, showPrices: false } } })
        .where(eq(clinics.id, clinicB)),
    );
    expect((await loadPublicClinic(slugB, app))!.settings.showPrices).toBe(true);

    await as(clinicA, (tx) => saveBookingSettings(tx, actor("own"), clinic.settings));
    expect((await loadPublicClinic(slugA, app))!.settings.showPrices).toBe(true);
  });

  it("counts rate-limit hits per key and window", async () => {
    const key = `book:test:${uuidv7()}`;
    const t0 = new Date("2031-01-01T10:00:10Z");
    const hits = [];
    for (let i = 0; i < 4; i++) hits.push(await allow(app, key, 3, 60, t0));
    expect(hits).toEqual([true, true, true, false]);
    expect(await allow(app, key, 3, 60, new Date("2031-01-01T10:01:10Z"))).toBe(true); // next window
    expect(await allow(app, `${key}x`, 3, 60, t0)).toBe(true); // another key
    await owner.execute(sql`delete from rate_limits where key like ${`${key}%`}`);
  });
  it("books several services as one visit, and keeps them all when the patient moves it", async () => {
    const second = uuidv7();
    await owner.insert(services).values({
      id: second,
      clinicId: clinicA,
      nameAr: "تنظيف",
      durationMin: 20,
      priceFils: 10_000,
      isBookableOnline: true,
    });
    const d = "2031-03-10"; // a Monday nothing else uses, inside the horizon
    // A service that isn't bookable online can't ride along.
    expect(await book({ startsAt: at("09:00", d), extraServiceIds: [hidden] })).toEqual({
      ok: false,
      error: "slot_taken",
    });
    // 50 minutes don't fit after 12:30 in a day that closes at 13:00.
    expect(await book({ startsAt: at("12:30", d), extraServiceIds: [second] })).toMatchObject({ ok: false });
    const res = await book({ startsAt: at("09:00", d), extraServiceIds: [second, second, svc] });
    if (!res.ok) throw new Error(res.error);
    const [row] = await owner.select().from(appointments).where(eq(appointments.id, res.appointmentId));
    expect(row.extraServiceIds).toEqual([second]);
    expect(row.endsAt.getTime() - row.startsAt.getTime()).toBe(50 * 60_000);
    const mine = await as(clinicA, (tx) => bookingByToken(tx, clinic, res.token, NOW));
    expect(mine).toMatchObject({ serviceNameAr: "فحص + تنظيف", priceFils: 25_000 });
    const waiting = await as(clinicA, (tx) => pendingApprovals(tx, actor("rec")));
    expect(waiting.find((w) => w.id === res.appointmentId)?.serviceNameAr).toBe("فحص + تنظيف");
    expect(
      await as(clinicA, (tx) => changeByToken(tx, clinic, res.token, at("11:00", d), null, NOW)),
    ).toEqual({ ok: true });
    const [moved] = await owner.select().from(appointments).where(eq(appointments.id, res.appointmentId));
    expect(moved.endsAt.getTime() - moved.startsAt.getTime()).toBe(50 * 60_000);
  });
});

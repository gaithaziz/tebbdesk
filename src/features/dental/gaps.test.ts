import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelAppointment, createAppointment, flowAppointment } from "@/features/appointments/service";
import { addItemToLatestPlan, listPlans, setItemStatus } from "@/features/plans/service";
import { createDb, runAsTenant, type Db } from "@/server/db";
import { purgeClinics } from "@/server/db/test-cleanup";
import {
  auditLog,
  branches,
  clinics,
  files,
  members,
  orders,
  patients,
  planItems,
  services,
  users,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { localToUtc } from "@/lib/tz";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { createLabOrder, listLabOrders, listToothFiles, setLabDate, type Actor } from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

describe.skipIf(!appUrl || !ownerUrl)(
  "dental gaps: lab orders, tooth files, plan items (real Postgres)",
  () => {
    let owner: Db;
    let app: Db;
    const clinicA = uuidv7();
    const clinicB = uuidv7();
    const ids = { doc: uuidv7(), rec: uuidv7() };
    const userIds = { doc: uuidv7(), rec: uuidv7() };
    const roles: Record<keyof typeof ids, RoleKey> = { doc: "doctor", rec: "receptionist" };
    const actor = (k: keyof typeof ids, clinicId = clinicA): Actor => ({
      clinicId,
      userId: userIds[k],
      memberId: ids[k],
      role: roles[k],
    });
    const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
      runAsTenant(app, clinicId, fn);
    const patient = uuidv7();
    const service = uuidv7();
    let slot = 0;
    const appt = async () => {
      const start = new Date(localToUtc("2031-03-02", 9 * 60).getTime() + slot++ * 3_600_000);
      return as(clinicA, (tx) =>
        createAppointment(tx, actor("doc"), {
          patientId: patient,
          serviceId: service,
          practitionerId: ids.doc,
          startsAt: start,
        }),
      );
    };

    beforeAll(async () => {
      owner = createDb(ownerUrl!, { max: 1 });
      app = createDb(appUrl!, { max: 2 });
      await migrate(owner, { migrationsFolder: "./drizzle" });
      await owner.insert(clinics).values([
        { id: clinicA, slug: `da-${clinicA.slice(-8)}`, nameAr: "أ" },
        { id: clinicB, slug: `db-${clinicB.slice(-8)}`, nameAr: "ب" },
      ]);
      await owner.insert(branches).values({ clinicId: clinicA, name: "ف" });
      await owner
        .insert(users)
        .values(Object.entries(userIds).map(([k, id]) => ({ id, name: k, email: `${id}@t.test` })));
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
      await owner.insert(patients).values({
        id: patient,
        clinicId: clinicA,
        fileNo: 1,
        nameAr: "مريض",
        phone: "+962793000001",
        phoneKey: "793000001",
      });
      await owner
        .insert(services)
        .values({ id: service, clinicId: clinicA, nameAr: "حشوة", durationMin: 30, priceFils: 35_000 });
    });

    afterAll(async () => {
      await purgeClinics(owner, [clinicA, clinicB]);
      await owner.execute(
        sql`delete from users where id in (${sql.join(
          Object.values(userIds).map((u) => sql`${u}`),
          sql`, `,
        )})`,
      );
      await owner.$client.end();
      await app.$client.end();
    });

    it("records lab work with a lab and a tooth; only chart writers may, reception can't even read", async () => {
      const made = await as(clinicA, (tx) =>
        createLabOrder(tx, actor("doc"), {
          patientId: patient,
          name: "تاج خزفي",
          labName: "مختبر النور",
          tooth: "36",
          dueOn: "2031-03-20",
        }),
      );
      expect(made.ok).toBe(true);
      // Its own type, so it never mixes with blood tests (`lab`).
      const kinds = await as(clinicA, (tx) =>
        tx.select({ type: orders.type }).from(orders).where(eq(orders.patientId, patient)),
      );
      expect(kinds.every((o) => o.type === "dental_lab")).toBe(true);
      for (const bad of [{ name: " " }, { tooth: "x".repeat(41) }, { dueOn: "2031-02-31" }])
        expect(
          await as(clinicA, (tx) =>
            createLabOrder(tx, actor("doc"), {
              patientId: patient,
              name: "x",
              labName: null,
              tooth: null,
              dueOn: null,
              ...bad,
            }),
          ),
        ).toEqual({ ok: false, error: "invalid" });
      expect(
        await as(clinicA, (tx) =>
          createLabOrder(tx, actor("doc"), {
            patientId: uuidv7(),
            name: "x",
            labName: null,
            tooth: null,
            dueOn: null,
          }),
        ),
      ).toEqual({ ok: false, error: "not_found" });
      await expect(
        as(clinicA, (tx) =>
          createLabOrder(tx, actor("rec"), {
            patientId: patient,
            name: "x",
            labName: null,
            tooth: null,
            dueOn: null,
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
      await expect(as(clinicA, (tx) => listLabOrders(tx, actor("rec"), patient))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      const list = await as(clinicA, (tx) => listLabOrders(tx, actor("doc"), patient));
      expect(list.find((o) => o.id === (made.ok ? made.id : ""))).toMatchObject({
        labName: "مختبر النور",
        tooth: "36",
        sentOn: null,
        receivedOn: null,
      });
    });

    it("stamps sent then received, in order and only once", async () => {
      const made = await as(clinicA, (tx) =>
        createLabOrder(tx, actor("doc"), {
          patientId: patient,
          name: "جسر",
          labName: null,
          tooth: null,
          dueOn: null,
        }),
      );
      if (!made.ok) throw new Error("setup");
      const stamp = (which: "sent" | "received", day: string) =>
        as(clinicA, (tx) => setLabDate(tx, actor("doc"), made.id, which, day));
      expect(await stamp("received", "2031-03-05")).toEqual({ ok: false, error: "invalid_state" }); // not sent yet
      expect(await stamp("sent", "2031-03-04")).toEqual({ ok: true, id: made.id });
      expect(await stamp("sent", "2031-03-04")).toEqual({ ok: false, error: "invalid_state" });
      expect(await stamp("received", "2031-03-03")).toEqual({ ok: false, error: "invalid_state" }); // before sent
      expect(await stamp("received", "2031-03-10")).toEqual({ ok: true, id: made.id });
      expect(await stamp("received", "2031-03-11")).toEqual({ ok: false, error: "invalid_state" });
      expect(await stamp("sent", "not-a-day")).toEqual({ ok: false, error: "invalid" });
      await expect(
        as(clinicA, (tx) => setLabDate(tx, actor("rec"), made.id, "sent", "2031-03-04")),
      ).rejects.toBeInstanceOf(ForbiddenError);
      const audits = await owner.select().from(auditLog).where(eq(auditLog.entityId, made.id));
      expect(audits.map((a) => a.action).sort()).toEqual([
        "order.create",
        "order.lab_received",
        "order.lab_sent",
      ]);
      expect(JSON.stringify(audits)).not.toContain("جسر");
    });

    it("keeps another clinic's lab orders and tooth files invisible", async () => {
      const b = actor("doc", clinicB);
      expect(await as(clinicB, (tx) => listLabOrders(tx, b, patient))).toEqual([]);
      expect(await as(clinicB, (tx) => listToothFiles(tx, b, patient))).toEqual([]);
    });

    it("lists X-rays attached to a tooth, only uploaded ones, newest first", async () => {
      const base = {
        clinicId: clinicA,
        patientId: patient,
        kind: "xray" as const,
        mime: "image/png",
        sizeBytes: 10,
        uploadedBy: ids.doc,
      };
      await owner.insert(files).values([
        { ...base, storageKey: `k/${uuidv7()}`, tooth: "36", uploadedAt: new Date(), originalName: "a.png" },
        { ...base, storageKey: `k/${uuidv7()}`, tooth: "36", uploadedAt: null },
        { ...base, storageKey: `k/${uuidv7()}`, tooth: null, uploadedAt: new Date() },
      ]);
      const list = await as(clinicA, (tx) => listToothFiles(tx, actor("doc"), patient));
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ tooth: "36", name: "a.png" });
      await expect(as(clinicA, (tx) => listToothFiles(tx, actor("rec"), patient))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });

    it("adds a plan item from a tooth card, opening a plan only when there is none", async () => {
      const item = { phase: 1, description: "تاج", tooth: "36", priceFils: 120_000 };
      expect((await as(clinicA, (tx) => addItemToLatestPlan(tx, actor("doc"), patient, item))).ok).toBe(true);
      expect(
        (
          await as(clinicA, (tx) =>
            addItemToLatestPlan(tx, actor("doc"), patient, {
              ...item,
              description: "حشوة",
              tooth: "upper left 4",
            }),
          )
        ).ok,
      ).toBe(true);
      const plans = await as(clinicA, (tx) => listPlans(tx, actor("doc"), patient));
      expect(plans).toHaveLength(1);
      expect(plans[0].items.map((i) => i.description).sort()).toEqual(["تاج", "حشوة"]);
      expect(
        await as(clinicA, (tx) =>
          addItemToLatestPlan(tx, actor("doc"), patient, { ...item, description: " " }),
        ),
      ).toEqual({ ok: false, error: "invalid" });
      await expect(
        as(clinicA, (tx) => addItemToLatestPlan(tx, actor("rec"), patient, item)),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("a booked plan item follows its visit: done when finished, back to planned when cancelled", async () => {
      const plans = await as(clinicA, (tx) => listPlans(tx, actor("doc"), patient));
      const [a, b] = plans[0].items;
      const first = await appt();
      const second = await appt();
      if (!first.ok || !second.ok) throw new Error("setup");
      await as(clinicA, (tx) => setItemStatus(tx, actor("doc"), a.id, "booked", { appointmentId: first.id }));
      await as(clinicA, (tx) =>
        setItemStatus(tx, actor("doc"), b.id, "booked", { appointmentId: second.id }),
      );
      const shown = await as(clinicA, (tx) => listPlans(tx, actor("doc"), patient));
      expect(shown[0].items.find((i) => i.id === a.id)?.appointmentStartsAt).toBeInstanceOf(Date);
      // Finish the first visit: its item is done.
      await as(clinicA, (tx) => flowAppointment(tx, actor("doc"), first.id, "arrive"));
      await as(clinicA, (tx) => flowAppointment(tx, actor("doc"), first.id, "call_in"));
      await as(clinicA, (tx) => flowAppointment(tx, actor("doc"), first.id, "end_session"));
      // Cancel the second: its item is planned again and free to book.
      await as(clinicA, (tx) => cancelAppointment(tx, actor("doc"), second.id));
      const rows = await owner.select().from(planItems).where(eq(planItems.patientId, patient));
      expect(rows.find((r) => r.id === a.id)).toMatchObject({ status: "done" });
      expect(rows.find((r) => r.id === a.id)?.doneAt).toBeInstanceOf(Date);
      expect(rows.find((r) => r.id === b.id)).toMatchObject({ status: "planned", appointmentId: null });
    });
  },
);

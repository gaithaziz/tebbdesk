import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import { auditLog, branches, clinics, services } from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import type { RoleKey } from "@/server/permissions/matrix";
import { normalizeHours } from "./hours";
import { serviceSchema } from "./schemas";
import {
  createService,
  ForbiddenError,
  getBranchHours,
  listServices,
  saveBranchHours,
  setServiceActive,
  updateService,
  type Actor,
} from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

describe("service schema", () => {
  it("stores the price as integer fils and accepts Arabic digits", () => {
    expect(serviceSchema.parse({ nameAr: "حشوة", durationMin: "45", price: "35" }).price).toBe(35000);
    expect(serviceSchema.parse({ nameAr: "حشوة", durationMin: 45, price: "٣٥٫٥" }).price).toBe(35500);
  });
  it("rejects bad prices and durations", () => {
    expect(serviceSchema.safeParse({ nameAr: "حشوة", durationMin: 45, price: "abc" }).success).toBe(false);
    expect(serviceSchema.safeParse({ nameAr: "حشوة", durationMin: 2, price: "10" }).success).toBe(false);
    expect(serviceSchema.safeParse({ nameAr: "حشوة", durationMin: 45, price: "1.2345" }).success).toBe(false);
  });
});

describe.skipIf(!appUrl || !ownerUrl)("services and hours (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicA = uuidv7();
  const clinicB = uuidv7();
  const actor = (clinicId: string, role: RoleKey): Actor => ({
    clinicId,
    userId: "u1",
    memberId: uuidv7(),
    role,
  });
  const as = <T>(clinicId: string, fn: Parameters<typeof runAsTenant<T>>[2]) =>
    runAsTenant(app, clinicId, fn);
  const input = (over = {}) =>
    serviceSchema.parse({ nameAr: "تنظيف", durationMin: 30, price: "25", ...over });

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values([
      { id: clinicA, slug: `sa-${clinicA.slice(-8)}`, nameAr: "عيادة أ" },
      { id: clinicB, slug: `sb-${clinicB.slice(-8)}`, nameAr: "عيادة ب" },
    ]);
    await owner.insert(branches).values({ clinicId: clinicA, name: "الفرع" });
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.delete(auditLog).where(sql`clinic_id in (${clinicA}, ${clinicB})`);
    await owner.delete(services).where(sql`clinic_id in (${clinicA}, ${clinicB})`);
    await owner.delete(branches).where(sql`clinic_id in (${clinicA}, ${clinicB})`);
    await owner.delete(clinics).where(sql`id in (${clinicA}, ${clinicB})`);
    await owner.$client.end();
    await app.$client.end();
  });

  it("owner creates, edits and deactivates a service; the price is stored in fils", async () => {
    const o = actor(clinicA, "owner");
    const id = await as(clinicA, (tx) => createService(tx, o, input()));
    expect(
      await as(clinicA, (tx) => updateService(tx, o, id, input({ price: "27.5", durationMin: 40 }))),
    ).toBe(true);
    expect(await as(clinicA, (tx) => setServiceActive(tx, o, id, false))).toBe(true);
    const [row] = await as(clinicA, (tx) => listServices(tx, o));
    expect(row).toMatchObject({ priceFils: 27500, durationMin: 40, active: false });
    const actions = (
      await owner
        .select()
        .from(auditLog)
        .where(sql`clinic_id = ${clinicA}`)
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "settings.service.create",
        "settings.service.update",
        "settings.service.deactivate",
      ]),
    );
  });

  it("refuses every other role, on read and write", async () => {
    for (const role of ["doctor", "receptionist", "accountant", "assistant"] as RoleKey[]) {
      const a = actor(clinicA, role);
      await expect(as(clinicA, (tx) => listServices(tx, a))).rejects.toBeInstanceOf(ForbiddenError);
      await expect(as(clinicA, (tx) => createService(tx, a, input()))).rejects.toBeInstanceOf(ForbiddenError);
      await expect(as(clinicA, (tx) => getBranchHours(tx, a))).rejects.toBeInstanceOf(ForbiddenError);
      await expect(as(clinicA, (tx) => saveBranchHours(tx, a, normalizeHours({})))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    }
  });

  it("saves branch hours, closed days omitted, and reads them back", async () => {
    const o = actor(clinicA, "owner");
    const hours = normalizeHours({
      sat: [
        ["09:00", "13:00"],
        ["14:00", "17:00"],
      ],
      sun: [["09:00", "13:00"]],
    });
    expect(await as(clinicA, (tx) => saveBranchHours(tx, o, hours))).toBe(true);
    const back = await as(clinicA, (tx) => getBranchHours(tx, o));
    expect(back?.hours.sat).toHaveLength(2);
    expect(back?.hours.mon).toEqual([]);
    const [raw] = await owner
      .select()
      .from(branches)
      .where(sql`clinic_id = ${clinicA}`);
    expect(Object.keys(raw.workingHours).sort()).toEqual(["sat", "sun"]);
  });

  it("returns null hours for a clinic with no branch", async () => {
    expect(await as(clinicB, (tx) => getBranchHours(tx, actor(clinicB, "owner")))).toBeNull();
  });

  it("isolates clinics: B sees none of A's services and can't touch them", async () => {
    const b = actor(clinicB, "owner");
    expect(await as(clinicB, (tx) => listServices(tx, b))).toEqual([]);
    const [aRow] = await owner
      .select()
      .from(services)
      .where(sql`clinic_id = ${clinicA}`);
    expect(await as(clinicB, (tx) => updateService(tx, b, aRow.id, input()))).toBe(false);
    await expect(
      as(clinicB, (tx) =>
        tx.insert(services).values({ clinicId: clinicA, nameAr: "تسلل", durationMin: 10, priceFils: 1000 }),
      ),
    ).rejects.toThrow();
    expect(await as(clinicB, (tx) => tx.select().from(services))).toEqual([]);
  });
});

describe("service price", () => {
  it("takes an empty box or 0 as a free service, and still refuses words", () => {
    const price = (v: string) =>
      serviceSchema.safeParse({ nameAr: "فحص", durationMin: 15, price: v, isBookableOnline: true });
    expect([price(""), price("0"), price("٠")].map((r) => r.data?.price)).toEqual([0, 0, 0]);
    expect(price("مجاني").success).toBe(false);
  });
});

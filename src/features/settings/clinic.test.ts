import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import { branches, clinics } from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { ForbiddenError } from "@/server/permissions/errors";
import { dismissSetup, getIdentity, identitySchema, saveIdentity, setupProgress } from "./clinic";
import type { Actor } from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;

describe.skipIf(!appUrl || !ownerUrl)("clinic identity and setup (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicId = uuidv7();
  const user = uuidv7();
  const asOwner: Actor = { clinicId, userId: user, memberId: uuidv7(), role: "owner" };
  const asReceptionist: Actor = { ...asOwner, role: "receptionist" };
  const inClinic = <T>(fn: Parameters<typeof runAsTenant<T>>[2]) => runAsTenant(app, clinicId, fn);

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 1 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(clinics).values({ id: clinicId, slug: `id-${clinicId.slice(-8)}`, nameAr: "عيادة" });
    await owner.insert(branches).values({ clinicId, name: "الرئيسي" });
  });
  afterAll(async () => {
    if (!owner) return;
    await owner.execute(sql`delete from audit_log where clinic_id = ${clinicId}`);
    await owner.delete(branches).where(eq(branches.clinicId, clinicId));
    await owner.delete(clinics).where(eq(clinics.id, clinicId));
    await Promise.all([owner.$client.end(), app.$client.end()]);
  });

  it("is owner only", async () => {
    await expect(inClinic((tx) => getIdentity(tx, asReceptionist))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("validates colour, link and phone", () => {
    const ok = { nameAr: "ع", brandColor: "#112233", bookingEnabled: false };
    expect(identitySchema.safeParse(ok).success).toBe(true);
    expect(identitySchema.safeParse({ ...ok, brandColor: "red" }).success).toBe(false);
    expect(identitySchema.safeParse({ ...ok, mapUrl: "http://x" }).success).toBe(false);
    expect(identitySchema.safeParse({ ...ok, phone: "123" }).success).toBe(false);
  });

  it("does not allow a stale identity payload to activate booking", async () => {
    const input = identitySchema.parse({ nameAr: "عيادة", brandColor: "#112233", bookingEnabled: true });
    await inClinic((tx) => saveIdentity(tx, asOwner, input));
    expect((await inClinic((tx) => getIdentity(tx, asOwner))).bookingEnabled).toBe(false);
  });
  it("saves identity and branch details and tracks setup progress", async () => {
    let p = await inClinic((tx) => setupProgress(tx, asOwner));
    expect(p.steps.find((s) => s.key === "identity")?.done).toBe(false);
    const booking = { enabled: true, requireApproval: false, showPrices: true };
    await owner.update(clinics).set({ settings: { booking } }).where(eq(clinics.id, clinicId));
    await inClinic((tx) =>
      saveIdentity(tx, asOwner, {
        nameAr: "عيادة النور",
        nameEn: "Al Noor",
        brandColor: "#1F5FBF",
        address: "عمّان",
        mapUrl: "https://maps.example/x",
        phone: "0791234567",
      }),
    );
    const [stored] = await owner.select().from(clinics).where(eq(clinics.id, clinicId));
    expect(stored.settings.booking).toEqual(booking);
    expect(p.hasPractitioner).toBe(false);
    const id = await inClinic((tx) => getIdentity(tx, asOwner));
    expect(id).toMatchObject({
      nameAr: "عيادة النور",
      brandColor: "#1F5FBF",
      phone: "+962791234567",
      bookingEnabled: true,
    });
    p = await inClinic((tx) => setupProgress(tx, asOwner));
    expect(p.steps.find((s) => s.key === "identity")?.done).toBe(true);
    expect(p.steps.find((s) => s.key === "booking")?.done).toBe(true);
    expect(p.dismissed).toBe(false);
    await inClinic((tx) => dismissSetup(tx, asOwner));
    expect((await inClinic((tx) => setupProgress(tx, asOwner))).dismissed).toBe(true);
    // Saving again keeps the dismissal.
    expect((await inClinic((tx) => getIdentity(tx, asOwner))).setupDismissed).toBe(true);
  });
});

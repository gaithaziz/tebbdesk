import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import { auditLog, clinics, members, users, whatsappConnections } from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { ForbiddenError } from "@/server/permissions/errors";
import { encryptSecret } from "@/server/secrets";
import { FakeProvider } from "@/server/whatsapp/fake";
import { MersalProvider } from "@/server/whatsapp/mersal";
import { sendingState } from "./connection";
import { saveMessaging, type Actor } from "./service";
import { manualListDay } from "@/features/reminders/service";
import { readMessaging } from "./settings";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;
const KEY = Buffer.alloc(32, 9).toString("base64");

describe.skipIf(!appUrl || !ownerUrl)("messaging settings and sending state (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  const clinicId = uuidv7();
  const ids = { owner: uuidv7(), rec: uuidv7() };
  const userIds = { owner: uuidv7(), rec: uuidv7() };
  const as = <T>(fn: Parameters<typeof runAsTenant<T>>[2]) => runAsTenant(app, clinicId, fn);
  const actor = (k: "owner" | "rec", role: Actor["role"]): Actor => ({
    clinicId,
    userId: userIds[k],
    memberId: ids[k],
    role,
  });

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", appUrl!);
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(40));
    vi.stubEnv("WHATSAPP_TOKEN_KEY", KEY);
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 2 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner
      .insert(clinics)
      .values({ id: clinicId, slug: `ms-${clinicId.slice(-8)}`, nameAr: "عيادة", status: "active" });
    await owner.insert(users).values([
      { id: userIds.owner, name: "مالك", email: `${userIds.owner}@test.test` },
      { id: userIds.rec, name: "استقبال", email: `${userIds.rec}@test.test` },
    ]);
    await owner.insert(members).values([
      { id: ids.owner, clinicId, userId: userIds.owner, role: "owner", status: "active" },
      { id: ids.rec, clinicId, userId: userIds.rec, role: "receptionist", status: "active" },
    ]);
  });

  afterAll(async () => {
    if (!owner) return;
    vi.unstubAllEnvs();
    await owner.execute(sql`delete from whatsapp_connections where clinic_id = ${clinicId}`);
    await owner.delete(auditLog).where(eq(auditLog.clinicId, clinicId));
    await owner.delete(members).where(eq(members.clinicId, clinicId));
    await owner.delete(users).where(sql`id in (${userIds.owner}, ${userIds.rec})`);
    await owner.delete(clinics).where(eq(clinics.id, clinicId));
    await owner.$client.end();
    await app.$client.end();
  });

  it("lets the owner save timing choices (audited), refuses reception and bad values", async () => {
    const good = {
      reminder: { enabled: true, first: { kind: "days", days: 2 }, second: 2, sendAt: "17:30" },
      followup: {
        enabled: true,
        delay: { kind: "nextMorning" },
        includeNextVisit: false,
        amount: "when_owed",
      },
      quietHours: { from: "22:00", to: "07:00" },
    };
    expect(await as((tx) => saveMessaging(tx, actor("owner", "owner"), good))).toEqual({ ok: true });
    const [row] = await owner.select({ s: clinics.settings }).from(clinics).where(eq(clinics.id, clinicId));
    expect(readMessaging(row.s).reminder.first).toEqual({ kind: "days", days: 2 });
    expect(readMessaging(row.s).followup.amount).toBe("when_owed");
    const audits = await owner
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "settings.messaging.update"));
    expect(audits.find((a) => a.clinicId === clinicId)?.reason).toContain("reminder");
    await expect(as((tx) => saveMessaging(tx, actor("rec", "receptionist"), good))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(
      await as((tx) => saveMessaging(tx, actor("owner", "owner"), { reminder: { sendAt: "99:99" } })),
    ).toEqual({
      ok: false,
      error: "invalid",
    });
  });

  it("keeps other settings (the wording) when the timing is saved", async () => {
    await owner
      .update(clinics)
      .set({ settings: { reminderText: "نص {date} {time}" } })
      .where(eq(clinics.id, clinicId));
    await as((tx) => saveMessaging(tx, actor("owner", "owner"), {}));
    const [row] = await owner.select({ s: clinics.settings }).from(clinics).where(eq(clinics.id, clinicId));
    expect((row.s as Record<string, unknown>).reminderText).toBe("نص {date} {time}");
  });

  it("says why a clinic is not sending automatically, in order", async () => {
    const fake = new FakeProvider();
    const providerFor = (n: "mersal" | "fake") => (n === "fake" ? fake : new MersalProvider());
    expect(await as((tx) => sendingState(tx, clinicId, providerFor))).toEqual({
      active: false,
      reason: "manual",
    });
    await owner.update(clinics).set({ whatsappMode: "automatic" }).where(eq(clinics.id, clinicId));
    expect(await as((tx) => sendingState(tx, clinicId, providerFor))).toEqual({
      active: false,
      reason: "no_key",
    });
    await owner.insert(whatsappConnections).values({
      clinicId,
      provider: "mersal",
      tokenEncrypted: encryptSecret("a-real-looking-key", KEY),
      keyHint: "-key",
    });
    expect(await as((tx) => sendingState(tx, clinicId, providerFor))).toEqual({
      active: false,
      reason: "provider_not_ready",
    });
    await owner
      .update(whatsappConnections)
      .set({ provider: "fake" })
      .where(eq(whatsappConnections.clinicId, clinicId));
    const ok = await as((tx) => sendingState(tx, clinicId, providerFor));
    expect(ok.active).toBe(true);
    await owner
      .update(whatsappConnections)
      .set({ status: "error" })
      .where(eq(whatsappConnections.clinicId, clinicId));
    expect(await as((tx) => sendingState(tx, clinicId, providerFor))).toEqual({
      active: false,
      reason: "connection_error",
    });
    // A key that can't be decrypted (wrong server key) is a connection error, not a crash.
    await owner
      .update(whatsappConnections)
      .set({
        status: "connected",
        tokenEncrypted: encryptSecret("k", Buffer.alloc(32, 1).toString("base64")),
      })
      .where(eq(whatsappConnections.clinicId, clinicId));
    expect(await as((tx) => sendingState(tx, clinicId, providerFor))).toEqual({
      active: false,
      reason: "connection_error",
    });
  });

  it("the manual reminder list follows the days-before choice and is off when automatic works or reminders are off", async () => {
    await owner.execute(sql`delete from whatsapp_connections where clinic_id = ${clinicId}`);
    await owner.update(clinics).set({ whatsappMode: "manual", settings: {} }).where(eq(clinics.id, clinicId));
    expect(await as((tx) => manualListDay(tx, clinicId, "2030-01-05"))).toBe("2030-01-06");
    await owner
      .update(clinics)
      .set({ settings: { messaging: { reminder: { first: { kind: "days", days: 2 } } } } })
      .where(eq(clinics.id, clinicId));
    expect(await as((tx) => manualListDay(tx, clinicId, "2030-01-05"))).toBe("2030-01-07");
    await owner
      .update(clinics)
      .set({ settings: { messaging: { reminder: { enabled: false } } } })
      .where(eq(clinics.id, clinicId));
    expect(await as((tx) => manualListDay(tx, clinicId, "2030-01-05"))).toBeNull();
  });
});

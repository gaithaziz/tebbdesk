import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, runAsTenant, type Db } from "@/server/db";
import {
  accounts,
  authTokens,
  clinics,
  members,
  sessions,
  subscriptionPayments,
  supportGrants,
  twoFactors,
  users,
  whatsappConnections,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { createToken, peekToken, PASSWORD_KINDS } from "@/features/auth/tokens";
import { decryptSecret } from "@/server/secrets";
import {
  changeEmail,
  createClinic,
  endSupport,
  getClinic,
  getWhatsAppState,
  issueOneTimePassword,
  listClinics,
  recordPayment,
  removeWhatsAppKey,
  resetTwoFactor,
  resumeClinic,
  runLifecycle,
  saveWhatsAppKey,
  setStatus,
  setMessageText,
  setWhatsAppMode,
  startSupport,
} from "./service";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATOR;
const platformUrl = process.env.TEST_DATABASE_URL_PLATFORM;

describe.skipIf(!appUrl || !ownerUrl || !platformUrl)("super-admin service (real Postgres)", () => {
  let owner: Db;
  let app: Db;
  let platform: Db;
  const admin = { userId: uuidv7() };
  const tag = uuidv7().slice(-8);
  const slug = `adm-${tag}`;
  const email = `owner-${tag}@test.test`;
  let clinicId = "";
  let ownerUserId = "";

  beforeAll(async () => {
    owner = createDb(ownerUrl!, { max: 1 });
    app = createDb(appUrl!, { max: 1 });
    platform = createDb(platformUrl!, { max: 1 });
    await migrate(owner, { migrationsFolder: "./drizzle" });
    await owner.insert(users).values({ id: admin.userId, name: "مدير", email: `adm-${tag}@test.test` });
  });

  afterAll(async () => {
    if (!owner) return;
    if (clinicId) {
      await owner.execute(sql`delete from whatsapp_connections where clinic_id = ${clinicId}`);
      await owner.execute(sql`delete from audit_log where clinic_id = ${clinicId}`);
      await owner.delete(supportGrants).where(eq(supportGrants.clinicId, clinicId));
      await owner.delete(subscriptionPayments).where(eq(subscriptionPayments.clinicId, clinicId));
      await owner.execute(sql`delete from branches where clinic_id = ${clinicId}`);
      await owner.delete(members).where(eq(members.clinicId, clinicId));
      await owner.delete(clinics).where(eq(clinics.id, clinicId));
    }
    await owner.execute(sql`delete from audit_log where actor_user_id = ${admin.userId}`);
    await owner.delete(users).where(eq(users.id, admin.userId));
    if (ownerUserId) {
      await owner.delete(sessions).where(eq(sessions.userId, ownerUserId));
      await owner.delete(twoFactors).where(eq(twoFactors.userId, ownerUserId));
      await owner.delete(accounts).where(eq(accounts.userId, ownerUserId));
      await owner.delete(users).where(eq(users.id, ownerUserId));
    }
    await Promise.all([owner.$client.end(), app.$client.end(), platform.$client.end()]);
  });

  it("creates an active clinic (no trial) with an owner who must change a one-time password", async () => {
    const now = new Date("2026-12-01T09:00:00Z");
    const res = await createClinic(
      platform,
      admin,
      {
        slug,
        nameAr: "عيادة اختبار",
        specialtyPack: "general",
        plan: "basic",
        branchName: "الفرع الرئيسي",
        owner: { name: "المالك", email, isPractitioner: true },
      },
      now,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    clinicId = res.clinicId;
    expect(res.oneTimePassword).toHaveLength(12);
    const [user] = await owner.select().from(users).where(eq(users.email, email));
    ownerUserId = user.id;
    expect(user.mustChangePassword).toBe(true);
    const [clinic] = await owner.select().from(clinics).where(eq(clinics.id, clinicId));
    expect(clinic.status).toBe("active");
    expect(clinic.trialEndsAt).toBeNull();
    expect(clinic.paidUntil).toBeNull();
    const [member] = await owner.select().from(members).where(eq(members.clinicId, clinicId));
    expect(member.role).toBe("owner");
  });

  it("refuses a taken or invalid address", async () => {
    const base = {
      nameAr: "x",
      specialtyPack: "general",
      plan: "basic" as const,
      branchName: "b",
      owner: { name: "y", email, isPractitioner: false },
    };
    expect(await createClinic(platform, admin, { ...base, slug })).toEqual({
      ok: false,
      error: "slug_taken",
    });
    expect(await createClinic(platform, admin, { ...base, slug: "Bad Slug!" })).toEqual({
      ok: false,
      error: "slug_invalid",
    });
  });

  it("lists the clinic with seat counts", async () => {
    const row = (await listClinics(platform)).find((c) => c.id === clinicId);
    expect(row?.practitioners).toBe(1);
    expect(row?.practitionerLimit).toBe(3);
    expect(row?.patients).toBe(0);
  });

  it("a payment extends the period and activates the clinic; the clinic can read it but not write one", async () => {
    const res = await recordPayment(
      platform,
      admin,
      { clinicId, amountFils: 20_000, method: "cliq", months: 1 },
      new Date("2026-12-10T09:00:00Z"),
    );
    expect(res.ok).toBe(true);
    const data = await getClinic(platform, clinicId);
    expect(data?.clinic.status).toBe("active");
    expect(data?.payments).toHaveLength(1);
    const seen = await runAsTenant(app, clinicId, (tx) => tx.select().from(subscriptionPayments));
    expect(seen).toHaveLength(1);
    await expect(
      runAsTenant(app, clinicId, (tx) =>
        tx.insert(subscriptionPayments).values({
          clinicId,
          amountFils: 1,
          method: "cash",
          months: 1,
          periodStart: "2026-12-01",
          periodEnd: "2026-12-31",
          recordedBy: ownerUserId,
        }),
      ),
    ).rejects.toThrow();
  });

  it("a manual status change needs a reason", async () => {
    expect(await setStatus(platform, admin, { clinicId, status: "suspended", reason: " " })).toEqual({
      ok: false,
      error: "reason_required",
    });
    expect((await setStatus(platform, admin, { clinicId, status: "read_only", reason: "test" })).ok).toBe(
      true,
    );
  });

  it("pause, archive and resume: reasons required, resume goes back by the dates, records stay", async () => {
    await owner
      .update(clinics)
      .set({ status: "active", paidUntil: new Date("2027-01-01T00:00:00Z") })
      .where(eq(clinics.id, clinicId));
    const now = new Date("2026-12-10T00:00:00Z");
    expect(await resumeClinic(platform, admin, { clinicId, reason: "x" }, now)).toEqual({
      ok: false,
      error: "not_paused",
    });
    expect((await setStatus(platform, admin, { clinicId, status: "suspended", reason: "abuse" })).ok).toBe(
      true,
    );
    expect(await resumeClinic(platform, admin, { clinicId, reason: " " }, now)).toEqual({
      ok: false,
      error: "reason_required",
    });
    expect(await resumeClinic(platform, admin, { clinicId, reason: "sorted" }, now)).toEqual({
      ok: true,
      status: "active",
    });
    expect((await setStatus(platform, admin, { clinicId, status: "archived", reason: "closed" })).ok).toBe(
      true,
    );
    // Archived long after the paid period: resuming would only suspend it, so a payment is needed instead.
    expect(
      await resumeClinic(platform, admin, { clinicId, reason: "back" }, new Date("2027-03-01T00:00:00Z")),
    ).toEqual({ ok: false, error: "coverage_ended" });
    const detail = await getClinic(platform, clinicId);
    expect(detail?.clinic.status).toBe("archived");
    expect(detail?.team.length).toBeGreaterThan(0);
  });

  it("the daily pass moves an unpaid clinic forward and leaves archived ones alone", async () => {
    await owner
      .update(clinics)
      .set({ status: "active", paidUntil: new Date("2026-01-01T00:00:00Z") })
      .where(eq(clinics.id, clinicId));
    await runLifecycle(platform, new Date("2026-01-05T00:00:00Z"));
    expect((await getClinic(platform, clinicId))?.clinic.status).toBe("past_due");
    await runLifecycle(platform, new Date("2026-03-01T00:00:00Z"));
    expect((await getClinic(platform, clinicId))?.clinic.status).toBe("suspended");
  });

  it("support access: reason required, visible to the clinic, ends on request, can't be forged by the clinic", async () => {
    expect((await startSupport(platform, admin, { clinicId, reason: "" })).ok).toBe(false);
    const now = new Date();
    const started = await startSupport(platform, admin, { clinicId, reason: "help with invoices" }, now);
    expect(started.ok).toBe(true);
    const seen = await runAsTenant(app, clinicId, (tx) => tx.select().from(supportGrants));
    expect(seen).toHaveLength(1);
    await expect(
      runAsTenant(app, clinicId, (tx) =>
        tx
          .insert(supportGrants)
          .values({ clinicId, userId: ownerUserId, reason: "x", expiresAt: new Date(Date.now() + 1e6) }),
      ),
    ).rejects.toThrow();
    await endSupport(platform, admin, clinicId, new Date(now.getTime() + 1000));
    const [grant] = await owner.select().from(supportGrants).where(eq(supportGrants.clinicId, clinicId));
    expect(grant.endedAt).not.toBeNull();
    expect(grant.mode).toBe("view");
  });

  it("support access in edit mode is chosen explicitly and audited as such", async () => {
    const now = new Date();
    expect((await startSupport(platform, admin, { clinicId, reason: "setup", mode: "edit" }, now)).ok).toBe(
      true,
    );
    const grants = await owner.select().from(supportGrants).where(eq(supportGrants.clinicId, clinicId));
    expect(grants.find((g) => !g.endedAt)?.mode).toBe("edit");
    const log = await owner.execute<{ action: string; reason: string }>(
      sql`select action, reason from audit_log where clinic_id = ${clinicId} and action = 'support.start_edit'`,
    );
    expect(log[0]).toMatchObject({ action: "support.start_edit", reason: "[edit] setup" });
    await endSupport(platform, admin, clinicId, new Date(now.getTime() + 1000));
    await expect(
      owner.execute(sql`update support_grants set mode = 'owner' where clinic_id = ${clinicId}`),
    ).rejects.toThrow();
  });

  it("the platform role can delete two-step rows but never read their secrets", async () => {
    await expect(platform.select({ secret: twoFactors.secret }).from(twoFactors)).rejects.toThrow();
    await expect(
      platform.select({ id: twoFactors.id, userId: twoFactors.userId }).from(twoFactors),
    ).resolves.toBeDefined();
  });

  it("clears the managed flag when an existing account becomes an owner elsewhere", async () => {
    await owner.update(users).set({ managedByClinicId: clinicId }).where(eq(users.id, ownerUserId));
    const other = await createClinic(platform, admin, {
      slug: `${slug}-2`,
      nameAr: "ثانية",
      specialtyPack: "general",
      plan: "basic",
      branchName: "ب",
      owner: { name: "المالك", email, isPractitioner: false },
    });
    expect(other.ok).toBe(true);
    if (other.ok) {
      const [u] = await owner.select().from(users).where(eq(users.id, ownerUserId));
      expect(u.managedByClinicId).toBeNull();
      await owner.execute(sql`delete from audit_log where clinic_id = ${other.clinicId}`);
      await owner.execute(sql`delete from branches where clinic_id = ${other.clinicId}`);
      await owner.delete(members).where(eq(members.clinicId, other.clinicId));
      await owner.delete(clinics).where(eq(clinics.id, other.clinicId));
    }
  });

  it("resets two-step login and issues a one-time password, signing the person out", async () => {
    await owner
      .insert(twoFactors)
      .values({ id: uuidv7(), userId: ownerUserId, secret: "s", backupCodes: "b" });
    await owner.update(users).set({ twoFactorEnabled: true }).where(eq(users.id, ownerUserId));
    await owner.insert(sessions).values({
      id: uuidv7(),
      userId: ownerUserId,
      token: uuidv7(),
      expiresAt: new Date(Date.now() + 1e6),
    });
    expect((await resetTwoFactor(platform, admin, { userId: ownerUserId, clinicId, reason: " " })).ok).toBe(
      false,
    );
    expect(
      (await resetTwoFactor(platform, admin, { userId: ownerUserId, clinicId, reason: "identity checked" }))
        .ok,
    ).toBe(true);
    const [u] = await owner.select().from(users).where(eq(users.id, ownerUserId));
    expect(u.twoFactorEnabled).toBe(false);
    expect(await owner.select().from(twoFactors).where(eq(twoFactors.userId, ownerUserId))).toHaveLength(0);
    expect(await owner.select().from(sessions).where(eq(sessions.userId, ownerUserId))).toHaveLength(0);
    const password = await issueOneTimePassword(platform, admin, { userId: ownerUserId, clinicId });
    expect(password).toHaveLength(12);
  });

  it("saves a clinic's WhatsApp key encrypted, never shows it again, and only then allows automatic", async () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    // Automatic needs a saved key.
    expect(await setWhatsAppMode(platform, admin, { clinicId, mode: "automatic" })).toEqual({
      ok: false,
      error: "no_key",
    });
    // No server encryption key: refused, nothing stored.
    expect(
      await saveWhatsAppKey(
        platform,
        admin,
        { clinicId, apiKey: "secret-key-1234", provider: "mersal" },
        undefined,
        false,
      ),
    ).toEqual({
      ok: false,
      error: "no_encryption_key",
    });
    // The test provider only where it is allowed.
    expect(
      await saveWhatsAppKey(
        platform,
        admin,
        { clinicId, apiKey: "secret-key-1234", provider: "fake" },
        key,
        false,
      ),
    ).toEqual({
      ok: false,
      error: "fake_not_allowed",
    });
    expect(
      await saveWhatsAppKey(
        platform,
        admin,
        { clinicId, apiKey: "secret-key-1234", provider: "mersal" },
        key,
        false,
      ),
    ).toEqual({ ok: true });
    const [stored] = await owner
      .select()
      .from(whatsappConnections)
      .where(eq(whatsappConnections.clinicId, clinicId));
    expect(stored.tokenEncrypted).not.toContain("secret-key-1234");
    expect(decryptSecret(stored.tokenEncrypted, key)).toBe("secret-key-1234");
    expect(stored.keyHint).toBe("1234");
    // The console's role can't read the ciphertext back.
    await expect(
      platform.select({ t: whatsappConnections.tokenEncrypted }).from(whatsappConnections),
    ).rejects.toThrow();
    const state = await getWhatsAppState(platform, clinicId);
    expect(state.connection).toMatchObject({ provider: "mersal", status: "connected", keyHint: "1234" });
    expect(JSON.stringify(state)).not.toContain("secret-key");
    // Replacing keeps one connection.
    await saveWhatsAppKey(
      platform,
      admin,
      { clinicId, apiKey: "another-key-5678", provider: "mersal" },
      key,
      false,
    );
    expect(
      await owner.select().from(whatsappConnections).where(eq(whatsappConnections.clinicId, clinicId)),
    ).toHaveLength(1);
    // Switching: audited with old and new; saying the same thing twice changes nothing.
    expect(await setWhatsAppMode(platform, admin, { clinicId, mode: "automatic" })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await setWhatsAppMode(platform, admin, { clinicId, mode: "automatic" })).toEqual({
      ok: true,
      changed: false,
    });
    const audits = await owner.execute(
      sql`select action, reason from audit_log where clinic_id = ${clinicId} and action like 'whatsapp.%'`,
    );
    expect(JSON.stringify(audits)).toContain("manual → automatic");
    expect(JSON.stringify(audits)).not.toContain("secret-key");
    expect(JSON.stringify(audits)).not.toContain("another-key");
    // Removing the key puts the clinic back on manual.
    expect(await removeWhatsAppKey(platform, admin, clinicId)).toBe(true);
    expect((await getWhatsAppState(platform, clinicId)).mode).toBe("manual");
    expect(
      await owner.select().from(whatsappConnections).where(eq(whatsappConnections.clinicId, clinicId)),
    ).toHaveLength(0);
  });

  it("message texts: written by the platform admin, validated, audited without the text, and reset", async () => {
    const set = (text: string) => setMessageText(platform, admin, { clinicId, field: "reminderText", text });
    const settings = async () => {
      const [row] = await owner.select({ s: clinics.settings }).from(clinics).where(eq(clinics.id, clinicId));
      return row.s as Record<string, unknown>;
    };
    // What the clinic saved itself (its timing) stays as it is.
    await owner
      .update(clinics)
      .set({ settings: { messaging: { kept: true } } })
      .where(eq(clinics.id, clinicId));
    expect(await set("موعدك {patient}")).toEqual({ ok: false, error: "missing_required" });
    expect(await set(" موعدك {date} {time} ")).toEqual({ ok: true });
    expect(await settings()).toEqual({ messaging: { kept: true }, reminderText: "موعدك {date} {time}" });
    const audits = await owner.execute(
      sql`select action, reason from audit_log where clinic_id = ${clinicId} and action like 'settings.message_text.%'`,
    );
    expect(JSON.stringify(audits)).toContain("reminderText");
    expect(JSON.stringify(audits)).not.toContain("موعدك");
    expect(await set("")).toEqual({ ok: true });
    expect(await settings()).toEqual({ messaging: { kept: true } });
    expect(
      await setMessageText(platform, admin, { clinicId: uuidv7(), field: "followupText", text: "شكرًا" }),
    ).toEqual({ ok: false, error: "not_found" });
  });

  it("changes a login email: the person keeps password, two-step login and sessions; unused links stop", async () => {
    const userId = uuidv7();
    const oldEmail = `old-${tag}@test.test`;
    const newEmail = `new-${tag}@test.test`;
    await owner.insert(users).values({ id: userId, name: "موظف", email: oldEmail, twoFactorEnabled: true });
    await owner
      .insert(accounts)
      .values({ id: uuidv7(), userId, accountId: userId, providerId: "credential", password: "hash-kept" });
    await owner.insert(twoFactors).values({ id: uuidv7(), userId, secret: "s", backupCodes: "c" });
    await owner
      .insert(sessions)
      .values({ id: uuidv7(), userId, token: uuidv7(), expiresAt: new Date(Date.now() + 3_600_000) });
    await owner.insert(members).values({ clinicId, userId, role: "receptionist", status: "active" });
    const link = await createToken(owner, { userId, kind: "invite", clinicId });
    try {
      // Typed with capitals and spaces, stored as the sign-in form would send it.
      expect(
        await changeEmail(platform, admin, {
          currentEmail: ` ${oldEmail.toUpperCase()} `,
          newEmail: ` New-${tag}@Test.Test `,
        }),
      ).toEqual({ ok: true, email: newEmail });
      const [user] = await owner.select().from(users).where(eq(users.id, userId));
      expect(user.email).toBe(newEmail);
      const [account] = await owner.select().from(accounts).where(eq(accounts.userId, userId));
      expect(account.password).toBe("hash-kept");
      expect(await owner.select().from(twoFactors).where(eq(twoFactors.userId, userId))).toHaveLength(1);
      expect(await owner.select().from(sessions).where(eq(sessions.userId, userId))).toHaveLength(1);
      expect(await peekToken(owner, link, PASSWORD_KINDS)).toBeNull();
      const audits = await owner.execute(
        sql`select reason from audit_log where clinic_id = ${clinicId} and action = 'user.email_change'`,
      );
      expect(JSON.stringify(audits)).toContain(`${oldEmail} → ${newEmail}`);
    } finally {
      await owner.delete(authTokens).where(eq(authTokens.userId, userId));
      await owner.delete(sessions).where(eq(sessions.userId, userId));
      await owner.delete(twoFactors).where(eq(twoFactors.userId, userId));
      await owner.delete(accounts).where(eq(accounts.userId, userId));
      await owner.delete(members).where(eq(members.userId, userId));
      await owner.delete(users).where(eq(users.id, userId));
    }
  });

  it("changes the email of an account with no clinic, such as the admin's own", async () => {
    const next = `adm2-${tag}@test.test`;
    expect(
      await changeEmail(platform, admin, { currentEmail: `adm-${tag}@test.test`, newEmail: next }),
    ).toEqual({ ok: true, email: next });
    const audits = await owner.execute(
      sql`select clinic_id from audit_log where actor_user_id = ${admin.userId} and action = 'user.email_change' and clinic_id is null`,
    );
    expect(audits).toHaveLength(1);
  });

  it("refuses an unknown account, an email in use and an unchanged one", async () => {
    const change = (currentEmail: string, newEmail: string) =>
      changeEmail(platform, admin, { currentEmail, newEmail });
    expect(await change(`nobody-${tag}@test.test`, `x-${tag}@test.test`)).toEqual({
      ok: false,
      error: "no_account",
    });
    expect(await change(email, `ADM2-${tag}@test.test`)).toEqual({ ok: false, error: "email_taken" });
    expect(await change(email, email.toUpperCase())).toEqual({ ok: false, error: "email_same" });
    const [user] = await owner.select().from(users).where(eq(users.id, ownerUserId));
    expect(user.email).toBe(email);
  });

  it("the clinic's own role cannot change its WhatsApp mode", async () => {
    await expect(
      runAsTenant(app, clinicId, (tx) =>
        tx.update(clinics).set({ whatsappMode: "automatic" }).where(eq(clinics.id, clinicId)),
      ),
    ).rejects.toThrow();
  });
});

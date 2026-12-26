import {
  validateMessageText,
  type MessageField,
  type ReminderTextError,
} from "@/features/reminders/custom-text";
import { hashPassword } from "better-auth/crypto";
import { and, desc, eq, gt, gte, isNull, sql } from "drizzle-orm";
import { encryptSecret } from "@/server/secrets";
import type { Db } from "@/server/db";
import {
  accounts,
  auditLog,
  authTokens,
  branches,
  clinics,
  files,
  members,
  messages,
  patients,
  sessions,
  subscriptionPayments,
  supportGrants,
  twoFactors,
  users,
  whatsappConnections,
  type ClinicStatus,
  type Plan,
  type SubscriptionMethod,
  type SupportMode,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { isValidClinicSlug } from "@/lib/host";
import { storedFile } from "@/features/subscription/storage-use";
import { adminAudit } from "./access";
import {
  generateOneTimePassword,
  lifecycleStatus,
  resumeStatus,
  paymentPeriod,
  practitionerLimit,
  storageLimit,
} from "./rules";

/**
 * The super-admin console's data (docs/MVP-COMPLETION-PLAN.md › M1.2). Every function takes the platform
 * connection (role platform_admin): it can see clinic identity, counts and totals, never patient fields.
 * Every change writes a platform audit row.
 */

export type Admin = { userId: string };

export type ClinicRow = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  plan: Plan;
  status: ClinicStatus;
  specialtyPack: string;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  createdAt: Date;
  practitioners: number;
  practitionerLimit: number | null;
  staff: number;
  patients: number;
  storageBytes: number;
  storageLimit: number | null;
  lastActivity: Date | null;
  contactPhone: string | null;
};

export async function listClinics(db: Db): Promise<ClinicRow[]> {
  const rows = await db
    .select({
      c: clinics,
      practitioners: sql<number>`(select count(*) from ${members} m where m.clinic_id = "clinics"."id" and m.status = 'active' and m.is_practitioner)`,
      staff: sql<number>`(select count(*) from ${members} m where m.clinic_id = "clinics"."id" and m.status = 'active')`,
      patients: sql<number>`(select count(*) from ${patients} p where p.clinic_id = "clinics"."id" and p.deleted_at is null)`,
      storageBytes: sql<number>`(select coalesce(sum(${files.sizeBytes}), 0) from ${files} where ${files.clinicId} = "clinics"."id" and ${storedFile})`,
      lastActivity: sql<Date | null>`(select max(a.at) from ${auditLog} a where a.clinic_id = "clinics"."id" and a.actor_role not in ('platform_admin', 'platform_support'))`,
    })
    .from(clinics)
    .orderBy(desc(clinics.createdAt));
  return rows.map(({ c, ...n }) => ({
    id: c.id,
    slug: c.slug,
    nameAr: c.nameAr,
    nameEn: c.nameEn,
    plan: c.plan,
    status: c.status,
    specialtyPack: c.specialtyPack,
    trialEndsAt: c.trialEndsAt,
    paidUntil: c.paidUntil,
    createdAt: c.createdAt,
    practitioners: Number(n.practitioners),
    practitionerLimit: practitionerLimit(c.plan, c.extraPractitioners),
    staff: Number(n.staff),
    patients: Number(n.patients),
    storageBytes: Number(n.storageBytes),
    storageLimit: storageLimit(c.plan, c.storageLimitGb),
    lastActivity: n.lastActivity ? new Date(n.lastActivity) : null,
    contactPhone: c.contactPhone,
  }));
}

export async function getClinic(db: Db, id: string) {
  const [clinic] = await db.select().from(clinics).where(eq(clinics.id, id));
  if (!clinic) return null;
  const [team, payments, grants, [usageRow]] = await Promise.all([
    db
      .select({
        memberId: members.id,
        userId: users.id,
        name: users.name,
        email: users.email,
        role: members.role,
        isPractitioner: members.isPractitioner,
        status: members.status,
        twoFactorEnabled: users.twoFactorEnabled,
      })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.clinicId, id))
      .orderBy(members.createdAt),
    db
      .select()
      .from(subscriptionPayments)
      .where(eq(subscriptionPayments.clinicId, id))
      .orderBy(desc(subscriptionPayments.createdAt)),
    db
      .select()
      .from(supportGrants)
      .where(eq(supportGrants.clinicId, id))
      .orderBy(desc(supportGrants.createdAt))
      .limit(10),
    db
      .select({
        storageBytes: sql<number>`(select coalesce(sum(${files.sizeBytes}), 0) from ${files} where ${files.clinicId} = ${id} and ${storedFile})`,
        branches: sql<number>`(select count(*) from ${branches} b where b.clinic_id = ${id} and b.deleted_at is null)`,
        lastActivity: sql<Date | null>`(select max(a.at) from ${auditLog} a where a.clinic_id = ${id} and a.actor_role not in ('platform_admin', 'platform_support'))`,
      })
      .from(clinics)
      .where(eq(clinics.id, id)),
  ]);
  const usage = {
    storageBytes: Number(usageRow?.storageBytes ?? 0),
    branches: Number(usageRow?.branches ?? 0),
    lastActivity: usageRow?.lastActivity ? new Date(usageRow.lastActivity) : null,
  };
  return { clinic, team, payments, grants, usage };
}

export type CreateClinicInput = {
  slug: string;
  nameAr: string;
  nameEn?: string | null;
  specialtyPack: string;
  plan: Plan;
  branchName: string;
  /** E.164, already normalised by the action. */
  contactPhone?: string | null;
  owner: { name: string; email: string; isPractitioner: boolean };
};

export type CreateClinicResult =
  | { ok: true; clinicId: string; ownerEmail: string; oneTimePassword: string | null }
  | { ok: false; error: "slug_invalid" | "slug_taken" };

/**
 * A new clinic, active from the start (there is no trial: clinics are registered as working clients; its paid
 * period starts with the first recorded payment), its first branch and its owner. A new owner account gets a one-time
 * password (shown once, must be changed at first sign-in; two-step login is then required for owners).
 * An email that already has an account (someone running two clinics) keeps its password.
 */
export async function createClinic(
  db: Db,
  admin: Admin,
  input: CreateClinicInput,
  now = new Date(),
): Promise<CreateClinicResult> {
  const slug = input.slug.trim().toLowerCase();
  if (!isValidClinicSlug(slug)) return { ok: false, error: "slug_invalid" };
  return db.transaction(async (tx) => {
    const [taken] = await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.slug, slug));
    if (taken) return { ok: false as const, error: "slug_taken" as const };

    const clinicId = uuidv7();
    await tx.insert(clinics).values({
      id: clinicId,
      slug,
      nameAr: input.nameAr.trim(),
      nameEn: input.nameEn?.trim() || null,
      specialtyPack: input.specialtyPack,
      plan: input.plan,
      contactPhone: input.contactPhone ?? null,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(branches).values({ clinicId, name: input.branchName.trim() });

    const email = input.owner.email.trim().toLowerCase();
    let [user] = await tx.select().from(users).where(eq(users.email, email));
    let oneTimePassword: string | null = null;
    // An account that is now shared with another clinic can no longer be reset by the clinic that made it.
    if (user) await tx.update(users).set({ managedByClinicId: null }).where(eq(users.id, user.id));
    if (!user) {
      oneTimePassword = generateOneTimePassword();
      [user] = await tx
        .insert(users)
        .values({
          id: uuidv7(),
          email,
          name: input.owner.name.trim(),
          emailVerified: true,
          mustChangePassword: true,
        })
        .returning();
      await tx.insert(accounts).values({
        id: uuidv7(),
        userId: user.id,
        accountId: user.id,
        providerId: "credential",
        password: await hashPassword(oneTimePassword),
      });
    }
    await tx.insert(members).values({
      clinicId,
      userId: user.id,
      role: "owner",
      isPractitioner: input.owner.isPractitioner,
      status: "active",
    });
    await adminAudit(tx as unknown as Db, {
      actorUserId: admin.userId,
      action: "clinic.create",
      entity: "clinic",
      entityId: clinicId,
      clinicId,
    });
    return { ok: true as const, clinicId, ownerEmail: email, oneTimePassword };
  });
}

export async function setLimits(
  db: Db,
  admin: Admin,
  input: {
    clinicId: string;
    plan: Plan;
    extraPractitioners: number;
    extraBranches: number;
    storageLimitGb: number | null;
  },
): Promise<boolean> {
  const done = await db
    .update(clinics)
    .set({
      plan: input.plan,
      extraPractitioners: input.extraPractitioners,
      extraBranches: input.extraBranches,
      storageLimitGb: input.storageLimitGb,
    })
    .where(eq(clinics.id, input.clinicId))
    .returning({ id: clinics.id });
  if (!done.length) return false;
  await adminAudit(db, {
    actorUserId: admin.userId,
    action: "clinic.limits",
    entity: "clinic",
    entityId: input.clinicId,
    clinicId: input.clinicId,
    reason: `plan ${input.plan}, +${input.extraPractitioners} practitioners, storage ${input.storageLimitGb ?? "plan"}`,
  });
  return true;
}

export type PaymentResult =
  { ok: true; periodStart: string; periodEnd: string } | { ok: false; error: "not_found" };

/** Records a manual subscription payment, extends paid_until and reactivates the clinic. */
export async function recordPayment(
  db: Db,
  admin: Admin,
  input: {
    clinicId: string;
    amountFils: number;
    method: SubscriptionMethod;
    months: number;
    note?: string | null;
  },
  now = new Date(),
): Promise<PaymentResult> {
  return db.transaction(async (tx) => {
    const [clinic] = await tx.select().from(clinics).where(eq(clinics.id, input.clinicId));
    if (!clinic) return { ok: false as const, error: "not_found" as const };
    const period = paymentPeriod(clinic, input.months, now);
    await tx.insert(subscriptionPayments).values({
      clinicId: clinic.id,
      amountFils: input.amountFils,
      method: input.method,
      months: input.months,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      note: input.note ?? null,
      recordedBy: admin.userId,
    });
    const status: ClinicStatus = clinic.status === "archived" ? "archived" : "active";
    await tx.update(clinics).set({ paidUntil: period.paidUntil, status }).where(eq(clinics.id, clinic.id));
    await adminAudit(tx as unknown as Db, {
      actorUserId: admin.userId,
      action: "subscription.payment",
      entity: "clinic",
      entityId: clinic.id,
      clinicId: clinic.id,
      reason: `${input.amountFils} fils, ${input.months} month(s), ${period.periodStart} → ${period.periodEnd}`,
    });
    if (clinic.status !== status) {
      await adminAudit(tx as unknown as Db, {
        actorUserId: admin.userId,
        action: "clinic.status",
        entity: "clinic",
        entityId: clinic.id,
        clinicId: clinic.id,
        reason: `${clinic.status} → ${status} (payment)`,
      });
    }
    return { ok: true as const, periodStart: period.periodStart, periodEnd: period.periodEnd };
  });
}

/** A manual status change (abuse, a contract ended, archiving after the retention period). Reason required. */
export async function setStatus(
  db: Db,
  admin: Admin,
  input: { clinicId: string; status: ClinicStatus; reason: string },
): Promise<{ ok: true } | { ok: false; error: "not_found" | "reason_required" }> {
  if (!input.reason.trim()) return { ok: false, error: "reason_required" };
  const [clinic] = await db
    .select({ status: clinics.status })
    .from(clinics)
    .where(eq(clinics.id, input.clinicId));
  if (!clinic) return { ok: false, error: "not_found" };
  await db.update(clinics).set({ status: input.status }).where(eq(clinics.id, input.clinicId));
  await adminAudit(db, {
    actorUserId: admin.userId,
    action: "clinic.status",
    entity: "clinic",
    entityId: input.clinicId,
    clinicId: input.clinicId,
    reason: `${clinic.status} → ${input.status}: ${input.reason.trim().slice(0, 200)}`,
  });
  return { ok: true };
}

/**
 * Resume a paused or archived clinic: back to the status its dates allow (rules.resumeStatus). Refused with
 * `coverage_ended` when the clinic would be suspended by its dates anyway; record a payment instead.
 */
export async function resumeClinic(
  db: Db,
  admin: Admin,
  input: { clinicId: string; reason: string },
  now = new Date(),
): Promise<
  | { ok: true; status: ClinicStatus }
  | { ok: false; error: "not_found" | "reason_required" | "coverage_ended" | "not_paused" }
> {
  if (!input.reason.trim()) return { ok: false, error: "reason_required" };
  const [clinic] = await db
    .select({ status: clinics.status, trialEndsAt: clinics.trialEndsAt, paidUntil: clinics.paidUntil })
    .from(clinics)
    .where(eq(clinics.id, input.clinicId));
  if (!clinic) return { ok: false, error: "not_found" };
  if (clinic.status !== "suspended" && clinic.status !== "archived")
    return { ok: false, error: "not_paused" };
  const status = resumeStatus(clinic, now);
  if (!status) return { ok: false, error: "coverage_ended" };
  const res = await setStatus(db, admin, { clinicId: input.clinicId, status, reason: input.reason });
  return res.ok ? { ok: true, status } : res;
}

/** The daily job: move every clinic to the status its dates call for. Returns how many changed. */
export async function runLifecycle(db: Db, now = new Date()): Promise<number> {
  const all = await db.select().from(clinics);
  let changed = 0;
  for (const c of all) {
    const next = lifecycleStatus(c, now);
    if (next === c.status) continue;
    await db.update(clinics).set({ status: next }).where(eq(clinics.id, c.id));
    await adminAudit(db, {
      actorUserId: "system",
      action: "clinic.status",
      entity: "clinic",
      entityId: c.id,
      clinicId: c.id,
      reason: `${c.status} → ${next} (dates)`,
    });
    changed++;
  }
  return changed;
}

export const SUPPORT_MINUTES = 30;

/**
 * Opens support access to one clinic for 30 minutes: `view` (read-only, the default) or `edit` (the owner's rights,
 * every change audited as support). The reason is required; the mode and reason are audited.
 */
export async function startSupport(
  db: Db,
  admin: Admin,
  input: { clinicId: string; reason: string; mode?: SupportMode },
  now = new Date(),
): Promise<{ ok: true; expiresAt: Date } | { ok: false; error: "reason_required" | "not_found" }> {
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: "reason_required" };
  const [clinic] = await db.select({ id: clinics.id }).from(clinics).where(eq(clinics.id, input.clinicId));
  if (!clinic) return { ok: false, error: "not_found" };
  const mode: SupportMode = input.mode === "edit" ? "edit" : "view";
  const expiresAt = new Date(now.getTime() + SUPPORT_MINUTES * 60_000);
  const [grant] = await db
    .insert(supportGrants)
    .values({ clinicId: clinic.id, userId: admin.userId, reason: reason.slice(0, 300), mode, expiresAt })
    .returning({ id: supportGrants.id });
  await adminAudit(db, {
    actorUserId: admin.userId,
    action: mode === "edit" ? "support.start_edit" : "support.start",
    entity: "support_grant",
    entityId: grant.id,
    clinicId: clinic.id,
    reason: `[${mode}] ${reason}`.slice(0, 300),
  });
  return { ok: true, expiresAt };
}

export async function endSupport(db: Db, admin: Admin, clinicId: string, now = new Date()): Promise<void> {
  const ended = await db
    .update(supportGrants)
    .set({ endedAt: now })
    .where(
      and(
        eq(supportGrants.clinicId, clinicId),
        eq(supportGrants.userId, admin.userId),
        isNull(supportGrants.endedAt),
        gt(supportGrants.expiresAt, now),
      ),
    )
    .returning({ id: supportGrants.id });
  for (const g of ended) {
    await adminAudit(db, {
      actorUserId: admin.userId,
      action: "support.end",
      entity: "support_grant",
      entityId: g.id,
      clinicId,
    });
  }
}

/**
 * After an identity check (lost phone, no emergency codes): removes the person's two-step login and signs
 * them out everywhere. They set it up again at the next sign-in; owners are made to. Reason required.
 */
export async function resetTwoFactor(
  db: Db,
  admin: Admin,
  input: { userId: string; clinicId: string; reason: string },
): Promise<{ ok: true } | { ok: false; error: "reason_required" }> {
  if (!input.reason.trim()) return { ok: false, error: "reason_required" };
  await db.transaction(async (tx) => {
    await tx.delete(twoFactors).where(eq(twoFactors.userId, input.userId));
    await tx.update(users).set({ twoFactorEnabled: false }).where(eq(users.id, input.userId));
    await tx.delete(sessions).where(eq(sessions.userId, input.userId));
    await adminAudit(tx as unknown as Db, {
      actorUserId: admin.userId,
      action: "user.two_factor_reset",
      entity: "user",
      clinicId: input.clinicId,
      reason: `${input.userId}: ${input.reason.trim().slice(0, 200)}`,
    });
  });
  return { ok: true };
}

/** A new one-time password for a person (they must change it at the next sign-in); signs them out everywhere. */
export async function issueOneTimePassword(
  db: Db,
  admin: Admin,
  input: { userId: string; clinicId: string },
): Promise<string> {
  const password = generateOneTimePassword();
  await db.transaction(async (tx) => {
    await tx
      .update(accounts)
      .set({ password: await hashPassword(password) })
      .where(and(eq(accounts.userId, input.userId), eq(accounts.providerId, "credential")));
    await tx.update(users).set({ mustChangePassword: true }).where(eq(users.id, input.userId));
    await tx.delete(sessions).where(eq(sessions.userId, input.userId));
    await adminAudit(tx as unknown as Db, {
      actorUserId: admin.userId,
      action: "user.one_time_password",
      entity: "user",
      clinicId: input.clinicId,
      reason: input.userId,
    });
  });
  return password;
}

/** The clinic's contact phone for TebbDesk (E.164 or null). Audited. */
export async function setContact(
  db: Db,
  admin: Admin,
  input: { clinicId: string; contactPhone: string | null },
) {
  const done = await db
    .update(clinics)
    .set({ contactPhone: input.contactPhone })
    .where(eq(clinics.id, input.clinicId))
    .returning({ id: clinics.id });
  if (!done.length) return false;
  await adminAudit(db, {
    actorUserId: admin.userId,
    action: "clinic.contact",
    entity: "clinic",
    entityId: input.clinicId,
    clinicId: input.clinicId,
  });
  return true;
}

// ---- WhatsApp sending (docs/WHATSAPP-AUTOMATION-PLAN.md §4): the key for a clinic's provider account, and its mode.

export type WhatsAppState = {
  mode: "manual" | "automatic";
  connection: {
    provider: "mersal" | "fake";
    status: "connected" | "revoked" | "error";
    keyHint: string | null;
    savedAt: Date;
    lastError: string | null;
  } | null;
  /** Counts of the last 7 days: no patient, no text. */
  week: { sent: number; delivered: number; read: number; failed: number; waiting: number };
};

export async function getWhatsAppState(db: Db, clinicId: string, now = new Date()): Promise<WhatsAppState> {
  const [clinic] = await db
    .select({ mode: clinics.whatsappMode })
    .from(clinics)
    .where(eq(clinics.id, clinicId));
  const [conn] = await db
    .select({
      provider: whatsappConnections.provider,
      status: whatsappConnections.status,
      keyHint: whatsappConnections.keyHint,
      savedAt: whatsappConnections.updatedAt,
      lastError: whatsappConnections.lastError,
    })
    .from(whatsappConnections)
    .where(eq(whatsappConnections.clinicId, clinicId));
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const rows = await db
    .select({ status: messages.status, n: sql<number>`count(*)` })
    .from(messages)
    .where(and(eq(messages.clinicId, clinicId), eq(messages.channel, "api"), gte(messages.createdAt, since)))
    .groupBy(messages.status);
  const n = (s: string) => Number(rows.find((r) => r.status === s)?.n ?? 0);
  return {
    mode: clinic?.mode ?? "manual",
    connection: conn ?? null,
    week: {
      sent: n("sent") + n("delivered") + n("read"),
      delivered: n("delivered") + n("read"),
      read: n("read"),
      failed: n("failed"),
      waiting: n("scheduled"),
    },
  };
}

export type KeyResult =
  { ok: true } | { ok: false; error: "no_encryption_key" | "not_found" | "fake_not_allowed" };

/**
 * Saves (or replaces) the clinic's provider key, encrypted. The key is never read back: the console only ever sees the
 * last four characters. Audited without the key.
 */
export async function saveWhatsAppKey(
  db: Db,
  admin: Admin,
  input: { clinicId: string; apiKey: string; provider: "mersal" | "fake" },
  encryptionKey: string | undefined,
  fakeAllowed: boolean,
): Promise<KeyResult> {
  if (!encryptionKey) return { ok: false, error: "no_encryption_key" };
  if (input.provider === "fake" && !fakeAllowed) return { ok: false, error: "fake_not_allowed" };
  const [clinic] = await db.select({ id: clinics.id }).from(clinics).where(eq(clinics.id, input.clinicId));
  if (!clinic) return { ok: false, error: "not_found" };
  const values = {
    provider: input.provider,
    tokenEncrypted: encryptSecret(input.apiKey, encryptionKey),
    keyHint: input.apiKey.slice(-4),
    status: "connected" as const,
    lastError: null,
    lastCheckedAt: null,
  };
  await db
    .insert(whatsappConnections)
    .values({ clinicId: input.clinicId, ...values })
    .onConflictDoUpdate({ target: whatsappConnections.clinicId, set: values });
  await adminAudit(db, {
    actorUserId: admin.userId,
    action: "whatsapp.key_save",
    entity: "clinic",
    entityId: input.clinicId,
    clinicId: input.clinicId,
    reason: input.provider,
  });
  return { ok: true };
}

/** Removes the key and puts the clinic back on manual. The caller then hands waiting messages to the manual lists. */
export async function removeWhatsAppKey(db: Db, admin: Admin, clinicId: string): Promise<boolean> {
  await db.delete(whatsappConnections).where(eq(whatsappConnections.clinicId, clinicId));
  const done = await db
    .update(clinics)
    .set({ whatsappMode: "manual" })
    .where(eq(clinics.id, clinicId))
    .returning({ id: clinics.id });
  if (!done.length) return false;
  await adminAudit(db, {
    actorUserId: admin.userId,
    action: "whatsapp.key_remove",
    entity: "clinic",
    entityId: clinicId,
    clinicId,
  });
  return true;
}

export type ModeResult = { ok: true; changed: boolean } | { ok: false; error: "no_key" | "not_found" };

/** Manual ↔ automatic. Automatic needs a saved key. Audited with the old and new value. */
export async function setWhatsAppMode(
  db: Db,
  admin: Admin,
  input: { clinicId: string; mode: "manual" | "automatic" },
): Promise<ModeResult> {
  const [clinic] = await db
    .select({ mode: clinics.whatsappMode })
    .from(clinics)
    .where(eq(clinics.id, input.clinicId));
  if (!clinic) return { ok: false, error: "not_found" };
  if (input.mode === "automatic") {
    const [conn] = await db
      .select({ id: whatsappConnections.id })
      .from(whatsappConnections)
      .where(eq(whatsappConnections.clinicId, input.clinicId));
    if (!conn) return { ok: false, error: "no_key" };
  }
  if (clinic.mode === input.mode) return { ok: true, changed: false };
  await db.update(clinics).set({ whatsappMode: input.mode }).where(eq(clinics.id, input.clinicId));
  await adminAudit(db, {
    actorUserId: admin.userId,
    action: "whatsapp.mode",
    entity: "clinic",
    entityId: input.clinicId,
    clinicId: input.clinicId,
    reason: `${clinic.mode} → ${input.mode}`,
  });
  return { ok: true, changed: true };
}

export type MessageTextResult = { ok: true } | { ok: false; error: ReminderTextError | "not_found" };

/**
 * Sets (or, with an empty text, clears back to the default) one of a clinic's WhatsApp texts. Only the platform admin
 * writes them; the clinic sees them. Changes that one setting in place, so timing saved by the clinic at the same moment
 * is kept. Audited with the text's name, never the text.
 */
export async function setMessageText(
  db: Db,
  admin: Admin,
  input: { clinicId: string; field: MessageField; text: string },
): Promise<MessageTextResult> {
  const text = input.text.trim();
  if (text) {
    const check = validateMessageText(input.field, text);
    if (!check.ok) return check;
  }
  const rest = sql`coalesce(${clinics.settings}, '{}'::jsonb) - ${input.field}::text`;
  const done = await db
    .update(clinics)
    .set({
      settings: text ? sql`(${rest}) || jsonb_build_object(${input.field}::text, ${text}::text)` : rest,
    })
    .where(eq(clinics.id, input.clinicId))
    .returning({ id: clinics.id });
  if (!done.length) return { ok: false, error: "not_found" };
  await adminAudit(db, {
    actorUserId: admin.userId,
    action: text ? "settings.message_text.update" : "settings.message_text.reset",
    entity: "clinic",
    entityId: input.clinicId,
    clinicId: input.clinicId,
    reason: input.field,
  });
  return { ok: true };
}

export type ChangeEmailResult =
  { ok: true; email: string } | { ok: false; error: "no_account" | "email_taken" | "email_same" };

/**
 * A person's login email, for any account. Password, two-step login and open sessions hang off the account, not the
 * address, so they stay. Unused invitation and reset links stop working: they went to the old inbox. Audited once for
 * each clinic the person belongs to (once platform-wide when none), with both addresses so a mistake can be undone.
 */
export async function changeEmail(
  db: Db,
  admin: Admin,
  input: { currentEmail: string; newEmail: string },
  now = new Date(),
): Promise<ChangeEmailResult> {
  const from = input.currentEmail.trim().toLowerCase();
  const to = input.newEmail.trim().toLowerCase();
  return db.transaction(async (tx) => {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.email, from)).for("update");
    if (!user) return { ok: false as const, error: "no_account" as const };
    if (from === to) return { ok: false as const, error: "email_same" as const };
    const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.email, to));
    if (taken) return { ok: false as const, error: "email_taken" as const };

    await tx.update(users).set({ email: to, updatedAt: now }).where(eq(users.id, user.id));
    await tx
      .update(authTokens)
      .set({ usedAt: now })
      .where(and(eq(authTokens.userId, user.id), isNull(authTokens.usedAt)));
    const memberships = await tx
      .select({ clinicId: members.clinicId })
      .from(members)
      .where(eq(members.userId, user.id));
    for (const { clinicId } of memberships.length ? memberships : [{ clinicId: null }]) {
      await adminAudit(tx as unknown as Db, {
        actorUserId: admin.userId,
        action: "user.email_change",
        entity: "user",
        clinicId,
        reason: `${user.id}: ${from} → ${to}`,
      });
    }
    return { ok: true as const, email: to };
  });
}

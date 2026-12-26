"use server";

import { z } from "zod";
import { PACK_KEYS } from "@/features/packs";
import { normalizePhone, parseMoneyToFils } from "@/lib/format";
import { getAdminContext } from "@/server/admin-session";
import { captureError } from "@/server/monitoring";
import { platformDb } from "@/server/db/platform";
import { db as appDb, type Db } from "@/server/db";
import { getEnv } from "@/server/env";
import { releaseToManual } from "@/features/messaging/planner";
import { runAsTenant } from "@/server/db";
import { MESSAGE_FIELDS, type MessageField } from "@/features/reminders/custom-text";
import { fakeAllowed } from "@/server/whatsapp";
import { whatsappKey } from "@/server/secrets";
import { SUPPORT_MODES } from "@/server/db/schema";
import { issueSupportTicket } from "./support-entry";
import {
  changeEmail,
  createClinic,
  endSupport,
  issueOneTimePassword,
  recordPayment,
  resetTwoFactor,
  removeWhatsAppKey,
  resumeClinic,
  saveWhatsAppKey,
  setContact,
  setLimits,
  setMessageText,
  setStatus,
  setWhatsAppMode,
  startSupport,
  type Admin,
} from "./service";

type Failure = { ok: false; error: "forbidden" | "unknown" };

/** The shell of every console action: a platform admin with two-step login, on the admin host. */
async function runAdmin<T>(name: string, fn: (db: Db, admin: Admin) => Promise<T>): Promise<T | Failure> {
  const ctx = await getAdminContext();
  if (ctx.kind !== "ok") return { ok: false, error: "forbidden" };
  try {
    return await fn(platformDb(), { userId: ctx.user.id });
  } catch (error) {
    console.error(`${name} action failed:`, error instanceof Error ? error.name : "unknown");
    captureError(error, `admin:${name}`);
    return { ok: false, error: "unknown" };
  }
}

const plan = z.enum(["basic", "pro", "custom"]);

const createInput = z.object({
  slug: z.string().trim().min(1).max(40),
  nameAr: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().max(120).nullish(),
  specialtyPack: z.string().refine((k) => PACK_KEYS.includes(k), "unknown_pack"),
  plan,
  branchName: z.string().trim().min(1).max(120),
  contactPhone: z.string().trim().max(30).nullish(),
  owner: z.object({
    name: z.string().trim().min(1).max(120),
    email: z.email().max(200),
    isPractitioner: z.boolean(),
  }),
});

export async function createClinicAction(input: unknown) {
  const parsed = createInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  const raw = parsed.data.contactPhone?.trim();
  const contactPhone = raw ? normalizePhone(raw) : null;
  if (raw && !contactPhone) return { ok: false as const, error: "phone_invalid" as const };
  return runAdmin("createClinic", (db, admin) => createClinic(db, admin, { ...parsed.data, contactPhone }));
}

const contactInput = z.object({ clinicId: z.uuid(), contactPhone: z.string().trim().max(30) });

export async function setContactAction(input: unknown) {
  const parsed = contactInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  const raw = parsed.data.contactPhone;
  const contactPhone = raw ? normalizePhone(raw) : null;
  if (raw && !contactPhone) return { ok: false as const, error: "phone_invalid" as const };
  return runAdmin("setContact", async (db, admin) => ({
    ok: await setContact(db, admin, { clinicId: parsed.data.clinicId, contactPhone }),
  }));
}

const limitsInput = z.object({
  clinicId: z.uuid(),
  plan,
  extraPractitioners: z.number().int().min(0).max(100),
  extraBranches: z.number().int().min(0).max(50).default(0),
  storageLimitGb: z.number().int().min(1).max(10_000).nullable(),
});

export async function setLimitsAction(input: unknown) {
  const parsed = limitsInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("setLimits", async (db, admin) => ({ ok: await setLimits(db, admin, parsed.data) }));
}

const paymentInput = z.object({
  clinicId: z.uuid(),
  /** JD typed by the admin, e.g. "20" or "٣٩". */
  amount: z.string().transform((v, ctx) => {
    const fils = parseMoneyToFils(v);
    if (fils === null || fils <= 0) ctx.addIssue({ code: "custom", message: "invalid_amount" });
    return fils ?? 0;
  }),
  method: z.enum(["cliq", "bank", "cash"]),
  months: z.number().int().min(1).max(24),
  note: z.string().trim().max(200).nullish(),
});

export async function recordPaymentAction(input: unknown) {
  const parsed = paymentInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  const { amount, ...rest } = parsed.data;
  return runAdmin("recordPayment", (db, admin) => recordPayment(db, admin, { ...rest, amountFils: amount }));
}

const statusInput = z.object({
  clinicId: z.uuid(),
  // No trial: clinics are registered as working clients (2026-12-04).
  status: z.enum(["active", "past_due", "read_only", "suspended", "archived"]),
  reason: z.string().trim().max(200),
});

export async function setStatusAction(input: unknown) {
  const parsed = statusInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("setStatus", (db, admin) => setStatus(db, admin, parsed.data));
}

const resumeInput = z.object({ clinicId: z.uuid(), reason: z.string().trim().max(200) });

/** Pause and archive are plain status changes (setStatusAction); resume works out where the clinic goes back to. */
export async function resumeClinicAction(input: unknown) {
  const parsed = resumeInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("resumeClinic", (db, admin) => resumeClinic(db, admin, parsed.data));
}

const supportInput = z.object({
  clinicId: z.uuid(),
  reason: z.string().trim().max(300),
  mode: z.enum(SUPPORT_MODES).default("view"),
});

export async function startSupportAction(input: unknown) {
  const parsed = supportInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("startSupport", async (db, admin) => {
    const res = await startSupport(db, admin, parsed.data);
    return res.ok ? { ok: true as const } : res;
  });
}

/** A one-use, one-minute link into the clinic for an admin with an open support grant there (no password). */
export async function supportLinkAction(clinicId: unknown) {
  const id = z.uuid().safeParse(clinicId);
  if (!id.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("supportLink", (db, admin) =>
    issueSupportTicket(db, appDb(), admin, id.data, getEnv().APP_BASE_DOMAIN),
  );
}

export async function endSupportAction(clinicId: unknown) {
  const id = z.uuid().safeParse(clinicId);
  if (!id.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("endSupport", async (db, admin) => {
    await endSupport(db, admin, id.data);
    return { ok: true as const };
  });
}

const personInput = z.object({ clinicId: z.uuid(), userId: z.string().min(1).max(100) });

export async function resetTwoFactorAction(input: unknown) {
  const parsed = personInput.extend({ reason: z.string().trim().max(200) }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("resetTwoFactor", (db, admin) => resetTwoFactor(db, admin, parsed.data));
}

export async function oneTimePasswordAction(input: unknown) {
  const parsed = personInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("oneTimePassword", async (db, admin) => ({
    ok: true as const,
    password: await issueOneTimePassword(db, admin, parsed.data),
  }));
}

const email = z.string().trim().toLowerCase().pipe(z.email().max(200));
const emailChangeInput = z.object({ currentEmail: email, newEmail: email });

export async function changeEmailAction(input: unknown) {
  const parsed = emailChangeInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("changeEmail", (db, admin) => changeEmail(db, admin, parsed.data));
}

const keyInput = z.object({
  clinicId: z.uuid(),
  // The key is typed in the console. No spaces; the length is only a sanity check, not a format claim about a provider.
  apiKey: z.string().trim().min(8).max(500).regex(/^\S+$/),
  provider: z.enum(["mersal", "fake"]).default("mersal"),
});

export async function saveWhatsAppKeyAction(input: unknown) {
  const parsed = keyInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("saveWhatsAppKey", (db, admin) =>
    saveWhatsAppKey(db, admin, parsed.data, whatsappKey(getEnv()), fakeAllowed()),
  );
}

/** Waiting automatic messages go back to the manual lists whenever a clinic stops being automatic. */
async function handBack(clinicId: string) {
  await runAsTenant(appDb(), clinicId, (tx) => releaseToManual(tx));
}

export async function removeWhatsAppKeyAction(clinicId: unknown) {
  const id = z.uuid().safeParse(clinicId);
  if (!id.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("removeWhatsAppKey", async (db, admin) => {
    const ok = await removeWhatsAppKey(db, admin, id.data);
    if (ok) await handBack(id.data);
    return ok ? { ok: true as const } : { ok: false as const, error: "not_found" as const };
  });
}

const modeInput = z.object({ clinicId: z.uuid(), mode: z.enum(["manual", "automatic"]) });

export async function setWhatsAppModeAction(input: unknown) {
  const parsed = modeInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("setWhatsAppMode", async (db, admin) => {
    const res = await setWhatsAppMode(db, admin, parsed.data);
    if (res.ok && res.changed && parsed.data.mode === "manual") await handBack(parsed.data.clinicId);
    return res;
  });
}

const messageTextInput = z.object({
  clinicId: z.uuid(),
  field: z.enum(Object.keys(MESSAGE_FIELDS) as [MessageField, ...MessageField[]]),
  text: z.string().max(2000),
});

/** One of a clinic's WhatsApp texts; an empty one goes back to the default. */
export async function setMessageTextAction(input: unknown) {
  const parsed = messageTextInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runAdmin("setMessageText", (db, admin) => setMessageText(db, admin, parsed.data));
}

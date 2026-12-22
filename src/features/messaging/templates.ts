import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import ar from "../../../messages/ar.json";
import type { Tx } from "@/server/db";
import { whatsappTemplates, type TemplateKind } from "@/server/db/schema";
import type { ProviderConnection, WhatsAppProvider } from "@/server/whatsapp";

/**
 * The wording that is sent automatically. WhatsApp lets a business start a chat only with a template it has approved,
 * and Mersal has no way to submit one, so every clinic uses the same two, created by hand in its Mersal account under
 * these names (docs/RUNBOOK.md). A clinic's own texts apply to the messages staff send by hand.
 * WhatsApp also refuses a template that starts or ends with a variable.
 */
export const STANDARD = {
  reminder: { name: "tebbdesk_reminder", text: ar.Reminders.template },
  followup: { name: "tebbdesk_followup", text: ar.FollowUp.automatic },
} as const;
export const LINES = {
  next: ar.FollowUp.defaults.followupNextLine,
  money: ar.FollowUp.defaults.followupMoneyLine,
};

/** The follow-up's optional lines (next visit, amount) go into one variable inside the template. */
export const DETAILS = "details";
export const DETAILS_FALLBACK = ar.FollowUp.defaults.detailsFallback;

export type Built = { kind: TemplateKind; body: string; variableOrder: string[]; hash: string; name: string };

export function buildTemplate(kind: TemplateKind): Built {
  const variableOrder: string[] = [];
  const body = STANDARD[kind].text.replace(/\{([a-z]+)\}/g, (_m, name: string) => {
    variableOrder.push(name);
    return `{{${variableOrder.length}}}`;
  });
  const hash = createHash("sha256")
    .update(JSON.stringify([body, variableOrder]))
    .digest("hex")
    .slice(0, 16);
  return { kind, body, variableOrder, hash, name: STANDARD[kind].name };
}

export type CurrentTemplate = typeof whatsappTemplates.$inferSelect;

/** The wording being sent now: the last approved one. */
export async function currentApproved(tx: Tx, kind: TemplateKind): Promise<CurrentTemplate | null> {
  const [row] = await tx
    .select()
    .from(whatsappTemplates)
    .where(and(eq(whatsappTemplates.kind, kind), eq(whatsappTemplates.status, "approved")))
    .orderBy(desc(whatsappTemplates.decidedAt))
    .limit(1);
  return row ?? null;
}

/** Makes sure the standard wording is on record for this clinic. Returns its row. */
export async function ensureTemplate(
  tx: Tx,
  clinicId: string,
  kind: TemplateKind,
  provider: WhatsAppProvider,
  conn: ProviderConnection,
  now = new Date(),
): Promise<CurrentTemplate> {
  const built = buildTemplate(kind);
  const [existing] = await tx
    .select()
    .from(whatsappTemplates)
    .where(and(eq(whatsappTemplates.kind, kind), eq(whatsappTemplates.wordingHash, built.hash)));
  if (existing) return existing;
  const [row] = await tx
    .insert(whatsappTemplates)
    .values({
      clinicId,
      kind,
      wordingHash: built.hash,
      body: built.body,
      variableOrder: built.variableOrder,
      providerTemplateName: built.name,
      status: "draft",
    })
    .onConflictDoNothing()
    .returning();
  // Another worker wrote this wording first: it is theirs to submit.
  if (!row) {
    const [theirs] = await tx
      .select()
      .from(whatsappTemplates)
      .where(and(eq(whatsappTemplates.kind, kind), eq(whatsappTemplates.wordingHash, built.hash)));
    return theirs;
  }
  let state: Awaited<ReturnType<WhatsAppProvider["submitTemplate"]>>;
  try {
    state = await provider.submitTemplate(conn, { name: built.name, language: "ar", body: built.body });
  } catch {
    // Not submitted (provider down): stays a draft and is tried again on the next tick.
    return row;
  }
  return applyState(tx, row.id, state, now);
}

async function applyState(
  tx: Tx,
  id: string,
  state: { status: "pending" | "approved" | "rejected"; reason?: string },
  now: Date,
): Promise<CurrentTemplate> {
  const decided = state.status !== "pending";
  const [row] = await tx
    .update(whatsappTemplates)
    .set({
      status: state.status,
      rejectedReason: state.status === "rejected" ? (state.reason ?? "rejected") : null,
      submittedAt: now,
      decidedAt: decided ? now : null,
    })
    .where(eq(whatsappTemplates.id, id))
    .returning();
  return row;
}

/** Asks the provider about every wording still waiting (a safety net for a missed webhook), and retries drafts. */
export async function refreshTemplates(
  tx: Tx,
  provider: WhatsAppProvider,
  conn: ProviderConnection,
  now = new Date(),
): Promise<void> {
  const waiting = await tx.select().from(whatsappTemplates).where(eq(whatsappTemplates.status, "pending"));
  for (const t of waiting) {
    try {
      await applyState(tx, t.id, await provider.templateStatus(conn, t.providerTemplateName), now);
    } catch {
      /* still waiting */
    }
  }
  const drafts = await tx.select().from(whatsappTemplates).where(eq(whatsappTemplates.status, "draft"));
  for (const t of drafts) {
    try {
      const state = await provider.submitTemplate(conn, {
        name: t.providerTemplateName,
        language: t.language,
        body: t.body,
      });
      await applyState(tx, t.id, state, now);
    } catch {
      /* tried again next tick */
    }
  }
}

/** Template status from a webhook. */
export async function setTemplateStatusByName(
  tx: Tx,
  name: string,
  status: "approved" | "rejected",
  reason: string | undefined,
  now = new Date(),
): Promise<void> {
  const [row] = await tx
    .select()
    .from(whatsappTemplates)
    .where(eq(whatsappTemplates.providerTemplateName, name));
  if (row) await applyState(tx, row.id, { status, reason }, now);
}

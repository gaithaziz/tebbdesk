import {
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appointments } from "./appointments";
import { appUser, id, platformAdmin, platformRead, tenantIsolation, timestamps } from "./_helpers";
import { clinics, members, patients } from "./clinics";

/** docs/DOMAIN.md › Reminder message. Manual mode: `pending_manual` until staff tap "send", then `sent_manual`. */
export type MessageStatus =
  | "scheduled"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "pending_manual"
  | "sent_manual"
  | "cancelled"
  | "skipped";
export type MessageChannel = "api" | "manual";

export const messages = pgTable(
  "messages",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    appointmentId: uuid("appointment_id").references(() => appointments.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    /** Template key, e.g. `appointment_reminder_24h`. The text itself lives in messages/*.json. */
    templateKey: text("template_key").notNull(),
    channel: text("channel").$type<MessageChannel>().notNull().default("manual"),
    status: text("status").$type<MessageStatus>().notNull().default("pending_manual"),
    metaMessageId: text("meta_message_id"),
    error: text("error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentBy: uuid("sent_by").references(() => members.id),
    /** Automatic sending: when it should go out, and the retry state. */
    dueAt: timestamp("due_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    /** The time this message was planned for (the visit's start, or when it ended): a moved visit re-plans the row. */
    slotStartsAt: timestamp("slot_starts_at", { withTimezone: true }),
    /** Which approved wording was sent (hash of the text), and the provider's template name. */
    wordingHash: text("wording_hash"),
    providerTemplate: text("provider_template"),
    errorCode: text("error_code"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    // One reminder per appointment and template: the daily job is safe to run twice.
    unique("messages_appointment_template_uq").on(t.appointmentId, t.templateKey),
    index("messages_clinic_status_idx").on(t.clinicId, t.status),
    index("messages_dispatch_idx").on(t.clinicId, t.status, t.dueAt),
    tenantIsolation(),
    // Counts only for the super-admin reports (grants migration): no text, phone or patient.
    platformRead("messages_platform_count"),
  ],
);

/**
 * A clinic's WhatsApp Business connection (Phase 2, docs/ARCHITECTURE.md › WhatsApp). It lives in its own table with its
 * own row-level security, not in `clinics.settings`, because every app query can read every clinic's `clinics` row
 * (that is how a clinic is found from its host name). The access token is stored encrypted (`src/server/secrets.ts`);
 * the plain token is never written to the database, logs or exports.
 */
export const whatsappConnections = pgTable(
  "whatsapp_connections",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    /** Meta identifiers: only some providers expose them, so they may stay empty (Mersal: to be confirmed). */
    wabaId: text("waba_id"),
    phoneNumberId: text("phone_number_id"),
    provider: text("provider").$type<"mersal" | "fake">().notNull().default("mersal"),
    /** The last four characters of the key, so the console can show which key is saved. Never the key itself. */
    keyHint: text("key_hint"),
    displayPhone: text("display_phone"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastError: text("last_error"),
    /** AES-256-GCM ciphertext (`v1.<iv>.<tag>.<data>`, base64url), key from WHATSAPP_TOKEN_KEY. */
    tokenEncrypted: text("token_encrypted").notNull(),
    status: text("status").$type<"connected" | "revoked" | "error">().notNull().default("connected"),
    ...timestamps,
  },
  (t) => [
    unique("whatsapp_connections_clinic_uq").on(t.clinicId),
    tenantIsolation(),
    // The console saves and replaces a clinic's key. It can read everything but the ciphertext (column grants).
    pgPolicy("whatsapp_connections_platform", {
      as: "permissive",
      to: platformAdmin,
      for: "all",
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

export type TemplateKind = "reminder" | "followup";
export type TemplateStatus = "draft" | "pending" | "approved" | "rejected" | "paused";

/**
 * A wording the clinic wants sent automatically, and where it stands with WhatsApp's approval. The row whose status is
 * `approved` and decided last is the one being sent; a new wording never stops the old one until it is approved.
 */
export const whatsappTemplates = pgTable(
  "whatsapp_templates",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    kind: text("kind").$type<TemplateKind>().notNull(),
    language: text("language").notNull().default("ar"),
    wordingHash: text("wording_hash").notNull(),
    /** The body with `{{1}}…{{n}}` in place of the placeholders. */
    body: text("body").notNull(),
    /** Which placeholder each `{{n}}` stands for, in order. */
    variableOrder: jsonb("variable_order").$type<string[]>().notNull(),
    providerTemplateName: text("provider_template_name").notNull(),
    status: text("status").$type<TemplateStatus>().notNull().default("draft"),
    rejectedReason: text("rejected_reason"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique("whatsapp_templates_wording_uq").on(t.clinicId, t.kind, t.wordingHash),
    index("whatsapp_templates_clinic_idx").on(t.clinicId, t.kind, t.status),
    tenantIsolation(),
  ],
);

/**
 * Provider events already handled (a webhook can arrive twice). Platform level, no clinic rows and no patient data:
 * the webhook claims the id before it does any work.
 */
export const providerEvents = pgTable(
  "provider_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.eventId] }),
    pgPolicy("provider_events_app", {
      as: "permissive",
      to: appUser,
      for: "all",
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

/**
 * Which clinic a sent message belongs to, so a webhook (which arrives with no clinic) can find it. Ids only: no patient,
 * no text. Written when a message is sent, read by the webhook before it enters the clinic's own scope.
 */
export const providerMessageRoutes = pgTable(
  "provider_message_routes",
  {
    provider: text("provider").notNull(),
    providerMessageId: text("provider_message_id").notNull(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerMessageId] }),
    pgPolicy("provider_message_routes_app", {
      as: "permissive",
      to: appUser,
      for: "all",
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

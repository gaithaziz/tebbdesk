/**
 * A clinic's WhatsApp texts for messages sent by hand (docs/DOMAIN.md › Reminder message): the reminder before a
 * visit, and the follow-up after it with its two optional lines. The clinic writes them while it sends by hand;
 * under automatic sending only the platform admin does. Stored in `clinics.settings`; the default from
 * messages/*.json applies when a text is empty. Pure helpers, tested without a database.
 */

export const MESSAGE_FIELDS = {
  reminderText: { placeholders: ["patient", "clinic", "date", "time", "doctor"], required: ["date", "time"] },
  followupText: { placeholders: ["patient", "clinic", "doctor"], required: [] },
  /** Added under the follow-up when the patient has another visit booked. */
  followupNextLine: { placeholders: ["date", "time", "doctor"], required: ["date", "time"] },
  /** Added when staff tick «add the remaining amount». */
  followupMoneyLine: { placeholders: ["amount"], required: ["amount"] },
} as const satisfies Record<string, { placeholders: readonly string[]; required: readonly string[] }>;
export type MessageField = keyof typeof MESSAGE_FIELDS;

export const REMINDER_MAX = 600;

export type ReminderTextError =
  "empty" | "too_long" | "unknown_placeholder" | "missing_required" | "has_link";

export function validateMessageText(
  field: MessageField,
  text: string,
): { ok: true } | { ok: false; error: ReminderTextError } {
  const t = text.trim();
  if (!t) return { ok: false, error: "empty" };
  if (t.length > REMINDER_MAX) return { ok: false, error: "too_long" };
  const rule: { placeholders: readonly string[]; required: readonly string[] } = MESSAGE_FIELDS[field];
  const used = [...t.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
  if (used.some((v) => !rule.placeholders.includes(v))) return { ok: false, error: "unknown_placeholder" };
  if (rule.required.some((v) => !used.includes(v))) return { ok: false, error: "missing_required" };
  // No links: a message that sends patients somewhere is how phishing looks; the clinic's number is the reply path.
  if (/https?:\/\/|www\.|\b[\w-]+\.(com|net|org|jo|io|me|link)\b/i.test(t))
    return { ok: false, error: "has_link" };
  return { ok: true };
}

/** Fills `{name}` placeholders from `vars`; anything else is left as typed. */
export function renderMessage(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? vars[key] : whole));
}

/** The clinic's saved text, if any (validated again on read: old or hand-edited settings never reach a patient). */
export function savedText(settings: unknown, field: MessageField): string | null {
  const text = (settings as Record<string, unknown> | null)?.[field];
  return typeof text === "string" && validateMessageText(field, text).ok ? text.trim() : null;
}

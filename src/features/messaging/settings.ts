import { z } from "zod";

/**
 * How a clinic wants its two WhatsApp messages sent (docs/WHATSAPP-AUTOMATION-PLAN.md §5.1). Stored in
 * `clinics.settings.messaging`. Choices are fixed lists, so an owner can't type a time that makes no sense.
 * Pure and database-free: the screen, the planner and the manual list all read it through `readMessaging`.
 */

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const FIRST_REMINDER_CHOICES = [
  { kind: "days", days: 3 },
  { kind: "days", days: 2 },
  { kind: "days", days: 1 },
  { kind: "hours", hours: 6 },
  { kind: "hours", hours: 3 },
  { kind: "hours", hours: 2 },
  { kind: "hours", hours: 1 },
] as const;
export const SECOND_REMINDER_HOURS = [6, 3, 2, 1] as const;
export const FOLLOWUP_HOURS = [1, 3] as const;

const firstReminder = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("days"), days: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
  z.object({
    kind: z.literal("hours"),
    hours: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(6)]),
  }),
]);

export const messagingSchema = z.object({
  reminder: z
    .object({
      enabled: z.boolean().default(true),
      first: firstReminder.default({ kind: "days", days: 1 }),
      /** A second reminder, some hours before the visit; null for none. */
      second: z
        .union([z.literal(1), z.literal(2), z.literal(3), z.literal(6)])
        .nullable()
        .default(null),
      /** The time of day a "days before" reminder goes out. */
      sendAt: hm.default("16:00"),
    })
    .prefault({}),
  followup: z
    .object({
      enabled: z.boolean().default(false),
      delay: z
        .discriminatedUnion("kind", [
          z.object({ kind: z.literal("hours"), hours: z.union([z.literal(1), z.literal(3)]) }),
          z.object({ kind: z.literal("nextMorning") }),
        ])
        .default({ kind: "hours", hours: 1 }),
      includeNextVisit: z.boolean().default(true),
      /** `when_owed`: the amount line is added when the patient owes something. `never`: no amounts in WhatsApp. */
      amount: z.enum(["never", "when_owed"]).default("never"),
    })
    .prefault({}),
  quietHours: z.object({ from: hm.default("21:00"), to: hm.default("08:00") }).prefault({}),
});
export type Messaging = z.infer<typeof messagingSchema>;

/** The morning a "next morning" follow-up goes out. */
export const NEXT_MORNING_AT = "09:00";

export const DEFAULT_MESSAGING: Messaging = messagingSchema.parse({
  reminder: {},
  followup: {},
  quietHours: {},
});

/** The clinic's choices, with a default for anything missing or damaged (a bad saved value never breaks sending). */
export function readMessaging(settings: unknown): Messaging {
  const raw = (settings as { messaging?: unknown } | null | undefined)?.messaging;
  const parsed = messagingSchema.safeParse(raw ?? {});
  if (parsed.success) return parsed.data;
  return DEFAULT_MESSAGING;
}

/** Days ahead (0, 1, 2, 3) whose visits the manual reminder list shows now: follows the "days before" choice. */
export function manualDaysAhead(m: Messaging): number {
  return m.reminder.first.kind === "days" ? m.reminder.first.days : 1;
}

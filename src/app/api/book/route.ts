import { z } from "zod";
import { allow, clientIp, rateKey } from "@/features/booking/rate-limit";
import { clinicOf, reply, sameOrigin } from "@/features/booking/public-api";
import { createOnlineBooking } from "@/features/booking/service";
import { verifyTurnstile } from "@/features/booking/turnstile";
import { normalizePhone } from "@/lib/format";
import { db, withTenant } from "@/server/db";

const body = z.object({
  serviceId: z.uuid(),
  extraServiceIds: z.array(z.uuid()).max(5).optional(),
  bundleId: z.uuid().nullish(),
  practitionerId: z.uuid().nullish(),
  startsAt: z.iso.datetime(),
  name: z.string().max(200),
  phone: z.string().max(40),
  consent: z.boolean(),
  whatsappOptIn: z.boolean().default(false),
  turnstileToken: z.string().max(4096).nullish(),
});

const STATUS: Record<string, number> = {
  invalid_name: 400,
  invalid_phone: 400,
  consent_required: 400,
  slot_taken: 409,
  too_many_bookings: 429,
};

/**
 * Public: a patient books. Order matters: same-origin, then the bot check, then rate limits (per IP and per phone),
 * and only then the booking. Nothing personal goes in the response beyond what the patient just typed.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return reply({ ok: false, error: "forbidden" }, 403);
  const clinic = await clinicOf(req);
  if (!clinic) return reply({ ok: false, error: "not_found" }, 404);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ ok: false, error: "invalid" }, 400);
  const ip = clientIp(req.headers);
  if (!(await verifyTurnstile(parsed.data.turnstileToken, ip)))
    return reply({ ok: false, error: "captcha" }, 403);
  if (!(await allow(db(), rateKey("book:ip", ip), 10, 3600)))
    return reply({ ok: false, error: "rate_limited" }, 429);
  const phone = normalizePhone(parsed.data.phone);
  if (phone && !(await allow(db(), rateKey(`book:phone:${clinic.id}`, phone), 3, 86_400)))
    return reply({ ok: false, error: "rate_limited" }, 429);

  const res = await withTenant(clinic.id, (tx) =>
    createOnlineBooking(tx, clinic, { ...parsed.data, startsAt: new Date(parsed.data.startsAt) }),
  );
  if (!res.ok) return reply({ ok: false, error: res.error }, STATUS[res.error] ?? 400);
  return reply({ ok: true, token: res.token, pending: res.pending });
}

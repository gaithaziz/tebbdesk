import { z } from "zod";
import { clientIp, allow, rateKey } from "@/features/booking/rate-limit";
import { clinicOf, reply } from "@/features/booking/public-api";
import { availableDays, daySlots } from "@/features/booking/service";
import { db, withTenant } from "@/server/db";

const query = z.object({
  service: z.uuid(),
  extra: z.array(z.uuid()).max(5),
  bundle: z.uuid().optional(),
  practitioner: z.uuid().optional(),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

/** Public: the days with free times, or (with `day`) that day's free and taken times. Reads only; no personal data. */
export async function GET(req: Request) {
  const clinic = await clinicOf(req);
  if (!clinic) return reply({ ok: false, error: "not_found" }, 404);
  const params = new URL(req.url).searchParams;
  const q = query.safeParse({ ...Object.fromEntries(params), extra: params.getAll("extra") });
  if (!q.success) return reply({ ok: false, error: "invalid" }, 400);
  if (!(await allow(db(), rateKey("book:slots", clientIp(req.headers)), 120, 60)))
    return reply({ ok: false, error: "rate_limited" }, 429);
  const input = {
    serviceId: q.data.service,
    extraServiceIds: q.data.extra,
    bundleId: q.data.bundle ?? null,
    practitionerId: q.data.practitioner ?? null,
  };
  return reply(
    await withTenant(clinic.id, async (tx) =>
      q.data.day
        ? { ok: true, ...(await daySlots(tx, clinic, input, q.data.day)) }
        : { ok: true, days: await availableDays(tx, clinic, input) },
    ),
  );
}

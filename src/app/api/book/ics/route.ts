import { allow, clientIp, rateKey } from "@/features/booking/rate-limit";
import { buildIcs } from "@/features/booking/ics";
import { clinicOf, noStore } from "@/features/booking/public-api";
import { bookingByToken } from "@/features/booking/service";
import { db, withTenant } from "@/server/db";

/** Public: the booking as a calendar file, through the same link secret. */
export async function GET(req: Request) {
  const clinic = await clinicOf(req);
  if (!clinic) return new Response(null, { status: 404 });
  if (!(await allow(db(), rateKey("book:manage", clientIp(req.headers)), 30, 3600)))
    return new Response(null, { status: 429 });
  const token = new URL(req.url).searchParams.get("t") ?? "";
  const b = await withTenant(clinic.id, (tx) => bookingByToken(tx, clinic, token));
  if (!b || b.pending || b.status === "cancelled") return new Response(null, { status: 404 });
  const ics = buildIcs({
    uid: b.id,
    start: b.startsAt,
    end: b.endsAt,
    title: `${clinic.nameAr} · ${b.serviceNameAr}`,
    location: b.branch.address,
    description: b.practitionerName,
  });
  return new Response(ics, {
    headers: {
      ...noStore,
      "Content-Type": "text/calendar; charset=utf-8",
      // Inline, not attachment: iPhone Safari then shows its "Add to Calendar" sheet instead of a download.
      "Content-Disposition": 'inline; filename="appointment.ics"',
    },
  });
}

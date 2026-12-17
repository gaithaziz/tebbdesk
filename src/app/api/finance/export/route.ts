import { parsePeriod } from "@/features/finance/period";
import { dateKeyOf } from "@/lib/tz";
import { exportMonthCsv, monthKeyOf } from "@/features/finance/service";
import { ForbiddenError } from "@/server/permissions/errors";
import { withTenant } from "@/server/db";
import { getStaffContext } from "@/server/session";

/** The month's takings and spending as CSV. Owner and accountant; the support view can't export. */
export async function GET(req: Request) {
  const ctx = await getStaffContext();
  if (ctx.kind !== "ok" || ctx.support) return new Response(null, { status: 403 });
  const params = new URL(req.url).searchParams;
  const now = new Date();
  const period = parsePeriod(params.get("from"), params.get("to"), dateKeyOf(now));
  if (!period && (params.has("from") || params.has("to"))) return new Response(null, { status: 400 });
  const month = period?.end.slice(0, 7) ?? monthKeyOf(params.get("month") ?? undefined, now);
  try {
    const csv = await withTenant(ctx.clinic.id, (tx) =>
      exportMonthCsv(
        tx,
        { clinicId: ctx.clinic.id, userId: ctx.user.id, memberId: ctx.member.id, role: ctx.member.role },
        month,
        period,
      ),
    );
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="tebbdesk-${period ? period.start + "_" + period.end : month}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response(null, { status: 403 });
    throw e;
  }
}

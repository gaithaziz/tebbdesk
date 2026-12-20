import { and, desc, eq, gte, lt, ne } from "drizzle-orm";
import type { Tx } from "@/server/db";
import { auditLog, invoices, patients, users } from "@/server/db/schema";
import { grantOf } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import { bounds, type Period } from "./period";
import type { Actor } from "./service";

export type DiscountRow = {
  id: string;
  at: Date;
  patientId: string;
  patientName: string;
  patientNameEn: string | null;
  fils: number;
  by: string;
  /** What was typed; empty when the price was set with no note. */
  note: string;
};

/**
 * Finance › Discounts: every amount waived in the month or period, who waived it and why. Read from the audit log,
 * where each discount is written as `<fils> fils of <basis>: <why>` (billing/service.ts). Bills voided afterwards
 * are left out. Owner, co-owner and accountant only.
 */
export async function listDiscounts(
  tx: Tx,
  a: Actor,
  month: string,
  period?: Period,
): Promise<{ rows: DiscountRow[]; totalFils: number }> {
  if (grantOf({ id: a.memberId, role: a.role }, "finance.view")?.level !== "full") throw new ForbiddenError();
  const { from, to } = bounds(month, period);
  const found = await tx
    .select({
      id: auditLog.id,
      at: auditLog.at,
      reason: auditLog.reason,
      patientId: patients.id,
      patientName: patients.nameAr,
      patientNameEn: patients.nameEn,
      by: users.name,
    })
    .from(auditLog)
    .innerJoin(invoices, eq(invoices.id, auditLog.entityId))
    .innerJoin(patients, eq(patients.id, auditLog.patientId))
    .leftJoin(users, eq(users.id, auditLog.actorUserId))
    .where(
      and(
        eq(auditLog.action, "payment.discount"),
        ne(invoices.status, "void"),
        gte(auditLog.at, from),
        lt(auditLog.at, to),
      ),
    )
    .orderBy(desc(auditLog.at));
  const rows = found.map(({ reason, by, ...r }) => {
    const [, fils = "0", why = ""] = /^(\d+) fils of \d+: ([\s\S]*)$/.exec(reason ?? "") ?? [];
    return { ...r, by: by ?? "", fils: Number(fils), note: why.replace(/^agreed price(: )?/, "") };
  });
  return { rows, totalFils: rows.reduce((s, r) => s + r.fils, 0) };
}

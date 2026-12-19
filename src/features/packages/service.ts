import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { addInvoiceItem } from "@/features/billing/service";
import { audit } from "@/server/audit";
import type { Tx } from "@/server/db";
import { packageUses, packages, patients, services } from "@/server/db/schema";
import { can } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { addDays, dateKeyOf } from "@/lib/tz";
import { uuidv7 } from "@/server/db/uuid";

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

const base = (a: Actor) => ({ clinicId: a.clinicId, actorUserId: a.userId, actorRole: a.role });
const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });

/** A package is usable while it has sessions left, isn't cancelled and hasn't expired (the expiry day itself counts). */
function usable(today: string) {
  return and(
    isNull(packages.cancelledAt),
    lt(packages.sessionsUsed, packages.sessionsTotal),
    or(isNull(packages.expiresOn), gte(packages.expiresOn, today)),
  );
}

export type PlanLine = { serviceId: string; sessions: number; priceFils: number };
export type SellPlanInput = {
  patientId: string;
  /** A name for a mixed plan ("Back pain course"); optional. */
  title: string | null;
  /** Each line is one service with its own session count and price; one agreed price per line. */
  lines: PlanLine[];
  /** `upfront`: the plan's price goes on the invoice now. `per_visit`: each visit bills its share as it ends. */
  billMode: "upfront" | "per_visit";
  validDays: number | null;
};
export type SellPlanResult =
  | { ok: true; ids: string[]; invoiceId: string | null; planId: string }
  | { ok: false; error: "not_found" | "invalid" };

/** Most lines one plan can have. */
export const MAX_PLAN_LINES = 12;

/**
 * What one session of a per-visit plan line bills: the line's price split evenly, with the last session taking the
 * remainder so a finished line always totals exactly its price.
 */
export function sessionShare(priceFils: number, total: number, usedBefore: number): number {
  const each = Math.floor(priceFils / total);
  return usedBefore + 1 === total ? priceFils - each * (total - 1) : each;
}

/**
 * Sells a plan: one or several service lines (a single line is a plain package) at prices reception sets, either put
 * on the patient's invoice now or billed visit by visit. Needs the right to collect payments.
 */
export async function sellPlan(
  tx: Tx,
  a: Actor,
  input: SellPlanInput,
  now = new Date(),
): Promise<SellPlanResult> {
  if (!can(asMember(a), "payments.collect", { mode: "write" })) throw new ForbiddenError();
  const title = input.title?.trim() || null;
  if (
    input.lines.length < 1 ||
    input.lines.length > MAX_PLAN_LINES ||
    (title !== null && title.length > 80) ||
    (input.billMode !== "upfront" && input.billMode !== "per_visit")
  )
    return { ok: false, error: "invalid" };
  for (const l of input.lines) {
    if (!Number.isInteger(l.sessions) || l.sessions < 1 || l.sessions > 100)
      return { ok: false, error: "invalid" };
    if (!Number.isInteger(l.priceFils) || l.priceFils < 0 || l.priceFils > 100_000_000)
      return { ok: false, error: "invalid" };
  }
  if (
    input.validDays !== null &&
    (!Number.isInteger(input.validDays) || input.validDays < 1 || input.validDays > 1000)
  )
    return { ok: false, error: "invalid" };
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(and(eq(patients.id, input.patientId), isNull(patients.deletedAt)));
  if (!patient) return { ok: false, error: "not_found" };
  const wanted = [...new Set(input.lines.map((l) => l.serviceId))];
  const found = await tx.select().from(services).where(inArray(services.id, wanted));
  if (found.length !== wanted.length) return { ok: false, error: "not_found" };

  const planId = uuidv7();
  const ids: string[] = [];
  let invoiceId: string | null = null;
  for (const l of input.lines) {
    const service = found.find((s) => s.id === l.serviceId)!;
    const lineInvoice =
      input.billMode === "upfront"
        ? await addInvoiceItem(tx, a, {
            patientId: patient.id,
            serviceId: null,
            appointmentId: null,
            description: `${service.nameAr} × ${l.sessions}`,
            qty: 1,
            unitPriceFils: l.priceFils,
          })
        : null;
    invoiceId = lineInvoice ?? invoiceId;
    const [row] = await tx
      .insert(packages)
      .values({
        clinicId: a.clinicId,
        patientId: patient.id,
        serviceId: service.id,
        sessionsTotal: l.sessions,
        priceFils: l.priceFils,
        expiresOn: input.validDays ? addDays(dateKeyOf(now), input.validDays) : null,
        invoiceId: lineInvoice,
        planId,
        planTitle: title,
        billMode: input.billMode,
        createdBy: a.memberId,
      })
      .returning({ id: packages.id });
    ids.push(row.id);
    await audit(tx, {
      ...base(a),
      action: "package.sell",
      entity: "package",
      entityId: row.id,
      patientId: patient.id,
      reason: `${input.billMode} ${l.priceFils} fils`,
    });
  }
  return { ok: true, ids, invoiceId, planId };
}

/**
 * Ending a session uses one from the patient's package for that service (the one expiring first), so the visit is not
 * billed again. Returns true when a session was used. Idempotent per appointment.
 */
export async function consumePackageSession(
  tx: Tx,
  who: Actor,
  visit: { appointmentId: string; patientId: string; serviceId: string },
  now = new Date(),
): Promise<boolean> {
  const [done] = await tx
    .select({ id: packageUses.id })
    .from(packageUses)
    .innerJoin(packages, eq(packages.id, packageUses.packageId))
    .where(
      and(
        eq(packageUses.appointmentId, visit.appointmentId),
        eq(packages.serviceId, visit.serviceId),
        isNull(packageUses.undoneAt),
      ),
    );
  if (done) return true;
  const [pkg] = await tx
    .select()
    .from(packages)
    .where(
      and(
        eq(packages.patientId, visit.patientId),
        eq(packages.serviceId, visit.serviceId),
        usable(dateKeyOf(now)),
      ),
    )
    .orderBy(sql`${packages.expiresOn} asc nulls last`, asc(packages.createdAt))
    .limit(1)
    .for("update");
  if (!pkg) return false;
  if (pkg.billMode === "per_visit") {
    const [service] = await tx.select().from(services).where(eq(services.id, pkg.serviceId));
    await addInvoiceItem(tx, who, {
      patientId: visit.patientId,
      serviceId: pkg.serviceId,
      appointmentId: visit.appointmentId,
      description: pkg.planTitle ? `${service?.nameAr ?? ""} (${pkg.planTitle})` : (service?.nameAr ?? ""),
      qty: 1,
      unitPriceFils: sessionShare(pkg.priceFils, pkg.sessionsTotal, pkg.sessionsUsed),
    });
  }
  await tx
    .update(packages)
    .set({ sessionsUsed: pkg.sessionsUsed + 1 })
    .where(eq(packages.id, pkg.id));
  await tx
    .insert(packageUses)
    .values({ clinicId: who.clinicId, packageId: pkg.id, appointmentId: visit.appointmentId });
  await audit(tx, {
    ...base(who),
    action: "package.use",
    entity: "package",
    entityId: pkg.id,
    patientId: visit.patientId,
  });
  return true;
}

/** Un-ending a session gives it back to the package it was taken from (its invoice line is `removeVisitFromInvoice`). */
export async function returnPackageSession(
  tx: Tx,
  who: Actor,
  visit: { appointmentId: string; patientId: string },
  now = new Date(),
): Promise<void> {
  const uses = await tx
    .update(packageUses)
    .set({ undoneAt: now })
    .where(and(eq(packageUses.appointmentId, visit.appointmentId), isNull(packageUses.undoneAt)))
    .returning({ packageId: packageUses.packageId });
  for (const use of uses) {
    await tx
      .update(packages)
      .set({ sessionsUsed: sql`${packages.sessionsUsed} - 1` })
      .where(eq(packages.id, use.packageId));
    await audit(tx, {
      ...base(who),
      action: "package.use_undo",
      entity: "package",
      entityId: use.packageId,
      patientId: visit.patientId,
    });
  }
}

export type PackageView = {
  id: string;
  serviceId: string;
  serviceName: string;
  sessionsTotal: number;
  sessionsUsed: number;
  expiresOn: string | null;
  cancelled: boolean;
  expired: boolean;
  priceFils: number;
  planId: string | null;
  planTitle: string | null;
  billMode: "upfront" | "per_visit";
};

/** The patient's packages, newest first, with their state. Visible to anyone who can see the patient panel. */
export async function listPackages(tx: Tx, patientId: string, now = new Date()): Promise<PackageView[]> {
  const today = dateKeyOf(now);
  const rows = await tx
    .select({ p: packages, serviceName: services.nameAr })
    .from(packages)
    .innerJoin(services, eq(services.id, packages.serviceId))
    .where(eq(packages.patientId, patientId))
    .orderBy(desc(packages.createdAt));
  return rows.map(({ p, serviceName }) => ({
    id: p.id,
    serviceId: p.serviceId,
    serviceName,
    sessionsTotal: p.sessionsTotal,
    sessionsUsed: p.sessionsUsed,
    expiresOn: p.expiresOn,
    cancelled: p.cancelledAt !== null,
    expired: p.expiresOn !== null && p.expiresOn < today,
    priceFils: p.priceFils,
    planId: p.planId,
    planTitle: p.planTitle,
    billMode: p.billMode,
  }));
}

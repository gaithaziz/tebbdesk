import { sessionShare } from "@/features/packages/service";
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { hasFeature } from "@/features/subscription/catalog";
import { dateKeyOf } from "@/lib/tz";
import { bounds, type Period } from "./period";
import { audit } from "@/server/audit";
import { liveBranches } from "@/server/branch";
import type { Tx } from "@/server/db";
import {
  appointments,
  clinics,
  invoiceItems,
  invoices,
  members,
  practitionerShares,
  services,
  users,
  packages,
  packageUses,
} from "@/server/db/schema";
import { grantOf } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";

/**
 * Doctor shares (every plan) and cross-branch money (Pro), docs/PLANS-PRO-ADMIN-PLAN.md phase 7.
 *
 * "Collected" for a visit is its invoice lines' value scaled by what was actually paid on the invoice after its
 * discount: line × paid ÷ subtotal, rounded to the fils per line. Void and deleted invoices count for nothing. A
 * visit belongs to the month it happened in. Lines without a visit (selling a package) belong to nobody and are left
 * out of shares. A practitioner's share is the collected amount × their rate for that month (per service when a
 * service rate exists), rounded per line.
 */

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });
const monthStart = (month: string) => `${month}-01`;

type Line = {
  month: string;
  practitionerId: string;
  serviceId: string | null;
  branchId: string;
  lineFils: number;
  collectedFils: number;
};

/**
 * Sessions of a plan paid as one sum (a bundle, or a package billed up front) have no line of their own, so each
 * counts here for the practitioner who did it: its share of the plan's price, collected as far as that bill is paid.
 */
async function packageSessions(tx: Tx, from: Date, to: Date, only?: string) {
  const rows = await tx
    .select({
      startsAt: appointments.startsAt,
      practitionerId: appointments.practitionerId,
      serviceId: packages.serviceId,
      branchId: appointments.branchId,
      price: packages.priceFils,
      total: packages.sessionsTotal,
      paid: invoices.paidFils,
      subtotal: invoices.subtotalFils,
      nth: sql<number>`(select count(*) from package_uses u where u.package_id = ${packages.id} and u.undone_at is null and (u.created_at, u.id) < (${packageUses.createdAt}, ${packageUses.id}))`,
    })
    .from(packageUses)
    .innerJoin(packages, eq(packages.id, packageUses.packageId))
    .innerJoin(invoices, eq(invoices.id, packages.invoiceId))
    .innerJoin(appointments, eq(appointments.id, packageUses.appointmentId))
    .where(
      and(
        isNull(packageUses.undoneAt),
        eq(packages.billMode, "upfront"),
        isNull(invoices.deletedAt),
        sql`${invoices.status} <> 'void'`,
        sql`${appointments.startsAt} >= ${from.toISOString()}::timestamptz and ${appointments.startsAt} < ${to.toISOString()}::timestamptz`,
        only ? eq(appointments.practitionerId, only) : undefined,
      ),
    );
  return rows.map(({ price, total, nth, ...r }) => ({
    ...r,
    lineFils: sessionShare(price, total, Number(nth)),
  }));
}

/** Every invoice line of a visit in the month, with its collected value. */
async function visitLines(tx: Tx, month: string, only?: string, period?: Period): Promise<Line[]> {
  const { from, to } = bounds(month, period);
  const rows = await tx
    .select({
      startsAt: appointments.startsAt,
      practitionerId: appointments.practitionerId,
      serviceId: sql<string | null>`coalesce(${invoiceItems.serviceId}, ${appointments.serviceId})`,
      branchId: appointments.branchId,
      lineFils: sql<number>`${invoiceItems.qty} * ${invoiceItems.unitPriceFils}`,
      paid: invoices.paidFils,
      subtotal: invoices.subtotalFils,
    })
    .from(invoiceItems)
    .innerJoin(invoices, eq(invoices.id, invoiceItems.invoiceId))
    .innerJoin(appointments, eq(appointments.id, invoiceItems.appointmentId))
    .where(
      and(
        isNull(invoices.deletedAt),
        isNull(invoiceItems.removedAt),
        sql`${invoices.status} <> 'void'`,
        sql`${appointments.startsAt} >= ${from.toISOString()}::timestamptz and ${appointments.startsAt} < ${to.toISOString()}::timestamptz`,
        only ? eq(appointments.practitionerId, only) : undefined,
      ),
    );
  return [...rows, ...(await packageSessions(tx, from, to, only))].map((r) => {
    const lineFils = Number(r.lineFils);
    const subtotal = Number(r.subtotal);
    const collectedFils = subtotal > 0 ? Math.round((lineFils * Number(r.paid)) / subtotal) : 0;
    return {
      month: dateKeyOf(r.startsAt).slice(0, 7),
      practitionerId: r.practitionerId,
      serviceId: r.serviceId,
      branchId: r.branchId,
      lineFils,
      collectedFils,
    };
  });
}

type Rates = Map<string, { base: number | null; byService: Map<string, number> }>;

/** The rate in force for each practitioner (and service) in `month`: the latest row from on or before it. */
async function ratesFor(tx: Tx, month: string) {
  const rows = await tx
    .select()
    .from(practitionerShares)
    .where(lte(practitionerShares.effectiveFrom, monthStart(month)))
    .orderBy(asc(practitionerShares.effectiveFrom), asc(practitionerShares.createdAt));
  const cache = new Map<string, Rates>();
  return (at = month) => {
    const cached = cache.get(at);
    if (cached) return cached;
    const out: Rates = new Map();
    for (const r of rows) {
      if (r.effectiveFrom > monthStart(at)) break;
      let m = out.get(r.memberId);
      if (!m) out.set(r.memberId, (m = { base: null, byService: new Map() }));
      if (r.serviceId) m.byService.set(r.serviceId, r.shareBp);
      else m.base = r.shareBp;
    }
    cache.set(at, out);
    return out;
  };
}

const share = (fils: number, bp: number) => Math.round((fils * bp) / 10_000);

export type ShareRow = {
  memberId: string;
  name: string;
  visitsFils: number;
  collectedFils: number;
  shareFils: number;
  /** Default rate in basis points, null when none is set. */
  baseBp: number | null;
  overrides: { serviceId: string; serviceName: string; bp: number }[];
};

function rowsFrom(
  lines: Line[],
  rates: (month?: string) => Rates,
  names: Map<string, string>,
  serviceNames: Map<string, string>,
) {
  const by = new Map<string, ShareRow>();
  for (const l of lines) {
    let r = by.get(l.practitionerId);
    if (!r) {
      const rate = rates().get(l.practitionerId);
      by.set(
        l.practitionerId,
        (r = {
          memberId: l.practitionerId,
          name: names.get(l.practitionerId) ?? "",
          visitsFils: 0,
          collectedFils: 0,
          shareFils: 0,
          baseBp: rate?.base ?? null,
          overrides: [...(rate?.byService ?? new Map()).entries()].map(([serviceId, bp]) => ({
            serviceId,
            serviceName: serviceNames.get(serviceId) ?? "",
            bp,
          })),
        }),
      );
    }
    const rate = rates(l.month).get(l.practitionerId);
    const serviceBp = l.serviceId ? rate?.byService.get(l.serviceId) : undefined;
    const bp = serviceBp ?? rate?.base ?? 0;
    r.visitsFils += l.lineFils;
    r.collectedFils += l.collectedFils;
    r.shareFils += share(l.collectedFils, bp);
  }
  return by;
}

async function practitionerNames(tx: Tx) {
  const rows = await tx
    .select({ id: members.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.isPractitioner, true));
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function serviceNames(tx: Tx) {
  const rows = await tx.select({ id: services.id, name: services.nameAr }).from(services);
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Every practitioner's collected money and share for the month. Full finance access (owner, accountant). */
export async function sharesFor(tx: Tx, a: Actor, month: string, period?: Period): Promise<ShareRow[]> {
  if (grantOf(asMember(a), "finance.view")?.level !== "full") throw new ForbiddenError();
  const [lines, rates, names, svc] = [
    await visitLines(tx, month, undefined, period),
    await ratesFor(tx, month),
    await practitionerNames(tx),
    await serviceNames(tx),
  ];
  const by = rowsFrom(lines, rates, names, svc);
  // Practitioners with a rate but no visits this month still show (with zero), so the owner can see every rate.
  for (const [id, name] of names) {
    if (by.has(id)) continue;
    const rate = rates().get(id);
    by.set(id, {
      memberId: id,
      name,
      visitsFils: 0,
      collectedFils: 0,
      shareFils: 0,
      baseBp: rate?.base ?? null,
      overrides: [...(rate?.byService ?? new Map()).entries()].map(([serviceId, bp]) => ({
        serviceId,
        serviceName: svc.get(serviceId) ?? "",
        bp,
      })),
    });
  }
  return [...by.values()].sort((x, y) => y.collectedFils - x.collectedFils || x.name.localeCompare(y.name));
}

/** A practitioner's own share for the month (their `own` finance view). Null when no rate is set. */
export async function ownShare(tx: Tx, a: Actor, month: string, period?: Period) {
  const level = grantOf(asMember(a), "finance.view")?.level;
  if (level !== "own" && level !== "full") throw new ForbiddenError();
  const [lines, rates] = [await visitLines(tx, month, a.memberId, period), await ratesFor(tx, month)];
  const rate = rates().get(a.memberId);
  if (!rate || (rate.base === null && rate.byService.size === 0)) return null;
  const row = rowsFrom(lines, rates, new Map(), new Map()).get(a.memberId);
  return { collectedFils: row?.collectedFils ?? 0, shareFils: row?.shareFils ?? 0, baseBp: rate.base };
}

export type ShareError = "not_found" | "invalid";

/** Sets a practitioner's rate (default, or for one service) from a month on. Full finance access. Audited. */
export async function setShare(
  tx: Tx,
  a: Actor,
  input: { memberId: string; serviceId: string | null; sharePct: number; fromMonth: string },
): Promise<{ ok: true } | { ok: false; error: ShareError }> {
  if (grantOf(asMember(a), "finance.view")?.level !== "full") throw new ForbiddenError();
  const bp = Math.round(input.sharePct * 100);
  if (!Number.isFinite(bp) || bp < 0 || bp > 10_000 || !/^\d{4}-\d{2}$/.test(input.fromMonth))
    return { ok: false, error: "invalid" };
  const [m] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, input.memberId), eq(members.isPractitioner, true)));
  if (!m) return { ok: false, error: "not_found" };
  if (input.serviceId) {
    const [s] = await tx.select({ id: services.id }).from(services).where(eq(services.id, input.serviceId));
    if (!s) return { ok: false, error: "not_found" };
  }
  await tx.insert(practitionerShares).values({
    clinicId: a.clinicId,
    memberId: input.memberId,
    serviceId: input.serviceId,
    shareBp: bp,
    effectiveFrom: monthStart(input.fromMonth),
    createdBy: a.memberId,
  });
  await audit(tx, {
    clinicId: a.clinicId,
    actorUserId: a.userId,
    actorRole: a.role,
    action: "finance.share.set",
    entity: "member",
    entityId: input.memberId,
    reason: `${bp}bp from ${input.fromMonth}${input.serviceId ? ` for service ${input.serviceId}` : ""}`,
  });
  return { ok: true };
}

export type BranchMoney = {
  branchId: string;
  name: string;
  visitsFils: number;
  collectedFils: number;
  visits: number;
};

/**
 * Money per branch for the month (Pro, and only with more than one branch): visit value and collected, by the
 * branch the visit was in. Null when the plan doesn't include it or there is one branch.
 */
export async function moneyByBranch(
  tx: Tx,
  a: Actor,
  month: string,
  period?: Period,
): Promise<BranchMoney[] | null> {
  if (grantOf(asMember(a), "finance.view")?.level !== "full") throw new ForbiddenError();
  const [clinic] = await tx.select({ plan: clinics.plan }).from(clinics).where(eq(clinics.id, a.clinicId));
  if (!clinic || !hasFeature(clinic.plan, "cross_branch_reports")) return null;
  const live = await liveBranches(tx);
  if (live.length < 2) return null;
  const lines = await visitLines(tx, month, undefined, period);
  const { from, to } = bounds(month, period);
  const counts = await tx
    .select({ branchId: appointments.branchId, n: sql<number>`count(*)` })
    .from(appointments)
    .where(
      and(
        isNull(appointments.deletedAt),
        eq(appointments.status, "completed"),
        sql`${appointments.startsAt} >= ${from.toISOString()}::timestamptz and ${appointments.startsAt} < ${to.toISOString()}::timestamptz`,
        inArray(
          appointments.branchId,
          live.map((b) => b.id),
        ),
      ),
    )
    .groupBy(appointments.branchId);
  return live.map((b) => {
    const mine = lines.filter((l) => l.branchId === b.id);
    return {
      branchId: b.id,
      name: b.name,
      visitsFils: mine.reduce((s, l) => s + l.lineFils, 0),
      collectedFils: mine.reduce((s, l) => s + l.collectedFils, 0),
      visits: Number(counts.find((c) => c.branchId === b.id)?.n ?? 0),
    };
  });
}

/** Practitioners and services for the rate form. */
export async function shareFormOptions(tx: Tx) {
  const [people, svc] = [
    await tx
      .select({ id: members.id, name: users.name })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.isPractitioner, true), eq(members.status, "active")))
      .orderBy(asc(users.name)),
    await tx
      .select({ id: services.id, name: services.nameAr })
      .from(services)
      .where(eq(services.active, true))
      .orderBy(asc(services.nameAr)),
  ];
  return { people, services: svc };
}

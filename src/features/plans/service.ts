import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { cleanTooth } from "@/features/dental/service";
import { audit } from "@/server/audit";
import type { Tx } from "@/server/db";
import { appointments, patients, planItems, treatmentPlans, type PlanItemStatus } from "@/server/db/schema";
import { can } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

const base = (a: Actor) => ({ clinicId: a.clinicId, actorUserId: a.userId, actorRole: a.role });
const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });

/** Treatment plans use the chart permission (docs/DOMAIN.md): doctors edit, assistants read, reception sees nothing. */
function assertChart(a: Actor, mode: "read" | "write") {
  if (!can(asMember(a), "chart.view_edit", { mode })) throw new ForbiddenError();
}

export type PlanResult =
  { ok: true; id: string } | { ok: false; error: "not_found" | "invalid" | "invalid_state" };

async function livePatient(tx: Tx, patientId: string) {
  const [p] = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, patientId));
  return p ?? null;
}

export async function createPlan(tx: Tx, a: Actor, patientId: string, title: string): Promise<PlanResult> {
  assertChart(a, "write");
  const t = title.trim();
  if (!t || t.length > 120) return { ok: false, error: "invalid" };
  if (!(await livePatient(tx, patientId))) return { ok: false, error: "not_found" };
  const [row] = await tx
    .insert(treatmentPlans)
    .values({ clinicId: a.clinicId, patientId, title: t, createdBy: a.memberId })
    .returning({ id: treatmentPlans.id });
  await audit(tx, {
    ...base(a),
    action: "plan.create",
    entity: "treatment_plan",
    entityId: row.id,
    patientId,
  });
  return { ok: true, id: row.id };
}

export type ItemInput = { phase: number; description: string; tooth: string | null; priceFils: number };

function validItem(i: ItemInput): boolean {
  return (
    Number.isInteger(i.phase) &&
    i.phase >= 1 &&
    i.phase <= 20 &&
    i.description.trim().length > 0 &&
    i.description.trim().length <= 200 &&
    Number.isInteger(i.priceFils) &&
    i.priceFils >= 0 &&
    i.priceFils <= 100_000_000 &&
    (i.tooth === null || !i.tooth.trim() || cleanTooth(i.tooth) !== null)
  );
}

export async function addItem(tx: Tx, a: Actor, planId: string, input: ItemInput): Promise<PlanResult> {
  assertChart(a, "write");
  if (!validItem(input)) return { ok: false, error: "invalid" };
  const [plan] = await tx
    .select()
    .from(treatmentPlans)
    .where(and(eq(treatmentPlans.id, planId), isNull(treatmentPlans.deletedAt)));
  if (!plan) return { ok: false, error: "not_found" };
  const [row] = await tx
    .insert(planItems)
    .values({
      clinicId: a.clinicId,
      planId,
      patientId: plan.patientId,
      phase: input.phase,
      description: input.description.trim(),
      tooth: input.tooth?.trim() ? cleanTooth(input.tooth) : null,
      priceFils: input.priceFils,
      createdBy: a.memberId,
    })
    .returning({ id: planItems.id });
  await audit(tx, {
    ...base(a),
    action: "plan.item.add",
    entity: "plan_item",
    entityId: row.id,
    patientId: plan.patientId,
  });
  return { ok: true, id: row.id };
}

/** Allowed moves: planned → booked → done, planned|booked → cancelled, booked → planned (appointment dropped). Done is final. */
const NEXT: Record<PlanItemStatus, PlanItemStatus[]> = {
  planned: ["booked", "done", "cancelled"],
  booked: ["planned", "done", "cancelled"],
  done: [],
  cancelled: ["planned"],
};

export async function setItemStatus(
  tx: Tx,
  a: Actor,
  itemId: string,
  status: PlanItemStatus,
  opts: { appointmentId?: string | null } = {},
  now = new Date(),
): Promise<PlanResult> {
  assertChart(a, "write");
  const [item] = await tx
    .select()
    .from(planItems)
    .where(and(eq(planItems.id, itemId), isNull(planItems.deletedAt)));
  if (!item) return { ok: false, error: "not_found" };
  if (!NEXT[item.status].includes(status)) return { ok: false, error: "invalid_state" };
  let appointmentId: string | null = item.appointmentId;
  if (status === "booked") {
    if (!opts.appointmentId) return { ok: false, error: "invalid" };
    const [appt] = await tx
      .select({ patientId: appointments.patientId })
      .from(appointments)
      .where(eq(appointments.id, opts.appointmentId));
    if (!appt || appt.patientId !== item.patientId) return { ok: false, error: "not_found" };
    appointmentId = opts.appointmentId;
  }
  if (status === "planned" || status === "cancelled")
    appointmentId = status === "planned" ? null : appointmentId;
  await tx
    .update(planItems)
    .set({ status, appointmentId, doneAt: status === "done" ? now : null })
    .where(eq(planItems.id, itemId));
  await audit(tx, {
    ...base(a),
    action: `plan.item.${status}`,
    entity: "plan_item",
    entityId: itemId,
    patientId: item.patientId,
  });
  return { ok: true, id: itemId };
}

export type PlanView = {
  id: string;
  title: string;
  createdAt: Date;
  items: {
    id: string;
    phase: number;
    description: string;
    tooth: string | null;
    priceFils: number;
    status: PlanItemStatus;
    appointmentId: string | null;
    appointmentStartsAt: Date | null;
  }[];
  /** Totals in fils: everything still wanted (not cancelled), what is done, and what is left to do. */
  totalFils: number;
  doneFils: number;
  remainingFils: number;
};

export async function listPlans(tx: Tx, a: Actor, patientId: string): Promise<PlanView[]> {
  assertChart(a, "read");
  const plans = await tx
    .select()
    .from(treatmentPlans)
    .where(and(eq(treatmentPlans.patientId, patientId), isNull(treatmentPlans.deletedAt)))
    .orderBy(desc(treatmentPlans.createdAt));
  const itemRows = await tx
    .select({ item: planItems, startsAt: appointments.startsAt })
    .from(planItems)
    .leftJoin(appointments, eq(appointments.id, planItems.appointmentId))
    .where(and(eq(planItems.patientId, patientId), isNull(planItems.deletedAt)))
    .orderBy(asc(planItems.phase), asc(planItems.createdAt));
  const items = itemRows.map((r) => ({ ...r.item, startsAt: r.startsAt }));
  return plans.map((p) => {
    const mine = items.filter((i) => i.planId === p.id);
    const live = mine.filter((i) => i.status !== "cancelled");
    const sum = (xs: typeof live) => xs.reduce((s, i) => s + i.priceFils, 0);
    const done = sum(live.filter((i) => i.status === "done"));
    return {
      id: p.id,
      title: p.title,
      createdAt: p.createdAt,
      items: mine.map((i) => ({
        id: i.id,
        phase: i.phase,
        description: i.description,
        tooth: i.tooth,
        priceFils: i.priceFils,
        status: i.status,
        appointmentId: i.appointmentId,
        appointmentStartsAt: i.status === "booked" ? i.startsAt : null,
      })),
      totalFils: sum(live),
      doneFils: done,
      remainingFils: sum(live) - done,
    };
  });
}

/** The next thing to do for the patient: the earliest-phase planned or booked item across their plans. */
export async function nextPlannedItem(tx: Tx, a: Actor, patientId: string) {
  assertChart(a, "read");
  const [row] = await tx
    .select({ description: planItems.description, tooth: planItems.tooth, status: planItems.status })
    .from(planItems)
    .where(
      and(
        eq(planItems.patientId, patientId),
        isNull(planItems.deletedAt),
        inArray(planItems.status, ["planned", "booked"]),
      ),
    )
    .orderBy(asc(planItems.phase), asc(planItems.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * "Add to plan" from a tooth card: puts an item on the patient's latest plan (phase 1), opening a plan called
 * «خطة العلاج» first when there is none.
 */
export async function addItemToLatestPlan(
  tx: Tx,
  a: Actor,
  patientId: string,
  input: ItemInput,
): Promise<PlanResult> {
  assertChart(a, "write");
  if (!validItem(input)) return { ok: false, error: "invalid" };
  const [latest] = await tx
    .select({ id: treatmentPlans.id })
    .from(treatmentPlans)
    .where(and(eq(treatmentPlans.patientId, patientId), isNull(treatmentPlans.deletedAt)))
    .orderBy(desc(treatmentPlans.createdAt))
    .limit(1);
  let planId = latest?.id;
  if (!planId) {
    const made = await createPlan(tx, a, patientId, "خطة العلاج");
    if (!made.ok) return made;
    planId = made.id;
  }
  return addItem(tx, a, planId, input);
}

/**
 * Keeps plan items in step with their appointment, with no permission check because it is the system reacting to a
 * visit: finishing the visit marks its booked item done; cancelling it puts the item back to planned; un-ending the
 * session (`booked`) reopens the items that ending it had marked done at `now`.
 */
export async function syncItemsWithAppointment(
  tx: Tx,
  a: Actor,
  appointmentId: string,
  to: "done" | "planned" | "booked",
  now = new Date(),
): Promise<void> {
  const rows = await tx
    .select()
    .from(planItems)
    .where(
      and(
        eq(planItems.appointmentId, appointmentId),
        to === "booked"
          ? and(eq(planItems.status, "done"), eq(planItems.doneAt, now))
          : eq(planItems.status, "booked"),
        isNull(planItems.deletedAt),
      ),
    );
  for (const item of rows) {
    await tx
      .update(planItems)
      .set(
        to === "done"
          ? { status: "done", doneAt: now }
          : to === "booked"
            ? { status: "booked", doneAt: null }
            : { status: "planned", appointmentId: null },
      )
      .where(eq(planItems.id, item.id));
    await audit(tx, {
      ...base(a),
      action: `plan.item.${to}`,
      entity: "plan_item",
      entityId: item.id,
      patientId: item.patientId,
    });
  }
}

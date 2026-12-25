import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { audit } from "@/server/audit";
import type { Tx } from "@/server/db";
import {
  dentalChartEntries,
  dentalConditions,
  files,
  orders,
  patients,
  type ToothCondition,
  type ToothStatus,
} from "@/server/db/schema";
import { isDateKey } from "@/lib/tz";
import { can } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { PRESETS, type ChartEntry } from "./state";

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

export const STATUSES: ToothStatus[] = ["existing", "planned", "done"];

const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });
const assertChart = (a: Actor, mode: "read" | "write") => {
  if (!can(asMember(a), "chart.view_edit", { mode })) throw new ForbiddenError();
};

/** A tooth or area as written ("16", "upper right 6", "bridge 14–16"): trimmed, spaces collapsed, at most 40. */
export function cleanTooth(input: string): string | null {
  const v = input.trim().replace(/\s+/g, " ");
  return v.length >= 1 && v.length <= 40 ? v : null;
}

// ───────────────────────── the clinic's tooth conditions ─────────────────────────

export type Condition = { id: string; preset: ToothCondition | null; name: string | null; colour: string };
export type ConditionResult = { ok: true; id: string } | { ok: false; error: "not_found" | "invalid" };

const HEX = /^#[0-9A-F]{6}$/;

/**
 * The clinic's conditions, in their order. A clinic starts with the old fixed list (decay, filling…), written the
 * first time anyone opens it; after that the list is the clinic's own.
 */
export async function listConditions(tx: Tx, a: Actor): Promise<Condition[]> {
  assertChart(a, "read");
  const any = await tx.select({ id: dentalConditions.id }).from(dentalConditions).limit(1);
  if (any.length === 0)
    await tx
      .insert(dentalConditions)
      .values(PRESETS.map((p, i) => ({ clinicId: a.clinicId, preset: p.preset, colour: p.colour, sort: i })))
      .onConflictDoNothing();
  const rows = await tx
    .select()
    .from(dentalConditions)
    .where(isNull(dentalConditions.archivedAt))
    .orderBy(asc(dentalConditions.sort), asc(dentalConditions.createdAt));
  return rows.map((r) => ({ id: r.id, preset: r.preset, name: r.name, colour: r.colour }));
}

/** Adds a condition (no `id`) or renames and recolours one. Owner and doctors (anyone who writes the chart). */
export async function saveCondition(
  tx: Tx,
  a: Actor,
  input: { id?: string; name: string; colour: string },
): Promise<ConditionResult> {
  assertChart(a, "write");
  const name = input.name.trim().replace(/\s+/g, " ");
  const colour = input.colour.toUpperCase();
  if (name.length < 1 || name.length > 40 || !HEX.test(colour)) return { ok: false, error: "invalid" };
  let id = input.id;
  if (id) {
    const [row] = await tx
      .update(dentalConditions)
      .set({ name, colour, updatedAt: new Date() })
      .where(and(eq(dentalConditions.id, id), isNull(dentalConditions.archivedAt)))
      .returning({ id: dentalConditions.id });
    if (!row) return { ok: false, error: "not_found" };
  } else {
    const [{ next }] = await tx
      .select({ next: sql<number>`coalesce(max(${dentalConditions.sort}), -1) + 1` })
      .from(dentalConditions);
    const [row] = await tx
      .insert(dentalConditions)
      .values({ clinicId: a.clinicId, name, colour, sort: Number(next), createdBy: a.memberId })
      .returning({ id: dentalConditions.id });
    id = row.id;
  }
  await audit(tx, { ...base(a), action: "dental.condition.save", entity: "dental_condition", entityId: id });
  return { ok: true, id };
}

/** Takes a condition off the list. Entries that used it keep its name and colour. */
export async function archiveCondition(tx: Tx, a: Actor, id: string): Promise<ConditionResult> {
  assertChart(a, "write");
  const [row] = await tx
    .update(dentalConditions)
    .set({ archivedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(dentalConditions.id, id), isNull(dentalConditions.archivedAt)))
    .returning({ id: dentalConditions.id });
  if (!row) return { ok: false, error: "not_found" };
  await audit(tx, {
    ...base(a),
    action: "dental.condition.archive",
    entity: "dental_condition",
    entityId: id,
  });
  return { ok: true, id };
}

// ───────────────────────── the record ─────────────────────────

export type EntryResult = { ok: true; id: string } | { ok: false; error: "not_found" | "invalid" };

export async function addChartEntry(
  tx: Tx,
  a: Actor,
  input: {
    patientId: string;
    tooth: string;
    conditionId: string;
    status: ToothStatus;
    note?: string | null;
  },
): Promise<EntryResult> {
  assertChart(a, "write");
  const tooth = cleanTooth(input.tooth);
  const note = input.note?.trim().slice(0, 300) || null;
  if (!tooth || !STATUSES.includes(input.status)) return { ok: false, error: "invalid" };
  const [[p], [c]] = await Promise.all([
    tx.select({ id: patients.id }).from(patients).where(eq(patients.id, input.patientId)),
    tx
      .select()
      .from(dentalConditions)
      .where(and(eq(dentalConditions.id, input.conditionId), isNull(dentalConditions.archivedAt))),
  ]);
  if (!p || !c) return { ok: false, error: "not_found" };
  const [row] = await tx
    .insert(dentalChartEntries)
    .values({
      clinicId: a.clinicId,
      patientId: input.patientId,
      tooth,
      // The name and colour are copied, so renaming the condition later never rewrites this entry.
      condition: c.preset ?? "custom",
      conditionLabel: c.name,
      colour: c.colour,
      status: input.status,
      note,
      createdBy: a.memberId,
    })
    .returning({ id: dentalChartEntries.id });
  await audit(tx, {
    ...base(a),
    action: "chart.entry.add",
    entity: "dental_chart_entry",
    entityId: row.id,
    patientId: input.patientId,
  });
  return { ok: true, id: row.id };
}

/** The whole log for a patient, oldest first. Reading needs the chart permission (reception has none). */
export async function listChartEntries(tx: Tx, a: Actor, patientId: string): Promise<ChartEntry[]> {
  assertChart(a, "read");
  const rows = await tx
    .select()
    .from(dentalChartEntries)
    .where(and(eq(dentalChartEntries.patientId, patientId), isNull(dentalChartEntries.deletedAt)))
    .orderBy(asc(dentalChartEntries.createdAt));
  return rows.map((r) => ({
    id: r.id,
    tooth: r.tooth,
    surface: r.surface,
    condition: r.condition,
    conditionLabel: r.conditionLabel,
    colour: r.colour,
    status: r.status,
    note: r.note,
    createdAt: r.createdAt,
  }));
}

const base = (a: Actor) => ({ clinicId: a.clinicId, actorUserId: a.userId, actorRole: a.role });

// ───────────────────────── X-rays and photos per tooth ─────────────────────────

export type ToothFile = { id: string; tooth: string; kind: string; name: string | null; createdAt: Date };

/** Files attached to a tooth (X-rays mostly), newest first. Opening one is audited like any file. */
export async function listToothFiles(tx: Tx, a: Actor, patientId: string): Promise<ToothFile[]> {
  assertChart(a, "read");
  const rows = await tx
    .select()
    .from(files)
    .where(
      and(
        eq(files.patientId, patientId),
        isNotNull(files.tooth),
        isNotNull(files.uploadedAt),
        isNull(files.deletedAt),
      ),
    )
    .orderBy(desc(files.createdAt));
  return rows.map((r) => ({
    id: r.id,
    tooth: r.tooth!,
    kind: r.kind,
    name: r.originalName,
    createdAt: r.createdAt,
  }));
}

// ───────────────────────── lab orders ─────────────────────────

export type LabOrder = {
  id: string;
  name: string;
  labName: string | null;
  tooth: string | null;
  dueAt: Date | null;
  sentOn: string | null;
  receivedOn: string | null;
  createdAt: Date;
};
export type LabResult =
  { ok: true; id: string } | { ok: false; error: "not_found" | "invalid" | "invalid_state" };

/** Lab work for a patient (a crown, a denture, a retainer), newest first. */
export async function listLabOrders(tx: Tx, a: Actor, patientId: string): Promise<LabOrder[]> {
  assertChart(a, "read");
  const rows = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.patientId, patientId), eq(orders.type, "dental_lab"), isNull(orders.deletedAt)))
    .orderBy(desc(orders.createdAt));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    labName: r.labName,
    tooth: r.tooth,
    dueAt: r.dueAt,
    sentOn: r.sentOn,
    receivedOn: r.receivedOn,
    createdAt: r.createdAt,
  }));
}

/** Sends something to the lab: what, which lab, which tooth, when it is due back. */
export async function createLabOrder(
  tx: Tx,
  a: Actor,
  input: {
    patientId: string;
    name: string;
    labName: string | null;
    tooth: string | null;
    dueOn: string | null;
  },
): Promise<LabResult> {
  assertChart(a, "write");
  const name = input.name.trim().slice(0, 120);
  const tooth = input.tooth?.trim() ? cleanTooth(input.tooth) : null;
  if (!name || (input.tooth?.trim() && !tooth) || (input.dueOn !== null && !isDateKey(input.dueOn)))
    return { ok: false, error: "invalid" };
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(and(eq(patients.id, input.patientId), isNull(patients.deletedAt)));
  if (!patient) return { ok: false, error: "not_found" };
  const [row] = await tx
    .insert(orders)
    .values({
      clinicId: a.clinicId,
      patientId: input.patientId,
      type: "dental_lab",
      name,
      labName: input.labName?.trim().slice(0, 80) || null,
      tooth,
      dueAt: input.dueOn ? new Date(`${input.dueOn}T09:00:00Z`) : null,
      requestedBy: a.memberId,
    })
    .returning({ id: orders.id });
  await audit(tx, {
    ...base(a),
    action: "order.create",
    entity: "order",
    entityId: row.id,
    patientId: input.patientId,
  });
  return { ok: true, id: row.id };
}

/** Stamps the day the work left for the lab, or came back. Sent first; each only once; received not before sent. */
export async function setLabDate(
  tx: Tx,
  a: Actor,
  orderId: string,
  which: "sent" | "received",
  dateKey: string,
): Promise<LabResult> {
  assertChart(a, "write");
  if (!isDateKey(dateKey)) return { ok: false, error: "invalid" };
  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.type, "dental_lab"), isNull(orders.deletedAt)));
  if (!order) return { ok: false, error: "not_found" };
  if (which === "sent") {
    if (order.sentOn) return { ok: false, error: "invalid_state" };
    await tx.update(orders).set({ sentOn: dateKey, status: "scheduled" }).where(eq(orders.id, orderId));
  } else {
    if (!order.sentOn || order.receivedOn || dateKey < order.sentOn)
      return { ok: false, error: "invalid_state" };
    await tx.update(orders).set({ receivedOn: dateKey, status: "reviewed" }).where(eq(orders.id, orderId));
  }
  await audit(tx, {
    ...base(a),
    action: `order.lab_${which}`,
    entity: "order",
    entityId: orderId,
    patientId: order.patientId,
  });
  return { ok: true, id: orderId };
}

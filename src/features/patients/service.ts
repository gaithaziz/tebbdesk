import { and, asc, desc, eq, exists, gte, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { phoneQueryKey, phoneSearchKey, toAsciiDigits } from "@/lib/format";
import { audit } from "@/server/audit";
import type { Tx } from "@/server/db";
import { appointments, auditLog, invoices, members, patients, users } from "@/server/db/schema";
import { can, grantOf } from "@/server/permissions/can";
import type { RoleKey } from "@/server/permissions/matrix";
import type { ValidPatient } from "./schemas";

export const PAGE_SIZE = 30;

/** Who is acting. Built from the staff context; the service re-checks permissions itself. */
export type Actor = {
  clinicId: string;
  userId: string;
  memberId: string;
  role: RoleKey;
  discountLimitPct?: number | null;
};

import { ForbiddenError } from "@/server/permissions/errors";

export { ForbiddenError };

function assertCan(actor: Actor, mode: "read" | "write") {
  if (!can({ id: actor.memberId, role: actor.role }, "patients.manage", { mode })) throw new ForbiddenError();
}

const auditBase = (actor: Actor) => ({
  clinicId: actor.clinicId,
  actorUserId: actor.userId,
  actorRole: actor.role,
});

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The file number typed in a search box, or null when the text can't be one. */
function typedFileNo(q: string): number | null {
  const text = toAsciiDigits(q).trim();
  return /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null;
}

/** SQL condition for a search box: a name, a phone by its last 9 digits, or a whole file number. */
export function patientSearchCondition(q: string) {
  const digits = toAsciiDigits(q).replace(/\D/g, "");
  const fileNo = typedFileNo(q);
  const byName = or(
    ilike(patients.nameAr, `%${escapeLike(q)}%`),
    ilike(patients.nameEn, `%${escapeLike(q)}%`),
  );
  // Only treat the query as a phone when it's mostly digits (so "Omar 2" still searches names).
  const isPhone = digits.length >= 3 && digits.length >= q.replace(/[\s+()-]/g, "").length;
  const text = isPhone ? sql`${patients.phoneKey} like ${`%${escapeLike(phoneQueryKey(q))}%`}` : byName!;
  return fileNo === null ? text : or(eq(patients.fileNo, fileNo), text)!;
}

/** Puts the patient whose file number was typed before those whose phone merely contains it. */
export function patientSearchOrder(q: string): SQL[] {
  const fileNo = typedFileNo(q);
  return fileNo === null ? [] : [desc(eq(patients.fileNo, fileNo))];
}

/** The clinic's active practitioners, for the treating-doctor field and the list filter. */
export async function listPractitioners(tx: Tx) {
  return tx
    .select({ memberId: members.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.isPractitioner, true), eq(members.status, "active")))
    .orderBy(asc(members.createdAt));
}

/** Throws unless the id is null or an active practitioner of this clinic (RLS keeps it inside the clinic). */
async function assertPractitioner(tx: Tx, memberId: string | null | undefined) {
  if (!memberId) return;
  const [m] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.isPractitioner, true), eq(members.status, "active")));
  if (!m) throw new ForbiddenError();
}

/**
 * A doctor's patients: those they are the treating doctor of, plus those with no treating doctor yet who are booked
 * with them (so a list isn't empty just because nobody set the field).
 */
export function treatedBy(memberId: string) {
  return or(
    eq(patients.treatingMemberId, memberId),
    and(
      isNull(patients.treatingMemberId),
      exists(
        sql`(select 1 from ${appointments} where ${appointments.patientId} = ${patients.id} and ${appointments.practitionerId} = ${memberId} and ${appointments.deletedAt} is null)`,
      ),
    ),
  )!;
}

/** Newest first, 30 per page. `q` matches a name, or a phone by its last 9 digits, or a file number (that file first); `doctor` keeps one doctor's patients. */
export async function listPatients(
  tx: Tx,
  actor: Actor,
  opts: { q?: string; page?: number; doctor?: string },
) {
  assertCan(actor, "read");
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const q = (opts.q ?? "").trim();
  const conditions = [isNull(patients.deletedAt)];
  if (q) conditions.push(patientSearchCondition(q));
  if (opts.doctor) conditions.push(treatedBy(opts.doctor));
  const rows = await tx
    .select()
    .from(patients)
    .where(and(...conditions))
    .orderBy(...patientSearchOrder(q), desc(patients.createdAt), desc(patients.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  return { rows: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE, page };
}

export type PatientListExtra = { last: Date | null; next: Date | null; balanceFils: number | null };

/**
 * What the list shows beside each name: the last finished visit, the next booked one and what is owed. Whoever sees
 * only their own appointments gets dates from those alone; the balance is null for roles that don't handle money.
 */
export async function patientListExtras(
  tx: Tx,
  actor: Actor,
  patientIds: string[],
  now = new Date(),
): Promise<Map<string, PatientListExtra>> {
  assertCan(actor, "read");
  if (patientIds.length === 0) return new Map();
  const member = { id: actor.memberId, role: actor.role };
  const scope = grantOf(member, "appointments.view_book")?.level;
  const seesMoney =
    can(member, "payments.collect", { mode: "read" }) || grantOf(member, "finance.view")?.level === "full";
  const visits = scope
    ? await tx
        .select({
          patientId: appointments.patientId,
          last: sql<
            string | null
          >`max(${appointments.startsAt}) filter (where ${appointments.status} = 'completed')`,
          next: sql<
            string | null
          >`min(${appointments.startsAt}) filter (where ${appointments.status} in ('booked', 'confirmed') and ${appointments.startsAt} > ${now.toISOString()}::timestamptz)`,
        })
        .from(appointments)
        .where(
          and(
            inArray(appointments.patientId, patientIds),
            isNull(appointments.deletedAt),
            scope === "own" ? eq(appointments.practitionerId, actor.memberId) : undefined,
          ),
        )
        .groupBy(appointments.patientId)
    : [];
  const owed = seesMoney
    ? await tx
        .select({
          patientId: invoices.patientId,
          fils: sql<number>`sum(${invoices.totalFils} - ${invoices.paidFils})`,
        })
        .from(invoices)
        .where(
          and(
            inArray(invoices.patientId, patientIds),
            inArray(invoices.status, ["issued", "partially_paid"]),
            isNull(invoices.deletedAt),
          ),
        )
        .groupBy(invoices.patientId)
    : [];
  const visitOf = new Map(visits.map((v) => [v.patientId, v]));
  const owedBy = new Map(owed.map((o) => [o.patientId, Number(o.fils)]));
  return new Map(
    patientIds.map((id) => {
      const v = visitOf.get(id);
      return [
        id,
        {
          last: v?.last ? new Date(v.last) : null,
          next: v?.next ? new Date(v.next) : null,
          balanceFils: seesMoney ? (owedBy.get(id) ?? 0) : null,
        },
      ];
    }),
  );
}

/** Another live patient with this phone (any file), if one exists. */
export async function findByPhone(tx: Tx, phone: string, exceptId?: string) {
  const rows = await tx
    .select({ id: patients.id, nameAr: patients.nameAr, fileNo: patients.fileNo })
    .from(patients)
    .where(and(eq(patients.phone, phone), isNull(patients.deletedAt)));
  return rows.find((r) => r.id !== exceptId) ?? null;
}

export type DuplicateMatch = Pick<
  typeof patients.$inferSelect,
  "id" | "nameAr" | "fileNo" | "alerts" | "whatsappOptIn"
>;
async function duplicateMatch(
  tx: Tx,
  actor: Actor,
  phone: string,
  exceptId?: string,
): Promise<DuplicateMatch | null> {
  const hit = await findByPhone(tx, phone, exceptId);
  if (!hit) return null;
  const patient = await openPatient(tx, actor, hit.id);
  if (!patient || patient.phone !== phone) throw new Error("Patient match changed");
  return {
    id: patient.id,
    nameAr: patient.nameAr,
    fileNo: patient.fileNo,
    alerts: patient.alerts,
    whatsappOptIn: patient.whatsappOptIn,
  };
}

export type CreateResult =
  { ok: true; id: string } | { ok: false; error: "duplicate"; existing: DuplicateMatch };

/** The emergency contact as stored: null unless a name or a phone was given. */
function emergencyOf(input: Pick<ValidPatient, "emergencyName" | "emergencyPhone" | "emergencyRelation">) {
  if (!input.emergencyName && !input.emergencyPhone) return null;
  return {
    name: input.emergencyName ?? "",
    phone: input.emergencyPhone ?? "",
    ...(input.emergencyRelation ? { relation: input.emergencyRelation } : {}),
  };
}

export async function createPatient(tx: Tx, actor: Actor, input: ValidPatient): Promise<CreateResult> {
  assertCan(actor, "write");
  await assertPractitioner(tx, input.treatingMemberId);
  const existing = await duplicateMatch(tx, actor, input.phone);
  if (existing) return { ok: false, error: "duplicate", existing };

  // Serialise file numbers per clinic: max + 1 inside the transaction, guarded by a lock.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${actor.clinicId}))`);
  const [{ next }] = await tx
    .select({ next: sql<number>`coalesce(max(${patients.fileNo}), 0) + 1` })
    .from(patients);

  const [row] = await tx
    .insert(patients)
    .values({
      clinicId: actor.clinicId,
      fileNo: Number(next),
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      phone: input.phone,
      phoneKey: phoneSearchKey(input.phone),
      dob: input.dob,
      sex: input.sex,
      insurance: input.insurance,
      emergencyContact: emergencyOf(input),
      alerts: { allergies: input.allergies, conditions: input.conditions, medications: input.medications },
      whatsappOptIn: input.whatsappOptIn,
      dataConsentAt: new Date(),
      source: "staff",
      treatingMemberId: input.treatingMemberId ?? null,
      createdBy: actor.memberId,
    })
    .returning({ id: patients.id });
  await audit(tx, {
    ...auditBase(actor),
    action: "patient.create",
    entity: "patient",
    entityId: row.id,
    patientId: row.id,
  });
  return { ok: true, id: row.id };
}

export type UpdateResult =
  | { ok: true }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "duplicate"; existing: DuplicateMatch };

export async function updatePatient(
  tx: Tx,
  actor: Actor,
  id: string,
  input: Omit<ValidPatient, "dataConsent">,
): Promise<UpdateResult> {
  assertCan(actor, "write");
  await assertPractitioner(tx, input.treatingMemberId);
  const existing = await duplicateMatch(tx, actor, input.phone, id);
  if (existing) return { ok: false, error: "duplicate", existing };
  const updated = await tx
    .update(patients)
    .set({
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      phone: input.phone,
      phoneKey: phoneSearchKey(input.phone),
      dob: input.dob,
      sex: input.sex,
      insurance: input.insurance,
      emergencyContact: emergencyOf(input),
      alerts: { allergies: input.allergies, conditions: input.conditions, medications: input.medications },
      whatsappOptIn: input.whatsappOptIn,
      ...(input.treatingMemberId !== undefined ? { treatingMemberId: input.treatingMemberId } : {}),
    })
    .where(and(eq(patients.id, id), isNull(patients.deletedAt)))
    .returning({ id: patients.id });
  if (updated.length === 0) return { ok: false, error: "not_found" };
  await audit(tx, {
    ...auditBase(actor),
    action: "patient.update",
    entity: "patient",
    entityId: id,
    patientId: id,
  });
  return { ok: true };
}

/** Opening the panel is a view of the patient's record, so it is audited (DOMAIN › Audit events). */
export const VIEW_AUDIT_WINDOW_MS = 10 * 60 * 1000;

export async function openPatient(tx: Tx, actor: Actor, id: string, now = new Date()) {
  assertCan(actor, "read");
  const [patient] = await tx
    .select()
    .from(patients)
    .where(and(eq(patients.id, id), isNull(patients.deletedAt)))
    .limit(1);
  if (!patient) return null;
  // One audit row per person and patient per 10 minutes: a refresh after an edit is the same viewing.
  const since = new Date(now.getTime() - VIEW_AUDIT_WINDOW_MS);
  const [recent] = await tx
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, "patient.view"),
        eq(auditLog.patientId, id),
        eq(auditLog.actorUserId, actor.userId),
        gte(auditLog.at, since),
      ),
    )
    .limit(1);
  if (recent) return patient;
  await audit(tx, {
    ...auditBase(actor),
    action: "patient.view",
    entity: "patient",
    entityId: id,
    patientId: id,
  });
  return patient;
}

/** Soft delete, owner only. There is no patient-delete permission key, so settings.manage (owner-only) stands in. */
export async function softDeletePatient(tx: Tx, actor: Actor, id: string): Promise<boolean> {
  if (!can({ id: actor.memberId, role: actor.role }, "settings.manage", { mode: "write" }))
    throw new ForbiddenError();
  const done = await tx
    .update(patients)
    .set({ deletedAt: new Date() })
    .where(and(eq(patients.id, id), isNull(patients.deletedAt)))
    .returning({ id: patients.id });
  if (done.length === 0) return false;
  await audit(tx, {
    ...auditBase(actor),
    action: "patient.delete",
    entity: "patient",
    entityId: id,
    patientId: id,
  });
  return true;
}

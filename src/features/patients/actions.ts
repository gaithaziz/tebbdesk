"use server";

import { z } from "zod";
import { withTenant } from "@/server/db";
import { runStaff, type StaffActor } from "@/server/action";
import { createPatientSchema, fieldErrors, updatePatientSchema } from "./schemas";
import { type DuplicateMatch, createPatient, softDeletePatient, updatePatient } from "./service";

export type ActionResult =
  | { ok: true; id?: string }
  | { ok: false; error: "forbidden" | "signed_out" | "read_only" | "not_found" | "unknown" }
  | { ok: false; error: "validation"; fields: Record<string, string> }
  | { ok: false; error: "duplicate"; existing: DuplicateMatch };

const run = <T>(fn: (a: StaffActor) => Promise<T>) => runStaff("patients", fn);

export async function createPatientAction(input: unknown): Promise<ActionResult> {
  return run(async (a) => {
    const parsed = createPatientSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "validation", fields: fieldErrors(parsed.error) };
    const result = await withTenant(a.clinicId, (tx) => createPatient(tx, a, parsed.data));
    return result.ok ? { ok: true, id: result.id } : result;
  });
}

export async function updatePatientAction(input: unknown): Promise<ActionResult> {
  return run(async (a) => {
    const parsed = updatePatientSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "validation", fields: fieldErrors(parsed.error) };
    const { id, ...rest } = parsed.data;
    const result = await withTenant(a.clinicId, (tx) => updatePatient(tx, a, id, rest));
    return result.ok ? { ok: true, id } : result;
  });
}

export async function deletePatientAction(input: unknown): Promise<ActionResult> {
  return run(async (a) => {
    const id = z.uuid().safeParse(input);
    if (!id.success) return { ok: false, error: "not_found" };
    const done = await withTenant(a.clinicId, (tx) => softDeletePatient(tx, a, id.data));
    return done ? { ok: true } : { ok: false, error: "not_found" };
  });
}

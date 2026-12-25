import { eq } from "drizzle-orm";
import { audit } from "@/server/audit";
import type { Tx } from "@/server/db";
import { clinics } from "@/server/db/schema";
import { can } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { messagingSchema, readMessaging, type Messaging } from "./settings";

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

/**
 * Saves the clinic's timing and message choices (`clinics.settings.messaging`). Needs `messages.templates`, which covers timing only; validated here
 * again (the screen's checks are only help). Audited with the names of what changed, never any text.
 */
export async function saveMessaging(
  tx: Tx,
  actor: Actor,
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: "invalid" }> {
  if (!can({ id: actor.memberId, role: actor.role }, "messages.templates", { mode: "write" }))
    throw new ForbiddenError();
  const parsed = messagingSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const [clinic] = await tx
    .select({ settings: clinics.settings })
    .from(clinics)
    .where(eq(clinics.id, actor.clinicId))
    .for("update"); // a text the platform admin saves at the same moment is kept
  if (!clinic) throw new ForbiddenError();
  const before = readMessaging(clinic.settings);
  const after: Messaging = parsed.data;
  const changed = (["reminder", "followup", "quietHours"] as const)
    .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .join(",");
  await tx
    .update(clinics)
    .set({ settings: { ...((clinic.settings ?? {}) as Record<string, unknown>), messaging: after } })
    .where(eq(clinics.id, actor.clinicId));
  await audit(tx, {
    clinicId: actor.clinicId,
    actorUserId: actor.userId,
    actorRole: actor.role,
    action: "settings.messaging.update",
    entity: "clinic",
    entityId: actor.clinicId,
    reason: changed || "none",
  });
  return { ok: true };
}

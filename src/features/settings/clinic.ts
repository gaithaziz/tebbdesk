import { listBundles } from "@/features/bundles/service";
import { currentBranch } from "@/server/branch";
import { and, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/server/audit";
import type { Tx } from "@/server/db";
import { branches, clinics, members, services } from "@/server/db/schema";
import { can } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import { normalizePhone } from "@/lib/format";
import { isHexColor } from "@/lib/brand";
import type { Actor } from "./service";

/** Clinic identity, first branch details, online-booking status and the setup checklist (M1.5). Owner only. */

function assertOwner(actor: Actor, mode: "read" | "write") {
  if (!can({ id: actor.memberId, role: actor.role }, "settings.manage", { mode })) throw new ForbiddenError();
}

export const identitySchema = z.object({
  nameAr: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().max(120).nullish(),
  brandColor: z.string().refine(isHexColor, "invalid_color"),
  address: z.string().trim().max(200).nullish(),
  mapUrl: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .refine((v) => !v || /^https:\/\//i.test(v), "invalid_url"),
  phone: z
    .string()
    .trim()
    .max(30)
    .nullish()
    .refine((v) => !v || normalizePhone(v) !== null, "invalid_phone"),
});
export type IdentityInput = z.output<typeof identitySchema>;

export async function getIdentity(tx: Tx, actor: Actor) {
  assertOwner(actor, "read");
  const [clinic] = await tx.select().from(clinics).where(eq(clinics.id, actor.clinicId));
  const [branch] = await tx
    .select()
    .from(branches)
    .where(and(eq(branches.clinicId, actor.clinicId), isNull(branches.deletedAt)))
    .orderBy(branches.createdAt)
    .limit(1);
  const settings = clinic.settings as { booking?: { enabled?: boolean }; setup?: { dismissed?: boolean } };
  return {
    slug: clinic.slug,
    logoKey: clinic.logoKey,
    nameAr: clinic.nameAr,
    nameEn: clinic.nameEn,
    brandColor: clinic.brandColor,
    address: branch?.address ?? null,
    mapUrl: branch?.mapUrl ?? null,
    phone: branch?.phone ?? null,
    bookingEnabled: settings.booking?.enabled ?? false,
    setupDismissed: settings.setup?.dismissed ?? false,
  };
}

export async function saveIdentity(tx: Tx, actor: Actor, input: IdentityInput) {
  assertOwner(actor, "write");
  // Store the colour as picked; the contrast-safe version is derived wherever it is shown.
  await tx
    .update(clinics)
    .set({ nameAr: input.nameAr, nameEn: input.nameEn || null, brandColor: input.brandColor })
    .where(eq(clinics.id, actor.clinicId));
  const [branch] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.clinicId, actor.clinicId), isNull(branches.deletedAt)))
    .orderBy(branches.createdAt)
    .limit(1);
  if (branch) {
    await tx
      .update(branches)
      .set({
        address: input.address || null,
        mapUrl: input.mapUrl || null,
        phone: input.phone ? normalizePhone(input.phone) : null,
      })
      .where(eq(branches.id, branch.id));
  }
  await audit(tx, {
    clinicId: actor.clinicId,
    actorUserId: actor.userId,
    actorRole: actor.role,
    action: "clinic.identity",
    entity: "clinic",
    entityId: actor.clinicId,
  });
}

export async function dismissSetup(tx: Tx, actor: Actor) {
  assertOwner(actor, "write");
  const [clinic] = await tx
    .select({ settings: clinics.settings })
    .from(clinics)
    .where(eq(clinics.id, actor.clinicId));
  await tx
    .update(clinics)
    .set({ settings: { ...clinic.settings, setup: { dismissed: true } } })
    .where(eq(clinics.id, actor.clinicId));
}

export type SetupStep = {
  key: "identity" | "hours" | "services" | "bundles" | "team" | "booking";
  done: boolean;
  href: string;
};

/** What is still to do after the clinic is created. Computed from the data, so nothing can drift. */
export async function setupProgress(
  tx: Tx,
  actor: Actor,
): Promise<{ steps: SetupStep[]; dismissed: boolean; hasPractitioner: boolean; coreDone: number }> {
  assertOwner(actor, "read");
  const id = await getIdentity(tx, actor);
  const branch = await currentBranch(tx);
  const [practitioners] = await tx
    .select({ n: count() })
    .from(members)
    .where(
      and(
        eq(members.clinicId, actor.clinicId),
        eq(members.status, "active"),
        eq(members.isPractitioner, true),
      ),
    );
  const [svc] = await tx
    .select({ n: count() })
    .from(services)
    .where(and(eq(services.clinicId, actor.clinicId), eq(services.active, true)));
  const [team] = await tx
    .select({ n: count() })
    .from(members)
    .where(and(eq(members.clinicId, actor.clinicId), eq(members.status, "active")));
  const steps: SetupStep[] = [
    {
      key: "identity",
      done: Boolean(id.address && id.phone),
      href: "/settings/clinic",
    },
    {
      key: "hours",
      done: Object.values(branch?.workingHours ?? {}).some((r) => r.length > 0),
      href: "/settings/hours",
    },
    { key: "services", done: Number(svc?.n ?? 0) > 0, href: "/settings/services" },
    // Optional: a clinic with no packages just skips it.
    { key: "bundles", done: (await listBundles(tx)).length > 0, href: "/settings/services" },
    { key: "team", done: Number(team?.n ?? 0) > 1, href: "/settings/team" },
    { key: "booking", done: id.bookingEnabled, href: "/settings/booking" },
  ];
  return {
    steps,
    hasPractitioner: practitioners.n > 0,
    coreDone: steps.slice(0, 3).filter((s) => s.done).length,
    dismissed: id.setupDismissed,
  };
}

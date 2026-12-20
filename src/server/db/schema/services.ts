import { bigint, boolean, index, integer, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { id, tenantIsolation, timestamps } from "./_helpers";
import { clinics } from "./clinics";

/** A bookable item with a default duration and price (docs/DOMAIN.md › Core entities). Deactivated, never deleted. */
export const services = pgTable(
  "services",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    durationMin: integer("duration_min").notNull(),
    /** Integer fils (1 JD = 1000 fils), tax-inclusive. */
    priceFils: bigint("price_fils", { mode: "number" }).notNull(),
    isBookableOnline: boolean("is_bookable_online").notNull().default(true),
    active: boolean("active").notNull().default(true),
    packKey: text("pack_key"),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t) => [index("services_clinic_idx").on(t.clinicId, t.active), tenantIsolation()],
);

export type BundleLine = { serviceId: string; sessions: number };

/**
 * A ready course the owner sets up beside the services («باقة»): sessions of one or more services for one price.
 * Kept apart from `services` so it can never be booked or billed as a single visit. Deactivated, never deleted.
 */
export const bundles = pgTable(
  "bundles",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    priceFils: bigint("price_fils", { mode: "number" }).notNull(),
    lines: jsonb("lines").$type<BundleLine[]>().notNull(),
    /** Days the sessions stay usable from the day the bundle starts; null for no expiry. */
    validDays: integer("valid_days"),
    isBookableOnline: boolean("is_bookable_online").notNull().default(true),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t) => [index("bundles_clinic_idx").on(t.clinicId, t.active), tenantIsolation()],
);

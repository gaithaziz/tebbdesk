/**
 * Default roles and permissions: docs/DOMAIN.md › Roles and permissions.
 * Change this file and that table together.
 */

export const ROLE_KEYS = ["owner", "co_owner", "doctor", "receptionist", "accountant", "assistant"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

/**
 * The owner and co-owners have every permission and are never customised (no clinic role, no per-clinic edit).
 * A co-owner is given and taken away only by the owner, and can't change the owner or another co-owner
 * (src/features/team/service.ts; decided 2026-12-05, PLAN.md).
 */
export const OWNER_ROLES: ReadonlySet<RoleKey> = new Set(["owner", "co_owner"]);
export const isOwnerRole = (role: RoleKey) => OWNER_ROLES.has(role);

export const PERMISSION_KEYS = [
  "appointments.view_book",
  "appointments.move_cancel",
  "patients.manage",
  "clinical.view_edit",
  "chart.view_edit",
  "orders.results",
  "payments.collect",
  "payments.discount",
  "payments.delete",
  "cashbox.manage",
  "finance.view",
  "team.manage",
  "settings.manage",
  /** Reminder and follow-up timing, and seeing the texts. The texts themselves are the platform admin's. */
  "messages.templates",
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

/**
 * full        – unrestricted within the clinic
 * own         – only resources tied to this member (their appointments, patients, income)
 * read        – view only
 * upload_only – may add (e.g. a test result file) but not view
 * limit       – allowed up to a percentage (discounts)
 */
export type Grant =
  | { level: "full" }
  | { level: "own" }
  | { level: "read" }
  | { level: "upload_only" }
  | { level: "limit"; maxPct: number };

const full: Grant = { level: "full" };
const own: Grant = { level: "own" };
const read: Grant = { level: "read" };
const uploadOnly: Grant = { level: "upload_only" };
const upTo = (maxPct: number): Grant => ({ level: "limit", maxPct });

const everything = Object.fromEntries(PERMISSION_KEYS.map((k) => [k, full])) as Record<PermissionKey, Grant>;

export const DEFAULT_MATRIX: Record<RoleKey, Partial<Record<PermissionKey, Grant>>> = {
  owner: everything,
  co_owner: everything,
  doctor: {
    "appointments.view_book": own,
    "appointments.move_cancel": own,
    "patients.manage": full,
    "clinical.view_edit": full,
    "chart.view_edit": full,
    "orders.results": full,
    "payments.discount": upTo(20),
    "finance.view": own,
  },
  receptionist: {
    "appointments.view_book": full,
    "appointments.move_cancel": full,
    "patients.manage": full,
    "orders.results": uploadOnly,
    "payments.collect": full,
    "payments.discount": upTo(10),
    "cashbox.manage": full,
  },
  accountant: {
    "payments.collect": full,
    "payments.discount": full,
    "cashbox.manage": full,
    "finance.view": full,
  },
  assistant: {
    "appointments.view_book": full,
    "patients.manage": full,
    "clinical.view_edit": read,
    "chart.view_edit": read,
    "orders.results": full,
  },
};

/**
 * Which levels a clinic may give each permission in a custom role (docs/PLANS-PRO-ADMIN-PLAN.md phase 5). "own" only
 * where the data has an owner, "upload only" only for test results, a percentage only for discounts.
 */
export const ALLOWED_LEVELS: Record<PermissionKey, readonly Grant["level"][]> = {
  "appointments.view_book": ["full", "own"],
  "appointments.move_cancel": ["full", "own"],
  "patients.manage": ["full", "read"],
  "clinical.view_edit": ["full", "own", "read"],
  "chart.view_edit": ["full", "read"],
  "orders.results": ["full", "upload_only"],
  "payments.collect": ["full"],
  "payments.discount": ["full", "limit"],
  "payments.delete": ["full"],
  "cashbox.manage": ["full"],
  "finance.view": ["full", "own"],
  "team.manage": ["full"],
  "settings.manage": ["full"],
  "messages.templates": ["full"],
};

/** A role that can manage the team, the settings or all the money needs two-step login, like the owner. */
export function grantsNeedTwoFactor(grants: Partial<Record<PermissionKey, Grant>>): boolean {
  return (
    grants["team.manage"]?.level === "full" ||
    grants["settings.manage"]?.level === "full" ||
    grants["finance.view"]?.level === "full"
  );
}

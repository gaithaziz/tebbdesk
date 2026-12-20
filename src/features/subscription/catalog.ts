import type { Plan } from "@/server/db/schema";

/**
 * What each plan includes: the single source of truth for prices, limits and features (docs/DOMAIN.md › Plans and
 * limits, PLAN.md §10). Seats, branches and storage are enforced on the server from here; Pro-only features are checked
 * with `hasFeature` in every action and page that uses them. Prices are in fils and include the 16% tax.
 */
export const FEATURES = ["custom_roles", "doctor_shares", "multi_branch", "cross_branch_reports"] as const;
export type Feature = (typeof FEATURES)[number];

/**
 * Whether each feature is built yet. A plan card shows "coming soon" for the rest, so no clinic is sold something that
 * isn't there (docs/PLANS-PRO-ADMIN-PLAN.md). Flip a feature to true in the release that ships it.
 */
export const FEATURE_LIVE: Record<Feature, boolean> = {
  custom_roles: true,
  doctor_shares: true,
  multi_branch: true,
  cross_branch_reports: true,
};

export type PlanSpec = {
  /** null = by quote (custom). */
  monthlyFils: number | null;
  yearlyFils: number | null;
  /** Included practitioner seats; null = no cap. */
  practitioners: number | null;
  /** Included branches; null = no cap. */
  branches: number | null;
  /** Included file storage in GB; null = agreed per contract. */
  storageGb: number | null;
  /** Price of one extra practitioner a month, in fils. */
  extraPractitionerFils: number;
  /** Price of one extra branch a month, in fils; null = extra branches aren't sold on this plan. */
  extraBranchFils: number | null;
  features: readonly Feature[];
};

const EVERY_PLAN: readonly Feature[] = ["custom_roles", "doctor_shares"];

export const PLANS: Record<Plan, PlanSpec> = {
  basic: {
    monthlyFils: 20_000,
    yearlyFils: 200_000,
    practitioners: 3,
    branches: 1,
    storageGb: 25,
    extraPractitionerFils: 5_000,
    extraBranchFils: null,
    features: EVERY_PLAN,
  },
  pro: {
    monthlyFils: 39_000,
    yearlyFils: 390_000,
    practitioners: 8,
    branches: 3,
    storageGb: 100,
    extraPractitionerFils: 5_000,
    extraBranchFils: 12_000,
    features: FEATURES,
  },
  custom: {
    monthlyFils: null,
    yearlyFils: null,
    practitioners: null,
    branches: null,
    storageGb: null,
    extraPractitionerFils: 5_000,
    extraBranchFils: 12_000,
    features: FEATURES,
  },
};

export const PLAN_KEYS = ["basic", "pro", "custom"] as const satisfies readonly Plan[];

const GB = 1024 ** 3;

export function hasFeature(plan: Plan, feature: Feature): boolean {
  return PLANS[plan].features.includes(feature);
}

/** Practitioner seats: the plan's plus any bought. `null` = no cap. */
export function practitionerLimit(plan: Plan, extra: number): number | null {
  const n = PLANS[plan].practitioners;
  return n === null ? null : n + extra;
}

/** Branches: the plan's plus any bought. `null` = no cap. */
export function branchLimit(plan: Plan, extra: number): number | null {
  const n = PLANS[plan].branches;
  return n === null ? null : n + extra;
}

/** Storage cap in bytes: an explicit override (set by the platform) wins over the plan's. `null` = no cap. */
export function storageLimitBytes(plan: Plan, overrideGb: number | null = null): number | null {
  if (overrideGb !== null) return overrideGb * GB;
  const gb = PLANS[plan].storageGb;
  return gb === null ? null : gb * GB;
}

/**
 * Suggested amount in fils for `months` of a plan: yearly price for whole years (10 × monthly), monthly price otherwise,
 * plus extra practitioners and branches per month. `null` for a custom plan (quoted).
 */
export function suggestedAmountFils(
  plan: Plan,
  months: number,
  extraPractitioners: number,
  extraBranches = 0,
): number | null {
  const p = PLANS[plan];
  if (p.monthlyFils === null || p.yearlyFils === null) return null;
  const base = months % 12 === 0 ? (months / 12) * p.yearlyFils : months * p.monthlyFils;
  const extras =
    months * (extraPractitioners * p.extraPractitionerFils + extraBranches * (p.extraBranchFils ?? 0));
  return base + extras;
}

/** TebbDesk's sales WhatsApp number (the same one the landing page's form opens), digits only. */
export const SALES_WHATSAPP = "962781503346";

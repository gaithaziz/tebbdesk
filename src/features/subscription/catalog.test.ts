import { describe, expect, it } from "vitest";
import {
  FEATURES,
  PLANS,
  branchLimit,
  hasFeature,
  practitionerLimit,
  storageLimitBytes,
  suggestedAmountFils,
} from "./catalog";

const GB = 1024 ** 3;

describe("plan catalogue (docs/DOMAIN.md › Plans and limits)", () => {
  it("prices include tax and a year costs ten months", () => {
    expect(PLANS.basic.monthlyFils).toBe(20_000);
    expect(PLANS.pro.monthlyFils).toBe(39_000);
    expect(PLANS.basic.yearlyFils).toBe(PLANS.basic.monthlyFils! * 10);
    expect(PLANS.pro.yearlyFils).toBe(PLANS.pro.monthlyFils! * 10);
    expect(PLANS.custom.monthlyFils).toBeNull();
  });

  it("custom roles and doctor shares are in every plan; the rest is Pro and custom", () => {
    for (const plan of ["basic", "pro", "custom"] as const) {
      expect(hasFeature(plan, "custom_roles")).toBe(true);
      expect(hasFeature(plan, "doctor_shares")).toBe(true);
    }
    for (const f of ["multi_branch", "cross_branch_reports"] as const) {
      expect(hasFeature("basic", f)).toBe(false);
      expect(hasFeature("pro", f)).toBe(true);
      expect(hasFeature("custom", f)).toBe(true);
    }
    expect(PLANS.pro.features).toEqual(FEATURES);
  });

  it("limits: seats and branches add bought extras; custom has no cap", () => {
    expect(practitionerLimit("basic", 0)).toBe(3);
    expect(practitionerLimit("basic", 2)).toBe(5);
    expect(practitionerLimit("pro", 1)).toBe(9);
    expect(practitionerLimit("custom", 4)).toBeNull();
    expect(branchLimit("basic", 0)).toBe(1);
    expect(branchLimit("pro", 2)).toBe(5);
    expect(branchLimit("custom", 0)).toBeNull();
  });

  it("storage: the plan's, unless the platform set an override", () => {
    expect(storageLimitBytes("basic")).toBe(25 * GB);
    expect(storageLimitBytes("pro")).toBe(100 * GB);
    expect(storageLimitBytes("custom")).toBeNull();
    expect(storageLimitBytes("basic", 40)).toBe(40 * GB);
    expect(storageLimitBytes("custom", 500)).toBe(500 * GB);
  });

  it("suggested amounts: yearly for whole years, extras per month", () => {
    expect(suggestedAmountFils("basic", 1, 0)).toBe(20_000);
    expect(suggestedAmountFils("basic", 12, 0)).toBe(200_000);
    expect(suggestedAmountFils("pro", 3, 1)).toBe(3 * 39_000 + 3 * 5_000);
    expect(suggestedAmountFils("pro", 12, 0, 1)).toBe(390_000 + 12 * 12_000);
    expect(suggestedAmountFils("custom", 1, 0)).toBeNull();
  });
});

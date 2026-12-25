import { describe, expect, it } from "vitest";
import { patientHref, safeReturn } from "./return-to";

describe("safeReturn", () => {
  it("accepts staff screens and says which one", () => {
    expect(safeReturn("/")).toEqual({ href: "/", key: "today" });
    expect(safeReturn("/calendar?d=2026-12-24&view=week")).toEqual({
      href: "/calendar?d=2026-12-24&view=week",
      key: "calendar",
    });
    expect(safeReturn("/finance/debts")?.key).toBe("balances");
  });
  it("refuses other sites, scripts and unknown paths", () => {
    for (const bad of [
      "https://evil.test/",
      "//evil.test",
      "/\\evil.test",
      "javascript:alert(1)",
      "/api/auth/sign-out",
      "/settings/team",
      "/patients/../api",
      "",
      undefined,
      ["/"],
      "/calendar?" + "a".repeat(400),
    ])
      expect(safeReturn(bad), String(bad)).toBeNull();
  });
  it("drops an open panel and a nested way back", () => {
    expect(safeReturn("/patients?page=2&p=abc&back=%2F")?.href).toBe("/patients?page=2");
  });
});

describe("patientHref", () => {
  it("keeps the way back, except to the plain list", () => {
    expect(patientHref("x")).toBe("/patients?p=x");
    expect(patientHref("x", { back: "/" })).toBe("/patients?p=x&back=%2F");
    expect(patientHref("x", { record: true, back: "/calendar" })).toBe("/patients/x?back=%2Fcalendar");
    expect(patientHref("x", { record: true, back: "/patients" })).toBe("/patients/x");
    expect(patientHref("x", { back: "https://evil.test" })).toBe("/patients?p=x");
  });
});

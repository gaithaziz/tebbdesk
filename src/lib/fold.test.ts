import { expect, it } from "vitest";
import { canSearch, matches } from "./fold";

it("ignores letter variants, vowel marks, case and word order", () => {
  expect(matches("أرصدة المرضى", "ارصده")).toBe(true);
  expect(matches("ساعات الدّوام", "الدوام ساعات")).toBe(true);
  expect(matches("Opening hours", "HOURS")).toBe(true);
  expect(matches("الخدمات", "فريق")).toBe(false);
});

it("looks a patient up from two characters, or any number", () => {
  expect(["7", "٧", "1018", "لي"].every(canSearch)).toBe(true);
  expect(["", " ", "ل", "-"].some(canSearch)).toBe(false);
});

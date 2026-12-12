import { describe, expect, it } from "vitest";
import { PACK_KEYS, getPack } from "@/features/packs";
import { asks, templateSchema, validateValues, type Field } from "./template";
import { TEMPLATES, getTemplate } from "./templates";

const physio = getTemplate("physio_initial")!;

describe("questions for one sex", () => {
  const pregnant = {
    key: "p",
    type: "boolean",
    labelAr: "حامل",
    labelEn: "Pregnant",
    forSex: "female",
  } as Field;
  it("skips the question for the other sex, but never hides an answer already written", () => {
    expect(asks(pregnant, "male", undefined)).toBe(false);
    expect(asks(pregnant, "female", undefined)).toBe(true);
    expect(asks(pregnant, null, undefined)).toBe(true);
    expect(asks(pregnant, "male", true)).toBe(true);
  });
});

describe("templates", () => {
  it("every built-in template is valid and every pack only references templates that exist", () => {
    expect(Object.keys(TEMPLATES).length).toBeGreaterThan(0);
    for (const k of PACK_KEYS) for (const f of getPack(k).forms) expect(getTemplate(f), f).not.toBeNull();
  });
  it("rejects duplicate field keys, one-option selects and an inverted scale", () => {
    const f = (x: object) => ({ key: "a", labelAr: "أ", labelEn: "A", ...x });
    const wrap = (fields: object[]) => ({
      key: "t",
      version: 1,
      titleAr: "ت",
      titleEn: "T",
      sections: [{ titleAr: "س", titleEn: "S", fields }],
    });
    expect(templateSchema.safeParse(wrap([f({ type: "text" }), f({ type: "text" })])).success).toBe(false);
    expect(
      templateSchema.safeParse(
        wrap([f({ type: "select", options: [{ value: "x", labelAr: "x", labelEn: "x" }] })]),
      ).success,
    ).toBe(false);
    expect(templateSchema.safeParse(wrap([f({ type: "scale", min: 5, max: 5 })])).success).toBe(false);
  });
});

describe("validateValues", () => {
  it("accepts a partial draft, drops empty values and coerces nothing", () => {
    const r = validateValues(physio, { pain_now: 7, complaint: "", rom_flexion: null });
    expect(r).toEqual({ ok: true, values: { pain_now: 7 } });
  });
  it("refuses unknown keys, out-of-range numbers, bad options and wrong types", () => {
    const r = validateValues(physio, {
      hack: 1,
      pain_now: 11,
      swelling: "maybe",
      rom_flexion: "90",
      aggravating: ["movement", "x"],
      onset: "2026-13-45",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.map((i) => i.field).sort()).toEqual([
        "aggravating",
        "hack",
        "onset",
        "pain_now",
        "rom_flexion",
        "swelling",
      ]);
      expect(r.issues.find((i) => i.field === "hack")?.code).toBe("unknown");
    }
  });
  it("demands required fields only when completing (signing)", () => {
    expect(validateValues(physio, { pain_now: 3 }).ok).toBe(true);
    const r = validateValues(physio, { pain_now: 3 }, { requireComplete: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues).toEqual([{ field: "complaint", code: "required" }]);
    expect(
      validateValues(physio, { pain_now: 0, complaint: "ألم الركبة" }, { requireComplete: true }).ok,
    ).toBe(true);
  });
  it("refuses a non-object", () => {
    expect(validateValues(physio, [1, 2]).ok).toBe(false);
    expect(validateValues(physio, "x").ok).toBe(false);
  });
});

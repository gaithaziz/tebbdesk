import { describe, expect, it } from "vitest";
import {
  formatAge,
  phoneQueryKey,
  formatDate,
  formatMoney,
  formatMonth,
  formatNumber,
  formatPhone,
  formatTime,
  normalizePhone,
  parseMoneyToFils,
  phoneSearchKey,
  formatClock,
} from "./format";

// 07:30 UTC = 10:30 in Amman (UTC+3)
const AT = new Date("2026-11-28T07:30:00Z");

describe("dates are numeric, in Amman time", () => {
  it("formats day/month/year with Arabic-Indic digits", () => {
    expect(formatDate(AT, "ar")).toBe("٢٨/١١/٢٠٢٦");
    expect(formatDate(AT, "en")).toBe("28/11/2026");
  });

  it("can drop the year and add the weekday", () => {
    expect(formatDate(AT, "ar", { withYear: false })).toBe("٢٨/١١");
    expect(formatDate(AT, "ar", { weekday: true })).toBe("السبت ٢٨/١١/٢٠٢٦");
  });

  it("uses Amman's calendar day, not UTC's", () => {
    // 22:30 UTC on the 28th is already the 29th in Amman
    expect(formatDate(new Date("2026-11-28T22:30:00Z"), "en")).toBe("29/11/2026");
  });

  it("formats months and 12-hour times", () => {
    expect(formatMonth(AT, "ar")).toBe("١١/٢٠٢٦");
    expect(formatTime(AT, "ar")).toBe("١٠:٣٠");
    expect(formatTime(AT, "ar", { suffix: true })).toBe("١٠:٣٠ ص");
    expect(formatTime(new Date("2026-11-28T10:05:00Z"), "en", { suffix: true })).toBe("1:05 PM");
  });
});

describe("money is integer fils", () => {
  it("hides fils when zero and groups thousands", () => {
    expect(formatMoney(35_000, "ar")).toBe("٣٥ د.أ");
    expect(formatMoney(4_250_000, "ar")).toBe("٤٬٢٥٠ د.أ");
    expect(formatMoney(4_250_000, "en")).toBe("4,250 JD");
  });

  it("shows three fils digits when non-zero", () => {
    expect(formatMoney(35_500, "ar")).toBe("٣٥٫٥٠٠ د.أ");
    expect(formatMoney(35_500, "en", { unit: false })).toBe("35.500");
  });

  it("rejects non-integer fils", () => {
    expect(() => formatMoney(35.5, "en")).toThrow(RangeError);
  });

  it("parses typed amounts into fils", () => {
    expect(parseMoneyToFils("35")).toBe(35_000);
    expect(parseMoneyToFils("35.5")).toBe(35_500);
    expect(parseMoneyToFils("٣٥٫٥")).toBe(35_500);
    expect(parseMoneyToFils("1٬250")).toBe(1_250_000);
    expect(parseMoneyToFils("35.1234")).toBeNull();
    expect(parseMoneyToFils("abc")).toBeNull();
  });

  it("formats plain numbers", () => {
    expect(formatNumber(1724, "ar")).toBe("١٬٧٢٤");
  });
});

describe("Jordanian phone numbers", () => {
  it.each([
    ["0791234567", "+962791234567"],
    ["0791 234 567", "+962791234567"],
    ["791234567", "+962791234567"],
    ["+962 79 123 4567", "+962791234567"],
    ["00962791234567", "+962791234567"],
    ["٠٧٩١٢٣٤٥٦٧", "+962791234567"],
    ["065921100", "+96265921100"],
  ])("normalises %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(["", "12345", "0761234567", "+44 7911 123456"])("rejects %s", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it("displays the local format", () => {
    expect(formatPhone("+962791234567")).toBe("0791 234 567");
    expect(formatPhone("+96265921100")).toBe("06 592 1100");
  });

  it("builds a search key from the last 9 digits", () => {
    expect(phoneSearchKey("0791 234 567")).toBe("791234567");
    expect(phoneSearchKey("+962791234567")).toBe("791234567");
  });
});

describe("formatAge", () => {
  const now = new Date("2026-11-29T09:00:00Z");
  it("counts whole years, not yet reached birthday", () => {
    expect(formatAge("1992-12-01", now, "en")).toBe("33 y");
    expect(formatAge("1992-11-29", now, "en")).toBe("34 y");
  });
  it("shows months under a year, in Arabic digits", () => {
    expect(formatAge("2026-03-15", now, "ar")).toBe("٨ أشهر");
    expect(formatAge("1992-11-29", now, "ar")).toBe("٣٤ سنة");
  });
});

describe("phoneQueryKey", () => {
  it("drops the national 0 and the country code so partial local numbers match the stored key", () => {
    expect(phoneQueryKey("0795331")).toBe("795331");
    expect(phoneQueryKey("٠٧٩٥٣٣")).toBe("79533");
    expect(phoneQueryKey("+962 79 533")).toBe("79533");
    expect(phoneQueryKey("00962795331204")).toBe("795331204");
    expect(phoneQueryKey("795331204")).toBe("795331204");
  });
});

describe("formatClock", () => {
  it("shows a stored time of day in the screen's digits, on a 12-hour clock", () => {
    expect(formatClock("16:00", "ar")).toBe("٤:٠٠ م");
    expect(formatClock("00:05", "en")).toBe("12:05 AM");
  });
});

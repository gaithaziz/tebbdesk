import type { Locale } from "@/i18n/routing";

/**
 * All user-facing formatting lives here (docs/DESIGN.md › Formatting).
 * Dates are always numeric, money is integer fils, display time zone is Asia/Amman.
 */

export const TIME_ZONE = "Asia/Amman";

const NUMBER_LOCALE: Record<Locale, string> = {
  ar: "ar-JO-u-nu-arab", // Arabic-Indic digits, ٫ decimal, ٬ grouping
  en: "en-JO",
};

function digits(n: number, locale: Locale, minimumIntegerDigits = 1): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[locale], {
    useGrouping: false,
    minimumIntegerDigits,
  }).format(n);
}

type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number };

function zonedParts(date: Date): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

/** ٢٨/١١/٢٠٢٦ · with `withYear: false` → ٢٨/١١ · with `weekday: true` → السبت ٢٨/١١/٢٠٢٦ */
export function formatDate(
  date: Date,
  locale: Locale,
  options: { withYear?: boolean; weekday?: boolean } = {},
): string {
  const { withYear = true, weekday = false } = options;
  const p = zonedParts(date);
  const core = [p.day, p.month, ...(withYear ? [p.year] : [])].map((n) => digits(n, locale)).join("/");
  if (!weekday) return core;
  const name = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: TIME_ZONE }).format(date);
  return `${name} ${core}`;
}

/** ١١/٢٠٢٦ */
export function formatMonth(date: Date, locale: Locale): string {
  const p = zonedParts(date);
  return `${digits(p.month, locale)}/${digits(p.year, locale)}`;
}

/** ١٠:٣٠ · with `suffix: true` → ١٠:٣٠ ص (public booking and WhatsApp messages) */
export function formatTime(date: Date, locale: Locale, options: { suffix?: boolean } = {}): string {
  const p = zonedParts(date);
  const hour12 = p.hour % 12 || 12;
  const core = `${digits(hour12, locale)}:${digits(p.minute, locale, 2)}`;
  if (!options.suffix) return core;
  const isAm = p.hour < 12;
  const suffix = locale === "ar" ? (isAm ? "ص" : "م") : isAm ? "AM" : "PM";
  return `${core} ${suffix}`;
}

/** A stored time of day ("16:00", Amman) → ٤:٠٠ م */
export function formatClock(hhmm: string, locale: Locale): string {
  const [h, m] = hhmm.split(":").map(Number);
  const core = `${digits(h % 12 || 12, locale)}:${digits(m, locale, 2)}`;
  return `${core} ${locale === "ar" ? (h < 12 ? "ص" : "م") : h < 12 ? "AM" : "PM"}`;
}

/** File numbers are identifiers, not quantities: no thousands separator (١٠٤٢). */
export function formatFileNo(n: number, locale: Locale): string {
  return digits(n, locale);
}

/** Plain number with grouping: ٤٬٢٥٠ */
export function formatNumber(n: number, locale: Locale): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[locale]).format(n);
}

/**
 * Money is stored as integer fils (1 JD = 1000 fils).
 * ٣٥ د.أ · ٤٬٢٥٠ د.أ · ٣٥٫٥٠٠ د.أ (fils shown only when non-zero)
 */
export function formatMoney(fils: number, locale: Locale, options: { unit?: boolean } = {}): string {
  if (!Number.isSafeInteger(fils)) throw new RangeError("Money must be an integer number of fils");
  const fractionDigits = fils % 1000 === 0 ? 0 : 3;
  const amount = new Intl.NumberFormat(NUMBER_LOCALE[locale], {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(fils / 1000);
  if (options.unit === false) return amount;
  return locale === "ar" ? `${amount} د.أ` : `${amount} JD`;
}

/** JD amount typed by staff ("35.5", "٣٥٫٥") → integer fils (35500). Returns null when invalid. */
export function parseMoneyToFils(input: string): number | null {
  const normalized = toAsciiDigits(input).replace(/[٫,]/g, ".").replace(/[٬\s]/g, "").trim();
  if (!/^\d+(\.\d{1,3})?$/.test(normalized)) return null;
  const [whole, frac = ""] = normalized.split(".");
  return Number(whole) * 1000 + Number(frac.padEnd(3, "0"));
}

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC = "۰۱۲۳۴۵۶۷۸۹";

export function toAsciiDigits(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (ch) => {
    const i = ARABIC_INDIC.indexOf(ch);
    return String(i >= 0 ? i : EASTERN_ARABIC.indexOf(ch));
  });
}

const JO_MOBILE = /^7[789]\d{7}$/;
const JO_LANDLINE = /^[2-6]\d{7}$/;

/**
 * Normalises a Jordanian phone number to E.164 (+9627XXXXXXXX).
 * Accepts 0791234567, 791234567, +962791234567, 00962791234567 and Arabic-Indic digits.
 * Returns null when it isn't a valid Jordanian mobile or landline.
 */
export function normalizePhone(input: string): string | null {
  let d = toAsciiDigits(input).replace(/[^\d+]/g, "");
  if (d.startsWith("+962")) d = d.slice(4);
  else if (d.startsWith("00962")) d = d.slice(5);
  else if (d.startsWith("962") && d.length >= 11) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  if (JO_MOBILE.test(d) || JO_LANDLINE.test(d)) return `+962${d}`;
  return null;
}

/** +962791234567 → 0791 234 567 · +96265921100 → 06 592 1100. Always render inside dir="ltr". */
export function formatPhone(e164: string): string {
  if (!e164.startsWith("+962")) return e164;
  const local = `0${e164.slice(4)}`;
  if (local.length === 10) return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
  if (local.length === 9) return `${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5)}`;
  return local;
}

/** Search key for patients: the last 9 digits, so "0791…" and "+962791…" match. */
export function phoneSearchKey(input: string): string {
  return toAsciiDigits(input).replace(/\D/g, "").slice(-9);
}

/** Age in whole years from a `YYYY-MM-DD` date of birth: ٣٤ سنة · 34 y. Under a year: ٨ أشهر · 8 mo. */
export function formatAge(dob: string, now: Date, locale: Locale): string {
  const [by, bm, bd] = dob.split("-").map(Number);
  const p = zonedParts(now);
  let months = (p.year - by) * 12 + (p.month - bm);
  if (p.day < bd) months -= 1;
  months = Math.max(0, months);
  if (months < 12) return locale === "ar" ? `${digits(months, locale)} أشهر` : `${months} mo`;
  const years = Math.floor(months / 12);
  return locale === "ar" ? `${digits(years, locale)} سنة` : `${years} y`;
}

/**
 * The part of a typed phone query to match against stored keys (last 9 digits of E.164). Staff type
 * "0795…", "+962795…" or "٠٧٩٥…" and a prefix of it: drop the country code and the national 0 first.
 */
export function phoneQueryKey(input: string): string {
  let d = toAsciiDigits(input).replace(/\D/g, "");
  if (d.startsWith("00962")) d = d.slice(5);
  else if (d.startsWith("962")) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  return d.slice(-9);
}

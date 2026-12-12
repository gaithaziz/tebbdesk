/**
 * Demo clinics: one FAKE clinic per specialty pack (`demo-dental`, `demo-physio`, …) plus three that show the
 * subscription states (read-only, paused, archived), each filled with every case its screens have: a busy calendar in
 * every appointment state, paid, part-paid, unpaid and voided invoices, a closed cash box, expenses, bills and debts,
 * and patient records with signed, draft, corrected and removed notes and forms, overdue and reviewed tests, voided
 * prescriptions, and the pack's own widgets (teeth, lab work, plans, body chart, photos, exercises, readings, packages).
 *
 * Everything is invented. It goes through the app's own services, so the same rules, checks and audit events apply.
 * Safe to run again: a clinic whose slug already exists is skipped (`pnpm db:reset-demo-clinics` style wipes are not
 * part of this script).
 *
 * Where:
 * - Local: `pnpm db:seed-demo`. Staff sign in as `<role>@demo-<pack>.test` (role = owner, doctor, assistant, reception,
 *   accounts) with the local demo password from scripts/seed.ts. Owners must set up two-step login first.
 * - Production: only through the manual GitHub workflow "Seed demo clinics" (approval required), which sets
 *   SEED_DEMO_PRODUCTION=1. There the staff get NO password: the platform admin enters each clinic with a support visit,
 *   and can give a staff account a one-time password from the console to try a role. Files and photos are added only
 *   where file storage is configured (docs/DEMO-DATA.md).
 */
import { deflateSync } from "node:zlib";
import { hashPassword } from "better-auth/crypto";
import { config } from "dotenv";
import { eq, sql } from "drizzle-orm";
import { phoneSearchKey } from "../src/lib/format";
import { addDays, dateKeyOf, localToUtc } from "../src/lib/tz";
import { createDb, runAsTenant, type Db, type Tx } from "../src/server/db";
import {
  accounts,
  appointments,
  branches,
  cashBoxes,
  clinics,
  invoiceItems,
  invoices,
  members,
  patients,
  payments,
  platformAdmins,
  subscriptionPayments,
  users,
  type ClinicStatus,
} from "../src/server/db/schema";
import { uuidv7 } from "../src/server/db/uuid";
import type { RoleKey } from "../src/server/permissions/matrix";
import { PACK_KEYS, getPack } from "../src/features/packs";
import { applyPack } from "../src/features/packs/apply";
import {
  addNote,
  amendNote,
  confirmUpload,
  createOrder,
  requestUpload,
  reviewOrder,
  signNote,
} from "../src/features/clinical/service";
import { amendEntry, createEntry, saveEntry, signEntry } from "../src/features/forms/service";
import { getTemplate } from "../src/features/forms/templates";
import { fieldsOf, type FormTemplate } from "../src/features/forms/template";
import { getMeasurement } from "../src/features/measurements/catalog";
import { addMeasurement } from "../src/features/measurements/service";
import { createPrescription, voidPrescription } from "../src/features/prescriptions/service";
import { addChartEntry, createLabOrder, listConditions, setLabDate } from "../src/features/dental/service";
import { addFinding } from "../src/features/body/service";
import { assignExercise, listLibrary, stopExercise } from "../src/features/exercises/service";
import { addItem, createPlan, setItemStatus } from "../src/features/plans/service";
import { sellPlan } from "../src/features/packages/service";
import { voidInvoice, closeCashBox } from "../src/features/billing/service";
import { addExpense, addRecurring } from "../src/features/finance/service";
import { addDebt, payDebt } from "../src/features/finance/debts";
import { removeEntry } from "../src/features/records/removal";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { deleteClinicRows, tenantTablesInDeleteOrder } from "./lib/tenant-tables";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

const PRODUCTION = process.env.SEED_DEMO_PRODUCTION === "1";

/**
 * Its own storage client from the four S3_* variables only, so the GitHub job needs no other app secret. Without
 * them the demo clinics simply get no files or photos.
 */
const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
const storage =
  S3_ENDPOINT && S3_BUCKET && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY
    ? new S3Client({
        region: "auto",
        endpoint: S3_ENDPOINT,
        forcePathStyle: true,
        credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
      })
    : null;
const putObject = (key: string, body: Uint8Array, mime: string) =>
  storage!.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, Body: body, ContentType: mime }));
const LOCAL_PASSWORD = "smile-demo-2026"; // the published local demo password (scripts/seed.ts)

// ───────────────────────── fake people ─────────────────────────

const MALE = ["محمد", "أحمد", "ليث", "عمر", "يوسف", "خالد", "سامي", "طارق", "زيد", "كرم", "حمزة", "مالك"];
const FEMALE = ["سارة", "رنا", "لينا", "دانا", "هديل", "نور", "ميس", "ريم", "تالا", "جود", "سلمى", "بيان"];
const LAST = [
  "العمري",
  "الخطيب",
  "الزعبي",
  "حداد",
  "النسور",
  "المصري",
  "القاسم",
  "الطراونة",
  "العبادي",
  "الشوا",
  "بني هاني",
  "الحجاوي",
  "الرفاعي",
  "السعدي",
  "المومني",
  "الكيلاني",
];

function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

type Staff = {
  key: "owner" | "doctor" | "assistant" | "reception" | "accounts";
  role: RoleKey;
  practitioner: boolean;
};
const STAFF: Staff[] = [
  { key: "owner", role: "owner", practitioner: true },
  { key: "doctor", role: "doctor", practitioner: true },
  { key: "assistant", role: "assistant", practitioner: false },
  { key: "reception", role: "receptionist", practitioner: false },
  { key: "accounts", role: "accountant", practitioner: false },
];

type Actor = {
  clinicId: string;
  userId: string;
  memberId: string;
  role: RoleKey;
  discountLimitPct: number | null;
};

// Names are repeated from messages/*.json › Packs.names so the script needs no i18n runtime.
const PACK_NAMES_AR: Record<string, string> = {
  general: "عامة",
  dental: "أسنان",
  physio: "علاج طبيعي",
  dermatology: "جلدية",
  aesthetics: "تجميل وليزر",
  pediatrics: "أطفال",
  internal: "باطنية",
  obgyn: "نسائية وتوليد",
  ent: "أنف وأذن وحنجرة",
  ophthalmology: "عيون",
  orthopedics: "عظام",
  cardiology: "قلب",
  urology: "مسالك بولية",
  nutrition: "تغذية",
  speech_ot: "نطق وعلاج وظيفي",
};
const PACK_NAMES_EN: Record<string, string> = {
  general: "General practice",
  dental: "Dental",
  physio: "Physiotherapy",
  dermatology: "Dermatology",
  aesthetics: "Aesthetics and laser",
  pediatrics: "Pediatrics",
  internal: "Internal medicine",
  obgyn: "OB/GYN",
  ent: "ENT",
  ophthalmology: "Ophthalmology",
  orthopedics: "Orthopedics",
  cardiology: "Cardiology",
  urology: "Urology",
  nutrition: "Nutrition",
  speech_ot: "Speech and occupational therapy",
};

/** Which subscription case each demo clinic shows on the super-admin console. */
type Plan = { status: ClinicStatus; paidDays: number | null; size: "full" | "small" };

const CLINICS: { slug: string; pack: string; nameAr: string; nameEn: string; plan: Plan }[] = [
  ...PACK_KEYS.map((pack, i) => ({
    slug: `demo-${pack.replace(/_/g, "-")}`,
    pack,
    nameAr: `عيادة تجريبية: ${PACK_NAMES_AR[pack] ?? pack}`,
    nameEn: `Demo clinic: ${PACK_NAMES_EN[pack] ?? pack}`,
    // Renewals inside the 14-day window, one never paid, the rest paid ahead.
    plan: {
      status: "active" as const,
      paidDays: i === 3 ? 5 : i === 5 ? 12 : i === 7 ? null : 30 + i * 20,
      size: "full" as const,
    },
  })),
  {
    slug: "demo-lapsed",
    pack: "general",
    nameAr: "عيادة تجريبية: انتهى اشتراكها",
    nameEn: "Demo clinic: lapsed",
    plan: { status: "read_only", paidDays: -20, size: "small" },
  },
  {
    slug: "demo-paused",
    pack: "general",
    nameAr: "عيادة تجريبية: موقوفة",
    nameEn: "Demo clinic: paused",
    plan: { status: "suspended", paidDays: 40, size: "small" },
  },
  {
    slug: "demo-archived",
    pack: "general",
    nameAr: "عيادة تجريبية: مؤرشفة",
    nameEn: "Demo clinic: archived",
    plan: { status: "archived", paidDays: -90, size: "small" },
  },
];

// ───────────────────────── tiny fake files ─────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** A small PNG: a soft gradient in the given hue with a darker band, so each picture looks a little different. */
function png(hue: [number, number, number], band: number): Uint8Array {
  const w = 160;
  const h = 120;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const shade = 0.55 + 0.45 * (x / w) - (Math.abs(y - band) < 12 ? 0.25 : 0);
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = Math.min(255, hue[0] * shade);
      raw[o + 1] = Math.min(255, hue[1] * shade);
      raw[o + 2] = Math.min(255, hue[2] * shade);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
/** A one-page PDF that says it is demo data. */
function pdf(title: string): Uint8Array {
  const text = `DEMO - ${title.replace(/[()\\]/g, "")} - fake data`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${44 + text.length} >>\nstream\nBT /F1 16 Tf 40 150 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

// ───────────────────────── helpers ─────────────────────────

const ok = <T extends { ok: boolean }>(res: T, what: string): Extract<T, { ok: true }> => {
  if (!res.ok) throw new Error(`${what}: ${JSON.stringify(res)}`);
  return res as Extract<T, { ok: true }>;
};
/** Noon (Amman) on a day `d` days from today, for back-dating records. */
const dayAt = (today: string, d: number, minutes = 12 * 60) => localToUtc(addDays(today, d), minutes);

/** Realistic readings that improve over the five weeks before today (start → end), with a little noise. */
const TREND: Record<string, [number, number, number]> = {
  pain_vas: [7, 2, 0],
  rom_flexion: [85, 130, 0],
  rom_extension: [55, 80, 0],
  weight: [82, 79, 1],
  height: [170, 170, 0],
  pulse: [82, 74, 0],
  bp_systolic: [138, 124, 0],
};
function reading(key: string, daysAgo: number, rand: () => number): number | undefined {
  const t = TREND[key];
  if (!t) return undefined;
  const k = Math.max(0, Math.min(1, (35 - daysAgo) / 35));
  const v = t[0] + (t[1] - t[0]) * k + (rand() - 0.5) * Math.abs(t[1] - t[0]) * 0.08;
  return Math.round(v * 10 ** t[2]) / 10 ** t[2];
}

/** Plausible values for any form template, so every pack's forms can be filled without per-form code. */
function fillForm(t: FormTemplate, rand: () => number, daysAgo = 0): Record<string, unknown> {
  const v: Record<string, unknown> = {};
  for (const f of fieldsOf(t)) {
    switch (f.type) {
      case "text":
        v[f.key] = ["لا يوجد", "خفيف", "منذ أسبوعين", "بعد التمرين", "حسب الحاجة"][Math.floor(rand() * 5)];
        break;
      case "longtext":
        v[f.key] = [
          "المريض بحالة عامة جيدة. لا علامات خطورة.",
          "تحسّن ملحوظ مقارنة بالزيارة السابقة، يستمر على نفس الخطة.",
          "يشكو من انزعاج متقطع يزداد مساءً. نصائح عامة ومراجعة بعد أسبوعين.",
        ][Math.floor(rand() * 3)];
        break;
      case "number": {
        const real = f.measurement ? reading(f.measurement, daysAgo, rand) : undefined;
        if (real !== undefined) {
          v[f.key] = real;
          break;
        }
        const def = f.measurement ? getMeasurement(f.measurement) : undefined;
        const lo = f.min ?? def?.min ?? 1;
        const hi = Math.min(f.max ?? def?.max ?? 100, lo + 100);
        const mid = lo + (hi - lo) * (0.35 + 0.1 * rand());
        const d = f.decimals ?? 0;
        v[f.key] = Math.round(mid * 10 ** d) / 10 ** d;
        break;
      }
      case "scale": {
        const real = f.measurement ? reading(f.measurement, daysAgo, rand) : undefined;
        v[f.key] = Math.round(real ?? Math.max(f.min, Math.min(f.max, f.max * 0.6)));
        break;
      }
      case "boolean":
        v[f.key] = rand() < 0.3;
        break;
      case "select":
        v[f.key] = f.options[Math.floor(rand() * f.options.length)].value;
        break;
      case "multiselect":
        v[f.key] = [f.options[0].value];
        break;
      case "date":
        v[f.key] = addDays(dateKeyOf(new Date()), -30 - Math.floor(rand() * 300));
        break;
    }
  }
  return v;
}

// ───────────────────────── one clinic ─────────────────────────

async function seedClinic(db: Db, spec: (typeof CLINICS)[number], index: number, adminUserId: string | null) {
  const [exists] = await db.select({ id: clinics.id }).from(clinics).where(eq(clinics.slug, spec.slug));
  if (exists) {
    console.log(`skip ${spec.slug} (exists)`);
    return;
  }
  const rand = rng(1000 + index * 77);
  const pick = <T>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
  const today = dateKeyOf(new Date());
  const pack = getPack(spec.pack);
  const widgets = new Set(pack.widgets);
  const full = spec.plan.size === "full";
  const files = storage !== null;

  // Clinic, branch, staff: all in one transaction with the records, so a failure leaves nothing behind.
  const clinicId = uuidv7();
  await runAsTenant(db, clinicId, async (tx: Tx) => {
    const paidUntil = spec.plan.paidDays === null ? null : addDays(today, spec.plan.paidDays);
    await tx.insert(clinics).values({
      id: clinicId,
      slug: spec.slug,
      nameAr: spec.nameAr,
      nameEn: spec.nameEn,
      specialtyPack: spec.pack,
      status: spec.plan.status,
      paidUntil: paidUntil ? localToUtc(paidUntil, 23 * 60 + 59) : null,
      contactPhone: `+9626${5000000 + index * 1111}`,
    });
    const hours: [string, string][] = [
      ["09:00", "13:00"],
      ["14:00", "18:00"],
    ];
    const [branch] = await tx
      .insert(branches)
      .values({
        clinicId,
        name: "الفرع الرئيسي",
        address: "عمّان",
        phone: `+9626${5100000 + index * 1111}`,
        workingHours: {
          sat: hours,
          sun: hours,
          mon: hours,
          tue: hours,
          wed: hours,
          thu: [["09:00", "14:00"]],
          fri: [["09:00", "13:00"]],
        },
      })
      .returning();
    if (adminUserId && paidUntil) {
      await tx.insert(subscriptionPayments).values({
        clinicId,
        amountFils: 20_000 * 3,
        method: "cliq",
        months: 3,
        periodStart: addDays(paidUntil, -90),
        periodEnd: paidUntil,
        note: "دفعة تجريبية",
        recordedBy: adminUserId,
      });
    }

    const passwordHash = PRODUCTION ? null : await hashPassword(LOCAL_PASSWORD);
    const actors = {} as Record<Staff["key"], Actor>;
    for (const [n, s] of STAFF.entries()) {
      const female = (index + n) % 2 === 0;
      const first = female ? FEMALE[(index + n) % FEMALE.length] : MALE[(index + n) % MALE.length];
      const name = `${s.practitioner ? "د. " : ""}${first} ${LAST[(index * 3 + n) % LAST.length]}`;
      const email = `${s.key}@${spec.slug}.test`;
      let [user] = await tx.select().from(users).where(eq(users.email, email));
      if (!user) {
        [user] = await tx
          .insert(users)
          .values({ id: uuidv7(), email, name, emailVerified: true })
          .returning();
        if (passwordHash)
          await tx.insert(accounts).values({
            id: uuidv7(),
            userId: user.id,
            accountId: user.id,
            providerId: "credential",
            password: passwordHash,
          });
      }
      const [m] = await tx
        .insert(members)
        .values({ clinicId, userId: user.id, role: s.role, isPractitioner: s.practitioner, status: "active" })
        .returning();
      actors[s.key] = { clinicId, userId: user.id, memberId: m.id, role: s.role, discountLimitPct: null };
    }
    const { owner, doctor, reception } = actors;

    ok(await applyPack(tx, owner, spec.pack), "applyPack");
    const svc = await tx.execute<{ id: string; duration_min: number; price_fils: number; name_ar: string }>(
      sql`select id, duration_min, price_fils, name_ar from services where clinic_id = ${clinicId} order by created_at`,
    );
    const services = [...svc];

    // Patients: children for pediatrics and speech, adults elsewhere; some allergies, conditions, medicines.
    const kids = spec.pack === "pediatrics" || spec.pack === "speech_ot";
    const count = full ? 36 : 8;
    const pts: { id: string; name: string }[] = [];
    for (let i = 0; i < count; i++) {
      const female = rand() < (spec.pack === "obgyn" ? 1 : 0.5);
      const first = pick(female ? FEMALE : MALE);
      const nameAr = `${first} ${pick(LAST)}${i % 7 === 0 ? ` ${pick(LAST)}` : ""}`;
      const phone = `+9627${[7, 8, 9][i % 3]}${String(1000000 + Math.floor(rand() * 8999999))}`;
      const age = kids ? 2 + Math.floor(rand() * 12) : 18 + Math.floor(rand() * 60);
      const [p] = await tx
        .insert(patients)
        .values({
          clinicId,
          fileNo: 1001 + i,
          nameAr,
          nameEn: i % 5 === 0 ? `Demo patient ${i + 1}` : null,
          phone,
          phoneKey: phoneSearchKey(phone),
          sex: female ? "female" : "male",
          dob: addDays(today, -Math.round(age * 365.25 + rand() * 300)),
          alerts: {
            allergies: i % 6 === 0 ? [pick(["بنسلين", "لاتكس", "أسبرين", "مكسرات"])] : [],
            conditions: i % 5 === 1 ? [pick(["سكري", "ضغط", "ربو"])] : [],
            medications: i % 9 === 2 ? [pick(["وارفارين", "ميتفورمين"])] : [],
          },
          whatsappOptIn: i % 4 !== 0,
          dataConsentAt: new Date(),
        })
        .returning({ id: patients.id });
      pts.push({ id: p.id, name: nameAr });
    }

    // Calendar: three weeks back, two ahead, every state; completed visits are billed.
    const practitioners = [owner, doctor];
    const boxes = new Map<string, string>();
    const [{ n: invStart }] = await tx.execute<{ n: number }>(
      sql`select coalesce(max(number), 0)::int as n from invoices where clinic_id = ${clinicId}`,
    );
    let invNo = invStart + 1;
    const openInvoices: string[] = [];
    for (let d = full ? -21 : -7; d <= (full ? 14 : 3); d++) {
      const day = addDays(today, d);
      // Fridays are short and only today is booked on one, so the Today screen always has every state.
      if (d !== 0 && new Date(`${day}T12:00:00Z`).getUTCDay() === 5) continue;
      for (const doc of practitioners) {
        let minutes = 9 * 60;
        const perDay = full ? 4 + Math.floor(rand() * 4) : 2;
        for (let k = 0; k < perDay && minutes < 17 * 60; k++) {
          const s = pick(services);
          if (minutes >= 13 * 60 && minutes < 14 * 60) minutes = 14 * 60; // lunch
          const startsAt = localToUtc(day, minutes);
          const endsAt = new Date(startsAt.getTime() + s.duration_min * 60_000);
          minutes += s.duration_min + (rand() < 0.4 ? 15 : 0);
          const r = rand();
          const status =
            d < 0
              ? r < 0.78
                ? "completed"
                : r < 0.9
                  ? "no_show"
                  : "cancelled"
              : d === 0
                ? (
                    [
                      "completed",
                      "completed",
                      "in_session",
                      "arrived",
                      "confirmed",
                      "booked",
                      "booked",
                    ] as const
                  )[k % 7]
                : r < 0.5
                  ? "confirmed"
                  : "booked";
          const patient = pick(pts);
          const [appt] = await tx
            .insert(appointments)
            .values({
              clinicId,
              branchId: branch.id,
              patientId: patient.id,
              practitionerId: doc.memberId,
              serviceId: s.id,
              startsAt,
              endsAt,
              status,
              arrivedAt:
                status === "arrived" || status === "in_session"
                  ? new Date(Date.now() - (8 + k * 3) * 60_000) // waiting minutes, not hours
                  : status === "completed"
                    ? startsAt
                    : null,
              note: pick([null, null, null, "يفضّل الصباح", "مراجعة بعد أسبوع", "أول زيارة"]),
              source: r > 0.9 ? "online" : "staff",
            })
            .returning();
          if (status !== "completed") continue;
          const total = s.price_fils;
          const pr = rand();
          const paid = pr < 0.7 ? total : pr < 0.85 ? Math.round(total / 2000) * 1000 : 0;
          const [inv] = await tx
            .insert(invoices)
            .values({
              clinicId,
              number: invNo++,
              patientId: patient.id,
              status: paid === total ? "paid" : paid > 0 ? "partially_paid" : "issued",
              subtotalFils: total,
              totalFils: total,
              paidFils: paid,
              issuedAt: endsAt,
            })
            .returning();
          await tx.insert(invoiceItems).values({
            clinicId,
            invoiceId: inv.id,
            appointmentId: appt.id,
            serviceId: s.id,
            description: s.name_ar,
            unitPriceFils: total,
          });
          if (paid === 0) openInvoices.push(inv.id);
          if (paid > 0) {
            let box = boxes.get(day);
            if (!box) {
              const [b] = await tx
                .insert(cashBoxes)
                .values({ clinicId, branchId: branch.id, date: day })
                .returning();
              box = b.id;
              boxes.set(day, box);
            }
            await tx.insert(payments).values({
              clinicId,
              invoiceId: inv.id,
              patientId: patient.id,
              amountFils: paid,
              method: pick(["cash", "cash", "card", "cliq"] as const),
              receivedBy: reception.memberId,
              receivedAt: endsAt,
              cashBoxId: box,
            });
          }
        }
      }
    }
    // One invoice voided with a reason; yesterday's cash box closed with a small difference.
    if (openInvoices.length > 1)
      ok(await voidInvoice(tx, owner, openInvoices[0], "فاتورة مكررة بالخطأ"), "voidInvoice");
    const yesterday = [...boxes.keys()]
      .filter((k) => k < today)
      .sort()
      .at(-1);
    if (yesterday) {
      const [{ fils }] = await tx.execute<{ fils: number }>(
        sql`select coalesce(sum(amount_fils), 0)::int as fils from payments where cash_box_id = ${boxes.get(yesterday)!} and method = 'cash'`,
      );
      await closeCashBox(tx, owner, yesterday, Math.max(0, fils - 2000));
    }

    if (!full) return;

    // Finance: monthly bills, expenses, debts both ways.
    ok(
      await addRecurring(tx, owner, {
        category: "rent",
        amountFils: 650_000,
        dayOfMonth: 1,
        note: "إيجار العيادة",
      }),
      "rent",
    );
    ok(
      await addRecurring(tx, owner, {
        category: "salaries",
        amountFils: 420_000,
        dayOfMonth: 28,
        note: "راتب الاستقبال",
      }),
      "salary",
    );
    for (let i = 0; i < 10; i++)
      ok(
        await addExpense(tx, owner, {
          category: (["materials", "lab", "utilities", "other"] as const)[i % 4],
          amountFils: (15 + Math.floor(rand() * 160)) * 1000,
          date: addDays(today, -i * 3),
          note: ["مواد استهلاكية", "مختبر", "فاتورة إنترنت", "مستلزمات تعقيم"][i % 4],
        }),
        "expense",
      );
    const payable = ok(
      await addDebt(tx, owner, {
        direction: "payable",
        party: "مورّد المستلزمات الطبية",
        category: "materials",
        amountFils: 300_000,
        dueDate: addDays(today, -5),
        note: "فاتورة شهرية",
      }),
      "payable",
    );
    ok(
      await payDebt(tx, owner, { debtId: payable.id, amountFils: 100_000, date: addDays(today, -2) }),
      "payDebt",
    );
    ok(
      await addDebt(tx, owner, {
        direction: "receivable",
        party: "شركة تأمين تجريبية",
        category: null,
        amountFils: 180_000,
        dueDate: addDays(today, 20),
        note: null,
      }),
      "receivable",
    );

    // Packages (physio): one in use, one used up.
    if (widgets.has("packages")) {
      const s = services.at(-1)!;
      for (const [n, p] of pts.slice(0, 3).entries())
        ok(
          await sellPlan(tx, owner, {
            patientId: p.id,
            title: null,
            billMode: "upfront",
            lines: [{ serviceId: s.id, sessions: [10, 6, 8][n], priceFils: [180_000, 110_000, 150_000][n] }],
            validDays: n === 2 ? 90 : null,
          }),
          "sellPlan",
        );
    }

    // Records: the first eight patients carry every case.
    const featured = pts.slice(0, 8);
    const library = widgets.has("exercises") ? await listLibrary(tx, doctor) : [];
    const conditions = widgets.has("tooth_chart") ? await listConditions(tx, doctor) : [];
    const upload = async (
      a: Actor,
      patientId: string,
      kind: "xray" | "photo" | "consent" | "pdf" | "other",
      when: Date,
      opts: { orderId?: string; tooth?: string; region?: string; name?: string } = {},
    ) => {
      if (!files) return;
      const isPdf = kind === "consent" || kind === "pdf";
      const bytes = isPdf
        ? pdf(opts.name ?? kind)
        : png(
            kind === "xray" ? [210, 210, 220] : [220 - Math.floor(rand() * 60), 170, 150],
            20 + Math.floor(rand() * 80),
          );
      const mime = isPdf ? "application/pdf" : "image/png";
      const req = ok(
        await requestUpload(tx, a, {
          patientId,
          kind,
          mime,
          sizeBytes: bytes.length,
          originalName: opts.name ?? null,
          orderId: opts.orderId ?? null,
          tooth: opts.tooth ?? null,
          region: opts.region ?? null,
        }),
        "requestUpload",
      );
      await putObject(req.storageKey, bytes, mime);
      ok(await confirmUpload(tx, a, req.fileId, bytes.length, when), "confirmUpload");
    };

    for (const [i, p] of featured.entries()) {
      // Notes: signed weeks ago, signed and corrected, today's draft, and (patient 2) one removed with a reason.
      const n1 = ok(
        await addNote(
          tx,
          doctor,
          p.id,
          "شكوى رئيسية: ألم متقطع منذ أسبوعين.\nالفحص: لا علامات خطورة.\nالخطة: علاج تحفّظي ومراجعة.",
          dayAt(today, -18),
        ),
        "note",
      );
      ok(await signNote(tx, doctor, n1.id, dayAt(today, -18, 13 * 60)), "sign");
      const n2 = ok(
        await addNote(tx, owner, p.id, "مراجعة: تحسّن جزئي. يستمر على نفس الخطة.", dayAt(today, -9)),
        "note",
      );
      ok(await signNote(tx, owner, n2.id, dayAt(today, -9, 13 * 60)), "sign");
      if (i % 2 === 0)
        ok(
          await amendNote(tx, owner, n2.id, "تصحيح: الجرعة مرتين يوميًا وليس ثلاثًا.", dayAt(today, -8)),
          "amend",
        );
      ok(
        await addNote(tx, doctor, p.id, "زيارة اليوم: بانتظار نتيجة الفحص قبل تعديل الخطة.", new Date()),
        "draft note",
      );
      if (i === 1) {
        const wrong = ok(
          await addNote(tx, doctor, p.id, "ملاحظة أُدخلت لهذا المريض بالخطأ.", dayAt(today, -3)),
          "note",
        );
        ok(
          await removeEntry(tx, doctor, { kind: "note", id: wrong.id, reason: "أُدخلت لمريض آخر بالخطأ" }),
          "remove",
        );
      }

      // Forms: every template of the pack signed earlier, the first also as today's draft, one corrected.
      for (const [k, key] of pack.forms.entries()) {
        const t = getTemplate(key);
        if (!t) continue;
        for (const [step, back] of [-20, -10].entries()) {
          if (k > 0 && step > 0) continue;
          const e = ok(await createEntry(tx, doctor, p.id, key, dayAt(today, back)), "form");
          ok(await saveEntry(tx, doctor, e.id, fillForm(t, rand, -back)), `save ${key}`);
          ok(await signEntry(tx, doctor, e.id, dayAt(today, back, 13 * 60)), `sign ${key}`);
          if (k === 0 && step === 1 && i % 3 === 0)
            ok(
              await amendEntry(tx, doctor, e.id, fillForm(t, rand, -back - 1), dayAt(today, back + 1)),
              "amend form",
            );
        }
      }
      const first = pack.forms[0] && getTemplate(pack.forms[0]);
      if (first && i < 3) {
        const draft = ok(await createEntry(tx, doctor, p.id, first.key, new Date()), "draft form");
        ok(await saveEntry(tx, doctor, draft.id, fillForm(first, rand)), "save draft");
      }

      // Tests: overdue, upcoming, a result waiting for review, a reviewed one.
      ok(
        await createOrder(tx, doctor, {
          patientId: p.id,
          type: "lab",
          name: "صورة دم كاملة CBC",
          dueAt: dayAt(today, -4),
        }),
        "order",
      );
      ok(
        await createOrder(tx, doctor, {
          patientId: p.id,
          type: "imaging",
          name: "صورة أشعة",
          dueAt: dayAt(today, 6),
        }),
        "order",
      );
      if (files && i < 4) {
        const waiting = ok(
          await createOrder(tx, doctor, {
            patientId: p.id,
            type: "lab",
            name: "فحص سكر تراكمي",
            dueAt: dayAt(today, -6),
          }),
          "order",
        );
        await upload(doctor, p.id, "pdf", dayAt(today, -2), {
          orderId: waiting.id,
          name: "نتيجة سكر تراكمي.pdf",
        });
        const done = ok(
          await createOrder(tx, doctor, {
            patientId: p.id,
            type: "other",
            name: "تخطيط قلب",
            dueAt: dayAt(today, -15),
          }),
          "order",
        );
        await upload(doctor, p.id, "pdf", dayAt(today, -14), { orderId: done.id, name: "تخطيط قلب.pdf" });
        ok(await reviewOrder(tx, doctor, done.id, dayAt(today, -13)), "review");
      }

      // Prescriptions: one current, one voided.
      const rx = ok(
        await createPrescription(
          tx,
          doctor,
          p.id,
          [
            {
              drug: "باراسيتامول 500 ملغ",
              dose: "حبة",
              frequency: "كل 8 ساعات",
              duration: "5 أيام",
              instructions: "بعد الأكل",
            },
            { drug: "أموكسيسيلين 500 ملغ", dose: "كبسولة", frequency: "3 مرات يوميًا", duration: "7 أيام" },
          ],
          "عند الحاجة للألم فقط",
          dayAt(today, -9),
        ),
        "rx",
      );
      if (i % 3 === 1) ok(await voidPrescription(tx, doctor, rx.id, "تغيير الدواء بسبب الحساسية"), "void rx");
      if (i % 2 === 0)
        ok(
          await createPrescription(
            tx,
            owner,
            p.id,
            [{ drug: "إيبوبروفين 400 ملغ", dose: "حبة", frequency: "مرتين يوميًا", duration: "3 أيام" }],
            null,
            dayAt(today, -1),
          ),
          "rx",
        );

      // Teeth: findings on several teeth in every status, lab work in every state, X-rays.
      if (widgets.has("tooth_chart") && conditions.length) {
        const teeth = ["16", "21", "36", "47", "upper right 6"];
        for (const [n, tooth] of teeth.slice(0, 3 + (i % 3)).entries())
          ok(
            await addChartEntry(tx, doctor, {
              patientId: p.id,
              tooth,
              conditionId: conditions[(n + i) % conditions.length].id,
              status: (["existing", "planned", "done"] as const)[n % 3],
              note: n === 0 ? "حساسية عند البارد" : null,
            }),
            "tooth",
          );
        const lab = ok(
          await createLabOrder(tx, doctor, {
            patientId: p.id,
            name: "تاج زركون",
            labName: "مختبر الأمل",
            tooth: "36",
            dueOn: addDays(today, i % 2 ? -3 : 7),
          }),
          "lab",
        );
        ok(await setLabDate(tx, doctor, lab.id, "sent", addDays(today, -10)), "sent");
        if (i % 3 === 0) ok(await setLabDate(tx, doctor, lab.id, "received", addDays(today, -1)), "received");
        if (i % 2 === 0)
          ok(
            await createLabOrder(tx, doctor, {
              patientId: p.id,
              name: "طقم مؤقت",
              labName: null,
              tooth: null,
              dueOn: null,
            }),
            "lab",
          );
        await upload(doctor, p.id, "xray", dayAt(today, -18), { tooth: "36", name: "أشعة 36.png" });
      }

      // Treatment plan: done, booked-to-be, planned and cancelled items over two phases.
      if (widgets.has("treatment_plan") || i === 0) {
        const plan = ok(
          await createPlan(tx, doctor, p.id, i % 2 ? "خطة علاج شاملة" : "المرحلة الأولى"),
          "plan",
        );
        const dental = widgets.has("tooth_chart");
        const items = [
          {
            phase: 1,
            description: dental ? "حشوة" : "جلسة تقييم",
            tooth: dental ? "16" : null,
            priceFils: 35_000,
          },
          {
            phase: 1,
            description: dental ? "علاج عصب" : "جلسة علاج",
            tooth: dental ? "36" : null,
            priceFils: 120_000,
          },
          {
            phase: 2,
            description: dental ? "تاج" : "جلسة متابعة",
            tooth: dental ? "36" : null,
            priceFils: 150_000,
          },
          { phase: 2, description: dental ? "تنظيف" : "جلسة إضافية", tooth: null, priceFils: 25_000 },
        ];
        const ids: string[] = [];
        for (const it of items) ids.push(ok(await addItem(tx, doctor, plan.id, it), "item").id);
        ok(await setItemStatus(tx, doctor, ids[0], "done", {}, dayAt(today, -12)), "done");
        ok(await setItemStatus(tx, doctor, ids[3], "cancelled"), "cancelled");
      }

      // Body chart: active and resolved findings on a few regions.
      if (widgets.has("body_chart")) {
        const regions = ["knee_r", "lower_back", "shoulder_l", "neck"];
        for (const [n, region] of regions.slice(0, 2 + (i % 3)).entries()) {
          const res = await addFinding(tx, doctor, {
            patientId: p.id,
            region,
            kind: (["pain", "limitation", "swelling", "injury"] as const)[n],
            status: "active",
            note: n === 0 ? "يزداد مع صعود الدرج" : null,
          });
          if (!res.ok) continue; // a region name this pack's chart doesn't have
          if (n === 1 && i % 2 === 0)
            await addFinding(tx, doctor, {
              patientId: p.id,
              region,
              kind: "limitation",
              status: "resolved",
              note: null,
            });
        }
      }

      // Progress photos: before and after on one or two regions.
      if (widgets.has("photo_series") && i < 4)
        for (const [n, back] of [-60, -30, -2].entries())
          await upload(doctor, p.id, "photo", dayAt(today, back), {
            region: i % 2 ? "head" : "knee_r",
            name: `صورة ${n + 1}.png`,
          });

      // Exercises (physio): a current programme and a stopped one.
      if (widgets.has("exercises") && library.length >= 4) {
        for (const ex of library.slice(i % 3, (i % 3) + 3))
          ok(
            await assignExercise(
              tx,
              doctor,
              {
                patientId: p.id,
                exerciseId: ex.id,
                sets: 3,
                reps: 10,
                holdSeconds: null,
                timesPerDay: 2,
                daysPerWeek: 5,
                note: null,
              },
              dayAt(today, -14),
            ),
            "exercise",
          );
        const old = ok(
          await assignExercise(
            tx,
            doctor,
            {
              patientId: p.id,
              exerciseId: library.at(-1)!.id,
              sets: 2,
              reps: 12,
              holdSeconds: 10,
              timesPerDay: 1,
              daysPerWeek: 3,
              note: "أوقفه إن زاد الألم",
            },
            dayAt(today, -30),
          ),
          "exercise",
        );
        ok(await stopExercise(tx, doctor, old.id, dayAt(today, -15)), "stop");
      }

      // Readings over six sessions (the Progress tab, physio), improving over time.
      if (widgets.has("measurements"))
        for (const key of pack.measurements) {
          const def = getMeasurement(key);
          if (!def) continue;
          for (let s = 0; s < 6; s++) {
            const daysAgo = 33 - s * 6;
            const value = reading(key, daysAgo, rand);
            if (value === undefined) continue;
            await addMeasurement(tx, doctor, {
              patientId: p.id,
              key,
              value: Math.max(def.min, Math.min(def.max, value)),
              measuredOn: addDays(today, -daysAgo),
            });
          }
        }

      // Files: a consent and another document in their folders.
      if (i < 3) {
        await upload(doctor, p.id, "consent", dayAt(today, -20), { name: "موافقة العلاج.pdf" });
        await upload(doctor, p.id, "other", dayAt(today, -7), { name: "تقرير سابق.png" });
      }
    }
  });
  console.log(
    `seeded ${spec.slug} (${spec.plan.status}${files ? "" : ", no files: storage not configured"})`,
  );
}

/**
 * `--reset`: deletes every demo clinic (slug `demo-…`) with all its rows, and the demo staff accounts that belong to
 * no other clinic, before seeding again. Only demo slugs and `.test` emails are ever touched.
 */
async function reset(db: Db) {
  const demo = await db.execute<{ id: string }>(sql`select id from clinics where slug like 'demo-%'`);
  if (demo.length === 0) return;
  const { order } = await tenantTablesInDeleteOrder(db);
  const ids = demo.map((r) => r.id);
  await db.transaction(async (tx) => {
    await deleteClinicRows(tx, order, ids);
    await tx.execute(sql`delete from clinics where id in ${ids}`);
    const gone = sql`select id from users where email like '%@demo-%.test' and id not in (select user_id from members)`;
    await tx.execute(sql`delete from two_factors where user_id in (${gone})`);
    await tx.execute(sql`delete from sessions where user_id in (${gone})`);
    await tx.execute(sql`delete from accounts where user_id in (${gone})`);
    await tx.execute(sql`delete from users where id in (${gone})`);
  });
  console.log(`deleted ${ids.length} demo clinics`);
}

async function main() {
  const url = process.env.DATABASE_URL_MIGRATOR;
  if (!url) throw new Error("DATABASE_URL_MIGRATOR is not set");
  const local = ["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname);
  // Production only through the approved GitHub workflow; anything else that isn't local is refused.
  if (!local && !PRODUCTION)
    throw new Error("refusing: not a local database (production uses the GitHub workflow)");
  const db = createDb(url, { max: 1 });
  try {
    if (process.argv.includes("--reset")) await reset(db);
    const [admin] = await db.select({ userId: platformAdmins.userId }).from(platformAdmins).limit(1);
    for (const [i, spec] of CLINICS.entries()) await seedClinic(db, spec, i, admin?.userId ?? null);
  } finally {
    await db.$client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * Fake demo data for local development: dental clinic «عيادة سمايل» at http://smile.localhost:3000
 * with four staff logins. All names, emails and numbers are invented; never seed real data.
 * Safe to run repeatedly.
 *
 * Demo logins (local development only):
 *   heba@smile.test   · owner         · password: DEMO_PASSWORD below
 *   omar@smile.test   · doctor
 *   rahaf@smile.test  · receptionist
 *   sami@smile.test   · accountant
 *   outsider@other.test · has an account but is not on Smile's team
 *   admin@tebbak.test   · platform admin on http://admin.localhost:3000 (two-step login set up at first sign-in)
 */
import { hashPassword } from "better-auth/crypto";
import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { phoneSearchKey } from "../src/lib/format";
import { createDb } from "../src/server/db";
import {
  accounts,
  appointments,
  branches,
  clinics,
  members,
  patients,
  platformAdmins,
  services,
  users,
} from "../src/server/db/schema";
import { dateKeyOf, localToUtc } from "../src/lib/tz";
import { uuidv7 } from "../src/server/db/uuid";
import type { RoleKey } from "../src/server/permissions/matrix";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

// On staging, set DEMO_PASSWORD (10+ characters) so the demo logins aren't the one published here.
const DEMO_PASSWORD =
  process.env.DEMO_PASSWORD && process.env.DEMO_PASSWORD.length >= 10
    ? process.env.DEMO_PASSWORD
    : "smile-demo-2026";

const STAFF: { email: string; name: string; role?: RoleKey; practitioner?: boolean }[] = [
  { email: "heba@smile.test", name: "د. هبة الخطيب", role: "owner", practitioner: true },
  { email: "omar@smile.test", name: "د. عمر النسور", role: "doctor", practitioner: true },
  { email: "rahaf@smile.test", name: "رهف خليل", role: "receptionist" },
  { email: "sami@smile.test", name: "سامي العلي", role: "accountant" },
  { email: "outsider@other.test", name: "حساب خارجي" },
  { email: "admin@tebbak.test", name: "فريق طبّ ديسك" },
];

async function main() {
  const url = process.env.DATABASE_URL_MIGRATOR;
  if (!url) throw new Error("DATABASE_URL_MIGRATOR is not set");
  // The demo accounts (including a platform admin) have a password published in this repository: never seed a real database.
  const host = new URL(url).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host) && !process.env.RESET_DEMO_STAGING)
    throw new Error(
      "refusing: not a local database (set RESET_DEMO_STAGING=1 only for staging with fake data)",
    );
  const db = createDb(url, { max: 1 });

  // Clinic
  await db
    .insert(clinics)
    .values({
      slug: "smile",
      nameAr: "عيادة سمايل لطب الأسنان",
      nameEn: "Smile Dental Clinic",
      specialtyPack: "dental",
      status: "active",
    })
    .onConflictDoNothing({ target: clinics.slug });
  const [clinic] = await db.select().from(clinics).where(eq(clinics.slug, "smile"));

  // Branch and patients (first run only)
  const existingBranch = await db.select().from(branches).where(eq(branches.clinicId, clinic.id)).limit(1);
  if (existingBranch.length === 0) {
    const hours: [string, string][] = [
      ["09:00", "13:00"],
      ["14:00", "17:00"],
    ];
    await db.insert(branches).values({
      clinicId: clinic.id,
      name: "عبدون",
      address: "عبدون، عمّان",
      phone: "+96265921100",
      workingHours: { sat: hours, sun: hours, mon: hours, tue: hours, wed: hours, thu: [["09:00", "14:00"]] },
    });

    const demoPatients = [
      { nameAr: "ليث العمري", phone: "+962791234567", allergies: ["بنسلين"] },
      { nameAr: "سارة خليل", phone: "+962795331204", allergies: [] },
      { nameAr: "رنا حداد", phone: "+962786120045", allergies: [] },
      { nameAr: "محمد الزعبي", phone: "+962777440912", allergies: ["لاتكس"] },
    ];
    await db.insert(patients).values(
      demoPatients.map((p, i) => ({
        clinicId: clinic.id,
        fileNo: 1040 + i,
        nameAr: p.nameAr,
        phone: p.phone,
        phoneKey: phoneSearchKey(p.phone),
        alerts: { allergies: p.allergies, conditions: [], medications: [] },
        whatsappOptIn: true,
        dataConsentAt: new Date(),
      })),
    );
  }

  // Dental services (PLAN.md §5), first run only
  const existingServices = await db.select().from(services).where(eq(services.clinicId, clinic.id)).limit(1);
  if (existingServices.length === 0) {
    const dental: [string, string, number, number][] = [
      ["تنظيف أسنان", "Cleaning", 30, 25],
      ["حشوة", "Filling", 45, 35],
      ["فحص", "Exam", 20, 15],
      ["علاج عصب", "Root canal", 75, 120],
    ];
    await db.insert(services).values(
      dental.map(([nameAr, nameEn, durationMin, jd]) => ({
        clinicId: clinic.id,
        nameAr,
        nameEn,
        durationMin,
        priceFils: jd * 1000,
        packKey: "dental",
      })),
    );
  }

  // Staff accounts and memberships
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  for (const person of STAFF) {
    let [user] = await db.select().from(users).where(eq(users.email, person.email));
    if (!user) {
      [user] = await db
        .insert(users)
        .values({ id: uuidv7(), email: person.email, name: person.name, emailVerified: true })
        .returning();
      await db.insert(accounts).values({
        id: uuidv7(),
        userId: user.id,
        accountId: user.id,
        providerId: "credential",
        password: passwordHash,
      });
    }
    if (person.role) {
      await db
        .insert(members)
        .values({
          clinicId: clinic.id,
          userId: user.id,
          role: person.role,
          isPractitioner: person.practitioner ?? false,
          status: "active",
        })
        .onConflictDoNothing();
    }
  }

  // A demo day of appointments (today, Amman time), first run only
  const anyAppt = await db.select().from(appointments).where(eq(appointments.clinicId, clinic.id)).limit(1);
  if (anyAppt.length === 0) {
    const [branch] = await db.select().from(branches).where(eq(branches.clinicId, clinic.id)).limit(1);
    const doctors = await db
      .select({ id: members.id, email: users.email })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.clinicId, clinic.id));
    const doc = (email: string) => doctors.find((d) => d.email === email)!.id;
    const pts = await db.select().from(patients).where(eq(patients.clinicId, clinic.id));
    const svc = await db.select().from(services).where(eq(services.clinicId, clinic.id));
    const today = dateKeyOf(new Date());
    const rows: [string, string, number, "booked" | "confirmed" | "completed" | "arrived", number, number][] =
      [
        // [doctor email, patient name, start "minutes", status, patient index, service index]
        ["heba@smile.test", "09:00", 30, "completed", 0, 0],
        ["heba@smile.test", "10:30", 45, "confirmed", 1, 1],
        ["omar@smile.test", "09:30", 20, "arrived", 2, 2],
        ["omar@smile.test", "11:00", 75, "booked", 3, 3],
      ].map(([email, hm, , status, p, sv]) => [
        email as string,
        hm as string,
        svc[sv as number].durationMin,
        status as "booked",
        p as number,
        sv as number,
      ]);
    for (const [email, hm, duration, status, p, sv] of rows) {
      const [h, m] = hm.split(":").map(Number);
      const startsAt = localToUtc(today, h * 60 + m);
      await db.insert(appointments).values({
        clinicId: clinic.id,
        branchId: branch.id,
        patientId: pts[p].id,
        practitionerId: doc(email),
        serviceId: svc[sv].id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + duration * 60_000),
        status,
      });
    }
  }

  // The demo platform admin (super-admin console on admin.localhost)
  const [platformUser] = await db.select().from(users).where(eq(users.email, "admin@tebbak.test"));
  if (platformUser) await db.insert(platformAdmins).values({ userId: platformUser.id }).onConflictDoNothing();

  console.log(`Seeded «${clinic.nameAr}» → http://smile.localhost:3000 (logins: see scripts/seed.ts)`);
  await db.$client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { expect, test } from "@playwright/test";
import { DEFAULT_MATRIX } from "../../src/server/permissions/matrix";
import { fixtureDb } from "./fixture-db";
import { localeOf, msg, url } from "./helpers";

// A clinic with no reception: the owner gives the doctor role «collect payments», and the doctor takes the money
// from their own Today screen.
const sql = () => fixtureDb();

test.beforeAll(async () => {
  const db = sql();
  const grants = { ...DEFAULT_MATRIX.doctor, "payments.collect": { level: "full" } };
  await db`insert into clinic_roles (id, clinic_id, name_ar, base_role, grants, builtin)
    select gen_random_uuid(), id, 'doctor', 'doctor', ${db.json(grants)}, true from clinics where slug = 'smile'`;
  // The walk-in needs the doctor free now (see visit-flow.spec.ts), with nobody else waiting: the «call in» and
  // «end session» clicks must be on this patient.
  await db`update appointments set deleted_at = now()
    where clinic_id = (select id from clinics where slug = 'smile') and deleted_at is null
      and (status in ('arrived', 'in_session')
        or (starts_at < now() + interval '3 hours' and ends_at > now() - interval '5 minutes'))`;
  await db.end();
});

test.afterAll(async () => {
  const db = sql();
  await db`update clinic_roles set archived_at = now()
    where builtin and base_role = 'doctor' and clinic_id = (select id from clinics where slug = 'smile')`;
  await db.end();
});

test.use({ storageState: "tests/e2e/.auth/doctor.json" });

test("a doctor allowed to collect takes the payment from their Today screen", async ({
  page,
  browser,
}, info) => {
  const locale = localeOf(info);
  test.skip(locale !== "ar");
  const name = `مريض تحصيل ${Date.now().toString(36)}`;
  await page.goto(url(locale, "/"));

  await page.getByRole("button", { name: msg(locale, "Appointments.walkIn.button") }).click();
  const dialog = page.getByRole("dialog", { name: msg(locale, "Appointments.walkIn.title") });
  await dialog
    .getByRole("textbox", { name: msg(locale, "Appointments.walkIn.patient") })
    .fill(`077${String(Date.now()).slice(-7)}`);
  await dialog
    .getByRole("button", { name: new RegExp(msg(locale, "Appointments.new.newPatientWithNumber")) })
    .click();
  await dialog.getByPlaceholder(msg(locale, "Appointments.new.newName")).fill(name);
  await dialog.getByLabel(msg(locale, "Appointments.new.consent")).check();
  await dialog.getByRole("button", { name: msg(locale, "Appointments.new.savePatient") }).click();
  await dialog.getByRole("button", { name: /^فحص/ }).click();
  await dialog.getByRole("button", { name: msg(locale, "Appointments.walkIn.register") }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: msg(locale, "Today.actions.call_in") }).click();
  await page.getByRole("button", { name: msg(locale, "Today.actions.end_session") }).click();

  const row = page.getByRole("listitem").filter({ hasText: name }).filter({ hasText: "د.أ" });
  if (process.env.SHOTS) {
    await page.setViewportSize({ width: 375, height: 812 });
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOTS}/doctor-collect.png` });
  }
  await row.getByRole("button", { name: msg(locale, "Today.actions.collect") }).click();
  const collect = page.getByRole("dialog", { name: msg(locale, "Billing.title") });
  // The price is part of collecting: 1 JD instead of the listed price, far past the doctor's 20%.
  await collect.getByRole("button", { name: msg(locale, "Billing.addDiscount") }).click();
  await collect.getByLabel(msg(locale, "Billing.pricePays")).fill("1");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/doctor-collect-price.png` });
  await expect(collect.locator('button[type="submit"]')).toContainText("١");
  await collect.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/receipts\//, { timeout: 15_000 });

  // Whoever sees all the money (here the accountant) finds it under Finance › discounts, with who did it.
  const context = await browser.newContext({
    locale: "ar-JO",
    storageState: "tests/e2e/.auth/accountant.json",
  });
  const finance = await context.newPage();
  await finance.goto(url(locale, "/finance?tab=discounts"));
  const line = finance.getByRole("listitem").filter({ hasText: name });
  await expect(line).toContainText("د. عمر النسور");
  if (process.env.SHOTS) await finance.screenshot({ path: `${process.env.SHOTS}/discounts.png` });
  await context.close();
});

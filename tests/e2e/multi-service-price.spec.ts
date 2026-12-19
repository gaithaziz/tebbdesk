import postgres from "postgres";
import { expect, test } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

const phone = () => `078${String(Date.now()).slice(-7)}`;
/** Set SHOTS to a folder to keep a picture of each step. */
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

// A walk-in needs the doctor free now (see visit-flow.spec.ts).
test.beforeEach(async () => {
  const sql = postgres((process.env.DATABASE_URL_MIGRATOR ?? process.env.TEST_DATABASE_URL_MIGRATOR)!, {
    max: 1,
  });
  await sql`update appointments set deleted_at = now()
    where clinic_id = (select id from clinics where slug = 'smile') and deleted_at is null
      and starts_at < now() + interval '3 hours' and ends_at > now() - interval '5 minutes'`;
  await sql.end();
});

test("two services in one visit, one added later, the doctor's price, then the desk collects it", async ({
  page,
  browser,
}, info) => {
  const locale = localeOf(info);
  // One language is enough for this flow.
  test.skip(locale !== "ar");
  const name = `مريض سعر ${Date.now().toString(36)}`;
  await page.goto(url(locale, "/"));

  await page.getByRole("button", { name: msg(locale, "Appointments.walkIn.button") }).click();
  const dialog = page.getByRole("dialog", { name: msg(locale, "Appointments.walkIn.title") });
  await dialog.getByRole("textbox", { name: msg(locale, "Appointments.walkIn.patient") }).fill(phone());
  await dialog
    .getByRole("button", { name: new RegExp(msg(locale, "Appointments.new.newPatientWithNumber")) })
    .click();
  await dialog.getByPlaceholder(msg(locale, "Appointments.new.newName")).fill(name);
  await dialog.getByLabel(msg(locale, "Appointments.new.consent")).check();
  await dialog.getByRole("button", { name: msg(locale, "Appointments.new.savePatient") }).click();
  const services = dialog.getByRole("region", { name: msg(locale, "Appointments.walkIn.service") });
  await services.locator("button[aria-pressed]").nth(0).click();
  await services.locator("button[aria-pressed]").nth(1).click();
  await expect(services.locator("button[aria-pressed=true]")).toHaveCount(2);
  await dialog.getByRole("combobox").selectOption({ label: "د. عمر النسور" });
  await shot(page, "1-walkin-two-services");
  await dialog.getByRole("button", { name: msg(locale, "Appointments.walkIn.register") }).click();
  await expect(dialog).toBeHidden();

  const card = () => page.getByRole("listitem").filter({ hasText: name });
  await card()
    .getByRole("button", { name: msg(locale, "Today.actions.call_in") })
    .click();
  await card()
    .getByRole("button", { name: msg(locale, "Today.actions.end_session") })
    .click();
  await expect(card().getByRole("button", { name: msg(locale, "Today.actions.collect") })).toBeVisible();

  // The doctor sets the price, after adding one more service.
  const context = await browser.newContext({ locale: "ar-JO", storageState: "tests/e2e/.auth/doctor.json" });
  const doctor = await context.newPage();
  await doctor.goto(url(locale, "/"));
  const row = doctor.getByRole("listitem").filter({ hasText: name });
  await expect(row).toBeVisible();
  await shot(doctor, "2-doctor-today");
  await row.getByRole("button", { name: msg(locale, "Billing.setPrice") }).click();
  const price = doctor.getByRole("dialog", { name: msg(locale, "Billing.priceTitle") });
  await price.getByRole("button", { name: msg(locale, "Billing.addService") }).click();
  await price.getByRole("checkbox").nth(2).check();
  await shot(doctor, "3-doctor-add-service");
  await price.getByRole("button", { name: new RegExp(msg(locale, "Billing.addServiceConfirm")) }).click();
  await expect(price.getByRole("listitem")).toHaveCount(3);
  await price.getByLabel(msg(locale, "Billing.pricePays")).fill("10");
  await price.getByRole("button", { name: msg(locale, "Billing.priceSave") }).click();
  await shot(doctor, "4-doctor-confirm");
  await price.locator('button[type="submit"]').click();
  await expect(price).toBeHidden();
  await doctor.setViewportSize({ width: 375, height: 812 });
  await row.getByRole("button", { name: msg(locale, "Billing.setPrice") }).click();
  await expect(price.getByRole("listitem").first()).toBeVisible();
  await shot(doctor, "5-doctor-phone");
  await context.close();

  await page.reload();
  await card()
    .getByRole("button", { name: msg(locale, "Today.actions.collect") })
    .click();
  const collect = page.getByRole("dialog", { name: msg(locale, "Billing.title") });
  await expect(collect.locator('button[type="submit"]')).toContainText("١٠");
  await shot(page, "6-desk-collect");
  await collect.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/receipts\//, { timeout: 15_000 });
});

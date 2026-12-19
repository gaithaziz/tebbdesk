import postgres from "postgres";
import { expect, test } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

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

// An accountant can't open Today or the patient panel, so the balances list is where they take money.
test("the accountant takes a payment from the patient balances list", async ({ page, browser }, info) => {
  const locale = localeOf(info);
  const name = `مريض محاسبة ${Date.now().toString(36)}`;

  // Reception leaves a finished, unpaid visit behind.
  await page.goto(url(locale, "/"));
  await page.getByRole("button", { name: msg(locale, "Appointments.walkIn.button") }).click();
  const walkIn = page.getByRole("dialog", { name: msg(locale, "Appointments.walkIn.title") });
  await walkIn
    .getByRole("textbox", { name: msg(locale, "Appointments.walkIn.patient") })
    .fill(`078${String(Date.now()).slice(-7)}`);
  await walkIn
    .getByRole("button", { name: new RegExp(msg(locale, "Appointments.new.newPatientWithNumber")) })
    .click();
  await walkIn.getByPlaceholder(msg(locale, "Appointments.new.newName")).fill(name);
  await walkIn.getByLabel(msg(locale, "Appointments.new.consent")).check();
  await walkIn.getByRole("button", { name: msg(locale, "Appointments.new.savePatient") }).click();
  await walkIn
    .getByRole("region", { name: msg(locale, "Appointments.walkIn.service") })
    .locator("button[aria-pressed]")
    .first()
    .click();
  await walkIn.getByRole("button", { name: msg(locale, "Appointments.walkIn.register") }).click();
  await expect(walkIn).toBeHidden();
  const card = page.getByRole("listitem").filter({ hasText: name });
  await card.getByRole("button", { name: msg(locale, "Today.actions.call_in") }).click();
  await card.getByRole("button", { name: msg(locale, "Today.actions.end_session") }).click();
  await expect(card.getByRole("button", { name: msg(locale, "Today.actions.collect") })).toBeVisible();

  const context = await browser.newContext({
    locale: locale === "ar" ? "ar-JO" : "en-US",
    storageState: "tests/e2e/.auth/accountant.json",
  });
  const accountant = await context.newPage();
  await accountant.goto(url(locale, "/finance/debts"));
  const row = accountant.getByRole("row").filter({ hasText: name });
  await expect(row).toBeVisible();
  // The patient panel is closed to accountants, so the name is not a link into it.
  await expect(row.getByRole("link")).toHaveCount(0);
  await row.getByRole("button", { name: msg(locale, "Billing.collect") }).click();
  const collect = accountant.getByRole("dialog", { name: msg(locale, "Billing.title") });
  await collect.locator("button[type=submit]").click();
  await expect(accountant).toHaveURL(/\/receipts\//);

  await accountant.goto(url(locale, "/finance/debts"));
  await expect(accountant.getByRole("heading", { name: msg(locale, "Finance.debtsList") })).toBeVisible();
  await expect(accountant.getByRole("row").filter({ hasText: name })).toHaveCount(0);
  await context.close();
});

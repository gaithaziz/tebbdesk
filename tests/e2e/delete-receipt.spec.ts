import { fixtureDb } from "./fixture-db";
import postgres from "postgres";
import { expect, test, type Page } from "@playwright/test";
import { bundleFlow } from "./bundle-flow";
import { financeChartsAndPlans } from "./finance-plans";
import { localeOf, msg, PASSWORD, totp, url, type Locale } from "./helpers";

// The owner signs in with two-step login, so this file starts from a clean browser and a not-yet-enrolled owner.
test.use({ storageState: { cookies: [], origins: [] } });

const phone = () => `079${String(Date.now()).slice(-7)}`;

test.beforeAll(async () => {
  const sql = postgres((process.env.DATABASE_URL_MIGRATOR ?? process.env.TEST_DATABASE_URL_MIGRATOR)!, {
    max: 1,
  });
  await sql`delete from two_factors where user_id in (select id from users where email = 'heba@smile.test')`;
  await sql`update users set two_factor_enabled = false where email = 'heba@smile.test'`;
  await sql`delete from sessions where user_id in (select id from users where email = 'heba@smile.test')`;
  // Sign-in is limited to 5 a minute per address and this suite signs in often: start each file with a clean count.
  await sql`delete from rate_limits`;
  // A walk-in needs a practitioner free now (see visit-flow.spec).
  await sql`update appointments set deleted_at = now()
    where clinic_id = (select id from clinics where slug = 'smile') and deleted_at is null
      and starts_at < now() + interval '2 hours' and ends_at > now() - interval '5 minutes'`;
  await sql.end();
});

async function signInAsOwner(page: Page, locale: Locale) {
  await page.goto(url(locale, "/login"));
  await page.getByLabel(msg(locale, "Login.email")).fill("heba@smile.test");
  await page.getByLabel(msg(locale, "Login.password")).fill(PASSWORD);
  await page.getByRole("button", { name: msg(locale, "Login.submit") }).click();
  await page.getByLabel(msg(locale, "Security.confirmPassword")).fill(PASSWORD);
  await page.getByRole("button", { name: msg(locale, "Security.start") }).click();
  const secret = (
    await page
      .locator("p, div, span, code")
      .filter({ hasText: /^[A-Z2-7 ]{32,}$/ })
      .first()
      .textContent()
  )?.trim();
  expect(secret).toBeTruthy();
  await page.getByLabel(msg(locale, "Security.codeTitle")).fill(totp(secret!));
  await page.getByRole("button", { name: msg(locale, "Security.verify") }).click();
  await page.getByLabel(msg(locale, "Security.savedConfirm")).check();
  await page.getByRole("button", { name: msg(locale, "Security.finish") }).click();
}

/** A walk-in is registered, seen and paid in full; ends on the receipt page. */
async function walkInAndPay(page: Page, locale: Locale) {
  const name = `مريض حذف إيصال ${Date.now().toString(36)}`;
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
  await dialog.getByRole("button", { name: /^(فحص|Exam)/ }).click();
  await dialog.getByRole("button", { name: msg(locale, "Appointments.walkIn.register") }).click();
  await expect(dialog).toBeHidden();
  const card = () => page.getByRole("listitem").filter({ hasText: name });
  for (const action of ["call_in", "end_session", "collect"])
    await card()
      .getByRole("button", { name: msg(locale, `Today.actions.${action}`) })
      .click();
  const collect = page.getByRole("dialog", { name: msg(locale, "Billing.title") });
  await collect.locator('button[type="submit"]').click();
  await expect(collect).toBeHidden({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/receipts\//);
  return name;
}

async function deleteFromReceipt(page: Page, locale: Locale, optionKey: "reopen" | "withBill") {
  await page.getByText(msg(locale, "Receipt.actionsMenu"), { exact: true }).click();
  await page.getByRole("button", { name: msg(locale, "Billing.deleteReceipt.start") }).click();
  await page.getByRole("radio", { name: msg(locale, `Billing.deleteReceipt.${optionKey}`) }).check();
  await page.getByLabel(msg(locale, "Billing.deleteReceipt.reason")).fill("اختبار آلي");
  await page.getByRole("button", { name: msg(locale, "Billing.deleteReceipt.confirm") }).click();
  // The receipt page is gone: the owner lands on the patient's panel.
  await expect(page).toHaveURL(/\/patients\?p=/);
  await page.getByText(msg(locale, "Account.open")).click();
}

test("the owner deletes a receipt two ways: bill back to unpaid, and bill gone with it", async ({
  page,
}, info) => {
  test.slow();
  const locale = localeOf(info);
  await signInAsOwner(page, locale);
  await expect(
    page.getByRole("button", { name: msg(locale, "Appointments.walkIn.button") }).first(),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneNav = page.getByRole("navigation", { name: msg(locale, "Shell.navLabel") });
  await expect(phoneNav.getByRole("link")).toHaveCount(5);
  await expect(phoneNav.getByRole("link", { name: msg(locale, "Nav.finance") })).toBeInViewport();
  await page.getByRole("button", { name: msg(locale, "Shell.account"), exact: true }).click();
  await expect(page.getByRole("link", { name: msg(locale, "Nav.settings") })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1366, height: 844 });

  // 1. Delete the receipt and reopen the bill: the patient owes the money again.
  await walkInAndPay(page, locale);
  const receiptUrl = page.url();
  await deleteFromReceipt(page, locale, "reopen");
  await expect(page.getByText(msg(locale, "Account.paidEmpty"))).toBeVisible();
  await expect(page.getByText(msg(locale, "Account.owingEmpty"))).toBeHidden();
  // The old receipt link shows nothing (the page answers 200 because it streams, but there is no receipt on it).
  await page.goto(receiptUrl);
  await expect(page.getByRole("article")).toBeHidden();
  await expect(page.getByRole("button", { name: msg(locale, "Billing.deleteReceipt.start") })).toBeHidden();

  // 2. Delete another receipt from the patient's account, together with its bill: the patient owes nothing.
  const name = await walkInAndPay(page, locale);
  const sql = postgres((process.env.DATABASE_URL_MIGRATOR ?? process.env.TEST_DATABASE_URL_MIGRATOR)!, {
    max: 1,
  });
  const [{ id }] = await sql`select id from patients where name_ar = ${name}`;
  await sql.end();
  await page.goto(url(locale, `/patients?p=${id}`));
  await page.getByText(msg(locale, "Account.open")).click();
  // Each payment is one line; opening it shows what it was for and the receipt actions.
  await page
    .locator("summary")
    .filter({ has: page.locator("span.num") })
    .last()
    .click();
  await page.getByRole("button", { name: msg(locale, "Billing.deleteReceipt.start") }).click();
  await page.getByRole("radio", { name: msg(locale, "Billing.deleteReceipt.withBill") }).check();
  await page.getByLabel(msg(locale, "Billing.deleteReceipt.reason")).fill("اختبار آلي");
  await page.getByRole("button", { name: msg(locale, "Billing.deleteReceipt.confirm") }).click();
  await expect(page.getByText(msg(locale, "Account.paidEmpty"))).toBeVisible();
  await expect(page.getByText(msg(locale, "Account.owingEmpty"))).toBeVisible();

  // 3. Same owner session: finance charts and mixed plans (see finance-plans.ts).
  await financeChartsAndPlans(page, locale);
  await bundleFlow(page, locale);
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(url(locale, "/settings"));
    await expect(
      page.locator('section[id],section[aria-labelledby^="settings-"]').locator('li a[href*="/settings/"]'),
    ).toHaveCount(12);
    await page.getByRole("link", { name: msg(locale, "Settings.setup.start"), exact: true }).click();
    await expect(page).toHaveURL(/settings\/setup/);
    await page.goto(url(locale, "/settings/clinic"));
    await expect(page.locator('a[href$="/settings/booking"]').filter({ visible: true })).toHaveCount(1);
    await expect(page.getByLabel(msg(locale, "Settings.clinic.bookingOn"))).toHaveCount(0);
    await page.getByText(msg(locale, "Packs.changeSpecialty"), { exact: true }).click();
    await page.locator("input[value=physio]").check();
    await expect(page.getByText(msg(locale, "Packs.newServices"), { exact: false })).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: msg(locale, "Clinical.tabs.exercises") }),
    ).toBeVisible();
    if (width === 390) {
      await page.goto(url(locale, "/settings/services"));
      await expect(
        page.getByRole("button", { name: msg(locale, "Settings.services.deactivate") }),
      ).toHaveCount(0);
      await page
        .getByRole("button", { name: msg(locale, "Settings.services.edit"), exact: true })
        .first()
        .click();
      await expect(
        page.getByRole("dialog").getByRole("button", { name: msg(locale, "Settings.services.deactivate") }),
      ).toBeVisible();
    }
    await page.goto(url(locale, "/settings/hours"));
    await page.getByText(msg(locale, "Settings.hours.copyHours"), { exact: true }).click();
    await expect(page.getByRole("button", { name: msg(locale, "Settings.hours.applyDays") })).toBeDisabled();
  }

  // Restore a removed synthetic lab request without changing any active clinical record.
  const fixture = fixtureDb();
  try {
    const [removed] =
      await fixture`insert into orders (id,clinic_id,patient_id,type,name,requested_by,deleted_at,deleted_by,delete_reason)
 select gen_random_uuid(),p.clinic_id,p.id,'lab','Fixture restore',m.id,now(),m.id,'test' from patients p join members m on p.clinic_id=m.clinic_id and m.role='owner' where p.id=${id} returning id`;
    await page.goto(url(locale, `/patients/${id}?tab=tests`));
    const deleted = page
      .locator("details")
      .filter({
        has: page.getByRole("button", { name: msg(locale, "Records.restore"), includeHidden: true }),
      })
      .first();
    await deleted.locator("summary").first().click();
    await deleted
      .getByRole("button", { name: msg(locale, "Records.restore") })
      .first()
      .click();
    await expect
      .poll(
        async () =>
          (await fixture`select deleted_at is null as restored from orders where id=${removed.id}`)[0]
            .restored,
      )
      .toBe(true);
    await expect(page.getByText("Fixture restore", { exact: true })).toBeVisible();
  } finally {
    await fixture.end();
  }
});

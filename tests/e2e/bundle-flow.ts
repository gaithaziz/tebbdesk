import { expect, type Page } from "@playwright/test";
import { fixtureDb } from "./fixture-db";
import { msg, url, type Locale } from "./helpers";

/**
 * A bundle end to end: the owner sets it up, books a patient on it, puts it on the bill, collects, then ends it with
 * a refund; the public page offers it. Runs inside the owner's session of delete-receipt.spec.ts (see finance-plans.ts).
 */
export async function bundleFlow(page: Page, locale: Locale) {
  const shot = async (name: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${locale}.png` });
  };
  const stamp = Date.now().toString(36);
  const bundleName = `باقة اختبار ${stamp}`;
  const patientName = `مريض باقة ${stamp}`;

  await page.goto(url(locale, "/settings/services"));
  await page.getByRole("button", { name: msg(locale, "Settings.bundles.add") }).click();
  const form = page.getByRole("dialog", { name: msg(locale, "Settings.bundles.add") });
  await form.getByLabel(msg(locale, "Settings.bundles.nameAr")).fill(bundleName);
  await form.getByLabel(msg(locale, "Settings.bundles.price")).fill("100");
  await shot("bundle-1-form");
  await form.getByRole("button", { name: msg(locale, "Settings.bundles.save") }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(bundleName)).toBeVisible();
  await shot("bundle-2-services");

  // The setup steps offer bundles too.
  await page.goto(url(locale, "/settings/setup?step=4"));
  await expect(page.getByRole("button", { name: msg(locale, "Settings.bundles.add") })).toBeVisible();
  await expect(page.getByText(bundleName)).toBeVisible();
  await shot("bundle-setup-step");

  // The clinic sends by hand, so the owner edits its texts: reword the follow-up, then go back to the default.
  await page.goto(url(locale, "/settings/reminders"));
  const unfold = (title: string) => page.locator("summary").filter({ hasText: title }).click();
  await expect(page.getByText(msg(locale, "ReminderText.editable"))).toBeVisible();
  const followupText = msg(locale, "ReminderText.fields.followupText");
  await unfold(followupText);
  const follow = page.getByLabel(followupText);
  const textForm = page.locator("form").filter({ has: follow });
  await follow.fill("شكرًا {patient} على زيارتك");
  await textForm.getByRole("button", { name: msg(locale, "ReminderText.save") }).click();
  await expect(page.getByText(msg(locale, "ReminderText.saved"), { exact: true })).toBeVisible();
  await textForm.getByRole("button", { name: msg(locale, "ReminderText.reset") }).click();
  await expect(page.getByText(msg(locale, "ReminderText.resetDone"))).toBeVisible();
  await shot("messages-settings");

  // The owner chooses when the reminder goes out (manual clinic: only "days before" is open), and it is kept.
  await unfold(msg(locale, "Messaging.title"));
  const when = page.getByLabel(new RegExp(`^${msg(locale, "Messaging.reminder.when")}`));
  await when.selectOption("days:2");
  await page.getByRole("button", { name: msg(locale, "Messaging.save") }).click();
  await expect(page.getByText(msg(locale, "Messaging.saved"))).toBeVisible();
  await page.reload();
  await unfold(msg(locale, "Messaging.title"));
  await expect(page.getByLabel(new RegExp(`^${msg(locale, "Messaging.reminder.when")}`))).toHaveValue(
    "days:2",
  );
  await page.getByLabel(new RegExp(`^${msg(locale, "Messaging.reminder.when")}`)).selectOption("days:1"); // the other flows read tomorrow's list
  await page.getByRole("button", { name: msg(locale, "Messaging.save") }).click();
  await expect(page.getByText(msg(locale, "Messaging.saved"))).toBeVisible();
  await page.goto(url(locale, "/"));
  await page
    .getByRole("button", { name: msg(locale, "Appointments.new.button") })
    .first()
    .click();
  const book = page.getByRole("dialog", { name: msg(locale, "Appointments.new.title") });
  await book
    .getByRole("textbox", { name: msg(locale, "Appointments.new.patient") })
    .fill(`077${String(Date.now()).slice(-7)}`);
  await book
    .getByRole("button", { name: new RegExp(msg(locale, "Appointments.new.newPatientWithNumber")) })
    .click();
  await book.getByPlaceholder(msg(locale, "Appointments.new.newName")).fill(patientName);
  await book.getByLabel(msg(locale, "Appointments.new.consent")).check();
  await book.getByRole("button", { name: msg(locale, "Appointments.new.savePatient") }).click();
  await book.getByRole("button", { name: new RegExp(bundleName) }).click();
  await shot("bundle-3-booking");
  await book.getByRole("button", { name: msg(locale, "Appointments.new.pickOther") }).click();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman" }).format(
    new Date(Date.now() + (locale === "ar" ? 12 : 13) * 86_400_000),
  );
  await book.getByRole("textbox", { name: msg(locale, "Appointments.new.date"), exact: true }).fill(day);
  await book.getByRole("textbox", { name: msg(locale, "Appointments.new.clock"), exact: true }).fill("11:20");
  await book.getByRole("button", { name: msg(locale, "Appointments.new.book") }).click();
  await expect(book).toBeHidden();

  const sql = fixtureDb();
  try {
    const [{ id }] = await sql`select id from patients where name_ar = ${patientName}`;
    const owed = async () =>
      Number(
        (
          await sql`select coalesce(sum(total_fils - paid_fils), 0) as owed from invoices
            where patient_id = ${id} and status <> 'void' and deleted_at is null`
        )[0].owed,
      );
    // Booking charged nothing; the desk adds it when they want to collect.
    expect(await owed()).toBe(0);
    await page.goto(url(locale, `/patients?p=${id}`));
    await page.getByRole("button", { name: msg(locale, "Bundles.bill") }).click();
    await expect(page.getByRole("button", { name: msg(locale, "Bundles.end") })).toBeVisible();
    expect(await owed()).toBe(100_000);
    await shot("bundle-4-patient");

    await page.goto(url(locale, "/finance/debts"));
    await page
      .getByRole("row")
      .filter({ hasText: patientName })
      .getByRole("button", { name: msg(locale, "Billing.collect") })
      .click();
    const collect = page.getByRole("dialog", { name: msg(locale, "Billing.title") });
    await collect.locator("button[type=submit]").click();
    await expect(page).toHaveURL(/\/receipts\//, { timeout: 15_000 });

    await page.goto(url(locale, `/patients?p=${id}`));
    await page.getByRole("button", { name: msg(locale, "Bundles.end") }).click();
    await page.getByLabel(msg(locale, "Bundles.refund")).fill("40");
    await shot("bundle-5-end");
    await page
      .locator("form button[type=submit]")
      .filter({ hasText: msg(locale, "Bundles.confirm") })
      .click();
    await expect(page.getByText(msg(locale, "Packages.past"), { exact: true })).toBeVisible();
    expect(await owed()).toBe(0);
    const paid =
      await sql`select amount_fils::int as a from payments where patient_id = ${id} order by amount_fils`;
    expect(paid.map((p) => p.a)).toEqual([-40_000, 100_000]);
    await page.getByText(msg(locale, "Account.open")).click();
    await expect(page.getByText(msg(locale, "Account.refund")).first()).toBeVisible();
    await shot("bundle-6-ended");
    await page.goto(url(locale, "/cashbox"));
    await expect(page.getByText(msg(locale, "Cashbox.refund")).first()).toBeVisible();

    // The public page offers it, and finds times for it.
    await sql`update clinics set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{booking}', '{"enabled": true, "requireApproval": true}'::jsonb) where slug = 'smile'`;
    await page.goto(url(locale, "/book"));
    await page.getByRole("button", { name: new RegExp(bundleName) }).click();
    await expect(
      page
        .getByRole("listbox", { name: msg(locale, "Book.pickDay") })
        .getByRole("option")
        .first(),
    ).toBeVisible();
    await shot("bundle-7-online");
  } finally {
    // Off again, so the other booking tests see only the seeded services.
    await sql`update bundles set active = false where name_ar = ${bundleName}`;
    await sql.end();
  }
}

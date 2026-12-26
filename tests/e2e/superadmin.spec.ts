import { fixtureDb } from "./fixture-db";
import postgres from "postgres";
import { expect, test } from "@playwright/test";
import { ADMIN_ORIGIN, localeOf, msg, PASSWORD, totp, url } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

test.beforeAll(async () => {
  // The platform owner's two-step login is set up in this test, so start from "not set up yet" on every run.
  const sql = postgres((process.env.DATABASE_URL_MIGRATOR ?? process.env.TEST_DATABASE_URL_MIGRATOR)!, {
    max: 1,
  });
  await sql`delete from two_factors where user_id in (select id from users where email = 'admin@tebbak.test')`;
  await sql`update users set two_factor_enabled = false where email = 'admin@tebbak.test'`;
  await sql`delete from sessions where user_id in (select id from users where email = 'admin@tebbak.test')`;
  // A run that stopped halfway through the email change must not leave the receptionist renamed.
  await sql`update users set email = 'rahaf@smile.test' where email = 'rahaf-new@smile.test'`;
  await sql.end();
});

test("the platform owner signs in with two-step login and changes a clinic's status with a reason", async ({
  page,
}, info) => {
  const locale = localeOf(info);
  await page.goto(`${ADMIN_ORIGIN}${url(locale, "/login")}`);
  await page.getByLabel(msg(locale, "Login.email")).fill("admin@tebbak.test");
  await page.getByLabel(msg(locale, "Login.password")).fill(PASSWORD);
  await page.getByRole("button", { name: msg(locale, "Login.submit") }).click();

  // First sign-in forces two-step setup: confirm the password, read the secret, enter its code, accept the backup codes.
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

  // The clinics list, then the demo clinic.
  await expect(page.getByRole("heading", { name: msg(locale, "Admin.clinics") })).toBeVisible();
  await page
    .getByRole("link", { name: /عيادة سمايل/ })
    .first()
    .click();
  await page.getByRole("button", { name: msg(locale, "Admin.status.change") }).click();
  const dialog = page.locator("form").filter({ has: page.getByLabel(msg(locale, "Admin.reason")) });
  await dialog.getByRole("combobox").selectOption("read_only");
  await dialog.getByLabel(msg(locale, "Admin.reason")).fill("اختبار آلي");
  await dialog.getByRole("button", { name: msg(locale, "Admin.status.confirm") }).click();
  await expect(page.getByText(msg(locale, "Admin.status.read_only")).first()).toBeVisible();

  // Put it back so the other flows keep working.
  await page.getByRole("button", { name: msg(locale, "Admin.status.change") }).click();
  const back = page.locator("form").filter({ has: page.getByLabel(msg(locale, "Admin.reason")) });
  await back.getByRole("combobox").selectOption("active");
  await back.getByLabel(msg(locale, "Admin.reason")).fill("إعادة بعد الاختبار");
  await back.getByRole("button", { name: msg(locale, "Admin.status.confirm") }).click();
  await expect(page.getByText(msg(locale, "Admin.status.active")).first()).toBeVisible();

  // WhatsApp: a switch. The first time it asks for the key; off and on again; then delete. The key is never shown back.
  const button = (key: string) =>
    page.getByRole("button", { name: msg(locale, "Admin.whatsapp." + key), exact: true });
  const toggle = page.getByRole("switch", { name: msg(locale, "Admin.whatsapp.title") });
  await expect(toggle).not.toBeChecked();
  // The two standard templates are there to copy into the clinic's Mersal account.
  await page.getByText(msg(locale, "Admin.whatsapp.templates.title")).click();
  await expect(page.getByText("tebbdesk_reminder", { exact: true })).toBeVisible();
  await expect(page.getByText("tebbdesk_followup", { exact: true })).toBeVisible();
  await toggle.click();
  await page.getByLabel(msg(locale, "Admin.whatsapp.key")).fill("e2e-test-key-9876");
  await button("turnOn").click();
  await expect(page.getByText(msg(locale, "Admin.whatsapp.on"))).toBeVisible();
  await expect(toggle).toBeChecked();
  await expect(page.getByText(/9876/).first()).toBeVisible();
  await expect(page.getByText("e2e-test-key-9876")).toHaveCount(0);
  await toggle.click();
  await expect(page.getByText(msg(locale, "Admin.whatsapp.off"))).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await button("changeKey").click();
  await button("removeKey").click();
  await expect(page.getByText(/9876/)).toHaveCount(0);
  await expect(toggle).not.toBeChecked();

  // The clinic's message texts are written here: reword the follow-up, then go back to the default.
  const followupText = msg(locale, "ReminderText.fields.followupText");
  await page.locator("#texts summary").filter({ hasText: followupText }).click();
  const follow = page.getByLabel(followupText);
  const textForm = page.locator("form").filter({ has: follow });
  await follow.fill("شكرًا {patient} على زيارتك");
  await textForm.getByRole("button", { name: msg(locale, "ReminderText.save") }).click();
  await expect(page.getByText(msg(locale, "ReminderText.saved"), { exact: true })).toBeVisible();
  await textForm.getByRole("button", { name: msg(locale, "ReminderText.reset") }).click();
  await expect(page.getByText(msg(locale, "ReminderText.resetDone"))).toBeVisible();

  // A reason is required. The default support grant is view-only and ends on the next request.
  const supportButton = (key: string) =>
    page.getByRole("button", { name: msg(locale, "Admin.support." + key), exact: true });
  await supportButton("start").click();
  await expect(page.locator("input[type=radio][value=view]")).toBeChecked();
  await page.getByLabel(msg(locale, "Admin.reason")).fill("اختبار صلاحيات الدعم");
  await supportButton("startConfirm").click();
  await expect(supportButton("end")).toBeVisible();
  const opened = page.context().waitForEvent("page");
  await supportButton("open").click();
  const clinic = await opened;
  try {
    await expect(clinic.getByRole("navigation", { name: msg(locale, "Shell.navLabel") })).toBeVisible();
    await expect(clinic.getByRole("button", { name: msg(locale, "Appointments.new.button") })).toHaveCount(0);
    await clinic.goto(url(locale, "/patients"));
    await expect(clinic.getByRole("searchbox")).toBeVisible();
    await expect(clinic.getByRole("button", { name: msg(locale, "Patients.new"), exact: true })).toHaveCount(
      0,
    );
    await supportButton("end").click();
    await expect(supportButton("start")).toBeVisible();
    await clinic.reload();
    await expect(clinic.getByRole("heading", { name: msg(locale, "Access.not_member.title") })).toBeVisible();
  } finally {
    await clinic.close();
    if (await supportButton("end").isVisible()) await supportButton("end").click();
  }

  // Use an abbreviated real grant to test automatic expiry with the tab still open.
  await supportButton("start").click();
  await page.getByLabel(msg(locale, "Admin.reason")).fill("Expiry check");
  await supportButton("startConfirm").click();
  await expect(supportButton("end")).toBeVisible();
  const fixture = fixtureDb();
  try {
    const expired =
      await fixture`update support_grants set expires_at=now()+interval '8 seconds' where clinic_id=(select id from clinics where slug='smile') and reason='Expiry check' and ended_at is null and expires_at>now() returning id`;
    expect(expired).toHaveLength(1);
  } finally {
    await fixture.end();
  }
  const popup = page.context().waitForEvent("page");
  await supportButton("open").click();
  const timed = await popup;
  try {
    await expect(timed.getByRole("navigation", { name: msg(locale, "Shell.navLabel") })).toBeVisible();
    await expect(timed).toHaveURL(/\/login(?:\?.*)?$/, { timeout: 15000 });
    await expect(timed.getByLabel(msg(locale, "Login.email"))).toBeVisible();
    await expect(timed.getByRole("navigation")).toHaveCount(0);
  } finally {
    await timed.close();
  }
  // A staff member's login email: changed from the clinic's team list, and back by its address on Settings.
  const OLD_EMAIL = "rahaf@smile.test";
  const NEW_EMAIL = "rahaf-new@smile.test";
  const row = page.locator("#team li").filter({ hasText: OLD_EMAIL });
  await row.locator("summary").click();
  const member = page.locator("#team li").filter({ has: page.locator("details[open]") });
  await member.getByRole("button", { name: msg(locale, "Admin.email.trigger") }).click();
  await member.getByLabel(msg(locale, "Admin.email.new")).fill(NEW_EMAIL);
  await member.getByRole("button", { name: msg(locale, "Admin.email.confirm") }).click();
  await expect(member.getByRole("status")).toContainText(NEW_EMAIL);
  await expect(member.getByText(NEW_EMAIL, { exact: true }).first()).toBeVisible();

  await page
    .getByRole("link", { name: msg(locale, "Admin.settings") })
    .first()
    .click();
  await page
    .locator("summary")
    .filter({ hasText: msg(locale, "Admin.email.title") })
    .click();
  const card = page.locator("details").filter({ hasText: msg(locale, "Admin.email.title") });
  await card.getByLabel(msg(locale, "Admin.email.current")).fill("nobody@tebbak.test");
  await card.getByLabel(msg(locale, "Admin.email.new")).fill(OLD_EMAIL);
  await card.getByRole("button", { name: msg(locale, "Admin.email.confirm") }).click();
  await expect(card.getByRole("alert")).toHaveText(msg(locale, "Admin.errors.no_account"));
  await card.getByLabel(msg(locale, "Admin.email.current")).fill(NEW_EMAIL);
  await card.getByRole("button", { name: msg(locale, "Admin.email.confirm") }).click();
  await expect(card.getByRole("status")).toContainText(OLD_EMAIL);

  // Settings: the owner changes their own password (and back, so the demo login keeps working).
  const NEW_PASSWORD = "A-new-demo-pass-1";
  await page
    .getByRole("link", { name: msg(locale, "Admin.settings") })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: msg(locale, "AccountSettings.title"), level: 1 }),
  ).toBeVisible();
  const pw = (key: string) => msg(locale, `AccountSettings.password.${key}`);
  async function changePassword(from: string, to: string) {
    await page.getByLabel(pw("current"), { exact: true }).fill(from);
    await page.getByLabel(pw("next"), { exact: true }).fill(to);
    await page.getByLabel(pw("confirm"), { exact: true }).fill(to);
    await page.getByRole("button", { name: pw("submit") }).click();
    await expect(page.getByText(pw("saved"))).toBeVisible();
  }
  // A wrong current password is refused.
  await page
    .locator("summary")
    .filter({ hasText: pw("title") })
    .click();
  await page.getByLabel(pw("current"), { exact: true }).fill("not-the-password-1");
  await page.getByLabel(pw("next"), { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel(pw("confirm"), { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: pw("submit") }).click();
  await expect(page.getByText(pw("errors.wrong"))).toBeVisible();
  await changePassword(PASSWORD, NEW_PASSWORD);
  await changePassword(NEW_PASSWORD, PASSWORD);
});

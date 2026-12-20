import { expect, test } from "@playwright/test";
import { fixtureDb } from "./fixture-db";
import { localeOf, msg, url } from "./helpers";

// A walk-in needs the doctor free now (see visit-flow.spec.ts).
test.beforeEach(async () => {
  const sql = fixtureDb();
  await sql`update appointments set deleted_at = now()
    where clinic_id = (select id from clinics where slug = 'smile') and deleted_at is null
      and starts_at < now() + interval '3 hours' and ends_at > now() - interval '5 minutes'`;
  await sql.end();
});

test("reception sends the thank-you message after a visit, with the amount owed when ticked", async ({
  page,
}, info) => {
  const locale = localeOf(info);
  const name = `مريض متابعة ${Date.now().toString(36)}`;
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
  const visit = page.getByRole("listitem").filter({ hasText: name });
  await visit.getByRole("button", { name: msg(locale, "Today.actions.call_in") }).click();
  await visit.getByRole("button", { name: msg(locale, "Today.actions.end_session") }).click();
  await expect(visit.getByRole("button", { name: msg(locale, "Today.actions.collect") })).toBeVisible();
  // The patient agreed to WhatsApp messages (the desk ticks this on the patient).
  const sql = fixtureDb();
  await sql`update patients set whatsapp_opt_in = true where name_ar = ${name}`;
  await sql.end();

  await page.goto(url(locale, "/?tab=followups"));
  const row = page.getByRole("listitem").filter({ hasText: name });
  await row.getByRole("button", { name: msg(locale, "FollowUp.write") }).click();
  const link = row.getByRole("link", { name: msg(locale, "FollowUp.open") });
  await expect(link).toHaveAttribute("href", /^https:\/\/wa\.me\/962/);
  const without = await link.getAttribute("href");
  await row.getByRole("checkbox").check();
  expect((await link.getAttribute("href"))!.length).toBeGreaterThan(without!.length);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/follow-up-${locale}.png` });
  await row.getByRole("button", { name: msg(locale, "FollowUp.markSent") }).click();
  await expect(row.getByText(msg(locale, "FollowUp.sent"), { exact: true })).toBeVisible();
});

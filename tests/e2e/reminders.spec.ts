import { expect, test } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

const tomorrow = () => {
  const d = new Date(Date.now() + 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman" }).format(d);
};

test("opening or closing WhatsApp leaves the reminder pending until explicit confirmation", async ({
  page,
  context,
}, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/"));

  // Book tomorrow at a custom time so the reminder list has something for sure.
  await page
    .getByRole("button", { name: msg(locale, "Appointments.new.button") })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: msg(locale, "Appointments.new.title") });
  await dialog.getByRole("textbox", { name: msg(locale, "Appointments.new.patient") }).fill("سارة");
  await dialog.getByRole("button", { name: /سارة خليل/ }).click();
  await dialog.getByRole("button", { name: /^(فحص|Exam)/ }).click();
  await dialog.getByRole("button", { name: msg(locale, "Appointments.new.pickOther") }).click();
  await dialog
    .getByRole("textbox", { name: msg(locale, "Appointments.new.date"), exact: true })
    .fill(tomorrow());
  // A random slot can collide with an existing booking (the calendar is overlap-safe), so try a few.
  const clock = dialog.getByRole("textbox", { name: msg(locale, "Appointments.new.clock"), exact: true });
  for (let attempt = 0; attempt < 6; attempt++) {
    await clock.fill(
      `${10 + Math.floor(Math.random() * 12)}:${String(Math.floor(Math.random() * 60)).padStart(2, "0")}`,
    );
    await dialog.getByRole("button", { name: msg(locale, "Appointments.new.book") }).click();
    if (
      await dialog.waitFor({ state: "hidden", timeout: 4000 }).then(
        () => true,
        () => false,
      )
    )
      break;
  }
  await expect(dialog).toBeHidden();

  await page.goto(url(locale, "/?tab=reminders"));
  const reminders = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: msg(locale, "Reminders.title") }) });
  // The Arabic run may already have sent its own reminder for the same patient: take one still waiting to be sent.
  const sendName = msg(locale, "Reminders.send");
  const row = reminders
    .getByRole("listitem")
    .filter({ hasText: "سارة خليل" })
    .filter({ has: page.getByRole("button", { name: sendName }) })
    .first();
  await expect(row).toBeVisible();
  const sentRows = reminders
    .locator("details li")
    .filter({ hasText: "سارة خليل" })
    .filter({ hasText: msg(locale, "Reminders.sent") });
  const sentBefore = await sentRows.count();
  await context.route("https://wa.me/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>mock</title>" }),
  );
  for (const choice of ["leavePending", "markSent"]) {
    const popup = context.waitForEvent("page");
    await row.getByRole("button", { name: sendName }).click();
    const chat = await popup;
    await chat.waitForFunction(() => document.title === "mock");
    expect(await chat.evaluate(() => /^https:\/\/wa\.me\/962\d+\?text=/.test(location.href))).toBe(true);
    await chat.close();
    await expect(sentRows).toHaveCount(sentBefore);
    await reminders.getByRole("button", { name: msg(locale, "Reminders." + choice) }).click();
  }
  await expect(sentRows).toHaveCount(sentBefore + 1);
});

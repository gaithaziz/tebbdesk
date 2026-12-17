import { expect, test } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

const inDays = (n: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman" }).format(new Date(Date.now() + n * 86_400_000));

test("reception sees free slots, then books a chosen time", async ({ page }, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/"));
  await page
    .getByRole("button", { name: msg(locale, "Appointments.new.button") })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: msg(locale, "Appointments.new.title") });
  await expect(dialog).toBeVisible();

  await dialog.getByRole("textbox", { name: msg(locale, "Appointments.new.patient") }).fill("ليث");
  await dialog.getByRole("button", { name: /ليث العمري/ }).click();
  await dialog.getByRole("button", { name: /^(فحص|Exam)/ }).click();
  const slots = dialog.getByRole("region", { name: msg(locale, "Appointments.new.time") });
  const first = slots.locator("button[aria-pressed]").first();
  await expect(first).toBeVisible();
  const label = (await first.textContent())?.trim();
  expect(label).toBeTruthy();
  // Book a time a few days out, not the first free slot: the walk-in flow needs the doctors free right now.
  await dialog.getByRole("button", { name: msg(locale, "Appointments.new.pickOther") }).click();
  await dialog
    .getByRole("textbox", { name: msg(locale, "Appointments.new.date"), exact: true })
    .fill(inDays(locale === "ar" ? 3 : 4));
  await dialog
    .getByRole("textbox", { name: msg(locale, "Appointments.new.clock"), exact: true })
    .fill(`${10 + Math.floor(Math.random() * 6)}:${String(Math.floor(Math.random() * 60)).padStart(2, "0")}`);
  await dialog.getByRole("button", { name: msg(locale, "Appointments.new.book") }).click();
  await expect(dialog).toBeHidden();

  // Both move gestures must open the review form without changing the appointment.
  const day = inDays(locale === "ar" ? 3 : 4);
  await page.goto(url(locale, "/calendar?d=" + day));
  const visit = page.locator("button[aria-keyshortcuts*='Alt+ArrowDown']").first();
  await expect(visit).toBeVisible();
  const move = page
    .getByRole("dialog")
    .getByRole("button", { name: msg(locale, "Appointments.move.confirm") });
  await visit.press("Alt+ArrowDown");
  await expect(move).toBeVisible();
  await move.press("Escape");
  await expect(move).toBeHidden();
  // Centred, so the drop stays on screen: a visit near the bottom edge would be dragged out of the window.
  await visit.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await visit.boundingBox();
  if (!box) throw new Error("Missing calendar appointment");
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x, y + 30, { steps: 6 });
  } finally {
    await page.mouse.up();
  }
  await expect(move).toBeVisible();
  await move.press("Escape");
  await expect(move).toBeHidden();
});

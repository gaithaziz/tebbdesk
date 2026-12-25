import { expect, test, type Page } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

/** A month day with appointments: a button that opens its window (empty days are plain links). */
const dayButton = (page: Page) => page.locator("main button[aria-haspopup=dialog]");

test("a month day with appointments opens a small window with a way to the day", async ({ page }, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/calendar?view=month"));

  // Days with appointments are buttons (the window opens in place); empty days are plain links.
  await dayButton(page).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("listitem").first()).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await dayButton(page).first().click();
  await page.getByRole("link", { name: msg(locale, "Calendar.openDay") }).click();
  await expect(page).toHaveURL(/\/calendar\?d=\d{4}-\d{2}-\d{2}/);
});

test("on a phone the seventh day remains reachable and other days expand independently", async ({
  page,
}, info) => {
  const locale = localeOf(info);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url(locale, "/calendar?view=week"));
  const days = page.locator("main section[aria-label]").filter({ has: page.locator("h2 a") });
  await expect(days).toHaveCount(7);
  // Days already over start folded so today is near the top; today and later days start open.
  const states = await days.evaluateAll((sections) => {
    const today = sections.findIndex((s) => s.querySelector("h2 a")?.classList.contains("text-brand"));
    return sections.flatMap((s, i) => {
      const list = s.querySelector("details");
      return list ? [{ past: i < today, open: list.open }] : [];
    });
  });
  expect(states.length).toBeGreaterThan(0);
  for (const day of states) expect(day.open).toBe(!day.past);
  // Changing one leaves the others as they were.
  const open = days.locator("details[open]");
  const before = await open.count();
  const first = days.locator("details").first();
  await first.locator("summary").click();
  await expect(open).toHaveCount(before + (states[0].open ? -1 : 1));
  await days.last().locator("h2 a").click();
  await expect(page).toHaveURL(/\/calendar\?d=\d{4}-\d{2}-\d{2}$/);
});

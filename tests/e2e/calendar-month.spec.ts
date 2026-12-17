import { expect, test } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

test("a month day with appointments opens a small window with a way to the day", async ({ page }, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/calendar?view=month"));

  // Days with appointments are buttons (the window opens in place); empty days are plain links.
  await page.locator("button[role=gridcell]").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("listitem").first()).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.locator("button[role=gridcell]").first().click();
  await page.getByRole("link", { name: msg(locale, "Calendar.openDay") }).click();
  await expect(page).toHaveURL(/\/calendar\?d=\d{4}-\d{2}-\d{2}/);
});

test("on a phone the seventh day remains reachable and other days expand independently", async ({
  page,
}, info) => {
  const locale = localeOf(info);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url(locale, "/calendar?view=week"));
  const days = page.locator("section[aria-label]").filter({ has: page.locator("details > summary") });
  await expect(days).toHaveCount(7);
  await expect(days.locator("details[open]")).toHaveCount(1);
  await days.locator("details:not([open]) summary").first().click();
  await expect(days.locator("details[open]")).toHaveCount(2);
  await days.last().getByRole("link").click();
  await expect(page).toHaveURL(/\/calendar\?d=\d{4}-\d{2}-\d{2}$/);
});

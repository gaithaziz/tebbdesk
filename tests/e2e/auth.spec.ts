import { expect, test } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

// The first two tests are about signed-out visitors, so they start with no session.
const signedOut = { cookies: [], origins: [] };

test.describe("signed out", () => {
  test.use({ storageState: signedOut });

  test("the page direction and language follow the locale, and a wrong password is refused", async ({
    page,
  }, info) => {
    const locale = localeOf(info);
    await page.goto(url(locale, "/login"));
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await page.getByLabel(msg(locale, "Login.email")).fill("rahaf@smile.test");
    await page.getByLabel(msg(locale, "Login.password")).fill("not-the-password");
    await page.getByRole("button", { name: msg(locale, "Login.submit") }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: msg(locale, "Login.errors.invalid") }),
    ).toBeVisible();
  });

  test("signed-out visitors are sent to sign in, but the public booking page stays open", async ({
    page,
  }, info) => {
    const locale = localeOf(info);
    await page.goto(url(locale, "/calendar"));
    await expect(page).toHaveURL(/\/login$/);
    const res = await page.goto(url(locale, "/book"));
    expect(res?.status()).toBe(200);
    await expect(page).toHaveURL(/\/book$/);
  });
});

test("reception signs in and sees only reception's menu", async ({ page }, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/"));
  const nav = page.getByRole("navigation", { name: msg(locale, "Shell.navLabel") });
  await expect(nav.getByRole("link", { name: msg(locale, "Nav.cashbox") })).toBeVisible();
  await expect(nav.getByRole("link", { name: msg(locale, "Nav.finance") })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: msg(locale, "Nav.settings") })).toHaveCount(0);
});

test("direct finance and clinic settings routes deny reception", async ({ page }, info) => {
  const locale = localeOf(info);
  for (const path of ["/finance", "/settings/clinic"]) {
    await page.goto(url(locale, path));
    await expect(page.getByRole("heading", { name: msg(locale, "Access.noPermission.title") })).toBeVisible();
    await expect(page.locator("main form")).toHaveCount(0);
  }
});

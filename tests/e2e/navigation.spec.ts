import { test, expect } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

test("reception navigation and account access", async ({ page }, info) => {
  const locale = localeOf(info);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.goto(url(locale, "/"));
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    const nav = page.getByRole("navigation", { name: msg(locale, "Shell.navLabel") });
    for (const key of ["today", "calendar", "patients", "cashbox"])
      await expect(nav.getByRole("link", { name: msg(locale, "Nav." + key), exact: true })).toBeVisible();
    await expect(nav.getByRole("link")).toHaveCount(4);
    if (width < 768) {
      const account = page.getByRole("button", { name: msg(locale, "Shell.account"), exact: true });
      await account.press("Enter");
      await expect(page.getByRole("button", { name: msg(locale, "Shell.signOut") })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(account).toBeFocused();
    }
  }
  expect(errors).toEqual([]);
});
test("directory shortcut, consent defaults and optional fields", async ({ page }, info) => {
  const locale = localeOf(info);
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(url(locale, "/patients"));
    const search = page.getByRole("searchbox");
    await expect(search).toHaveCount(1);
    // The list's own box is the only one: the shell's search stays out of this page.
    await expect(page.locator("[data-quick-search]")).toHaveCount(0);
    await expect(async () => {
      await page.keyboard.press("/");
      await expect(search).toBeFocused({ timeout: 500 });
    }).toPass({ timeout: 5000 });
    await page
      .getByRole("button", { name: msg(locale, "Patients.new"), exact: true })
      .first()
      .click();
    const form = page.getByRole("dialog");
    await expect(form.locator('[name="dataConsent"]')).toBeVisible();
    await expect(form.locator('[name="whatsappOptIn"]')).not.toBeChecked();
    const fold = form.locator("summary");
    await fold.click();
    const insurance = form.locator('[name="insurance"]');
    await insurance.fill("test");
    await fold.click();
    await fold.click();
    await expect(insurance).toHaveValue("test");
    await page.keyboard.press("Escape");
  }
});
test("cash difference is previewed without closing the day", async ({ page }, info) => {
  const locale = localeOf(info);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url(locale, "/cashbox"));
  await page.getByRole("button", { name: msg(locale, "Cashbox.close"), exact: true }).click();
  const counted = page.getByLabel(msg(locale, "Cashbox.counted"));
  await counted.fill("٩٩٩٩٩٩");
  await expect(page.getByText(msg(locale, "Cashbox.excess"), { exact: false })).toBeVisible();
  await counted.fill("invalid");
  await expect(page.getByText(msg(locale, "Cashbox.errors.invalid_amount"))).toBeVisible();
  await expect(page.getByRole("button", { name: msg(locale, "Cashbox.close") })).toBeDisabled();
});

test("reception pages fit with enlarged text in both themes", async ({ page }, info) => {
  const locale = localeOf(info);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push("console.error");
  });
  for (const path of ["/", "/patients", "/cashbox", "/calendar"]) {
    await page.goto(url(locale, path));
    await expect(page.getByRole("navigation", { name: msg(locale, "Shell.navLabel") }).first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    for (const width of [320, 390, 768, 1366]) {
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ["light", "dark"]) {
        const overflow = await page.evaluate((theme) => {
          const root = document.documentElement;
          root.dataset.theme = theme;
          root.style.fontSize = "125%";
          return root.scrollWidth - root.clientWidth;
        }, theme);
        expect.soft(overflow, path + " " + width + " " + theme).toBeLessThanOrEqual(1);
      }
    }
  }
  expect(errors).toEqual([]);
});

test("offline fallback offers a localized route back", async ({ page }, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/offline"));
  await page.getByRole("link", { name: msg(locale, "Offline.home") }).click();
  await expect(page.getByRole("navigation", { name: msg(locale, "Shell.navLabel") })).toBeVisible();
});

test("offline navigation caches only the two fallback pages and reconnects", async ({
  page,
  context,
}, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/patients"));
  await expect(page.getByRole("searchbox")).toBeVisible();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const paths = await page.evaluate(async () =>
    (
      await Promise.all(
        (await caches.keys()).map(async (key) =>
          (await (await caches.open(key)).keys()).map((r) => new URL(r.url).pathname),
        ),
      )
    )
      .flat()
      .sort(),
  );
  expect(paths).toEqual(["/en/offline", "/offline"]);
  await context.setOffline(true);
  try {
    await page.goto(url(locale, "/calendar"), { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: msg(locale, "Offline.title") })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await page.getByRole("link", { name: msg(locale, "Offline.home") }).click();
  await expect(page.getByRole("navigation", { name: msg(locale, "Shell.navLabel") })).toBeVisible();
});

test("registration keeps unsaved fields when connectivity fails", async ({ page, context }, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/patients"));
  await page
    .getByRole("button", { name: msg(locale, "Patients.new"), exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  const name = dialog.locator('[name="nameAr"]');
  await name.fill("اختبار الاتصال");
  await dialog.locator('[name="phone"]').fill("0791234567");
  await dialog.locator("[name=dataConsent]").check();
  await context.setOffline(true);
  try {
    await dialog.locator("button[type=submit]").click();
    await expect(dialog.getByText(msg(locale, "Patients.errors.unknown"))).toBeVisible();
    await expect(name).toHaveValue("اختبار الاتصال");
  } finally {
    await context.setOffline(false);
  }
  await dialog.locator("button[type=submit]").click();
  await expect(dialog.getByText(msg(locale, "Patients.duplicate.title"))).toBeVisible();
});

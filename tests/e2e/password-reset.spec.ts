import { expect, test } from "@playwright/test";
import { localeOf, msg, url } from "./helpers";

test("forgot password answers the same for any email, and a dead link says so", async ({ page }, info) => {
  const locale = localeOf(info);
  await page.goto(url(locale, "/login"));
  // The sign-in page offers the link; open the page with a full load (Next keeps the previous page alive after a client-side navigation).
  await expect(page.getByRole("link", { name: msg(locale, "Login.forgotLink") })).toHaveAttribute(
    "href",
    /forgot-password/,
  );
  await page.goto(url(locale, "/forgot-password"));

  // An email that has no account here: the answer is the same as for a real one.
  await page.getByLabel(msg(locale, "Auth.forgot.email")).fill("nobody-e2e@example.test");
  await page.getByRole("button", { name: msg(locale, "Auth.forgot.submit") }).click();
  await expect(page.getByText(msg(locale, "Auth.forgot.sent"))).toBeVisible();
  await page.getByRole("button", { name: msg(locale, "Auth.forgot.retry") }).click();
  await expect(page.getByLabel(msg(locale, "Auth.forgot.email"))).toBeVisible();

  // A link that was never issued (or has expired) opens no form.
  await page.goto(url(locale, "/set-password/" + "x".repeat(43)));
  await expect(
    page.getByRole("heading", { name: msg(locale, "Auth.setPassword.expiredTitle") }),
  ).toBeVisible();
  await expect(page.getByLabel(msg(locale, "Auth.setPassword.password"))).toHaveCount(0);
});

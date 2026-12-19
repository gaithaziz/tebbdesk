import { test as setup } from "@playwright/test";
import { login } from "./helpers";

/** Signs reception in once and keeps the session, so the flows don't hit the sign-in rate limit (5 a minute per address). */
setup("reception session", async ({ page }) => {
  await login(page, "ar", "rahaf@smile.test");
  await page.context().storageState({ path: "tests/e2e/.auth/reception.json" });
});

/** The doctor, for the flow that sets a price. Signed in here so no test adds a sign-in mid-run. */
setup("doctor session", async ({ page }) => {
  await login(page, "ar", "omar@smile.test");
  await page.context().storageState({ path: "tests/e2e/.auth/doctor.json" });
});

/** The accountant, who collects from the balances list. */
setup("accountant session", async ({ page }) => {
  await login(page, "ar", "sami@smile.test");
  await page.context().storageState({ path: "tests/e2e/.auth/accountant.json" });
});

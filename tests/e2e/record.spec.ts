import { expect, test } from "@playwright/test";
import { login, localeOf, msg, url } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });
test("record sections and an unsaved note survive folding", async ({ page }, info) => {
  const locale = localeOf(info);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.name));
  await login(page, locale, "omar@smile.test");
  await page.goto(url(locale, "/patients"));
  await page.locator('li a[href*="p="]').first().click();
  await page.getByRole("link", { name: msg(locale, "Patients.openRecord") }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const nav = page.getByRole("navigation", { name: msg(locale, "Clinical.tabsLabel") });
  await nav.locator("summary").click();
  for (const section of ["files", "prescriptions", "tests", "details"]) {
    await expect(nav.locator('details a[href$="tab=' + section + '"]')).toBeVisible();
  }
  await nav.locator("summary").click();
  await nav.getByRole("link", { name: msg(locale, "Clinical.groups.notes") }).click();
  const add = page.getByRole("button", { name: msg(locale, "Clinical.notes.new"), exact: true });
  await add.click();
  const note = page.locator("#new-note");
  await note.fill("test");
  await page.getByRole("button", { name: msg(locale, "FoldedList.closeForm") }).click();
  await add.click();
  await expect(note).toHaveValue("test");
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(nav).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await nav.locator("summary").click();
  await nav.locator('details a[href$="tab=files"]').click();
  await page.getByRole("button", { name: msg(locale, "Clinical.files.uploadFile") }).click();
  const folder = page.getByRole("combobox", { name: msg(locale, "Clinical.files.destination") });
  await expect(folder).toBeVisible();
  const selected = await folder.locator("option").nth(1).getAttribute("value");
  await folder.selectOption({ index: 1 });
  await expect(page.getByRole("button", { name: msg(locale, "Clinical.files.chooseFile") })).toHaveCount(1);
  await expect(folder).toHaveValue(selected!);
  expect(errors).toEqual([]);
});

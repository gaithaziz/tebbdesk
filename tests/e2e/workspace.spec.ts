import { PACK_KEYS, getPack } from "../../src/features/packs";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fixtureDb } from "./fixture-db";
import { localeOf, login, msg, url } from "./helpers";

test("edited reception grants and read-only status apply on the next request", async ({ page }, info) => {
  const locale = localeOf(info);
  const sql = fixtureDb();
  const id = randomUUID();
  const [clinic] = await sql`select id,status from clinics where slug='smile'`;
  try {
    await sql`insert into clinic_roles(id,clinic_id,name_ar,base_role,builtin,grants) values(${id},${clinic.id},'اختبار','receptionist',true,'{"patients.manage":{"level":"read"}}')`;
    await page.goto(url(locale, "/cashbox"));
    await expect(page.getByRole("heading", { name: msg(locale, "Access.noPermission.title") })).toBeVisible();
    const nav = page.getByRole("navigation", { name: msg(locale, "Shell.navLabel") });
    await expect(nav.getByRole("link", { name: msg(locale, "Nav.cashbox") })).toHaveCount(0);
    await page.goto(url(locale, "/patients"));
    await expect(page.getByRole("searchbox")).toBeVisible();
    await expect(page.getByRole("button", { name: msg(locale, "Patients.new"), exact: true })).toHaveCount(0);
    await sql`update clinic_roles set archived_at=now() where id=${id}`;
    const [member] =
      await sql`select m.id,m.custom_role_id from members m join users u on m.user_id=u.id where m.clinic_id=${clinic.id} and u.email='rahaf@smile.test'`;
    await sql`update clinic_roles set archived_at=null,builtin=false where id=${id}`;
    try {
      await sql`update members set custom_role_id=${id} where id=${member.id}`;
      await page.goto(url(locale, "/cashbox"));
      await expect(
        page.getByRole("heading", { name: msg(locale, "Access.noPermission.title") }),
      ).toBeVisible();
      await page.goto(url(locale, "/patients"));
      await expect(page.getByRole("searchbox")).toBeVisible();
      await expect(page.getByRole("button", { name: msg(locale, "Patients.new"), exact: true })).toHaveCount(
        0,
      );
    } finally {
      await sql`update members set custom_role_id=${member.custom_role_id} where id=${member.id}`;
    }
    await sql`update clinics set status='read_only' where id=${clinic.id}`;
    await page.goto(url(locale, "/cashbox"));
    await expect(page.getByText(msg(locale, "Shell.readOnly"))).toBeVisible();
    await expect(nav.getByRole("link", { name: msg(locale, "Nav.cashbox") })).toBeVisible();
  } finally {
    await sql`update clinics set status=${clinic.status} where id=${clinic.id}`;
    await sql`delete from clinic_roles where id=${id}`;
    await sql.end();
  }
});

test("a second branch can be selected and persists across routes", async ({ page }, info) => {
  const locale = localeOf(info);
  const sql = fixtureDb();
  const id = randomUUID();
  try {
    await sql`insert into branches(id,clinic_id,name) select ${id},id,'فرع تجريبي باسم طويل لفحص عرض القائمة على الهاتف' from clinics where slug='smile'`;
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(url(locale, "/"));
    const picker = page.getByRole("combobox", { name: msg(locale, "Branches.switcher") });
    await expect(picker).toBeVisible();
    await picker.selectOption(id);
    await expect(picker).toHaveValue(id);
    await expect(picker).toBeEnabled();
    await page.goto(url(locale, "/calendar"));
    await expect(picker).toHaveValue(id);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  } finally {
    await sql`delete from branches where id=${id}`;
    await sql.end();
  }
});

test.describe("specialty navigation", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("the doctor's record reflects the clinic specialty", async ({ page }, info) => {
    test.setTimeout(120_000);
    const locale = localeOf(info);
    const sql = fixtureDb();
    const [clinic] = await sql`select id,specialty_pack from clinics where slug='smile'`;
    try {
      await login(page, locale, "omar@smile.test");
      await page.goto(url(locale, "/patients"));
      await page.locator('li a[href*="p="]').first().click();
      await page.getByRole("link", { name: msg(locale, "Patients.openRecord") }).click();
      await page.setViewportSize({ width: 390, height: 844 });
      const nav = page.getByRole("navigation", { name: msg(locale, "Clinical.tabsLabel") });
      await expect(nav).toBeVisible();
      const widgetTabs: Record<string, string> = {
        tooth_chart: "dental",
        body_chart: "body",
        photo_series: "photos",
        measurements: "progress",
        exercises: "exercises",
        treatment_plan: "plan",
      };
      for (const pack of PACK_KEYS) {
        const sections = [
          "forms",
          ...getPack(pack).widgets.flatMap((widget) => (widgetTabs[widget] ? [widgetTabs[widget]] : [])),
        ];
        await sql`update clinics set specialty_pack=${pack} where id=${clinic.id}`;
        await page.reload();
        await nav.locator("summary").click();
        for (const key of sections)
          await expect(nav.locator('details a[href$="tab=' + key + '"]')).toBeVisible();
        await expect(nav.locator('details a[href$="tab=dental"]')).toHaveCount(pack === "dental" ? 1 : 0);
        await nav.locator('details a[href$="tab=' + sections.at(-1) + '"]').click();
        await expect(page).toHaveURL(new RegExp("tab=" + sections.at(-1) + "$"));
        await expect(nav.locator("details")).not.toHaveAttribute("open", "");
        if (sections.at(-1) === "forms") {
          await expect(page.getByRole("combobox", { name: msg(locale, "Forms.template") })).toBeVisible();
        } else
          await expect(
            page
              .getByRole("heading", { name: msg(locale, "Clinical.tabs." + sections.at(-1)), exact: true })
              .first(),
          ).toBeVisible();
      }
    } finally {
      await sql`update clinics set specialty_pack=${clinic.specialty_pack} where id=${clinic.id}`;
      await sql.end();
    }
  });
});

test("suspended clinics and disabled members lose access on reload", async ({ page }, info) => {
  const locale = localeOf(info);
  const sql = fixtureDb();
  const [clinic] = await sql`select id,status from clinics where slug='smile'`;
  const [member] =
    await sql`select m.id,m.status from members m join users u on m.user_id=u.id where m.clinic_id=${clinic.id} and u.email='rahaf@smile.test'`;
  try {
    await sql`update clinics set status='suspended' where id=${clinic.id}`;
    await page.goto(url(locale, "/patients"));
    await expect(
      page.getByRole("heading", { name: msg(locale, "Access.clinic_closed.title") }),
    ).toBeVisible();
    await sql`update clinics set status=${clinic.status} where id=${clinic.id}`;
    await sql`update members set status='disabled' where id=${member.id}`;
    await page.reload();
    await expect(page.getByRole("heading", { name: msg(locale, "Access.not_member.title") })).toBeVisible();
    await expect(page.getByRole("searchbox")).toHaveCount(0);
  } finally {
    await sql`update members set status=${member.status} where id=${member.id}`;
    await sql`update clinics set status=${clinic.status} where id=${clinic.id}`;
    await sql.end();
  }
});

test("a duplicate keeps entered values and exposes a consent summary and record link", async ({
  page,
}, info) => {
  const locale = localeOf(info);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url(locale, "/patients"));
  await page
    .getByRole("button", { name: msg(locale, "Patients.new"), exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  const name = dialog.locator('[name="nameAr"]');
  await name.fill("اختبار المطابقة");
  await dialog.locator('[name="phone"]').fill("0791234567");
  await dialog.locator("[name=dataConsent]").check();
  await dialog.locator("button[type=submit]").click();
  await expect(dialog.getByText(msg(locale, "Patients.duplicate.title"))).toBeVisible();
  await expect(
    dialog
      .getByText(msg(locale, "Patients.duplicate.notOptedIn"))
      .or(dialog.getByText(msg(locale, "Patients.duplicate.optedIn"))),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: msg(locale, "Patients.duplicate.open") })).toBeVisible();
  await expect(name).toHaveValue("اختبار المطابقة");
});

test("upload-only reception attaches a result without a clinical read link", async ({ page }, info) => {
  const locale = localeOf(info);
  const sql = fixtureDb();
  try {
    const [order] = await sql`insert into orders(id,clinic_id,patient_id,type,name,requested_by)
 select gen_random_uuid(),c.id,p.id,'lab','Fixture upload',m.id from clinics c join patients p on p.clinic_id=c.id join members m on m.clinic_id=c.id where c.slug='smile' and p.deleted_at is null and m.role='doctor' order by p.file_no limit 1 returning patient_id,id`;
    await page.goto(url(locale, "/patients?p=" + order.patient_id));
    const row = page.getByRole("listitem").filter({ hasText: "Fixture upload" }).last();
    await expect(
      row.getByRole("button", { name: msg(locale, "Clinical.orders.uploadResult") }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: msg(locale, "Patients.openRecord") })).toHaveCount(0);
    const endpoint = process.env.S3_ENDPOINT;
    if (endpoint && !["127.0.0.1", "localhost"].includes(new URL(endpoint).hostname))
      throw new Error("Upload test requires local storage");
    await row.locator('input[type="file"]').setInputFiles({
      name: "test.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%%EOF"),
    });
    if (!endpoint) {
      await expect(row.getByText(msg(locale, "Clinical.upload.errors.unavailable"))).toBeVisible();
      await expect(page.getByText(msg(locale, "Clinical.orders.viewResult"))).toHaveCount(0);
      return;
    }
    await expect
      .poll(async () => (await sql`select status from orders where id=${order.id}`)[0].status)
      .toBe("result_uploaded");
    await expect(row).toBeHidden();
    await expect(page.getByText(msg(locale, "Clinical.orders.viewResult"))).toHaveCount(0);
  } finally {
    await sql.end();
  }
});

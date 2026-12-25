/**
 * Walks the daily operations of each local demo clinic by doing them (book, check in, call in, finish, collect, close
 * the cash box, online booking) and screenshots each stage for the guides (docs/guides). It changes the demo data, so
 * run it after capture.mjs, and reseed before running either again.
 *
 *   node scripts/guides/flows.mjs <group> dental physio
 *
 * The groups don't depend on each other, so they can run side by side: booking, desk, day.
 */
import { chromium } from "@playwright/test";
import { dialog, login, newContext, open, settle, shot, step, patientsOf } from "./lib.mjs";

const [group, ...packs] = process.argv.slice(2);
const browser = await chromium.launch();

async function walk(pack) {
  const slug = `demo-${pack.replace("_", "-")}`;
  const dir = `${slug}/flows`;
  const who = {};
  const as = async (role) => {
    who[role] ??= await login(browser, slug, role);
    who[role].context.setDefaultTimeout(12_000);
    return who[role];
  };
  // ONLY=name,name re-runs single steps after a fix.
  const only = process.env.ONLY?.split(",");
  const run = (name, fn) => (only && !only.includes(name) ? null : step(`${dir}/${name}`, fn));
  const at = async (role, path) => {
    const { page } = await as(role);
    await open(page, slug, path);
    return page;
  };
  const button = (scope, name) => scope.getByRole("button", { name }).first();
  const snap = async (page, name, options = { viewport: true }) => {
    await settle(page);
    await page.waitForTimeout(500);
    await shot(page, dir, name, options);
  };

  // Online booking: the owner switches it on, a patient books, reception approves.
  const booking = async () => {
    await run("booking-settings", async () => {
      const page = await at("owner", "/settings/booking");
      const configure = page.getByRole("button", { name: "إعداد الحجز الإلكتروني" });
      if (await configure.count()) await configure.click();
      await page.getByRole("checkbox", { name: /تفعيل الحجز عبر الإنترنت/ }).check();
      await snap(page, "booking-settings", {});
      await button(page, "حفظ").click();
      await page.getByText("تم الحفظ").waitFor();
    });
    await run("public-booking", async () => {
      const context = await newContext(browser, { viewport: { width: 390, height: 844 } });
      context.setDefaultTimeout(20_000);
      const page = await context.newPage();
      try {
        await open(page, slug, "/book");
        await snap(page, "book-1-service", {});
        await page.getByRole("region", { name: "الخدمة" }).getByRole("button").first().click();
        await settle(page);
        const times = page.getByRole("listbox", { name: "اختر الساعة" }).getByRole("option");
        await times.first().waitFor();
        await snap(page, "book-2-time", {});
        await times.first().click();
        await page.getByLabel("الاسم", { exact: true }).fill("سعاد تجريبية");
        await page.getByLabel("رقم الهاتف").fill("0790000123");
        await page.getByRole("checkbox").first().check();
        await page.getByRole("checkbox").nth(1).check();
        await snap(page, "book-3-details", {});
        await button(page, "تأكيد الحجز").click();
        await page.waitForURL(/\/book\/manage\//, { timeout: 60_000 });
        await snap(page, "book-4-manage", {});
      } finally {
        await context.close();
      }
    });
    await run("approvals", async () => {
      const page = await at("reception", "/");
      await page.getByText("حجوزات إلكترونية بانتظار الموافقة").first().scrollIntoViewIfNeeded();
      await snap(page, "approval");
      await button(page, "موافقة").click();
      await settle(page);
    });
  };

  // The desk: booking, patient files, record entry forms, the team, phones.
  const desk = async () => {
    await run("new-appointment", async () => {
      const page = await at("reception", "/");
      await button(page, /موعد جديد/).click();
      const box = page.getByRole("dialog").first();
      await box.getByPlaceholder("الاسم أو الهاتف أو رقم الملف").fill("ال");
      const patient = box.getByRole("region", { name: "المريض" });
      await patient.getByRole("button").filter({ hasText: "ملف" }).first().click();
      await box.getByRole("region", { name: "الخدمة" }).getByRole("button").first().click();
      await settle(page);
      const slots = box.getByRole("region", { name: "الوقت" }).getByRole("button", { name: /[٠-٩]:[٠-٩]/ });
      await slots.first().waitFor();
      await slots.first().click();
      await snap(page, "new-appointment-filled");
      await button(box, /^حجز$/).click();
      await page.waitForTimeout(1500);
      await snap(page, "new-appointment-done");
    });
    await run("duplicate-phone", async () => {
      const page = await at("reception", "/patients");
      const row = page.locator('main a[href*="?p="]').first();
      const phone = (await row.innerText()).match(/07\d[\d ]{8,}/)[0];
      await button(page, "مريض جديد").click();
      const box = page.getByRole("dialog").first();
      await box.locator("input[name=nameAr]").fill("مريض تجريبي");
      await box
        .getByLabel(/رقم الهاتف/)
        .first()
        .fill(phone);
      await box.getByRole("checkbox").first().check();
      await button(box, "حفظ المريض").click();
      await box.getByText("هذا الرقم مسجّل لمريض آخر").waitFor();
      await snap(page, "duplicate-phone");
    });

    // Clinical entry forms, opened but not saved.
    await run("doctor-entries", async () => {
      const path = `/patients/${patientsOf(slug)[0]}`;
      const opening = async (tab, label, name) =>
        run(name, async () => {
          const page = await at("doctor", `${path}?tab=${tab}`);
          const control = page
            .getByRole("button", { name: label })
            .or(page.getByRole("link", { name: label }))
            .or(page.locator("summary", { hasText: label }));
          if (!(await control.count())) return;
          await control.first().click();
          await settle(page);
          await snap(page, name, {});
        });
      await opening("notes", "ملاحظة جديدة", "note-new");
      await opening("prescriptions", "وصفة جديدة", "prescription-new");
      await opening("tests", "طلب فحص", "test-new");
      await opening("forms", "نموذج جديد", "form-new");
      await opening("dental", "إضافة ملاحظة", "tooth-new");
      await opening("plan", "خطة جديدة", "plan-new");
      await opening("exercises", "تعيين تمرين", "exercise-new");
      await opening("progress", "إضافة قراءة", "reading-new");
    });
    await run("package", async () => {
      const page = await at("reception", "/patients");
      await page.locator('main a[href*="?p="]').first().click();
      await settle(page);
      const sell = page
        .getByRole("button", { name: "بيع باقة جلسات" })
        .or(page.locator("summary", { hasText: "بيع باقة جلسات" }));
      // The side panel loads after the list; dental has no packages at all.
      await sell
        .first()
        .waitFor()
        .catch(() => {});
      if (!(await sell.count())) return;
      await sell.first().click();
      await snap(page, "package-sell");
    });

    // The team: adding a member shows a one-time password (blurred in the picture).
    await run("team-add", async () => {
      const page = await at("owner", "/settings/team");
      const add = page
        .getByRole("button", { name: "إضافة عضو" })
        .or(page.locator("summary", { hasText: "إضافة عضو" }));
      await add.first().click();
      await snap(page, "team-add", {});
    });

    // Phone layout for the two roles that use one.
    for (const role of ["reception", "doctor"]) {
      await run(`phone-${role}`, async () => {
        await as(role);
        const context = await newContext(browser, {
          viewport: { width: 390, height: 844 },
          storageState: `${process.cwd()}/docs/guides/.capture/state/${slug}-${role}.json`,
        });
        const page = await context.newPage();
        await open(page, slug, "/");
        await snap(page, `phone-${role}-today`);
        await context.close();
      });
    }
  };

  // The visit and the money, in order.
  const day = async () => {
    // The visit: arrive, call in, finish, collect.
    await run("arrive", async () => {
      const page = await at("reception", "/");
      await button(page, /^وصل$/).click();
      await page.getByText(/سُجّل وصول/).waitFor();
      await snap(page, "arrived-undo");
    });
    await run("call-in", async () => {
      const page = await at("doctor", "/");
      await snap(page, "doctor-today", {});
      const call = page.getByRole("button", { name: "استدعاء" });
      if (await call.count()) {
        await call.first().click();
        await settle(page);
        await snap(page, "doctor-in-session");
      }
      const end = page.getByRole("button", { name: "إنهاء الجلسة" });
      if (await end.count()) {
        await end.first().click();
        await page.waitForTimeout(1500);
        await snap(page, "doctor-finished");
      }
    });
    await run("set-price", async () => {
      const page = await at("doctor", "/");
      const price = page.getByRole("button", { name: "تحديد السعر" });
      if (!(await price.count())) return;
      await price.first().click();
      await dialog(page, dir, "set-price");
    });
    await run("calendar-appointment", async () => {
      const page = await at("reception", "/calendar");
      // The phone list is in the page too, hidden.
      const cards = page.locator("main button").filter({ hasText: "·", visible: true });
      // Some cards sit under a neighbour; try from the end until one takes the click.
      for (let i = (await cards.count()) - 1; i >= 0; i--) {
        const ok = await cards
          .nth(i)
          .click({ timeout: 2_000 })
          .then(
            () => true,
            () => false,
          );
        if (ok) break;
      }
      await dialog(page, dir, "appointment-dialog");
      const move = page.getByRole("button", { name: "تغيير الموعد" });
      if (await move.count()) {
        await move.first().click();
        await dialog(page, dir, "appointment-move");
      }
    });
    await run("payment", async () => {
      const page = await at("reception", "/");
      await button(page, /^تحصيل/).click();
      const box = page.getByRole("dialog").first();
      await box.getByText("المطلوب").first().waitFor();
      await button(box, /تحديد السعر أو خصم/).click();
      await box.getByRole("button", { name: "د.أ", exact: true }).click();
      await box.getByRole("textbox", { name: /^خصم/ }).fill("0.5");
      await box.getByLabel("سبب الخصم").fill("مريض دائم");
      await snap(page, "payment-discount");
      await button(box, /^تحصيل /).click();
      await page
        .getByRole("button", { name: "طباعة الإيصال" })
        .or(page.getByRole("link", { name: "طباعة الإيصال" }))
        .first()
        .waitFor({ timeout: 30_000 })
        .catch(() => {});
      await snap(page, "payment-done");
    });
    await run("receipt", async () => {
      const page = await at("owner", "/cashbox");
      await page.locator('a[href*="/receipts/"]').first().click();
      await page.waitForURL(/\/receipts\//);
      await snap(page, "receipt", {});
    });
    await run("reminders", async () => {
      const page = await at("reception", "/?tab=reminders");
      await snap(page, "reminders", {});
    });

    // The end of the day.
    await run("cashbox-close", async () => {
      const page = await at("reception", "/cashbox");
      const expected =
        (await page.locator("main").innerText()).match(/النقد المتوقع: ([٠-٩٬٫]+)/)?.[1] ?? "0";
      const digits = expected
        .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
        .replace("٫", ".")
        .replace("٬", "");
      await button(page, "إغلاق الصندوق").click();
      await page.locator("main input:visible").first().fill(digits);
      await button(page, "إغلاق الصندوق").click();
      await snap(page, "cashbox-confirm");
      await button(page, "تأكيد الإغلاق").click();
      await page.getByText("أُغلق صندوق اليوم").first().waitFor();
      await snap(page, "cashbox-closed", {});
    });
    await run("cashbox-reopen", async () => {
      const page = await at("owner", "/cashbox");
      await page.locator("main summary", { hasText: "إدارة الصندوق" }).click();
      await button(page, "إعادة فتح الصندوق").click();
      await snap(page, "cashbox-reopen");
      await page.getByLabel("سبب إعادة الفتح").fill("دفعة متأخرة");
      await button(page, "إعادة فتح الصندوق").click();
      await settle(page);
    });

    // What a lapsed (read-only) and a paused clinic look like; saved once, every guide borrows it.
    if (pack === "dental") {
      for (const [clinic, name] of [
        ["demo-lapsed", "read-only"],
        ["demo-paused", "paused"],
      ]) {
        await step(`status/${name}`, async () => {
          const { context, page } = await login(browser, clinic, "reception");
          await shot(page, `${slug}/status`, name);
          await context.close();
        });
      }
    }
  };

  await { booking, desk, day }[group]();
  for (const { context } of Object.values(who)) await context.close();
}

const queue = [...packs];
await Promise.all(
  Array.from({ length: Number(process.env.WORKERS ?? 1) }, async () => {
    for (let pack = queue.shift(); pack; pack = queue.shift()) {
      await step(pack, () => walk(pack));
      console.log(`done ${pack}`);
    }
  }),
);
await browser.close();

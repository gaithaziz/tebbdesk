/**
 * Screenshots every screen of the local demo clinics, per role, for the clinic guides (docs/guides).
 * Needs `pnpm db:seed-demo --reset` (today's queue is dated) and `pnpm dev` on :3000. Local demo clinics only.
 *
 *   node scripts/guides/capture.mjs dental:owner,doctor,assistant,reception,accounts physio:doctor
 */
import { chromium } from "@playwright/test";
import { getPackTabs, open, login, shot, dialog, step, patientsOf } from "./lib.mjs";

const jobs = process.argv.slice(2).map((a) => {
  const [pack, roles] = a.split(":");
  return { pack, roles: roles.split(",") };
});

const browser = await chromium.launch();

async function walk(pack, role) {
  const slug = `demo-${pack.replace("_", "-")}`;
  const { context, page } = await login(browser, slug, role);
  const dir = `${slug}/${role}`;
  const go = (path, name) =>
    step(`${dir}/${name}`, async () => {
      await open(page, slug, path);
      await shot(page, dir, name);
    });
  const [first] = patientsOf(slug);

  await go("/", "today");
  await go("/calendar", "calendar-day");
  await go("/calendar?view=week", "calendar-week");
  await go("/calendar?view=month", "calendar-month");
  await go("/patients", "patients");
  await go(`/patients?p=${first}`, "patient-panel");
  await go(`/patients/${first}`, "record-overview");
  for (const tab of getPackTabs(pack)) await go(`/patients/${first}?tab=${tab}`, `record-${tab}`);
  await go("/cashbox", "cashbox");
  await go("/finance", "finance-overview");
  await go("/finance/debts", "finance-balances");
  for (const tab of ["expenses", "debts", "reports", "shares"])
    await go(`/finance?tab=${tab}`, `finance-${tab}`);
  await go("/settings", "settings");
  if (role === "owner") {
    for (const s of [
      "clinic",
      "hours",
      "services",
      "calendar",
      "booking",
      "reminders",
      "files",
      "team",
      "roles",
      "branches",
      "plan",
      "export",
      "setup",
    ])
      await go(`/settings/${s}`, `settings-${s}`);
  }
  await go("/account/password", "account-password");
  await go("/account/security", "account-security");

  const press = (path, button, name) =>
    step(`${dir}/${name}`, async () => {
      await open(page, slug, path);
      const target = page.getByRole("button", { name: button }).or(page.getByRole("link", { name: button }));
      if ((await target.count()) === 0) return;
      await target.first().click();
      await dialog(page, dir, name);
    });
  await press("/", /موعد جديد/, "dialog-new-appointment");
  await press("/", /زائر بدون موعد/, "dialog-walk-in");
  await press("/", /^تحصيل/, "dialog-payment");
  await press("/patients", /مريض جديد/, "dialog-new-patient");

  await context.close();
}

// One role at a time per clinic, a few clinics at once: the dev server compiles pages on first use.
const queue = [...jobs];
await Promise.all(
  Array.from({ length: Number(process.env.WORKERS ?? 3) }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      for (const role of job.roles) await step(`${job.pack}/${role}`, () => walk(job.pack, role));
      console.log(`done ${job.pack}`);
    }
  }),
);
await browser.close();

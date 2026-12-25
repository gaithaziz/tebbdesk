/** Shared by the guide capture scripts: sign-in (with two-step for owners), navigation and screenshots. */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const out = join(root, "docs/guides/.capture");

/** The published local demo password (scripts/seed-demo.ts). */
const password = readFileSync(join(root, "scripts/seed-demo.ts"), "utf8").match(
  /LOCAL_PASSWORD = "([^"]+)"/,
)[1];

/** Another local copy of the app: GUIDES_PORT and GUIDES_DB (default: `pnpm dev` and the tebbak database). */
export const origin = (slug) => `http://${slug}.localhost:${process.env.GUIDES_PORT ?? 3000}`;
const database = process.env.GUIDES_DB ?? "tebbak";
/** Saved sign-ins belong to one database, so another copy gets its own folder. */
const state = join(out, database === "tebbak" ? "state" : `state-${database}`);
mkdirSync(state, { recursive: true });

const WIDGET_TABS = {
  tooth_chart: "dental",
  exercises: "exercises",
  body_chart: "body",
  photo_series: "photos",
  measurements: "progress",
  treatment_plan: "plan",
};

/** The record tabs a specialty shows, read from the pack config so it can't drift from the app. */
export function getPackTabs(pack) {
  const src = readFileSync(join(root, "src/features/packs/configs.ts"), "utf8");
  const block =
    src.match(new RegExp(`export const ${pack.toUpperCase()}: PackConfig = \\{[\\s\\S]*?\\n\\};`))?.[0] ??
    src.match(new RegExp(`key: "${pack}",[\\s\\S]*?services:`))[0];
  const list = block.match(/widgets: \[([^\]]*)\]/)?.[1] ?? '"forms"';
  const widgets = [...list.matchAll(/"(\w+)"/g)].map((m) => m[1]);
  return [
    "notes",
    "tests",
    "forms",
    "prescriptions",
    ...widgets.map((w) => WIDGET_TABS[w]).filter(Boolean),
    "files",
    "details",
    "account",
  ];
}

export async function step(label, fn) {
  try {
    await fn();
  } catch (e) {
    console.log(`FAIL ${label}: ${String(e.message).split("\n")[0]}`);
  }
}

export async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 45_000 }).catch(() => {});
  await page
    .waitForFunction(() => !document.querySelector(".animate-pulse, [aria-busy='true']"), null, {
      timeout: 15_000,
    })
    .catch(() => {});
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
}

export async function open(page, slug, path) {
  await page.goto(origin(slug) + path, { timeout: 120_000 });
  await settle(page);
}

function write(dir, name, text) {
  mkdirSync(join(out, dir), { recursive: true });
  writeFileSync(join(out, dir, `${name}.txt`), text);
}

export async function shot(page, dir, name, { viewport = false } = {}) {
  write(dir, name, `${page.url()}\n${await page.locator("body").innerText()}`);
  const size = page.viewportSize();
  if (!viewport) {
    // Grow the window to the page (up to a limit) so the side menu runs the full height of the picture.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: size.width, height: Math.min(Math.max(height, size.height), 1500) });
  }
  await page.screenshot({ path: join(out, dir, `${name}.jpg`), type: "jpeg", quality: 80 });
  if (!viewport) await page.setViewportSize(size);
}

/** Screenshot of whatever dialog or sheet just opened. */
export async function dialog(page, dir, name) {
  await page
    .getByRole("dialog")
    .first()
    .waitFor({ timeout: 8_000 })
    .catch(() => {});
  await settle(page);
  await page.waitForTimeout(400);
  await shot(page, dir, name, { viewport: true });
}

export function totp(secret, at = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = secret
    .replace(/[\s=]/g, "")
    .toUpperCase()
    .split("")
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const newContext = (browser, extra = {}) =>
  browser.newContext({
    locale: "ar-JO",
    timezoneId: "Asia/Amman",
    viewport: { width: 1280, height: 820 },
    deviceScaleFactor: 1.25,
    ...extra,
  });

/** Signed-in page for one demo staff member; the session is reused on the next run. */
export async function login(browser, slug, role) {
  const file = join(state, `${slug}-${role}.json`);
  if (existsSync(file)) {
    const context = await newContext(browser, { storageState: file });
    const page = await context.newPage();
    await open(page, slug, "/");
    if (!page.url().includes("/login")) return { context, page };
    await context.close();
  }
  const context = await newContext(browser);
  const page = await context.newPage();
  await open(page, slug, "/login");
  if (role === "owner") await shot(page, `${slug}/public`, "login");
  for (let attempt = 0; ; attempt++) {
    await page.getByLabel("البريد الإلكتروني").fill(`${role}@${slug}.test`);
    await page.getByLabel("كلمة المرور", { exact: true }).fill(password);
    await page.getByRole("button", { name: "دخول", exact: true }).click();
    const limited = page.getByText("محاولات كثيرة");
    await Promise.race([
      page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 60_000 }),
      limited.waitFor({ timeout: 60_000 }),
    ]).catch(() => {});
    if (!page.url().endsWith("/login")) break;
    if (attempt >= 6) throw new Error(`cannot sign in ${role}@${slug}`);
    await page.waitForTimeout(61_000);
  }
  await settle(page);
  if (page.url().includes("/account/security")) await twoFactor(page, slug, role);
  await context.storageState({ path: file });
  return { context, page };
}

/** First sign-in of an owner: the two-step setup, with the key and emergency codes blurred in the screenshots. */
export async function twoFactor(page, slug, role) {
  const dir = `${slug}/two-factor`;
  await shot(page, dir, "1-start");
  await page.getByLabel(/كلمة المرور/).fill(password);
  await page.getByRole("button", { name: "متابعة" }).click();
  await page.getByText("امسح الرمز بتطبيق المصادقة").waitFor();
  await settle(page);
  const key = (await page.locator("body").innerText()).match(/[A-Z2-7]{4}(?: ?[A-Z2-7]{2,4}){5,}/)[0];
  writeFileSync(join(state, `${slug}-${role}.totp`), key);
  const blur = await page.addStyleTag({
    content: "code, pre, [dir=ltr], canvas, main svg, [aria-label*='QR']{filter:blur(8px)}",
  });
  await shot(page, dir, "2-scan");
  await blur.evaluate((n) => n.remove());
  await page.getByLabel(/الرمز الظاهر/).fill(totp(key));
  await page.getByRole("button", { name: "تحقق", exact: true }).click();
  await page.getByText("احفظ رموز الطوارئ").waitFor();
  await page.addStyleTag({ content: "main li, main code, main pre{filter:blur(6px)}" });
  await shot(page, dir, "3-codes");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "تفعيل والمتابعة" }).click();
  await page.waitForURL((u) => !u.pathname.includes("/account/security"), { timeout: 60_000 });
  await settle(page);
}

/** The demo patients that have records (file numbers 1001–1008). */
export function patientsOf(slug) {
  const sql = `select p.id from patients p join clinics c on c.id=p.clinic_id where c.slug='${slug}' and p.file_no between 1001 and 1008 order by p.file_no`;
  return execFileSync("docker", [
    "exec",
    "clinicthing-postgres-1",
    "sh",
    "-c",
    `psql -U "$POSTGRES_USER" -d ${database} -Atc "${sql}"`,
  ])
    .toString()
    .trim()
    .split("\n");
}

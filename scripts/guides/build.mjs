/**
 * Builds one Arabic PDF per clinic type from docs/guides/src and the screenshots in docs/guides/.capture.
 * Services, record tabs, forms and photo areas are read from the app's source, so they can't drift from it.
 *
 *   pnpm exec tsx scripts/guides/build.mjs            # all clinic types
 *   pnpm exec tsx scripts/guides/build.mjs dental     # one
 *   pnpm exec tsx scripts/guides/build.mjs --short    # short guides: one per role and clinic type
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { PACK_KEYS, getPack } from "../../src/features/packs/index.ts";
import { getTemplate } from "../../src/features/forms/templates.ts";
import { getMeasurement } from "../../src/features/measurements/catalog.ts";
import { photoAreasFor } from "../../src/features/body/regions.ts";
import { root } from "./lib.mjs";

const src = join(root, "docs/guides/src");
const capture = join(root, "docs/guides/.capture");
const out = join(root, "docs/guides/pdf");
mkdirSync(out, { recursive: true });
const ar = JSON.parse(readFileSync(join(root, "messages/ar.json"), "utf8"));
const read = (file) => readFileSync(join(src, file), "utf8");
const num = (n) => new Intl.NumberFormat("ar-JO-u-nu-arab").format(n);
const table = (head, rows) =>
  [
    `| ${head.join(" | ")} |`,
    `|${head.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");

const WIDGET_HELP = {
  tooth_chart: [
    "الأسنان",
    "ملاحظة لكل سن أو منطقة بحالة ووضع (موجود، مخطّط، تم)، أشعة على السن، وطلبات المختبر.",
  ],
  treatment_plan: ["خطة العلاج", "بنود بمراحل وأسعار، طباعة، وحجز موعد من البند."],
  body_chart: ["الجسم", "حدد المنطقة على المخطط وسجّل النوع (ألم، إصابة، تورّم، محدودية حركة) والحالة."],
  photo_series: ["صور المتابعة", "صور قبل وبعد لكل منطقة مع المقارنة."],
  measurements: ["التقدّم", "قراءات متتابعة ورسم بياني للتحسن."],
  exercises: ["التمارين", "برنامج منزلي للمريض: مجموعات وتكرارات، طباعة وإرسال عبر واتساب."],
  packages: ["باقات الجلسات", "جلسات مدفوعة مسبقًا تُخصم عند إنهاء كل زيارة."],
};

function tools(key) {
  const pack = getPack(key);
  const rows = [
    ["الملاحظات", "ملاحظات سريرية تُوقَّع وتُقفل."],
    ["النماذج", pack.forms.map((f) => getTemplate(f).titleAr).join("، ")],
    ["الوصفات والفحوصات والملفات", "وصفات تُطبع، طلبات فحص ونتائجها، ورفع الصور وملفات PDF."],
    ...pack.widgets.map((w) => WIDGET_HELP[w]).filter(Boolean),
  ];
  let text = table(["القسم في ملف المريض", "ما فيه"], rows);
  if (pack.widgets.includes("photo_series")) {
    const names = photoAreasFor(key).map((a) =>
      "key" in a ? ar.Body.regions[a.key] : `${ar.Body.areas[a.pair]} (يمين/يسار)`,
    );
    text += `\n\n**مناطق التصوير:** ${names.join("، ")}.`;
  }
  if (pack.measurements.length) {
    const names = pack.measurements.map((m) => getMeasurement(m).labelAr).join("، ");
    text += `\n\n**القياسات المتابَعة:** ${names}.`;
  }
  return text;
}

const services = (key) =>
  "## الخدمات المقترحة\n\n" +
  table(
    ["الخدمة", "المدة (دقيقة)", "السعر المقترح (د.أ)"],
    getPack(key).services.map((s) => [s.nameAr, num(s.durationMin), num(s.priceJd)]),
  ) +
  "\n\nالأسعار والمدد اقتراح أولي لم يراجعه طبيب بعد. يعدّلها المالك من «الخدمات والأسعار».";

function forms(key) {
  return getPack(key)
    .forms.map((f) => {
      const t = getTemplate(f);
      const fields = t.sections.flatMap((s) => s.fields).map((x) => x.labelAr + (x.required ? " *" : ""));
      return `**${t.titleAr}:** ${fields.join("، ")}.`;
    })
    .concat("الحقول المعلَّمة بـ * إلزامية.")
    .join("\n\n");
}

/** Moving the clinic's current patients in. Dental sells no session packages, so its sessions part differs. */
const existingPatients = (key) =>
  read("10-existing.md").replace(
    "{{sessions}}",
    read(`10-existing-sessions${key === "dental" ? "-dental" : ""}.md`).trim(),
  );

/** The screenshot for «role/name»: this clinic type's own, or the closest demo clinic that has that screen. */
const missing = new Set();
const borrowed = new Set();
function picture(key, ref) {
  for (const k of [key, "dental", "physio", "general"]) {
    const file = join(capture, `demo-${k.replace("_", "-")}`, `${ref}.jpg`);
    if (existsSync(file)) {
      if (k !== key) borrowed.add(`${key}: ${ref}`);
      return { file, borrowed: k !== key };
    }
  }
  missing.add(`${key}: ${ref}`);
  return null;
}

const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s) =>
  escape(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code dir=ltr>$1</code>");
const cells = (line) =>
  line
    .slice(1, -1)
    .split("|")
    .map((c) => c.trim());

/** Just the Markdown these chapters use: headings, paragraphs, lists, tables and «![caption](role/name)». */
function html(key, markdown, toc) {
  const blocks = markdown.split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.trim().split("\n");
      const first = lines[0];
      if (!first) return "";
      const heading = first.match(/^(#{1,3}) (.+)/);
      if (heading) {
        const level = heading[1].length;
        const id = `h${toc.length}`;
        if (level < 3) toc.push({ level, id, text: heading[2] });
        const rest = lines.slice(1).join("\n");
        return `<h${level} id="${id}">${inline(heading[2])}</h${level}>${rest ? html(key, rest, toc) : ""}`;
      }
      const image = first.match(/^!\[(.*?)\]\((.+?)\)$/);
      if (image) {
        const found = picture(key, image[2]);
        if (!found) return "";
        const phone = /phone-|book-/.test(image[2]);
        const note = found.borrowed ? " (مثال من عيادة تجريبية أخرى)" : "";
        return `<figure class="${phone ? "phone" : ""}"><img src="${pathToFileURL(found.file)}"><figcaption>${inline(image[1] + note)}</figcaption></figure>`;
      }
      if (first.startsWith("|")) {
        const [head, , ...rows] = lines;
        return `<table><thead><tr>${cells(head)
          .map((c) => `<th>${inline(c)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .map(
            (r) =>
              `<tr>${cells(r)
                .map((c) => `<td>${inline(c)}</td>`)
                .join("")}</tr>`,
          )
          .join("")}</tbody></table>`;
      }
      if (/^(\d+\.|-) /.test(first)) {
        const ordered = /^\d/.test(first);
        const start = ordered ? Number(first.match(/^\d+/)[0]) : 1;
        const items = lines.map((l) => `<li>${inline(l.replace(/^(\d+\.|-) /, ""))}</li>`).join("");
        return ordered ? `<ol start="${start}">${items}</ol>` : `<ul>${items}</ul>`;
      }
      return `<p>${lines.map(inline).join("<br>")}</p>`;
    })
    .join("\n");
}

const CSS = `
@import url("https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap");
:root { --brand:#0f5f59; --ink:#1c1b19; --muted:#6b675f; --line:#e4e1da; --surface:#faf9f7; }
body { font-family:"IBM Plex Sans Arabic","SF Arabic","Geeza Pro",sans-serif; color:var(--ink); font-size:11pt; line-height:1.75; margin:0; }
.cover { height:250mm; display:flex; flex-direction:column; justify-content:center; break-after:page; }
.cover h1 { font-size:34pt; border:0; margin:0; color:var(--brand); break-before:auto; }
.cover p { font-size:14pt; color:var(--muted); }
nav { break-after:page; } nav a { color:var(--ink); text-decoration:none; }
nav ul { list-style:none; padding:0; columns:2; column-gap:12mm; font-size:10pt; line-height:1.6; }
nav li.l1 { font-weight:600; color:var(--brand); margin-top:6px; break-after:avoid; }
nav li.l2 { padding-inline-start:5mm; }
h1 { font-size:20pt; color:var(--brand); border-bottom:2px solid var(--brand); padding-bottom:4px; break-before:page; break-after:avoid; }
h2 { font-size:14pt; margin:18px 0 6px; break-after:avoid; }
h3 { font-size:12pt; break-after:avoid; }
p, li { orphans:3; widows:3; }
table { width:100%; border-collapse:collapse; margin:8px 0 14px; font-size:10pt; }
th, td { border:1px solid var(--line); padding:5px 8px; text-align:start; vertical-align:top; }
th { background:var(--surface); font-weight:600; }
tr { break-inside:avoid; }
figure { margin:10px 0 16px; break-inside:avoid; text-align:center; }
img { max-width:100%; max-height:150mm; border:1px solid var(--line); border-radius:6px; }
figure.phone img { max-width:70mm; }
figcaption { font-size:9pt; color:var(--muted); }
code { font-family:ui-monospace,Menlo,monospace; font-size:9.5pt; }
`;

function document_(key) {
  const name = ar.Packs.names[key];
  const parts = [
    read("01-start.md"),
    read(`packs/${key}.md`).replace("{{services}}", services(key)).replace("{{tools}}", tools(key)),
    read("03-reception.md"),
    read("04-doctor.md").replace("{{forms}}", forms(key)),
    read("05-assistant.md"),
    read("06-accountant.md"),
    read("07-owner.md"),
    existingPatients(key),
    read("08-patient.md"),
    read("09-cases.md").replace("{{status}}", "![عيادة في وضع القراءة فقط](status/read-only)"),
  ];
  const toc = [];
  const body = parts.map((p) => html(key, p, toc)).join("\n");
  const index = toc
    .map((h) => `<li class="l${h.level}"><a href="#${h.id}">${inline(h.text)}</a></li>`)
    .join("");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>دليل طبّ ديسك: ${name}</title><style>${CSS}</style></head>
<body><section class="cover"><h1>طبّ ديسك</h1><p>دليل الاستخدام: ${name}</p><p>لكل أدوار العيادة: المالك، الطبيب، المساعد، الاستقبال، المحاسب، والمريض</p></section>
<nav><h2>المحتويات</h2><ul>${index}</ul></nav>
${body}</body></html>`;
}

const SHORT_ROLES = {
  reception: "الاستقبال",
  doctor: "الطبيب أو المعالج",
  assistant: "المساعد",
  accountant: "المحاسب",
  owner: "المالك",
};
const SHORT_CSS = `
.short h1 { break-before:auto; margin:0 0 2px; }
.short .sub { color:var(--muted); margin:0; }
.short img { max-height:100mm; }
.addon h1 { break-before:page; }
.existing { font-size:10pt; line-height:1.6; }
.existing h2 { margin-top:12px; }
`;

/** What is special about this clinic type: the long guide's chapter without its pictures. */
function addon(key, role) {
  let text = read(`packs/${key}.md`)
    .replace("{{services}}", services(key))
    .replace("{{tools}}", tools(key))
    .split(/\n{2,}/)
    .filter((block) => !block.startsWith("!["))
    .join("\n\n");
  // Reception never opens the clinical record, so its sections don't concern them.
  if (role === "reception") text = text.replace(/## أدوات تخصصك[\s\S]*?(?=## )/, "");
  return text;
}

function shortDocument(key, role) {
  const name = ar.Packs.names[key];
  const toc = [];
  const body = [read("short/sign-in.md"), read(`short/${role}.md`)].map((p) => html(key, p, toc)).join("\n");
  // The accountant only sees money, which is the same in every clinic type.
  const section = (markdown, extraClass = "") =>
    `<section class="addon ${extraClass}">${html(key, markdown, toc)}</section>`;
  // Whoever enters the clinic's current patients: the desk and the owner.
  const existing = role === "reception" || role === "owner" ? section(existingPatients(key), "existing") : "";
  const extra = role === "accountant" ? "" : section(addon(key, role));
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>دليل ${SHORT_ROLES[role]}: ${name}</title><style>${CSS}${SHORT_CSS}</style></head>
<body class="short"><h1>دليل ${SHORT_ROLES[role]} السريع</h1><p class="sub">طبّ ديسك · ${name}</p>
${body}
${existing}
${extra}</body></html>`;
}

const args = process.argv.slice(2);
const short = args.includes("--short");
const types = args.filter((a) => a !== "--short");
const keys = types.length ? types : PACK_KEYS;
const jobs = keys.flatMap((key) =>
  short
    ? Object.keys(SHORT_ROLES).map((role) => ({
        name: `${key} ${role}`,
        dir: join(out, "short", key),
        html: `${role}.html`,
        pdf: `tebbdesk-${key}-${role}.pdf`,
        build: () => shortDocument(key, role),
      }))
    : [
        {
          name: key,
          dir: out,
          html: `${key}.html`,
          pdf: `tebbdesk-guide-${key}.pdf`,
          build: () => document_(key),
        },
      ],
);

const browser = await chromium.launch();
await Promise.all(
  Array.from({ length: 4 }, async () => {
    const page = await browser.newPage();
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      mkdirSync(job.dir, { recursive: true });
      const file = join(job.dir, job.html);
      writeFileSync(file, job.build());
      await page.goto(pathToFileURL(file).href, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      await page.pdf({
        path: join(job.dir, job.pdf),
        format: "A4",
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: "<span></span>",
        footerTemplate: `<div style="width:100%;text-align:center;font-size:8px;color:#6b675f"><span class="pageNumber"></span></div>`,
        margin: { top: "14mm", bottom: "16mm", left: "14mm", right: "14mm" },
      });
      console.log(`built ${job.name}`);
    }
  }),
);
await browser.close();
if (missing.size) console.log(`missing pictures (${missing.size}):\n${[...missing].sort().join("\n")}`);
console.log(`borrowed pictures (${borrowed.size}):\n${[...borrowed].sort().join("\n")}`);

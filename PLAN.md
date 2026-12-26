# Tebbak (طبّك) — Clinic SaaS Working Draft

> Living document. Status: **ideas / pre-build**. Last updated: 2026-11-28.
> Markers: ✅ decided · 🟡 proposed (needs your OK) · ❓ open question · ⚠️ risk / verify
>
> **Build guides** (normative, what to do): `CLAUDE.md` (rules for working on the project) · `docs/DOMAIN.md` (entities, states, permissions) · `docs/ARCHITECTURE.md` (stack, tenancy, jobs, WhatsApp) · `docs/DESIGN.md` (tokens, formatting, components, screens). This file keeps the **why**, the open questions and the decisions log.

---

## 1. What we're building (one paragraph)

A multi-tenant web app for small clinics in Jordan (dental, physio, dermatology, general…). Each clinic gets its own branded workspace: staff with role-based permissions, patient records (history, tests, notes, files), appointments, finance (invoices, payments, expenses), optional online booking, and WhatsApp appointment reminders. A platform super-admin (you) manages clinics, plans and subscriptions and can switch clinics on/off.

**Price:** 20 JD/month including tax for a single-branch clinic with up to 3 practitioners (§10), so every design choice has to keep cost per clinic low.

---

## 2. Things to challenge before building

These are the parts of the brief I'd push back on or tighten:

1. **WhatsApp messages cost money, so who pays?** → ✅ **Each clinic sends from its own number and pays Meta directly** (§4.4). Message costs never touch our books, so there's no reminder quota to police and the 20 JD stays almost pure margin.
2. **"Admin specifies the reminder format" has a hard limit.** WhatsApp only lets businesses start a conversation with **Meta-approved templates**. Clinics can't type any message they like. → 🟡 We keep a library of templates (Arabic + English) with variables (`{patient}`, `{clinic}`, `{doctor}`, `{date}`, `{time}`, `{branch_map_link}`) and register them in each clinic's own WhatsApp account when it connects. The admin picks a template, the timing and the language, and sees a live preview. Because each clinic has its own account, it can later submit custom wording for Meta approval.
3. **"Disable clinics that don't pay" shouldn't mean locking away patient records.** That's medical data and it belongs to the clinic. A hard lockout is an ethical problem and probably a legal one too. → 🟡 Use staged states: grace period → read-only → suspended, with data export always available (see §8).
4. **"Different behaviour per clinic type" must not mean separate codebases.** → ✅ One core plus **specialty packs**. ✅ We support most clinic types except psychiatry, in **two tiers** (§5): a few *deep* packs with native widgets, and many *config-only* packs built from shared generic widgets. That's how we cover many types without being mediocre at all of them.
5. **"Own theme per clinic" can easily produce ugly output.** → 🟡 Clinics choose a **logo + one brand colour** only. We generate an accessible palette from it. Layout, typography and spacing stay ours. That's how every clinic gets a branded app that still looks well designed.
6. **Arabic / RTL is not optional** in Jordan. → 🟡 Build RTL-first and bilingual (AR/EN) from day one. Retrofitting RTL later is painful.

---

## 3. Users & roles

| Actor | What they do |
|---|---|
| **Super-admin** (you) | Manage clinics, plans, billing status, feature flags, platform templates, support access |
| **Clinic owner** | Everything in their clinic: settings, staff, finance, booking, reminders |
| **Doctor / therapist** | Their schedule, their patients' clinical records, treatment plans, orders |
| **Receptionist** | Register and edit patients, book/move/cancel, check-in, upload test files (without viewing results), collect payments, discounts up to a limit the owner sets (default 10%), today's cash box. **No clinical notes, tooth chart, test results, finance reports or settings.** Sees allergy alerts for safety. Full matrix: §7 "Settings › roles and permissions" |
| **Accountant** | Finance and reports, no clinical data |
| **Assistant / nurse** | Limited clinical (vitals, prep), schedule view |
| **Patient** (no account in MVP) | Books online, receives WhatsApp reminders, confirms or cancels via buttons |

### Permissions model 🟡
- **Permission keys** (fixed list we define), e.g. `patients.view`, `patients.edit`, `clinical.view`, `clinical.edit`, `appointments.manage`, `finance.view`, `finance.manage`, `finance.discount`, `reports.view`, `staff.manage`, `settings.manage`, `booking.manage`.
- **Scope** per role: *own patients* / *branch* / *whole clinic*.
- **Default roles** are seeded by the wizard. Owners can clone and edit them as custom roles on the Pro plan.
- **Practitioner flag** on each user (writes clinical records). That's what plan limits count; non-clinical users are unlimited.
- **Audit log** of who viewed or changed which patient record. This matters for medical data and for disputes between staff.

---

## 4. Core modules (MVP)

### 4.1 Patients
- Registration: name (AR/EN), phone (primary identifier, used for duplicate detection), DOB, gender, address, emergency contact, insurance (text for now), referral source.
- Consent checkboxes captured at registration (data processing + WhatsApp messaging opt-in). ⚠️ See §11.
- Patient timeline: visits, notes, treatments, tests, files, invoices, messages. One scrollable history.
- **Tests / orders**: `ordered → sample taken / scheduled → result received → reviewed`, with attachments (PDF/images) and due dates. Overdue orders show on the dashboard.
- Clinical notes: structured (from specialty templates) + free text. Doctors can lock signed notes, with amendments tracked.
- Files: X-rays, scans, photos → object storage (§9). Size limits per plan.

### 4.2 Appointments
- Calendar per doctor / room / branch. Day / week / list views.
- Statuses: `booked → confirmed → arrived → in session → completed` / `cancelled` / `no-show`.
- Service catalogue with default duration + price (seeded from the specialty pack).
- Blocked times, holidays, doctor working hours.
- Walk-ins.

### 4.3 Online booking (toggle) 🟡
- Public page: `clinicname.<ourdomain>` (wildcard subdomain), branded with the clinic's logo and colour.
- Owner settings: on/off, which services/doctors are bookable, minimum notice (e.g. 2h), how far ahead (e.g. 30 days), **auto-confirm vs needs approval**.
- Slot engine = working hours − existing appointments − blocks − buffers.
- Patient enters name + phone. If the phone matches an existing patient, link the booking; otherwise create a "pending" patient for reception to verify.
- Anti-spam: Cloudflare Turnstile + a limit per phone number. (OTP via WhatsApp costs money per booking, so keep it off by default.)

### 4.4 WhatsApp reminders

> **MVP = manual mode only** (decided 2026-11-29). The automated flow below is Phase 2; the plan for finishing the MVP is `docs/MVP-COMPLETION-PLAN.md`.

**✅ Sender: the clinic's own WhatsApp number, no shared platform number.**

How it works:
- We become a **Meta Tech Provider**. The clinic clicks "Connect WhatsApp" in our app, which opens Meta's **Embedded Signup** window, and logs in with its own Meta business account.
- With **coexistence**, the clinic keeps using the WhatsApp Business app on its phone with the same number, while our system sends reminders through the API.
- **The clinic pays Meta directly** for the messages, using a payment method in its Meta business account. That cost isn't ours.
- Patients see the clinic number they already know and trust, and their replies land on the clinic's phone as usual. **We don't build an inbox.**
- Each clinic has its own messaging limit (new accounts start around 250 patients per 24h, which is plenty for a single branch). One clinic's quality problems can't affect another.

Features:
- Owner chooses: **timing** (one or more offsets: 24h, 3h, morning-of…), **template** (from our library), **language** (per patient, AR default), quiet hours.
- Template has **Confirm / Cancel / Reschedule** quick-reply buttons. Taps reach us by webhook and update the appointment status automatically. This alone cuts no-shows, which is the main selling point.
- Delivery log per message (sent / delivered / read / failed).
- Optional messages for later: booking confirmation, follow-up ("how are you feeling?"), test result ready, payment receipt.

**Manual mode (free, works from day one, always available):**
- A "Reminders to send" list on the reception dashboard. Each row has a button that opens WhatsApp (`wa.me` link) with the message pre-filled, sent from the clinic's own phone/WhatsApp Web. No Meta approval, no cost.
- Covers pilots before our Tech Provider approval, and clinics that never connect. Automated mode is the upgrade.

What a clinic needs to connect (shown as a checklist in the wizard):
1. The number on the **WhatsApp Business app** (v2.24.17+), not personal WhatsApp
2. A Meta business account (created during signup if missing)
3. A payment method added in Meta

⚠️ Verify: coexistence is available for Jordanian (+962) numbers; whether Jordanian clinics' cards are accepted by Meta billing; how long Tech Provider approval takes.

### 4.5 Finance
- **Invoices** linked to visits / treatments; partial payments; patient balance and debt list.
- Payment methods: cash, card (recorded, not processed), CliQ, bank transfer, insurance (recorded).
- **Packages / prepaid sessions** (essential for physio: "10 sessions for 150 JD"). Track remaining sessions.
- **Discounts** behind a permission (a common source of leakage).
- **Expenses** with categories (rent, salaries, materials, lab fees…).
- **Doctor commission / revenue share** per doctor (very common in dental). 🟡 Phase 2?
- Reports: daily cash close, income vs expenses per month, revenue by doctor / service, outstanding debts.
- ⚠️ JoFotara (national e-invoicing): see §11.

### 4.6 Dashboard (per role)
- Reception: today's appointments, arrivals, unpaid invoices, pending online bookings.
- Doctor: my day, overdue test results, unsigned notes.
- Owner: today + month revenue, no-show rate, new patients, reminder usage.

---

## 5. Specialty packs (how clinic types behave differently)

✅ **Scope:** most outpatient clinic types, **except psychiatry**. Out of scope too: hospitals, labs, pharmacies and radiology centres (they aren't clinics and have different workflows).

A pack is **config + widgets**, selected in the wizard. Clinics can change it later. Choosing "Other" gives the General pack.

### 5.1 Generic widgets (built once, shared by every pack)

Most specialties are combinations of these, so this is where the build effort goes:

| Widget | Covers |
|---|---|
| **Form engine**: note/assessment templates as JSON schema (fields, units, validation) | Every specialty's notes and assessments |
| **Tracked measurements**: any numeric value charted over time | Pain/ROM (physio), weight/BMI (nutrition), BP/sugar (internal), growth (pediatrics), IOP/visual acuity (eye), fetal measurements (OB/GYN) |
| **Body / region chart**: click a region, attach findings | Dermatology, orthopedics, physio, aesthetics (face map), pain mapping |
| **Photo series**: before/after comparison | Dermatology, aesthetics, wound care, physio posture |
| **Session packages**: prepaid N sessions, remaining count | Physio, aesthetics/laser, nutrition, speech therapy, hijama |
| **Vitals + diagnoses + prescriptions** | GP, pediatrics, internal, ENT, OB/GYN, cardiology… |
| **Tests / orders** | Every type |
| **Treatment plan**: phased items with cost estimate | Dental, aesthetics, orthopedics, fertility |

### 5.2 Tier 1: deep packs (native work, flagship quality)

| Pack | What's specific |
|---|---|
| **Dental** | **Odontogram** (tooth chart with per-tooth conditions and treatments), treatment plan per tooth, X-ray gallery per tooth, dental lab work tracking. Biggest market (~3,700 clinics, saturated, price-sensitive) and dentists won't switch without a real tooth chart |
| **Physio** | Session packages, assessments + progress charts, home exercise sheets sent by print/WhatsApp. Underserved and cheap to build |

### 5.3 Tier 2: config-only packs (seed data + generic widgets, no custom code)

Each one is a services catalogue with durations and prices, note templates, tracked measurements, and the widgets enabled for it. Roughly a day each once the generic widgets exist.

Dermatology · Aesthetics/laser · General practice/family · Pediatrics · Internal medicine · OB/GYN · ENT · Ophthalmology · Orthopedics · Cardiology · Urology · Nutrition/dietitian · Speech & occupational therapy · Other (General)

A Tier 2 pack gets promoted to Tier 1 when paying clinics of that type ask for specific native features.

❓ Psychology/counselling clinics have the same confidentiality concerns as psychiatry. Exclude them too? (Assumed **excluded** for now.)

---

## 6. Setup wizard (first login of a new clinic) 🟡

Target: **a working clinic in under 10 minutes**, every step skippable.

1. **Clinic type** → picks the specialty pack.
2. **Identity**: name (AR/EN), logo upload, brand colour (picker + suggestions taken from the logo), with a **live preview** of the dashboard and booking page.
3. **Branch**: address, map pin, phone, working hours.
4. **Services & prices**: pre-filled from the pack; edit inline.
5. **Team**: invite staff by phone/email and assign a default role.
6. **Online booking**: on/off + basic rules.
7. **Reminders**: pick template + timing, with a preview of the message as it'll look in WhatsApp. Manual mode in the MVP; **"Connect WhatsApp"** (Embedded Signup) arrives with automated reminders in Phase 2.
8. Done → checklist on the dashboard for anything skipped.

---

## 7. Design direction ✅ "The day, not a dashboard"

Decided 2026-11-28 after several rounds of concepts. The reference point for "what we're not" is the typical clinic admin template: a welcome banner with 👋, a live clock and date card, a grid of pastel shortcut tiles that repeat the sidebar, a dark navy sidebar, and English mixed into Arabic.

### The reception home screen (approved concept)

Top to bottom:
1. **Top bar**: clinic logo + name · patient search (name or phone, opens with `/`) · today's date as quiet text. No clock.
2. **Day summary as visuals** (✅ changed 2026-11-28, replaces the summary sentence): a **segmented bar of today's appointments** by state (done · with doctor · waiting · coming · no-show) with a legend, plus three small tiles: **longest wait** (minutes + amber meter against the 15-minute limit), **first free slot** (time + that doctor's booked-hours bar), **collected today** (amount + cash/card/CliQ split bar).
3. **Patient flow in four columns**: قادمون (coming) → ينتظرون (waiting) → عند الطبيب (with the doctor) → للدفع (to pay).
   - Cards: name + one line of context. Waiting cards show minutes (amber only after 15 min). With-doctor cards show room + a hairline progress bar. To-pay cards show the amount; the column header shows the total owed.
   - **Each card's action moves the patient forward**: وصل (arrived) → استدعاء (call in) → إنهاء الجلسة (end session) → تحصيل (collect payment). Buttons appear on hover or focus. The longest-waiting patient's «استدعاء» always shows, in the clinic colour. On touch screens all buttons show.
4. **Doctor timeline strip**: one row per doctor on a shared hour scale. Grey = done, clinic colour = current patient, outlined = upcoming, striped = free (first free slot labelled), black "now" line. Answers "do you have anything today?" on the phone at a glance.

### Principles (apply to every screen)
- **Show the clinic's actual work, never decoration.** No greetings, clocks, emoji, illustrations or shortcut-tile grids. If a block doesn't change what staff do next, cut it.
- **Calm by default, actions on demand.** One visible primary action per area; the rest appear on hover/focus or in the patient side panel. Each screen does one job (Today = flow, Calendar = full timeline, Patient = record).
- **Colour carries meaning, never decoration:**
  - **Clinic colour** (from the clinic's theme): logo, the single primary action, the current patient. Never as large backgrounds.
  - **Amber**: something is overdue (long wait, unconfirmed booking getting close).
  - **Red**: problems only (no-show, failed payment, failed reminder).
  - **WhatsApp green**: only on WhatsApp actions.
  - Everything else is ink on white with hairline borders. These meanings are fixed across all clinics, so staff who move between clinics don't relearn them.
- **Type does the work:** **IBM Plex Sans Arabic** (UI text) + **Alexandria** (numbers, tabular figures) + IBM Plex Sans for Latin. Arabic-Indic digits in the Arabic UI, Western digits in English. Arabic only on Arabic screens: no mixed-language headings.
- **Dates are always numbers, never month names** (✅ 2026-11-28): `٢٨/١١/٢٠٢٦` (day/month/year); the year can be dropped inside the current year in dense lists (`١٢/١٠`); months as `١١/٢٠٢٦`. Weekday names are allowed next to a date where they help scheduling («السبت ٢٨/١١/٢٠٢٦»). Durations stay as words («منذ ٤٠ يومًا»).
- **Dashboard tops are visual, not sentences** (✅ 2026-11-28): every dashboard (Today, Finance, Super-admin) opens with a row of figures. Use a segmented bar for "one whole split into states", stat tiles (value + 12-month sparkline + delta vs the previous month) for money, and meters for a value against a limit. Exceptions get amber; numbers stay in ink; every chart has a text label (`aria-label`) and a legend.
- **The signed-in user and role are always shown** (top bar, e.g. «رهف · استقبال»), and the menu only shows what that role can use.
- **Density with air:** hairline separators instead of boxes inside boxes; rows ~44–48px; 12–13px meta text, 13–16px names and sentences.
- **Keyboard-first for reception:** `/` search, `N` new appointment, arrow keys + Enter to move through cards, shortcut hints in tooltips.
- **Motion:** short (150–350 ms) and only to explain a change (a card moving to the next column). Respect `prefers-reduced-motion`.
- **Theming = logo + one colour.** Derive scales in OKLCH, enforce WCAG contrast, and fall back to a safe ink colour if the clinic picks something unreadable.
- Every screen is designed for its **empty, loading, error and success** states (e.g. an empty Today: «لا مواعيد اليوم» + "add appointment" + the first free slots).
- Responsive: reception on desktop/tablet (columns stay; on a narrow tablet they become swipeable). Doctors on phones get "my day" as one list.
- Printables (invoice, receipt, prescription, exercise sheet) follow the same type and colour rules, with the clinic logo.

### Patient side panel ✅ (approved 2026-11-28)

Opens from any patient card or search result. It slides in from the **end side** (left in Arabic, right in English) over a dimmed Today screen, so the flow stays in view. It must answer four questions in about two seconds: is it safe to treat, why are they here today, do they owe money, and what's their history.

Top to bottom:
1. **Header**: file number · «فتح الملف الكامل» (open full record) · close. Name (large), sex, age, phone with **call** and **WhatsApp** buttons.
2. **Medical alert strip**: allergies in red (the only red on the panel), chronic conditions and medication beside it. Shown only when the patient has alerts. It appears in the same place on every screen that shows this patient (calendar, record, prescription).
3. **Today's visit**: service · doctor · live state (waiting minutes in amber after 15) with the **same forward action as the Today card** (استدعاء → إنهاء الجلسة → تحصيل) plus a secondary «تأجيل» (postpone). The panel and the card stay in sync.
4. **Balance**: amount owed and which visit it's from, with «تحصيل» (collect). Hidden when the balance is zero.
5. **Specialty summary** (from the clinic's specialty pack, §5): dental = mini tooth chart (international numbering, treated in black, planned outlined in amber) + next planned treatment; physio = "session 3 of 8" + pain-score trend; other packs = their key tracked measurement. One compact block; never more than this on the panel.
6. **Tabs**: السجل (history: visits, notes, ordered tests; tests without a result are flagged amber with «رفع النتيجة», upload result) · المواعيد (appointments: upcoming and past; no-shows in red; reminder status) · الملفات (files: X-rays and photos as thumbnails, PDFs, signed consents).

Rules: the panel is a **quick view**, not the record. Editing, full notes, the full tooth chart and all invoices live in the full record. Opening the panel is written to the **audit log** (§3), and clinical content is hidden from roles without `clinical.view` (e.g. reception sees the alert strip, today's visit, balance and appointments, but not notes or the tooth chart).

### All core screens ✅ (designed 2026-11-28)

**Design canvas (source of truth for the look):** https://claude.ai/artifact/A8d6AuJsztqoav67jiypyq. It has 10 screens, all in Arabic RTL. Each clinic screen has a **brand-colour setting** to preview any clinic's theme. Private to you until shared from its Share menu.

| Screen | Key decisions |
|---|---|
| **Calendar (day)** | One column per doctor on an hour grid (week view as a toggle). Same visual language as the Today timeline: grey = done, clinic colour = now, outlined = upcoming, dashed amber = unconfirmed, struck-through red = no-show, hatched = break / off-duty, dashed clinic colour = "+ book" on free slots. Allergy shown on the block. Drag to move time or doctor → the patient gets an automatic WhatsApp update. Black "now" line with a time tag. |
| **New appointment** (dialog, `N`) | One screen, no wizard: patient search by phone/name (allergy shown in results; "+ new patient with this number" inline) → service chips from the specialty pack (duration + price) → **nearest free slots across all doctors** as three choices (+ "pick from calendar") → WhatsApp reminder on by default + optional note. A summary line in the footer, then «حجز» (Enter). |
| **Collect payment** (dialog) | Invoice lines (visit + optional previous balance) → «+ خصم» only with the discount permission → big total → method: نقدًا / بطاقة / كليك / تأمين → amount received with change calculated → "pay part, record the rest as debt" → WhatsApp receipt on by default, print optional. Invoice number shown (JoFotara hook later). |
| **Finance (month)** | Four tiles: income, expenses, net (each with a 12-month sparkline and change vs last month) + patient debts (amber, split bar of under vs over 30 days) → weekly income/expense bars → income by doctor with their share % → **today's cash box** (cash/card/CliQ totals, counted cash, difference in amber, «إغلاق الصندوق», close the cash box) → patient debts (oldest in amber) → recent expenses. Export to Excel. |
| **Full patient record** | Header (identity, «تحصيل», «موعد جديد») + medical alert strip → tabs: overview · specialty (here الأسنان) · notes · tests (count of pending) · files · finance · appointments. Dental tab: **interactive tooth chart** (click a tooth → side card with its history and "+ add procedure") + legend + **treatment plan** in phases with status, estimate, paid and remaining; print or send by WhatsApp. Pending test card in amber. |
| **Setup wizard** | 8 steps in a side rail (type ✓ → identity → branch and hours → services and prices → team → online booking → WhatsApp → ready). Identity step: AR/EN name, logo upload, **colours suggested from the logo** + "other colour", automatic contrast check, **live preview** of the staff app and the booking page. "Skip for now" on every step. |
| **Public booking** (phone, `clinic.app.tebbdesk.com`) | One page: service → day strip → time grid (taken slots struck through, "any doctor" by default, the chosen doctor shown under it) → name + phone → «تأكيد الحجز · <day time>». Confirmation page: summary card, map link, "reminder the day before, confirm or cancel from the message", add to calendar, change/cancel. No patient account. |
| **Super-admin** | Ink-only (Tebbak brand, no clinic colour). Segmented bar of clinics by status + tiles: monthly revenue after tax (sparkline, change), profit margin (meter, hosting cost), overdue amount (amber) → status filters with counts → clinics table: plan, status pill (active / trial with days left / overdue N days / read-only / suspended), practitioners used/limit, storage used/limit, WhatsApp (connected / manual / error), renewal, last activity, and the action that fits the state (open / record payment / export data). Support access needs a reason, is logged, and shows a banner inside the clinic. |

| **Receptionist views** | Today and Calendar are the receptionist's home. Her menu is اليوم · التقويم · المرضى · **الصندوق** (cash box, no finance reports, no settings). Her patient record has tabs for appointments · personal details · payments and invoices · admin files only. She sees the **allergy strip** (safety), the next appointment, history with attendance and payment status, editable contact/insurance/WhatsApp consent, and the balance. A lock line says clinical notes, the tooth chart and test results are for medical staff only. |
| **Settings › roles and permissions** | A matrix of permissions (rows grouped: appointments, patients, money, admin) × roles (owner, doctor, **receptionist** highlighted, accountant, assistant). Cells are ✓, —, or a limit chip («مواعيده», his appointments; «مرضاه», his patients; «رفع فقط», upload only; «حتى ١٠٪», up to 10%; «دخله فقط», his income only). Team list below shows each member's role and practitioner seat («ممارس ٢ من ٣», seat 2 of 3). Non-clinical staff are invited free and without limit. |

### Still to design (smaller)
Settings (clinic, branch hours, services, roles and permissions matrix, WhatsApp templates and timing) · team/invite · physio pack screens (packages, progress charts, exercise sheet) · doctor's phone view "my day" · empty/error states per screen · printables (invoice, receipt, prescription, treatment plan).

---

## 8. Super-admin console

- **Clinics list**: plan, status, branches, users, patients, storage used, WhatsApp status (manual / connected / error) and quality rating, reminders sent this month, last activity, **cost to us this month** (so margins are visible per clinic).
- **Lifecycle states** 🟡:
  `trial (30 days) → active → past_due (7-day grace, banner) → read_only (can view/export, can't create) → suspended (login blocked, export on request) → archived`
- Manually record subscription payments (CliQ / bank transfer) at first; automated billing later.
- Plan limits & feature flags per clinic (branches, users, storage, online booking, custom roles…).
- **Support impersonation** with a required reason, a time limit, an audit entry, and a visible banner inside the clinic. ⚠️ It must be auditable because it involves medical data.
- Platform announcements (banner to all clinics), template management, global audit log.

---

## 9. Architecture & tech stack ✅ (optimised for low cost per clinic)

**Principle: one boring monolith, one database, no per-clinic infrastructure.** Adding a clinic should cost us roughly nothing until it uses storage.

**Builder:** you + Claude, with you knowing JS/TS. ✅ **TypeScript stack.**

| Concern | Choice | Why |
|---|---|---|
| Language / runtime | **TypeScript** everywhere, Node 24 LTS, **pnpm** | One language front to back |
| App | **Next.js 16** (App Router, server components + server actions), `output: "standalone"`, one Docker image | One codebase for the staff app, public booking pages (`*.app.tebbdesk.com`) and super-admin (`admin.app.tebbdesk.com`); subdomain → clinic resolved in middleware |
| DB | **Postgres**, single shared schema, `clinic_id` + `branch_id` on every tenant row, **Row-Level Security** as a safety net | Cheapest multi-tenancy; RLS stops a missing `WHERE` from leaking one clinic's patients to another |
| ORM / migrations | **Drizzle** + drizzle-kit migrations | Thin, typed, plain SQL underneath, good with RLS |
| Auth | **Better Auth** (self-hosted in our DB, not Neon's managed version, which only partly supports the organization plugin): organization plugin for clinic membership, **two-factor (TOTP)** for owners and admins | Open source, data stays in our Postgres, built for multi-tenant |
| Staff login | Email or phone + password, optional 2FA. **No SMS/WhatsApp login codes** (each would cost money). Patients have no accounts in the MVP | Zero cost per login |
| Validation | **Zod** at every boundary (forms, server actions, webhooks, JSON form templates) | One schema for client and server |
| UI | **Tailwind CSS** (logical properties `ms-`/`me-`/`ps-` for RTL) + **shadcn/ui** (Radix) with our own design tokens; Lucide icons | We own the component code, so it doesn't look like a template; RTL via Radix `DirectionProvider` |
| i18n | **next-intl**: Arabic (default, RTL) + English; per-user language; fonts IBM Plex Sans Arabic + Alexandria (numbers) + IBM Plex Sans (Latin), self-hosted via `next/font` | Built for the App Router |
| Theming | Per-clinic brand colour → OKLCH palette generated server-side and injected as CSS variables; automatic contrast check | Fulfils §7 without per-clinic CSS files |
| Forms | React Hook Form + Zod; **our own renderer** for specialty JSON templates (§5.1) | The form engine is core IP; no heavy form-builder library |
| Calendar | **Build our own** day/week view (one column per doctor, CSS grid, drag to move). Fallback: DayPilot Lite (Apache-2.0) | The most-used screen, so it needs full RTL and design control; FullCalendar's per-doctor view is a paid licence (from $480) |
| Charts | Recharts (progress measures, finance reports) | Light, enough for line and bar charts |
| Odontogram | Hand-built SVG component | No good open-source option; it's the dental flagship feature |
| Printing | **Print CSS** for invoices, receipts, prescriptions and exercise sheets (browser "Save as PDF") | No server-side PDF engine to run |
| Files | **Cloudflare R2** (EU jurisdiction, no egress fees) via the S3 API, signed URLs, browser-side image compression before upload | X-rays/photos are the biggest storage cost driver |
| Jobs | **pg-boss** (Postgres-backed queue) running inside the web app process: reminders, exports, reports | No Redis and no second service to pay for or operate |
| Email | **Resend** (free tier at start) behind an interface, SPF/DKIM/DMARC on `tebbdesk.com` | Staff invites, password resets, receipts; easy to swap for SES |
| WhatsApp | Meta **Cloud API** directly, as a Tech Provider: Embedded Signup + coexistence, per-clinic credentials stored encrypted | No BSP markup; clinics pay Meta themselves (§4.4) |
| Edge | Cloudflare: DNS, wildcard subdomains, TLS, Turnstile | Mostly free tier |
| Hosting | ✅ **Fully managed, EU / Frankfurt**, if the lawyer confirms it's allowed: app on **Render** (one web service built from our Dockerfile), **Neon** Postgres `aws-eu-central-1`, **R2** with EU jurisdiction. Nothing to patch, restart or back up by hand. Fallback: a Jordanian provider (Zain / Orange / Batelco cloud) plus someone to manage it | You don't run servers; a self-managed VPS would save ~$10–15/month but put security updates and backups of medical data on you. Hetzner also raised prices twice in 2026 and restricted new servers. ~60 ms from Amman is fine |
| TLS / routing | Render custom domains for `app.tebbdesk.com`, `*.app.tebbdesk.com` and `admin.`; Render issues and renews the certificates (wildcard included). Cloudflare for DNS (root domain DNS-only) | Wildcard HTTPS for every clinic subdomain with no certificate work |
| Deploys | GitHub Actions (lint → typecheck → tests → build); Render auto-deploys `main` after CI passes and runs migrations before switching traffic | Push to deploy; a failed deploy keeps the old version running |
| Errors | Sentry (free tier at start) | |
| Testing | **Vitest** (unit tests and RLS/permission tests against a real Postgres), **Playwright** (booking, check-in, payment and reminder flows, in Arabic RTL and English) | Tenant isolation and permissions are the highest-risk code, so they get automated tests |
| Mobile | Responsive web + installable PWA. **No native apps in the MVP** | Doctors check schedules on phones; one codebase |

**Deliberately not using:** a self-managed server, a separate worker service, Vercel (cost per seat, not portable), Redis, microservices, GraphQL, a separate API server, Kubernetes, paid UI kits, and per-clinic databases. Each one can be added if a real need shows up.

Must-haves regardless of host: automated **daily backups + point-in-time restore**, encryption at rest, per-clinic data export (CSV + files ZIP).

### Portability rules ✅ (so moving to Jordan later is a migration, not a rewrite)
- Plain Postgres only: no Neon-specific features in the app. A `pg_dump` / restore must be all it takes to move the database.
- Files go through the **S3 API** only (R2 today; MinIO or a local provider's S3-compatible storage tomorrow).
- The app ships as one Docker image, configured entirely through environment variables. No host-specific services (no Vercel/Workers-only APIs).
- Jobs run in Postgres (pg-boss), so there's no extra hosted queue to move.
- Rehearse a full restore onto a fresh host before the first paying clinic. That tests the backups and the Jordan fallback at the same time.

### Rough data model
`clinics` · `branches` · `users` · `memberships(user, clinic, role)` · `roles` · `permissions` · `patients` · `appointments` · `services` · `visits` · `clinical_notes` · `form_templates` · `form_responses` · `orders(tests)` · `attachments` · `treatment_plans` · `packages` · `invoices` · `invoice_items` · `payments` · `expenses` · `reminder_rules` · `messages(log)` · `subscriptions` · `plan_limits` · `audit_log`

`branch_id` exists from day one even though Basic has one branch, so upgrading to multi-branch needs no migration.

---

## 10. Pricing & margin model ✅

**Pricing basis:** per clinic, with a cap on **practitioners** (doctors / therapists / anyone who writes clinical records). **Non-clinical staff (reception, accountant, assistants) are unlimited and free**, so clinics never share logins to save money. Shared logins would break the audit log on medical records.

**All prices include 16% sales tax.** ⚠️ Confirm with an accountant that software subscriptions fall under the standard rate and how to invoice it (likely through JoFotara).

| | **Basic** | **Pro** | **Custom** |
|---|---|---|---|
| Price (incl. tax) | **20 JD / mo** · 200 JD / yr | **39 JD / mo** · 390 JD / yr | quote |
| We keep (after 16% tax) | ~17.24 JD | ~33.62 JD | — |
| Branches | 1 | up to 3 (+12 JD per extra) | 4+, medical centres |
| Practitioners included | 3 | 8 | custom |
| Extra practitioner | +5 JD / mo | +5 JD / mo | — |
| Non-clinical staff | unlimited | unlimited | unlimited |
| File storage | 25 GB | 100 GB | custom |
| All clinical features, specialty packs, online booking, WhatsApp reminders, finance, reports | ✅ | ✅ | ✅ |
| Custom roles, doctor commissions, cross-branch reports | — | ✅ | ✅ |
| WhatsApp message texts, edited by the clinic while it sends by hand (every plan) | ✅ | ✅ | ✅ |

Rules:
- **Basic is never stripped down clinically.** Plans differ by size (branches, practitioners, storage) and by multi-branch/admin features. A solo dentist gets the full product.
- **Annual = 10× monthly** (2 months free).
- ~~30-day free trial~~ **No trial (2026-12-04):** clinics are registered as working clients from day one, no card (billing is manual). Pilot clinics get the same standard trial. ✅ **No founding or launch discounts.**
- Add-ons: extra storage packs, **paid data import** (one-time fee, for moving from Excel or other software).
- Competitive check (Nov 2026 listings, unverified): Modirify ~50/mo flat, Dentiflow from ~$35/mo, ClinicOne from $25, Mindcat (Gulf) ~AED 89 per practitioner. 20 JD (~$28) incl. tax for a full clinic sits at the low end.

**Cost per Basic clinic (rough estimate):**
- Infrastructure, shared (prices checked 2026-11-29):

  | Item | Monthly |
  |---|---|
  | Render web service (Starter $7 for pilots → Standard $25, 2 GB) | $7–25 |
  | Neon Postgres ($0.106/compute-hour, max 1 CU, sleeps when idle; storage $0.35/GB) | ~$10–20 |
  | R2 files (10 GB free, then $0.015/GB; 150 GB ≈ $2) | ~$2 |
  | tebbdesk.com renewal (check the price) | ~$2–3 |
  | Email (Resend), errors (Sentry), Cloudflare, CI | $0 on free tiers |
  | **Total at ~50 clinics** | **~$20–50 → ~0.3–0.7 JD per clinic** |

  Storage is cheap: 25 GB on R2 ≈ $0.40/month, even when a clinic is full.
- WhatsApp: **0 JD to us**. Tell clinics upfront what Meta charges them, roughly cents per reminder. ⚠️ Get the exact Jordan rate from Meta's rate card for the sales page.
- **Estimated gross margin on Basic: ~96% of the 17.24 JD we keep** at 50 clinics, rising with scale.
- One-off costs (lawyer, accountant, company registration, domain) will exceed a year of hosting.
- Example revenue: 100 Basic clinics ≈ 1,724 JD/month after tax; 100 mixed (70 Basic + 30 Pro) ≈ 2,215 JD/month after tax, before extras.

Levers that protect margin:
- Annual billing upfront (cash flow, less churn).
- Collect subscription payments by CliQ / bank transfer at first, so we don't pay card processing fees.
- Storage limits plus image compression on upload (X-rays/photos).
- Optional one-time onboarding/setup fee (e.g. data import from Excel).

---

## 11. Legal / compliance ⚠️ (verify with a Jordanian lawyer / accountant)

- **Personal Data Protection Law No. 24 of 2023** (in force since March 2024, full compliance from March 2025; implementing regulations issued in 2025). Health data is *sensitive data*: it needs explicit consent and possibly a Data Protection Officer.
- **Data residency, which decides the hosting** (✅ hosting choice made in §9, pending the lawyer's answer):
  - The law reportedly restricts transfers abroad (Art. 15) unless the destination gives adequate protection or the patient explicitly consents after being told. Secondary sources disagree on how strict this is.
  - A **2025 Cloud Computing Policy** from the National Cybersecurity Center reportedly requires cloud providers operating in Jordan to store *sensitive* data inside the country. Only one news source found; its scope for private SaaS is unknown.
  - **Deadline: before the first real patient record is entered** (the pilot). Until then we only use fake data, so nothing is blocked.
  - **Questions for the lawyer:**
    1. Does the 2025 NCSC cloud policy apply to a private company hosting clinics' patient records?
    2. Under Art. 15, can we host in the EU (Frankfurt)? Is the EU treated as adequate, or is patient consent required, and what form must it take?
    3. Are we (the platform) required to appoint a DPO, or only the clinics?
    4. Any Ministry of Health rules on electronic medical records: hosting, retention period, access logging?
    5. What must our clinic contract and Data Processing Agreement contain?
- Interim safeguard: patient registration captures explicit consent to data processing, including storage outside Jordan, so we're covered if the consent route is what the law requires.
- We are the **processor**, each clinic is the **controller** → we need a Data Processing Agreement in our terms.
- **JoFotara e-invoicing**: mandatory for most sellers since April 2025. It's unclear whether medical services are covered (health services are sales-tax exempt, but that doesn't automatically exempt them from e-invoicing). If clinics need it, **JoFotara integration becomes a strong selling point** over Excel and paper. ❓
- Medical record retention periods (how long a clinic must keep records) → affects the archive/delete policy. ❓
- WhatsApp: patient opt-in must be recorded; templates must follow Meta policy (utility, not marketing).
- **No registered company yet.** Meta business verification and the Tech Provider program both need company documents, so registering a company in Jordan is the first blocker for automated WhatsApp. It's also needed for contracts with clinics and probably for JoFotara invoicing. ❓ Company type and timeline.

---

## 11b. Name & domain

### ✅ Name: **Tebbak (طبّك)**, "your medicine / your care"

Your pick. Checked 2026-11-28:
- **tebbak.com is taken**: registered since 2021, no visible website (probably parked). Possibly buyable from the owner later; not needed to launch.
- **Free:** tebbak.app, tebbak.health, tebbak.co, tebbak.net, tebbak.io, gettebbak.com. The spelling variant tibbak.app / .co / .health / .net is free too and worth grabbing so people who type it that way still find us.
- **No product called Tebbak found.** The space is crowded with similar health names: **Tebcan طبكان** (MENA health platform), **Tabibak طبيبك**, **Tabeebak Qatar**, TabeebNet. The logo, colours and tagline must look clearly different from them.
- ✅ **Primary domain: `tebbdesk.com`** (owner already holds this domain; changed from tebbak.online on 2026-12-02). Clinic pages: `smile.app.tebbdesk.com`, super-admin at `admin.app.tebbdesk.com`. Add `tebbak.jo` after the company is registered.
  - ⚠️ `.online` domains are often discounted in the first year and cost more to renew. Check the renewal price before buying.
  - ⚠️ Spam filters trust `.online` less than older endings. Send email (staff invites, invoices) with SPF, DKIM and DMARC set up from day one. If deliverability still suffers, send from `tebbak.jo` later.
- ⚠️ Run the trademark search before printing anything. "طبك" may count as a descriptive word, which makes the trademark harder to protect.

### How we got here

**What the name must do:**
- Easy to say and spell in **Arabic and English**
- Fit **every clinic type**, not just dental
- Not clash with existing health/clinic software in the region
- Short enough for clinic booking addresses: `clinicname.<domain>`

**Domain strategy (✅ agreed direction):**
- Real Arabic words have no `.com` left, so don't chase one. Launch on a short **`.health` or `.app`** domain.
- Add **`<name>.jo`** once the company is registered: local trust, and .jo needs a registered entity anyway.
- Before buying: trademark search at the Ministry of Industry, Trade and Supply (Industrial Property Protection Directorate).

**Checked 2026-11-28 (domain status can change any time):**

| Name | Meaning | Free domains | Verdict |
|---|---|---|---|
| Eyadati عيادتي | my clinic | .co, .health, .clinic | ❌ "Eyadti عيادتي" medical booking app exists |
| Daftar دفتر | appointment book | .health, .clinic | ❌ too close to **Daftra** (Arabic business software with a clinic module) |
| Kashf كشف | doctor visit (colloquial) | .health, .clinic | not picked |
| Sijilli سجلّي | my record | .app | not picked |
| Nabdah نبضة | a pulse | .co | not picked |
| Miaad ميعاد | appointment | .health, miaadi.app | not picked |
| Ziyara زيارة | visit | .health, ziyarati.app | not picked |
| Tiryaq ترياق | remedy | .health, tiryaqi.com | not picked |
| Eyadah عيادة | clinic | .app, .co, .health | not picked (generic; close to "Eyadat" directory) |
| Tadbeer تدبير | management | .health | ❌ UAE government "Tadbeer" brand |
| Rawaq, Wasl | — | .health | ❌ well-known brands (Rawaq learning platform, wasl properties) |
| Shifena, Eyadora, Tibbena, Eyadoo | invented (round 3) | .com free | not picked; good backups if Tebbak fails the trademark search |

## 12. Roadmap 🟡

**Phase 0: validate (before heavy coding)**
- **Find 2–3 pilot clinics** (none yet): ideally one dental, one physio, one Tier 2 type (e.g. dermatology or GP) to stress-test the generic widgets. They get the standard 30-day trial (no discounts); ask for weekly feedback in return.
- Talk to 5–10 clinic owners across types: what do they use today (paper, Excel, a competitor)? What would make them switch? Would they pay 20 JD?
- Check competitors and pricing. Known Arabic dental tools: Modirify, Dentiflow (cloud), Dentronix (desktop). Physio and the others: not researched yet.
- **One lawyer engagement for everything legal:** company registration + the data-residency and compliance questions in §11 + clinic contract/DPA template. The data-residency answer is needed before the first pilot clinic enters real patients.
- **WhatsApp critical path (start early, it's the slowest part):** register the company → Meta business verification → create the Meta app → apply for **Tech Provider** (app review for WhatsApp permissions) → build a test integration on our own number.

**Phase 1: MVP (1 branch)**
- Build order: core → generic widgets → Tier 1 packs → Tier 2 packs as config. The core comes first because every clinic type needs it, so no pilot is required to start.
- Auth, clinics, roles/permissions, audit log
- Setup wizard + theming
- Patients, files, notes, tests/orders
- Generic widgets (§5.1), Dental + Physio deep packs, Tier 2 packs as seed config
- Appointments + calendar
- Finance: invoices, payments, packages, expenses, basic reports
- WhatsApp reminders: **manual mode only** (`wa.me` links, works without Meta approval). Automated mode moved to Phase 2 (decided 2026-11-29)
- Online booking page
- Super-admin: clinics, lifecycle states, manual payments, limits
- AR/EN + RTL

**Phase 2**
- **Automated WhatsApp reminders**: Embedded Signup + coexistence, confirm/cancel buttons by webhook, delivery log, our template library in the clinic's Meta account (needs the registered company and Tech Provider approval)
- Doctor commissions, insurance claims, JoFotara (if required)
- Promote Tier 2 packs to Tier 1 based on demand
- Multi-branch (Pro), custom roles
- Custom per-clinic WhatsApp templates (submitted to Meta for approval from our UI)
- Automated subscription billing

**Phase 3**
- Patient portal (view appointments, invoices, exercise sheets)
- Inventory (dental materials)
- Analytics / benchmarks across clinics (anonymised)

---

## 13. Open questions for you ❓

1. **Market:** Jordan only at launch, or also KSA/Gulf? (Affects language, currency, invoicing laws, hosting.)
2. ~~Launch specialties~~ → decided 2026-11-28 (§5). Remaining: exclude psychology/counselling too?
3. ~~WhatsApp sender~~ → decided 2026-11-28: clinic's own number only (§4.4). Remaining: **register a company** (needed for Meta verification).
4. ~~Hosting~~ → decided 2026-11-28: EU/Frankfurt if legally allowed, Jordan otherwise; built portable (§9). Remaining: the lawyer's answer (§11).
5. ~~Who builds it~~ → you + Claude, with you knowing JS/TS; TypeScript stack (§9).
6. ~~Pilot clinic~~ → none yet; finding 2–3 is now a Phase 0 task.
7. ~~Name~~ → decided 2026-11-28: **Tebbak (طبّك)**. Domain: **tebbak.online**. Remaining: trademark search and buying the domain (§11b).
8. **Patients' own accounts:** needed at launch, or is booking with name + phone enough? (I recommend the latter.)

---

## 14. Decisions log

| Date | Decision | Why |
|---|---|---|
| 2026-11-28 | Draft created | — |
| 2026-11-28 | Support most clinic types except psychiatry, in two tiers: Dental + Physio deep, the rest config-only on shared generic widgets | Wide market reach without custom code per type; dental = biggest market, physio = underserved and cheap |
| 2026-11-28 | No pilot clinic yet → build the core first; finding pilots is a Phase 0 task | The core is needed by every type, so starting doesn't wait on a pilot |
| 2026-11-28 | WhatsApp: clinic's own number only, via Tech Provider + Embedded Signup + coexistence; clinic pays Meta. Free manual `wa.me` mode until connected. No shared platform number | Zero message cost to us, patients see a number they trust, replies go to the clinic's phone (no inbox to build), no shared-number risk. Manual mode covers the approval wait |
| 2026-11-28 | Hosting: EU/Frankfurt (Neon + R2 EU + Docker host) if the lawyer confirms it's allowed, otherwise a Jordanian provider. App built to the portability rules in §9 | Cheapest option with managed backups; Jordan's data rules are unclear (possible 2025 localisation policy), so the move must stay cheap. Deadline: legal answer before the first real patient record |
| 2026-11-28 | Pricing: Basic 20 JD / Pro 39 JD per month **incl. 16% tax**, capped by practitioners (+5 JD each extra), non-clinical staff free and unlimited, annual = 10× monthly, 30-day trial, no launch discounts | Big clinics pay more without hurting solo ones; free reception logins prevent shared accounts; tax-inclusive prices are simpler for clinics (we keep ~17.24 JD) |
| 2026-11-28 | Name: **Tebbak (طبّك)** | Your pick: short, Arabic, "your care". tebbak.com is taken, but .app/.health/.co are free; no exact-name competitor found |
| 2026-11-28 | Primary domain: **tebbak.online**; tebbak.jo once the company exists | Your pick; free to register. Email authentication set up from the start to offset `.online`'s weaker spam reputation |
| 2026-12-02 | Primary domain changed to **tebbdesk.com** (replaces tebbak.online). The root `tebbdesk.com` and `www` belong to the separate landing page (its own branch/project, not served by this app); this app lives under `app.tebbdesk.com`: clinics at `<slug>.app.tebbdesk.com`, staging at `*.staging.tebbdesk.com`, super-admin at `admin.app.tebbdesk.com`. The product name stays Tebbak (طبّك) | Owner's call: the tebbdesk.com account and domain already exist (Neon, Render, Cloudflare) | |
| 2026-12-02 | **No staging environment:** the first deploy is production (Render `tebbdesk-production`, Neon `main`, R2 `tebbdesk-prod`, app at `app.tebbdesk.com`). The user-facing brand is **TebbDesk (طبّ ديسك)**; internal identifiers (DB roles, cookie prefix) keep the old `tebbak` spelling | Owner's call: one environment is cheaper and simpler; the landing page already uses TebbDesk | CI keeps an approval gate before each deploy; migrations stay backward compatible |
| 2026-12-03 | **Custom roles and doctor shares are in every plan**, not Pro only. Pro keeps 3 branches, 8 practitioners, 100 GB, cross-branch reports and custom WhatsApp text | Owner's call: these help every clinic and cost nothing to run | `docs/PLANS-PRO-ADMIN-PLAN.md`; DOMAIN › Plans and the landing page follow |
| 2026-12-03 | **Doctor shares are a report on collected money, in basis points, insert-only** | Paid share follows cash actually collected (invoice line × paid ÷ subtotal, voids out); rates change by adding a row from a month so past months never move | `practitioner_shares`, migration 0054 revokes UPDATE/DELETE; DOMAIN › Entities |
| 2026-12-03 | **Doctors see every patient's record by default**; the national ID is no longer asked | No way existed to assign a patient to a doctor, so the `own` scope locked doctors out of new patients and colleagues' patients. Owners who want the old rule make a custom role with `own`. The owner doesn't want national IDs collected | `matrix.ts`; DOMAIN › Roles; patient form |
| 2026-12-03 | **Patients have a treating doctor (label and filter, not access)** | Owner's choice: reception, doctors and the owner assign it; doctors filter "My patients"; nobody is locked out when covering a colleague | `patients.treating_member_id` (migration 0055); DESIGN screen index |
| 2026-11-28 | Stack: TypeScript · Next.js 16 · Postgres + Drizzle + RLS · Better Auth · Tailwind + shadcn/ui · next-intl · pg-boss · R2 · Docker on Hetzner + Neon (EU) · Cloudflare *(hosting superseded 2026-11-29: Render)* | You know JS/TS and build with Claude; one portable monolith; full design and RTL control; near-zero cost per clinic |
| 2026-11-28 | Design direction: "the day, not a dashboard": summary sentence + four-column patient flow with forward actions + doctor timeline; colour only for meaning; Plex Sans Arabic + Alexandria (§7) | Generic clinic templates (banners, clocks, icon tiles) tell reception nothing; the busier v2 felt overcrowded, and the fully minimal list was too plain. This concept balances them |
| 2026-11-28 | Patient side panel: header → allergy strip → today's visit with forward action → balance → specialty summary → history/appointments/files tabs (§7) | Answers "safe to treat? why here? owes money? history?" at a glance; deeper work stays in the full record; respects clinical permissions and the audit log |
| 2026-11-29 | Two-step login built (authenticator app, free): **required for owners**, optional for everyone else; super-admin always (with its console). 10 single-use emergency codes; "remember this computer" 30 days; lost phone without codes → super-admin reset after identity check | Owners see money, settings and staff; SMS codes would cost money per login; staff who don't touch money keep a simple login |
| 2026-11-29 | Staff login built: Better Auth email + password, no self sign-up, sessions per clinic subdomain (12 h), login through `/api/auth` so the 5-per-minute rate limit applies (stored in Postgres), membership checked through RLS. 2FA, invites, password reset and super-admin sign-in come next | Logins are the gate for every other feature; per-subdomain cookies keep clinics separate; short sessions suit shared reception computers |
| 2026-11-29 | Hosting: fully managed (Render Frankfurt + Neon + R2), no self-managed server; background jobs run inside the web process; Neon capped at 1 CU with scale-to-zero. Cost estimate revised to ~$20–50/month at 50 clinics | You don't manage servers, so security updates and backups must not depend on you. Costs ~$10–15/month more than a VPS but still under 1 JD per clinic. Hetzner raised prices twice in 2026 and restricted new servers |
| 2026-11-28 | Project scaffolded: Next.js 16.4 (Cache Components, `proxy.ts`), next-intl (Arabic default, no auto-detect), Tailwind 4 tokens, Drizzle + postgres.js with RLS policies and app_user grants, permissions matrix, formatting, host parsing, Vitest, CI, Dockerfile. Auth, files, jobs, WhatsApp come next | Foundation first so every feature inherits tenant isolation, permissions and formatting |
| 2026-11-28 | Build guides written: `CLAUDE.md`, `docs/DOMAIN.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN.md`. Money stored as integer fils, times in UTC shown in Asia/Amman, phones as E.164, IDs UUIDv7, soft-delete for medical/financial records | So every coding session follows the same rules without re-deriving them |
| 2026-11-28 | Dates always numeric (٢٨/١١/٢٠٢٦); dashboard tops are visuals (segmented bars, stat tiles with sparklines, meters) instead of summary sentences; receptionist role shown explicitly (own menu, restricted record, roles matrix) | Your feedback on the screens |
| 2026-11-28 | Core screens designed on the design canvas: calendar, new appointment, collect payment, finance, full patient record, setup wizard, public booking, super-admin (§7) | You asked me to design the rest in the approved direction; one canvas is the visual source of truth for building |
| 2026-11-29 | Local file storage is S3Mock instead of MinIO (images no longer pullable); pg-boss pinned to v10 with its schema created by a migration and queue creation run as the owner (`SECURITY DEFINER`); read-only clinics refuse every write in one shared server-action wrapper; security headers added; receptionist uploads test results from the patient panel's "awaiting a result" list (names only, never results); owner menu now includes the cash box | Found while building and reviewing the first feature set (`docs/BUILD-QUEUE.md` log); keeps ops-free hosting, least-privilege DB roles and the DOMAIN rules (read-only, upload-only) true in code |
| 2026-11-29 | **Automated WhatsApp moved out of the MVP** to Phase 2; manual `wa.me` reminders stay in the MVP. MVP completion plan written (`docs/MVP-COMPLETION-PLAN.md`): six milestones (onboarding, specialty packs incl. the physio home-exercise programme, finance basics, online booking, calendar gaps, launch readiness) with defaults and owner inputs | Automation depends on company registration, Meta verification and Tech Provider approval, which code can't speed up; manual mode is enough for pilots. A written plan keeps unattended sessions on the same path |
| 2026-11-30 | **Staff UI design upgrade:** radius cut to 4/6/8 in the tokens, shadows removed except dialogs and popovers, native checkboxes in the clinic colour, brand tint made near-grey, one `PageHeader` with a back link and hairline, one-block summary strips and bordered row lists instead of cards, one filled action per screen (Today), grouped settings index, online booking as numbered steps listing only open times. Today, patient record and calendar blocks have lab switches until you choose | Your direction: less rounded, flatter, stronger hierarchy, less crowded. Overrides the old 14/16px radius and card rules in DESIGN.md |
| 2026-11-30 | **Design variants chosen and the rest of the UI brought in line:** Today shows Coming and Reminders as tabs; the patient record uses a summary strip above full-width tabs; calendar blocks stay solid brand for the visit in session; finance is split into Overview, Expenses and bills, and Reports tabs; the hours editor gets a pinned save bar; the super-admin clinic tiles become one strip and status chips use the square chip radius. The lab switches (`layout`, `tone`) were removed | You picked B for each pair and asked for the screens left untouched to follow |
| 2026-11-30 | **Language switch added, saved per user:** a text link in the sidebars, phone bars, login, public booking and landing page; the choice is stored in `users.locale` (migration 0044) and applied at sign-in. The logout icon was invisible in Arabic (its mirror flip moved it outside the icon box) and is fixed | You found there was no way to change language without editing the address |
| 2026-11-30 | **Month calendar: click or tap a day with appointments opens a small window** with the list and an "Open the day" button (was: straight to the day, nothing to preview on phones). The hover card stays for mouse users and hides while the window is open; hover cards now open on keyboard focus only | You asked whether a click window would be good; on phones it replaces dots-only cells and a hover that does not exist |
| 2026-12-01 | **Security audit fixes:** rate limits read the visitor's address only from `X-Forwarded-For` counted from the right (`CLIENT_IP_HOPS`) and sign-in also has a per-account limit (10 wrong passwords per 15 minutes); HSTS sent by the app; migrations run in the CI deploy job so the owner database password never reaches Render; the app's database role can no longer change plan, status, limits or slug of a clinic; seed refuses non-local databases; `pnpm db:create-admin` creates the first super-admin; changing the one-time password signs other sessions out | Audit `docs/SECURITY-AUDIT-2026-12-01.md` found the IP-header bypass (reproduced) and deploy gaps. Overrides the earlier "HSTS comes from Cloudflare" and "pre-deploy migrations on Render" decisions |
| 2026-12-01 | **Email invitations and password reset (M1.4), guided setup, Sentry, booking name note, series position, WhatsApp token table:** owners invite by email (link, 72 hours) and anyone can use "Forgot your password?" (link, 1 hour) once `RESEND_API_KEY` is set, otherwise the one-time password stays; guided setup at `/settings/setup` walks the five checklist steps; `@sentry/node` (new dependency, free tier, server side, scrubbed to error type and stack) reports errors when `SENTRY_DSN` is set; the approval screen shows the name typed when a booking matched another patient's phone; recurring visits show "3 of 8"; WhatsApp connections get their own table with encrypted tokens (`whatsapp_connections`, `WHATSAPP_TOKEN_KEY`) | Closes the audit findings F7, F9, F11 and the M1.4 and wizard gaps. Resend is called with plain `fetch` (no SDK) to avoid a dependency. Sentry's free tier costs $0 (§10) |
| 2026-12-01 | **Marketing landing page (`landing/`)**: brand name **TebbDesk / طبّ ديسك** on the page, Swiss style (ink on white, the logo navy as the one accent, the app's own fonts), split hero, a pinned "clinic day" scroll scene, prices from §10, and a two-step lead form that opens **WhatsApp** with the clinic's answers typed as a message to our number (first planned through Web3Forms, changed the same day) | The owner chose the style and motion level, and WhatsApp over a form service, on 2026-12-01: it costs nothing and needs no service. Trade-off: a request reaches us only if the visitor presses Send in WhatsApp. The repo docs still say Tebbak until the rename is done |
| 2026-12-01 | **Legal pages for the landing page** (`landing/terms.html`, `privacy.html`, `cookies.html`, drafts in Arabic, no lawyer yet; the separate DPA page and the named hosting and storage providers were removed the same day at the owner's request, so clinics must tell their patients about processors and storage themselves, PDPL Art. 9 and 15) and **the free trial is no longer advertised** on the website or in the terms (the app's `trial` lifecycle state stays until you decide) | The owner has no lawyer and asked for the pages; they were written from the product's real data flows and the official text of Law 24/2023 (articles used: `docs/LEGAL.md`). Their assumptions and open items are listed there. With no trial, a refund window on the first payment is worth deciding (Terms §7) |
| 2026-12-03 | **Patient schedules:** the weekly repeat became a schedule: several weekdays (each with its own time), ending after N weeks, N visits or on a date, with a preview of every visit and its clash before booking; clashing visits start unticked. Capped at 13 weeks or 40 visits | Physio and dental courses are booked as "Sun, Tue and Thu for a month". The preview replaces finding out afterwards which weeks failed. The cap stops a typo from filling a year; a longer course is booked again |
| 2026-12-03 | **Dental record without a chart:** the FDI tooth chart and the fixed conditions are gone. Doctors write the tooth or area as text and pick a condition from the clinic's own list (name and colour, edited by the owner and doctors from the Teeth tab, starting from the old list). Each finding copies the condition's name and colour. Lab orders, plan items and X-rays take the tooth as text too. Old entries keep their FDI number as text; per-surface marking moves to the note | Doctors found the 32-tooth picker vague and the fixed list too narrow. The trade-off, accepted by the owner: no visual chart or per-surface colouring, and the patient panel shows the last teeth instead of a mini chart |
| 2026-12-03 | **Super-admin pause, resume and archive buttons, no delete:** the clinic page gets «إيقاف العيادة», «استئناف العيادة» and «أرشفة العيادة» (reason required, audited) beside the manual status list; archived clinics move behind an «المؤرشفة» filter. Resume goes back to the status the clinic's dates allow, and refuses when it would be suspended anyway | The owner asked for a way to delete, archive or pause clinics and chose no delete: medical and financial records are never hard-deleted, and permanent deletion waits for the retention-period answer (§11) |
| 2026-12-04 | **No trial; every clinic is an active, registered client.** New clinics start `active` with no end date; the paid period starts at the first payment. Migration 0061 moved all trial clinics, and those locked only because a trial ran out, to active (audited). The console tile «تجديدات خلال ١٤ يومًا» (with the count of clinics with no payment yet) replaces the trial tile. **Storage use** now counts what is really in storage (deleted files too, abandoned uploads not), the same way in the upload check, the plan page and the console; new patient files go in a folder per kind and the Files tab groups them | The owner: no client is on a trial. Reverses the 2026-11-28 trial. A clinic with no payment recorded never lapses, so the console shows how many there are. Deleted medical files are kept in storage, so counting them is the honest number |
| 2026-12-04 | **Clinic file folders** (owner only): each clinic names, orders, adds and hides the folders patient files are sorted into, starting from one per kind; hiding keeps the files in the folder; staff who write the record move files between folders. **Period arrows run left to right in both languages** (earlier on the left), one `PeriodNav` for the calendar and finance, finance stops at the current month | The owner wants each clinic to organise its own files and chose owner-only editing and hide-not-delete. Folders are display only (ids in storage keys) so a rename never touches storage or leaks a name. The owner found RTL-mirrored arrows backwards |
| 2026-12-04 | **Record clean-up:** read-only sessions (lapsed clinic, view-only support) see no add or edit controls; the **Progress tab is physiotherapy only**; long record lists (notes, tests, forms) **fold** to one line per entry with type filters; **any record entry can be removed** with a reason by the owner or its author (prescriptions keep their void), hidden everywhere and audited, and the owner can restore it | The owner found edit buttons that failed on read-only clinics, a Progress tab where it means nothing, and forms piling up unreadably. Removal is soft because medical records are never hard-deleted; the reason stays off the audit log because it can name the patient |
| 2026-12-04 | **Demo clinics on production too:** one fake clinic per specialty plus lapsed, paused and archived ones, with every case filled (`scripts/seed-demo.ts`, docs/DEMO-DATA.md). Production gets them only through a manual, approval-gated GitHub workflow using the owner URL already in GitHub secrets; demo staff there have no password (support visit or a console one-time password) | The owner wants to check every case for every kind of clinic on the live site. Publishing a password in the repo for production logins was not acceptable, and keeping the database secret in GitHub matches how migrations run. Trade-off accepted: the console counts the demo clinics until they are archived |
| 2026-12-05 | Collect payment: discounts by amount or %, «forgive the rest», clearer wording, one receipt per collection | Owners asked to waive an exact amount, not a percentage; the dialog's old wording called existing debt "recorded as debt" and its line showed the full price next to a smaller total; a payment over several invoices printed only its last part |
| 2026-12-05 | **Patient account view**: what a patient paid (when, how, for what, who took it) and what is still owed and for which visit, in the patient panel (reception) and as the record's «الحساب» tab (owner, accountant: `payments.collect` or full `finance.view`), audited as `patient.account.view`. **The record can edit the patient** (same form); the form adds **insurance and an emergency contact**, still no national ID | The owner wanted each patient's payments and remaining balance in one place, and to edit patient details without leaving the full record. The national ID stays out (2026-12-03 decision) |
| 2026-12-05 | **Dark mode** for everyone, a menu toggle saved per browser, the system setting when none is chosen; filled black controls use a new `--solid` token | The owner asked for a toggle. Per browser (not per account) keeps it free of a migration; a pre-paint script avoids a flash without reading cookies on the server (Cache Components). `light-dark()` was tried and dropped: Tailwind's CSS compiler rewrites it so a manual switch can't override the system |
| 2026-12-05 | **Clearing a test clinic's data** (`scripts/clear-clinic-data.ts`, GitHub workflow «Clear clinic data», approval-gated): deletes everything recorded in one clinic and keeps its setup and logins; used once for `megbel` | The owner wanted the test clinic `megbel` empty but still able to sign in. A script behind the production approval, not an app button, because medical and financial records are never deleted from the app |
| 2026-12-05 | **Each clinic edits the default roles** (doctor, reception, accountant, assistant) for itself, stored as a `builtin` row of `clinic_roles`; reset goes back to the defaults. **No new custom roles** (existing ones keep working). **New co-owner role**: every permission and two-step login; only the owner grants or removes it, and a co-owner can't touch the owner or another co-owner | The owner wanted clinics to adjust the roles they already know rather than invent new ones, with changes limited to their own clinic, and a second person with owner powers who still can't take the clinic away from the owner |
| 2026-12-05 | **Each clinic chooses whether patients see prices** when booking online (Settings › Online booking, default on); when off the server never sends them | The owner wanted clinics that quote prices in person to keep them off the public page, as a per-clinic switch, not one setting for every clinic |
| 2026-12-06 | **Reception can add services to a visit at checkout** (extra invoice lines on the same appointment, at the service's price; discounts stay in the payment step) and **book the next visit with the patient filled in** (receipt, patient record, Today's «للدفع» row) | The owner found reception could not bill a second procedure done in the same visit, and had to search the patient again to book the next one at the desk |
| 2026-12-06 | **Follow-up photo areas are a short list per specialty** (dental: face, smile, front teeth, sides, jaws; physio: posture views and joints; …), paired areas with a right/left switch. **ENT and ophthalmology get the photos tab** (ear/nose/throat; each eye) | The owner found a dental clinic offered knees and calves when filing a photo; one body list for every specialty was noise |
| 2026-12-06 | **Every staff member can change their own password** on «الأمان» (`/account/security`), the same form the platform admin had; other sessions are signed out | Before, staff could only set a password after a one-time password or through «نسيت كلمة المرور»; the owner wanted each user able to change it |
| 2026-12-07 | **An owner can delete any receipt** (`payments.delete`, owner and co-owner by default, grantable in the roles screen). Two ways, chosen per receipt: the bill goes back to unpaid, or the bill is voided with it (only when the receipt is the only money on it and no package session was used). Rows are hidden with who and why, never erased; a closed cash box stays closed and shows the deleted cash as a difference | The owner wanted to remove mistaken or test receipts completely, without forcing the debt back on the patient. `TODO(legal)`: ask the accountant whether deleting a receipt after the day's close is acceptable under Jordanian sales-tax rules |
| 2026-12-08 | **Reception sells mixed plans** (several services, own price per line, billed now or per visit) as groups of packages; the finance overview gets hover charts (day by day with a running net, 12 months, split by payment method and by expense category) and shows what was billed next to what was collected | The owner wanted custom plans with mixed services and a finance page with more information. Kept lean: no new tables (a plan is packages sharing a `plan_id`), no chart library (small SVG with hover and arrow keys) | 
| 2026-12-12 | **Today's steps can be undone** (one step back, same day, refused once the bill was touched) and a patient who arrived can leave without being seen | A wrong tap on «وصل» or «إنهاء» had no way back, and ending a visit bills it |
| 2026-12-12 | **«للدفع» means today's visit is unpaid**, and any payment takes the patient out of that queue | Patients who had paid for today stayed in the queue because of an older debt |
| 2026-12-12 | **The cash box lists its payments, subtracts expenses paid from it, and the owner can reopen a closed day** with a reason | The count could not match when cash left the drawer, and one late payment after closing had nowhere to go |
| 2026-12-12 | Finance calls collected money «المحصّل» everywhere, and a month still running is compared with the same days of the month before | «الدخل» meant two different numbers, and a half month always looked like a fall |
| 2026-12-12 | Doctors get their own Today; the record's entry forms start closed; the patients list shows last visit, next visit and balance | The owner found the app "meh": screens opened on the desk's view or an empty form instead of what the person needed |
| 2026-12-12 | **Today is one list to work down, and the patient record opens on an overview with five tab groups.** The doctors' hour scale is only in the calendar now | The owner chose between three clickable versions of each; the queue used to sit below the fold and the record had nine or more tabs |
| 2026-12-16 | The local redesign separates optional WhatsApp consent from data consent and visit reminders. Manual reminders require an explicit staff confirmation after opening the chat. | Opening WhatsApp provides no evidence that a message was sent or delivered. |
| 2026-12-16 | Keep a single branch queue with a practicing member's own visit shortcut. Pending approvals reserve time but stay outside arrivals. Phone record sections and finance destinations use labeled menus. | Reduce duplicate actions while preserving existing role scopes and access to secondary tasks. |
| 2026-12-16 | Local review of item 81 found no expiry on booking links. Use the current scheduled end as the cutoff for public access to the visit and its calendar file. Keep the existing changes deadline and staff record history. | A link that never expires keeps a visit's details reachable long after it is over. |
| 2026-12-17 | Show the branch visit mix above Today’s queue. Finance supports inclusive date ranges and paired daily columns without a cumulative line. | Owner feedback on the seeded preview. Keep monthly navigation, scoped income and effective-dated shares. |
| 2026-12-19 | A visit can hold several services with one doctor (online booking included); more can be added at checkout by reception or that doctor; the doctor sets what the patient pays on their own unpaid work, with no percentage limit. | Clinics agree the final price in the room, above the discount limits, and often do more than was booked. |
| 2026-12-20 | The accountant collects from the patient balances list (`/finance/debts`), not by getting patient access. | The role already had `payments.collect` and `payments.discount` but no screen showed them the button. Giving it patient access would have shown more patient data and forced two-step login on edited roles. |
| 2026-12-20 | «رصيد سابق»: a debt with no visit or sessions is added straight to the patient's bill, by anyone with `payments.collect`. | Clinics move in with debts written on paper; the package-sale workaround left a fake 0-of-1 session on the file. |
| 2026-12-20 | Bundles are their own table, shown under Services and booked like one; billed at collection or first visit, never at booking. «إنهاء الباقة» refunds as a negative payment. | A separate table keeps a bundle out of every single-service list. A charge at online booking would leave debts for no-shows. A negative payment reaches every total without new report code. |
| 2026-12-21 | Automatic WhatsApp through Mersal, each clinic from its own number; mode set by the platform owner per clinic, timing and wording by the clinic owner; real provider calls wait for Mersal's API documents. | Owner asked for automatic reminders and follow-ups. Risk: Mersal's public price (about $99–150 a month per business) is far above the 20 JD plan, so automatic sending is for clinics that pay for it until a reseller price is agreed (docs/WHATSAPP-AUTOMATION-PLAN.md). |
| 2026-12-22 | Automatic WhatsApp is outbound only (reminders and after-visit follow-ups), with one standard wording for all clinics under fixed template names. Clinic-edited texts apply to manual messages. Replaces the clinic-worded automatic messages of 2026-12-21. | The owner wants the clinic itself to answer patients. Mersal's API only sends an approved template: no submission, delivery reports or replies. |
| 2026-12-20 | Message texts are editable on every plan (was Pro) under a new permission; a follow-up after the visit is sent by hand from Today; bundles are an optional clinic-setup step. | Owner asked for it for all clinics. Manual WhatsApp costs nothing, so there is no cost per clinic. |
| 2026-12-24 | Screen review: one search for patients and screens, returning to the screen a patient was opened from, specialty first on the record overview, finance tabs always visible (docs/UI-ACCESS-PLAN.md). | The owner asked for quicker access without changing the steps of any job. Permissions are unchanged. |
| 2026-12-25 | WhatsApp message texts are written by the platform admin only, per clinic, in super-admin. Clinics see them and choose the timing. Replaces clinic editing of 2026-12-20. Texts a clinic had already saved keep being used until the admin changes them. | Owner's decision: the wording sent to patients stays in one hand. |
| 2026-12-24 | Dental lab work is its own order type, `dental_lab`. The migration moves only rows with a lab name, tooth, sent or received date. | Blood tests showed up in the dental lab list. A bare name can't be told apart, so it stays a test. |
| 2026-12-25 | A clinic that sends by hand edits its own message texts (owner, co-owner or a role given `messages.templates`); once its sending is automatic only the platform admin writes them. Replaces the admin-only rule made earlier the same day. | Owner's decision: by hand it is the clinic's own message, automatic sending is run by TebbDesk. |
| 2026-12-25 | The landing page is replaced by a version that joins the live page with the Juice redesign: wide hero with a six-step story, team photographs (AI-made stand-ins), expandable questions. The tooth chart is no longer advertised. | The owner compared both locally and asked for the best of each; the app dropped the tooth chart on 2026-12-03. |
| 2026-12-26 | The platform admin can change any login email from the console. Password, two-step login and sessions stay; unused invitation and reset links are cancelled; the change is audited with the old and new address. | The owner asked to do it themselves. Before, it took a direct database edit. Clinics cannot change emails: one account can belong to several clinics. |

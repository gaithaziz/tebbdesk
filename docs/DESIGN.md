# Design system

**Visual source of truth:** the design canvas, https://claude.ai/artifact/A8d6AuJsztqoav67jiypyq (12 screens, Arabic RTL; each clinic screen has a brand-colour setting). When code and canvas disagree, match the canvas unless this file says otherwise. Rationale for each decision is in `PLAN.md` §7.

## Direction: "the day, not a dashboard"

Tebbak shows the clinic's actual work: who's coming, who's waiting, who's with the doctor, who owes money. The anti-reference is the typical clinic admin template: a welcome banner with 👋, a live clock card, pastel shortcut-tile grids that repeat the sidebar, a dark navy sidebar, and English mixed into Arabic.

## Principles

1. **No decoration.** No greetings, clocks, emoji, illustrations or icon-tile grids. If a block doesn't change what staff do next, cut it.
2. **Calm by default, actions on demand.** One visible primary action per area. The rest appear on hover/focus, in the patient side panel or in the full record. Each screen does one job.
3. **Colour carries meaning, never decoration** (see Colour roles). Everything else is ink on white with hairlines.
4. **Dashboards open with visuals, not sentences**: segmented bars, stat tiles with sparklines, meters.
5. **Type does the work.** Clear hierarchy from size and weight, tabular numbers, no boxes inside boxes.
6. **Role-aware.** The signed-in user and role are always visible in the top bar («رهف · استقبال»), and menus show only what the role can use (DOMAIN › Roles).
7. **Arabic RTL first**, English second. Arabic screens are fully Arabic.

## Tokens

Define these as CSS variables in `globals.css` and map them in the Tailwind theme. Never hard-code hex values in components.

### Colour

| Token | Value | Use |
|---|---|---|
| `--ink` | `#161616` | Text, primary numbers, the "now" line |
| `--solid` / `--solid-hover` | `#161616` / `#4A4741` | Black buttons (money actions), with white text; a raised grey in dark (Dark mode) |
| `--ink-2` | `#4A4741` | Secondary text on light fills |
| `--muted` | `#6F6B63` | Meta text, labels (≥ 4.5:1 on white) |
| `--faint` | `#8A867E` | Axis labels, hints (large or non-essential text only) |
| `--line` | `#ECEAE5` | Section hairlines, card borders |
| `--line-soft` | `#F1EFEB` | Row separators |
| `--line-strong` | `#D4D0C8` | Input/secondary button borders, outlined "upcoming" blocks |
| `--surface` | `#FFFFFF` | Page and cards |
| `--surface-2` | `#F4F3EF` | Selected nav item, segmented controls, empty tracks |
| `--surface-3` | `#FAF9F7` | Dialog footers, side rails |
| `--done` | `#D9D6CF` | Finished appointments (calendar blocks) |
| `--amber-text` | `#9A5B00` | Overdue/exception text |
| `--amber-fill` | `#C98A1A` (meters) / `#E9A93A` (segments) | Overdue marks |
| `--amber-bg` / `--amber-line` | `#FFFCF5` / `#F3D9A4` | Exception cards, waiting column tint (`#FFFBF2`) |
| `--red-text` | `#8F1D14` (on tint) / `#B42318` (on white) | Allergies, no-shows, errors |
| `--red-fill` / `--red-bg` | `#D64535` / `#FDECEA` | No-show segments, decay, alert strip |
| `--good-text` | `#1C6B3A` | Positive deltas |
| `--wa-bg` / `--wa-text` / `--wa-line` | `#EEF8F2` / `#14532D` / `#CFE7D8` | WhatsApp actions only |
| `--brand` | per clinic (default `#0F5E58`) | See below |

### Colour roles (fixed across all clinics)

- **Clinic brand colour**: logo mark, the single primary action, the current patient (in session), the "now"/next marker, focus rings, chart highlight point. Never large backgrounds or decoration.
- **Amber**: something is overdue (long wait > 15 min, unconfirmed within 24h, test without result, old debt, overdue subscription).
- **Red**: problems only (allergy, no-show, failed payment/reminder, WhatsApp error, read-only clinic).
- **Black (`--solid`)**: money actions («تحصيل», collect payment) and finished/neutral data.
- **WhatsApp green**: only on WhatsApp actions.

### Brand colour per clinic

The owner picks one colour (suggested from the logo in the wizard). The server derives a scale in OKLCH and checks contrast: white text on `--brand` must be ≥ 4.5:1. If it fails, darken the colour until it passes; if it's still unusable, fall back to `--ink`. Inject it as `--brand`, `--brand-hover` and `--brand-tint` on `<html>` for the clinic.

### Dark mode

Everyone can switch dark mode on or off from the menu («الوضع الداكن», under the language switch; an icon in the phone
bar). The choice is kept in that browser (`localStorage` `theme`); with no choice the system setting applies and is
followed live. A small script in the root layout (`src/lib/theme.ts`) sets `data-theme` on `<html>` before paint, so
nothing flashes; without JavaScript the page is light.

- Every token has a dark value under `:root[data-theme="dark"]` in `globals.css`: warm near-black surfaces (`#181716`,
  `#232220`, `#1E1D1B`), light ink (`#ECEBE7`), lighter amber, red, green and WhatsApp text on dark tints.
- **Black buttons use `--solid`** (`bg-solid hover:bg-solid-hover`, white text): `#161616` in light, a raised grey
  `#3F3D39` in dark. Never `bg-ink` for a filled control, because ink turns light in dark mode.
- The clinic's brand colour stays as it is on buttons (it always carries white text). Brand-coloured **text and focus
  rings** are mixed toward white in dark, and `bg-brand-tint` is mixed into the dark surface; a colour too grey for a
  brand falls back to `--solid`, not ink.
- TebbDesk's mark and wordmark (dark PNGs) get the `brand-ink` class and show as a light single-colour logo in dark.
- Hard-coded colours stay only where the colour is data (dental condition colours, the clinic's own colour picker) or
  must stay white (the two-step QR code).

### Type

- Fonts (self-hosted with `next/font`): **IBM Plex Sans Arabic** (UI text, 400/500/600), **Alexandria** (all numbers: times, amounts, counts, dates; `font-variant-numeric: tabular-nums`), **IBM Plex Sans** (Latin).
- Scale (Arabic reads smaller than Latin, so it sits one step up, per the unslop RTL rules): 13 meta and captions (never below 13; 12 only in dense calendar tags) · 14 secondary · 15 body · 16 names in lists · 17–18 dialog titles and emphasis · 20–22 page titles · 22–26 stat values · 34 payment total.
- Weights: 400 body, 500 names and buttons, 600 titles and key numbers, 700 only for the payment total.

### Shape and space

- Radius (set once in the `@theme` tokens, never per component): `rounded-chip` / `rounded-control` 4 (chips, bars, inputs) · `rounded-button` and `rounded-card` 6 (buttons, cards, tiles, lists) · `rounded-dialog` 8 (dialogs, panels) · fully round only for avatars and the person chip.
- Spacing on a 4px grid. Page gutters 32px desktop / 16px phone. List rows 44–48px high.
- Borders: 1px hairlines and tonal surfaces (`--surface-2` for selected rows and segmented controls) instead of shadows. Shadows only on dialogs, popovers and toasts (`0 24px 60px rgba(0,0,0,.18)` for dialogs). No card inside a card; a list of rows is one bordered block with `divide-y`, not one card per row.
- Native checkboxes and radios take the clinic colour (`accent-color: var(--brand)`). The brand tint is almost grey (chroma ≤ 0.012) so a selected state never looks like a coloured fill.

## Formatting

| Thing | Rule | Example |
|---|---|---|
| Digits | Arabic-Indic in the Arabic UI, Western in English | ١٨ / 18 |
| Dates | **Always numeric, never month names.** Day/month/year. Drop the year inside the current year in dense lists. Weekday allowed beside a date for scheduling | ٢٨/١١/٢٠٢٦ · ١٢/١٠ · السبت ٢٨/١١/٢٠٢٦ |
| Months | month/year | ١١/٢٠٢٦ |
| Times | 12-hour, no suffix inside the clinic day; add ص/م on public booking and in WhatsApp messages | ١٠:٣٠ · ١٠:٣٠ ص |
| Durations | words, rounded | منذ ٤٠ يومًا · ١٨ د |
| Money | JD with «د.أ», fils only when non-zero, thousands separator «٬» | ٣٥ د.أ · ٤٬٢٥٠ · ٣٥٫٥٠٠ د.أ |
| Phones | local format with `dir="ltr"` | 0791 234 567 |
| Teeth | Written as the doctor names them, never picked from a chart | 16 · العلوي الأيمن 6 |

Put all formatting in `src/lib/format.ts`, built on `Intl` with locale `ar-JO` / `en-JO` and timezone `Asia/Amman`. Never format inline.

## Layout

- **One container.** Every staff screen uses `Page` (`src/components/ui/page.tsx`): max 1280px, 16px gutters on phones and 32px elsewhere, aligned with the top bar. Reading pages (settings, cash box, record) pass `narrow` and keep the column at the start edge; lists and tables use the full width with column headings.
- **One page header.** `PageHeader`: an optional `back` link above (sub-pages always use it: `‹ Settings`), the 22px title and quiet context (date, branch) on the start side, the page's actions on the end side, a hairline under it and 24px below. One filled (brand) button per screen; every other action is outlined or plain text.
- **Summary strip.** Numbers that belong together (Today, Finance, Cash box, the patient record) sit in one bordered block divided by hairlines, not in separate cards. Zero values are muted.
- **Moving between periods.** One component, `PeriodNav` (`src/components/ui/period-nav.tsx`), on every screen that steps through days, weeks or months (calendar, finance): the earlier arrow, the period, the later arrow, then a jump back to today / this month. **Time runs left to right in both languages**, like the charts: the earlier arrow sits on the left pointing left and the later one on the right pointing right, also in Arabic (the owner found mirrored arrows backwards, 2026-12-04). The arrows use the `earlier` / `later` icons, which never mirror; `back` / `forward` (which do) are for page navigation only. Each arrow has a spoken label («الشهر السابق»). Money screens stop at the current month.
- **Lists.** Repeated items are rows in one bordered block (settings index, specialty, services, patients). Settings pages share one width (`narrow="lg"`) and one order: back link, title, content, save bar.
- **Language switch.** `LanguageSwitch` (`src/components/language-switch.tsx`) is a plain text link naming the other language in itself («English» / «العربية»), keeps the page and its query string. It sits in the staff and admin sidebar footers, the phone top bars, the login page corner and the public booking pages (`book/layout.tsx`). The language is in the URL (Arabic has no prefix, English is `/en`). A signed-in person's choice is also saved on their account (`users.locale`, via `saveLocaleAction`), and sign-in opens in the saved language whichever language the login page was in; with no saved choice it stays in the page's language.
- **Chosen layouts (2026-11-30).** Today: **Coming | Reminders as tabs** (`/?tab=reminders`) under the queue. Patient record: alerts, then a **four-cell summary strip** (next, last, balance, phone/sex/age) above the tabs. Calendar day: solid brand block for the visit in session, grey for completed. Finance overview (2026-12-08): daily income/expense columns with a running-net line and a hover/arrow-key tooltip, a 12-month chart, and the month split by payment method and by expense category (hover a segment or row for its share); no chart library. Finance: three tabs (**Overview | Expenses and bills | Reports**, `/finance?month=…&tab=expenses|reports`) under the summary strip.
- **Calendar views.** Day (hour grid at 108px per hour with faint half-hour lines, one-line blocks for short visits, a single "my day" list on phones), week (list per day) and **month** (seven columns starting Saturday, count and first three appointments per day, dots on phones, closed days hatched). **A click or tap on a day with appointments opens a small window** (`DayPeek`: the day's list, an "Open the day" button and Close; Escape or a click outside also closes; a bottom sheet on phones). On a mouse, pointing at the cell shows the same list as a hover card, which steps aside once the window is open. An empty day is a plain link to the day. 
- **Rhythm.** 4px grid; 40px between page sections, 24px under the page header, list rows 56px, form rows 44px.

- **App shell** (every staff screen): on desktop a 256px **sidebar at the start edge**: clinic mark and name, the primary action «موعد جديد» (`N`), the role-based menu with line icons (one set, 18px, 1.5 stroke, `components/ui/icons.tsx`), and at the bottom the signed-in person with their role, security and sign out. On phones the top bar shows clinic, branch, booking and an account menu with identity, sign out, preferences and permitted Settings. Other permitted destinations stay in the labeled bottom bar. Page background is the warm `--surface-3`; content sits in white **cards** (`components/ui/card.tsx`: hairline, 14px radius, no shadow, header 56px, content padding 20px).
- **Today** (the desk and the owner; layout chosen by the owner 2026-12-12): one list to work down. «في العيادة الآن» comes first (waiting on amber, with the doctor, to pay, each with its forward action and the longest wait), then Coming | Reminders. Beside it: who each doctor is with or has next, the day's numbers as label and value (appointments, done, first free time with its date when not today, collected), and a link to the calendar, which holds the hour scale. On phones the queue stays first and the side blocks go last.
- **Doctor's Today** (2026-12-12, `features/today/doctor-today.tsx`): anyone who sees only their own appointments gets their own screen instead of the desk's: the patient in front of them (in session, else the longest waiting, else the next) with allergies, the booking note and «فتح الملف» as the filled button; then who is waiting; then the remaining visits with earlier outcomes folded. Finished, unpaid visits are listed with «تحديد السعر», and with «تحصيل» when the clinic lets the doctor role take payments (2026-12-20). No hour scale or other doctors.
- **Patient record tabs** (chosen by the owner 2026-12-12): on desktop five groups, with the group's own tabs as chips on a second row: «نظرة عامة» · «العلاج» (teeth, body, exercises, photos, progress, plan) · «الملاحظات» (notes, forms) · «الوصفات والفحوصات» (prescriptions, tests, files) · «البيانات والحساب». The record opens on the overview (`features/clinical/record-overview.tsx`): latest notes, teeth, what is left in the plan, last prescription and open tests, each linking to its tab, with «ملاحظة جديدة», «وصفة جديدة» and «طلب فحص» on top. Links to a tab (`?tab=notes`) work as before.
- **Entry forms start closed** (`components/ui/add-fold.tsx`): a record tab opens on what is already written, with a «+» button that opens the form. Closing keeps what was typed.
- **Patients list:** file, name, last visit, next visit, balance (only for roles that handle money) and phone. Below 1024px the next visit and the balance move to a second line.
- Navs by role: receptionist اليوم · التقويم · المرضى · الصندوق · doctor اليوم · التقويم · المرضى · owner adds المالية · الإعدادات.
- Patient side panel slides in from the **end side** (left in Arabic) over a dimmed page.
- Dialogs centre on desktop and become bottom sheets on phones.
- Responsive: reception desktop/tablet (the four flow columns stay; they swipe on narrow tablets); doctors on phones get "my day" as one list.

### Staff workflows (2026-12-16)

- Today keeps one actionable queue per branch. A personal shortcut prioritizes an active visit, the longest wait, then the next eligible appointment. Pending online requests are separate from arrivals.
- On phones the record's sections sit in one row that scrolls sideways, the open one marked and in view, with the pending tests counted on theirs. Keep optional form fields mounted when folded. Start optional WhatsApp consent unchecked and review an existing file before selecting it.
- Failed registration requests keep entered values in the open form. The offline cache holds only the two localized fallback pages. At support grant expiry, clear the open workspace and recheck access on the server.
- Calendar drag and keyboard moves open the same review as manual rescheduling. Pending requests do not offer calendar export.
- Show visit counts and a segmented ring around the appointment total above Today’s queue. Highlight the next arrival with its time, name and a direct link. A «للدفع» row shows this visit's amount to whoever collects; others see that reception collects.
- One search for patients (name, phone or file number) and screens, on every staff screen (a button on phones); the patients list keeps its own box. It offers only screens the person may open. Never put a typed name in the address.
- A patient opened from Today, the calendar, balances or finance goes back there, and the link says where (`patientHref`, `safeReturn`). Appointments open their window in place, from the panel and the week.
- The record overview starts with what the specialty follows (`SpecialtyCard`): only what is recorded, photos as a count and a date. State a change in a reading without a colour, except on the Progress tab.
- Each settings page has a menu to the others. Rare or hard-to-undo row actions go behind «المزيد» (`Menu`).
- The finance range precedes the section tabs: ready ranges in sight, custom dates folded. Patient balances is one of the tabs. Use paired collection and spending bars with a daily net readout on hover or keyboard focus. The four totals belong on Overview. Annual comparisons and CSV export live in Reports. Keep Add expense before recurring bills and show cash differences before confirmation.

## Components (build once, reuse)

| Component | Notes |
|---|---|
| `TopBar`, `RoleNav`, `UserChip` | Nav items come from permissions |
| `PatientSearch` | `/` shortcut, name or phone (last 9 digits), shows allergy chip in results, "+ new patient with this number" |
| `FlowColumn`, `PatientCard` | Today columns. The card's forward action follows the appointment state (DOMAIN); hidden until hover/focus except the longest-waiting patient |
| `StatTile` | label · value (Alexandria 24–26/600) · optional delta (▲/▼ + % vs the previous period, green when good) · optional 12-point sparkline (grey line, last point in brand/ink) |
| `Meter` | 6px bar, same-family track; amber when over a limit |
| `CalendarDay` / `CalendarWeek` | Column per doctor; done grey, current brand, upcoming outlined, dashed amber = unconfirmed, struck-through red = no-show, hatched = break/off; drag to move |
| `AllergyStrip` | Red tint, icon + text; appears in the same place on every patient view; visible to all roles |
| `ChipSelect`, `SlotPicker` | Services, nearest slots, booking day/time grids |
| `PaymentDialog` | What is paid («هذه الزيارة» / «كل المستحق», only when there is an earlier balance) → the visit's lines with the total → «+ إضافة خدمة لهذه الزيارة» (`payments.collect`, only when a visit ended today; picks an active service at its price) → «+ إضافة خصم» (permission; typed in JD or %, the limit shown in both) → method segmented → «يدفع الآن» and optional «استلمت نقدًا» with change → what the patient will still owe → «إسقاط الباقي» when the member's limit covers the unpaid part (owner and accountant always), reason required → receipt for the whole collection |
| `DentalRecord` | Teeth tab: an add form (tooth or area as text, the clinic's conditions as coloured chips, status, note) above one card per tooth, newest first, with its findings, X-rays and «add to plan». «Edit list» opens the clinic's conditions (name and colour) |
| `HoverCard` (`components/ui/hover-card.tsx`) | Detail on demand: opens after 300ms of hover, on keyboard focus, or on tap where a tap does nothing else; closes on Escape, scroll or an outside tap. A portal, so nothing clips it; flips above and stays inside the screen (`place-card.ts`, tested). Used for: month day cells (every appointment of the day), day-grid blocks (full appointment details). Information only; nothing essential lives only in the card |
| `FoldedList` (`components/ui/folded-list.tsx`) | Every long list on a patient's record (notes, tests, forms): one line per entry (title, status chips, date and author), the newest and my own drafts open, any line opens with a click or Enter (native `<details>`). With two or more types, chips filter by type with counts. Removal is «حذف» inside the entry, then an inline reason; the owner's removed entries sit folded at the foot of the tab with «استعادة» |
| `PatientAccount` (`features/billing/patient-account.tsx`) | A patient's money: four tiles (billed, discounts, paid, still owed in amber), then «المتبقي على المريض» (each open invoice with the date, description and what is left of every unpaid line, "of {price}" when part is paid), then «المدفوعات» (each collection: date and time, method, amount, what it paid for, who took it, link to the receipt) and a count of voided invoices. Reception sees it folded in the patient panel; owner and accountant also as the record's «الحساب» tab. Tiles follow the container width (`@container`), so the panel shows two per row |
| `Toaster` / `showToast` (`components/ui/toast.tsx`) | One message at the bottom of the screen for 8 seconds (longer while pointed at or focused), with one action. Every flow step raises it with «تراجع» |
| `Tabs`, `DataTable`, `Dialog`, `Sheet`, `EmptyState` | shadcn based, restyled |

## Interaction

- Dates are typed in `DateInput`, which repeats the chosen date in the clinic's format under the field: the browser's own field follows the computer's language.
- Keyboard: `/` search · `N` new appointment · arrow keys + Enter move through cards · Esc closes panels and dialogs · Enter confirms dialogs. Show hints in tooltips and as `kbd` on primary buttons.
- Motion: 150–350 ms, only to explain a change (a card moving to the next column, a panel sliding in). Respect `prefers-reduced-motion`.
- Optimistic updates for flow actions (call in, end session) with undo in a toast.

## States (design every one)

Empty (an invitation with the next action, e.g. «لا مواعيد اليوم» + "add appointment" + the first free slots) · loading (skeletons shaped like the content, no spinners on full pages) · error (what happened + what to do, translated) · success (quiet toast, no "successfully") · disabled (prefer enabled + explanation) · read-only clinic (banner + disabled mutations).

## Accessibility

Real `button`, `a`, `input` + `label`. Visible focus ring in brand colour. Text contrast ≥ 4.5:1 (use `--muted`, not `--faint`, for meaningful small text). Colour is never the only signal: states also have text, position or icon. Charts have an `aria-label` and a table view where they carry data. Touch targets ≥ 44px on phone layouts.

## Screen index

| Screen | Canvas artboard | Who |
|---|---|---|
| Today (queue, coming, doctors now) | `#artboard-Main` | receptionist (home), owner |
| Calendar day/week | `#artboard-Calendar` | receptionist, doctor, owner |
| New appointment dialog | `#artboard-NewAppointment` | receptionist, owner |
| Collect payment dialog | `#artboard-CollectPayment` | receptionist, accountant, owner |
| «حجز الموعد القادم»: opens the booking dialog with the patient already chosen. On the receipt page, in the patients panel next to Call/WhatsApp, under «الموعد القادم» on the full record, and as «+ موعد» on the «للدفع» row of Today (booking permission) | not on the canvas | receptionist, owner |
| Full patient record (dental) | `#artboard-PatientRecord` | doctor, owner |
| Patient record, receptionist view | `#artboard-ReceptionRecord` | receptionist |
| Finance month | `#artboard-Finance` | owner, accountant |
| Settings › roles and permissions | `#artboard-Roles` | owner |
| Setup wizard (identity step) | `#artboard-Wizard` | owner |
| Guided setup, `/settings/setup` (all five steps one at a time, each skippable, with the same forms as their settings pages; linked from the Today checklist) | built from the checklist, not on the canvas | owner |
| Public booking + confirmation | `#artboard-BookingPick`, `#artboard-BookingDone` | patients |
| Super-admin clinics | `#artboard-SuperAdmin` | platform owner |
| New clinic (super-admin): the plan is chosen from three plan cards (price, seats, branches, storage, features, "coming soon" on features not built yet), not a dropdown; the clinic page has a Plan and usage card | not on the canvas | platform owner |
| App icon and installed app (`/icon`, `/apple-icon`, `/icons/*`, `/manifest.webmanifest`): on a clinic's address its logo (PNG or JPEG) on white and its name and colour; on the admin and root addresses, or without a usable logo, TebbDesk's mark (`src/server/app-icon.tsx`) | — | everyone |
| Settings › WhatsApp messages (`/settings/reminders`, `messages.templates`, every plan): the reminder, the follow-up and its next-visit and remaining-amount lines, each editable with a live Arabic preview while the clinic sends by hand, a read-only preview once sending is automatic, plus the timing the clinic chooses. The platform admin edits them in either mode, on the clinic's page in super-admin (field chips, live preview, no links). Today has a «متابعة» tab beside the reminders: finished visits, message preview, a tick to add the amount owed, «فتح واتساب», «تم الإرسال» | not on the canvas | owner, reception |
| Settings › Roles (`/settings/roles`, owner and co-owner, every plan): a fixed line that owner and co-owner have everything, then one folded card per default role (doctor, reception, accountant, assistant) with its member count and «معدَّل لعيادتك» when edited; opening it shows a table of the 12 permissions with only the levels each allows (no access, full, own only, view only, upload only, up to a %), save, and «إرجاع للافتراضي» when edited. Roles the clinic made earlier are listed below under their own heading (edit, archive); no new ones can be made. Team › role dropdown offers «مالك مشارك» to the owner only, then the default roles and any earlier custom roles | not on the canvas | owner, co-owner |
| Settings › Branches (`/settings/branches`, owner): each branch's name, phone, address, map link; add (Pro, up to the plan's branches plus bought ones), archive (not the last, not with upcoming appointments). With more than one branch, a «الفرع» switcher sits under the clinic name in the sidebar and phone bar; the public booking page asks for the branch first | not on the canvas | owner, all staff, patients |
| Finance › Debts (`/finance?tab=debts`): two tiles (the clinic owes / owed to the clinic, overdue part amber), then a section per side with an add form and a row per debt (who, category, note, what's left of the total, due date amber when overdue, record a payment, cancel with a reason, payments listed underneath with void) | not on the canvas | owner, accountant |
| Finance › Shares (`/finance?tab=shares`, full finance access, every plan): month picker, a row per practitioner with collected money, rate and share, and a form to set a rate (general or per service) from a month; the doctor's own income page shows their own share. With Pro and more than one branch, Finance › month adds a per-branch table (collected, expenses, net) with a total | not on the canvas | owner, accountant |
| Settings › Clinic logo and colour: picking a logo opens a square crop editor (drag or arrow keys to move, slider, wheel or +/− to zoom; the whole image fits at zoom 1) before upload. The colour block offers "From your logo" swatches (read in the browser, `logo-palette.ts`), the presets, a colour-code box, the system picker, an on-screen eyedropper (Chrome and Edge) and click-the-logo sampling. While the clinic still has the default colour, the logo's main colour is pre-selected (saved only on Save) | not on the canvas | owner |
| Patient › Edit (record header «تعديل», anyone with `patients.manage` write, not in read-only sessions): the same patient form as the panel, staying on the record after saving. The form adds insurance and an emergency contact (name, phone, relation); the record header shows them under the name. The record's «البيانات» tab (`features/patients/patient-details.tsx`, everyone who can open the record) lists every detail (file no., names, phone, sex, birth date and age, treating doctor, insurance, emergency contact, allergies in red, conditions, medications, WhatsApp consent, registration date; «—» when empty) with «تعديل البيانات» on top for those who may edit | not on the canvas | reception, doctors, owner |
| Patients › treating doctor: a «الطبيب المعالج» field in the patient form (reception, doctors and owner set it; a doctor adding a patient defaults to themself), shown in the patient panel and the list, and filter chips «كل المرضى · مرضاي · each doctor» above the list. A label and filter, not access: every doctor opens every record unless the owner gives them a custom role with "own patients" | not on the canvas | reception, doctors, owner |
| New appointment › repeat «on set days of the week»: tick weekdays (the first visit's day is fixed to its time; each other day has its own time), choose how it ends (weeks, visits or a date), then a preview lists every visit with its clash (doctor busy, room busy, blocked); clashes start unticked and staff can untick any visit. «Book N visits» books the ticked ones as one series | not on the canvas | receptionist, doctor, owner |
| Patient › Teeth: no tooth chart. The doctor writes the tooth or area («16», «upper right 6», «bridge 14–16») and picks a condition from the clinic's own list (coloured chips; «Edit list» renames, recolours, removes or adds). Findings group by tooth, newest tooth first; the patient panel shows the last four teeth | not on the canvas (replaces the chart) | doctor, owner, assistant (read) |
| Sidebar › online booking link: while online booking is on, every staff member sees the clinic's public booking address with Copy and Open under the menu. The patient's booking page offers "add to calendar" as two buttons: Google (Android) and iPhone and others (.ics, served inline) | not on the canvas | all staff, patients |
| Settings › File folders (`/settings/files`, owner): the clinic's folders for patient files in order (rename, ↑ ↓, hide), add a folder, hidden folders below with «إظهار». Hiding never moves files. The patient's Files tab shows one «+ folder» upload button per shown folder, the files grouped by folder (newest first, count beside the name) and a «نقل إلى مجلد» select on each file for anyone who may write the record | not on the canvas | owner, clinical staff |
| Settings › Plan (`/settings/plan`, owner): the current plan card, usage bars for practitioners, branches and storage (amber at 90%), how to change plan (WhatsApp to TebbDesk), and the other plans | not on the canvas | owner |
| Super-admin Reports (`/reports`): four figures (monthly recurring revenue, collected this month, active, on trial), money collected per month (12 bars, current month in ink), lists of trials ending and renewals due in 30 days, clinics behind on payment and clinics quiet for 14 days, use across clinics in the last 30 days, CSV of the clinic list. Counts only. The clinic page adds Contact (owner, email, clinic phone) and Last 30 days | not on the canvas | platform owner |
| Security, `/account/security` (every staff member, «الأمان» under their name in the sidebar): change your own password (current password checked, other devices signed out, this one stays) and two-step login | not on the canvas; follows Layout above | all staff |
| Super-admin Settings, `/account` on `admin.<domain>` (account details, change password, two-step login status; linked from the console sidebar) | not on the canvas; follows Layout above | platform owner |
| Sign-in (clinic and admin): form on the start side with TebbDesk's wordmark on top and the clinic's own mark and name above the fields; on wide screens a TebbDesk-coloured (`--tebb`) side panel with one sentence on what the product does and a sample day schedule; on phones only the form (`auth-layout.tsx`) | not on the canvas | all staff |
| Patient side panel | drawn in chat; spec in `PLAN.md` §7 | all staff (content by role) |
| Settings (index grouped: Clinic, Services and booking, People and data) and its sub-pages | not on the canvas; follows Layout above | owner |
| Online booking (numbered steps 1 service, 2 time, 3 details; only open times are listed) | `#artboard-BookingPick` | patients |

Still to design: settings (clinic, hours, services, WhatsApp templates and timing), team invite, physio pack screens, the doctor's phone view "my day", printables (invoice, receipt, prescription, treatment plan).

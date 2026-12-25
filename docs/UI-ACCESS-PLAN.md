# UI access plan (2026-12-24)

**Goal:** fix every finding of the 2026-12-24 screen review, so patients, appointments and money are quicker to reach for every role, without changing the steps of any job.

**Source:** the screen review (323 screens, five roles, fifteen specialties, 390 to 1920px). **Status:** built locally for the owner's review. Not committed, not deployed.

## Rules for every task

- `docs/DESIGN.md` wins: no decoration, one filled button per area, Arabic RTL first, numeric dates, 44px touch targets on phones.
- Permissions stay on the server. No role gets access it did not have. No new dependency.
- Text goes in `messages/ar.json` and `messages/en.json` together.
- No container-query wrapper around anything that opens a window (it would trap the window inside it).

## Decisions taken

| Question | Decision |
|---|---|
| Readings outside physiotherapy | «التقدّم» stays physiotherapy only (2026-12-04). Other specialties get their latest readings on the overview card; links to a tab the specialty does not have open the overview |
| Dental lab work against blood tests | A new order type, `dental_lab`. The migration moves only rows that carry a lab name, tooth, sent or received date; a bare name stays a test, because it can't be told apart |
| Forms for the other 13 specialties | Not written here. What a form asks is clinical content, so each needs a clinician to say it; the clinics keep the general forms until then |
| Photos on the overview | Date and count only, no pictures: each view of a picture is audited, and the screen may be seen by others |
| Accountant search | Finds screens and filters patient balances. It does not open patients |

## Tasks

### 1. Layouts that break
- [x] Patients list: columns from `xl`, not `lg`; the name always keeps its width (`patients-view.tsx`)
- [x] Test request form: two columns, four only from `xl` (`record-controls.tsx`)
- [x] Opening hours: ranges under the day name until `xl` (`hours-editor.tsx`)
- [x] Expense and recurring notes: a line of their own when there is no room (`finance-view.tsx`)
- [x] Month calendar: counts below `xl`, names above (`calendar-month.tsx`)
- [x] Lab work names on a phone (`lab-orders.tsx`)

### 2. One search
- [x] `staff/destinations.ts`: `destinationsFor(member, support)`, the screens this person may open
- [x] `quick-search.tsx`: patients and screens together; arrow keys; English names in English; a hit opens the record when this person may read it (`searchPatientsAction` returns `opensRecord`), else the panel
- [x] Phone top bar: a search button for every role. The patients list keeps its own single box
- [x] Patients list and patient balances filter while typing

### 3. Return to where you were
- [x] `lib/return-to.ts`: `safeReturn(raw)` accepts known in-app paths only, never another site; tested
- [x] The panel and the record go back to Today, calendar, balances or the same list page, and say which
- [x] Panel: Escape closes, focus moves in, stays in and returns

### 4. The patient panel is a place to act
- [x] Today's visit with its next step (arrive, call in, end) for whoever may do it
- [x] Appointments open the existing window to move or cancel (`getAppointmentAction`, same permissions)
- [x] «لا توجد باقات» gone where there are none; the sell link stays

### 5. Today
- [x] Next arrival shows the name; «للدفع» rows show this visit's amount to whoever collects; others see that reception collects
- [x] `amountsToPay()` in `billing/service.ts`, the same figure the payment window opens with; tested

### 6. Record and specialties
- [x] Shorter header; one scrolling row of sections on phones with the open one marked
- [x] Specialty card first on the overview: sessions, readings, exercises, photos, body findings, by pack
- [x] «العلاج» opens on what the specialty uses most
- [x] The unlabelled amount gets its label
- [x] `dental_lab` type, migration, seed

### 7. Finance, cash box, settings, admin
- [x] Finance: ready ranges first, custom dates folded; tabs always visible; patient balances is a tab
- [x] Cash box: a plain button to close the day; the gap under the card
- [x] Settings: filter on the index, a menu to the other pages on each page, the phone account button marked
- [x] WhatsApp settings: in manual mode the texts come first and automatic timing is folded
- [x] Admin: section links on the clinic page, sign-out named

### 8. Smaller points and accessibility
- [x] Week: days with visits open (in the current week, days already over start folded so today is near the top), date said once, rows open the appointment
- [x] Month: valid structure for screen readers
- [x] Form labels tied to fields; session bars named; small text contrast at least 4.5:1
- [x] Plan rows: cancel and delete behind «المزيد»
- [x] Date fields show the chosen date in the clinic's format
- [x] 44px touch areas on phones; Arabic plural of people

### 9. Check
- [x] Unit and database tests, type-check, lint, format, production build, end-to-end suite
- [x] Every screen again at 390, 768, 1024, 1280, 1440 and 1920: overlaps, cut names, overflow, accessibility
- [x] `docs/DESIGN.md`, `docs/DOMAIN.md`, `docs/TRACKER.md` and the decisions log in `PLAN.md`

## Not in this plan
Checks on real phones, Safari and a screen reader; forms for the other 13 specialties (a clinician has to write what they ask); deploying.

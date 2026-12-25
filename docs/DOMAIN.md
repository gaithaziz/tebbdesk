# Domain model

What Tebbak's data is and how it behaves. This file is normative: code follows it, and changes to it are recorded in `PLAN.md`'s decisions log.

## Glossary

| English (code) | Arabic (UI) | Meaning |
|---|---|---|
| clinic | عيادة | A tenant: one paying business |
| branch | فرع | A physical location of a clinic (Basic: 1) |
| member | موظف | A user's membership in a clinic, with one role |
| practitioner | ممارس | A member who writes clinical records (doctor, therapist). This is what plan limits count |
| patient | مريض | A person treated by a clinic. Belongs to one clinic |
| appointment | موعد | A booked time slot for a patient with a practitioner |
| visit | زيارة | What actually happened at an attended appointment (or a walk-in) |
| service | خدمة | A bookable item with a default duration and price |
| specialty pack | حزمة التخصص | Config + widgets for a clinic type (dental, physio…) |
| order / test | فحص | A requested test or imaging, with a result to upload |
| package | باقة | Prepaid N sessions (physio, laser…) |
| invoice | فاتورة | What a patient owes for one or more visits |
| payment | دفعة | Money received against invoices |
| cash box | الصندوق | Today's collected money per method, with each payment listed, closed at the end of day. Expected cash = cash collected − expenses marked «دُفع من الصندوق» (`expenses.from_cash`; off by default, also for debts and monthly bills) |
| reminder | تذكير | A WhatsApp message sent before an appointment |

## Tenancy

```
platform (Tebbak, super-admin)
└── clinic            ← tenant boundary (clinic_id on every tenant row, RLS)
    ├── branch        ← branch_id on scheduling and finance rows (exists from day one)
    ├── members       ← user × clinic × role (+ practitioner flag)
    └── patients, appointments, visits, invoices, files, …
```

- A user (login) can be a member of several clinics. The active clinic is resolved from the subdomain (`<slug>.app.tebbdesk.com`).
- Patients are **per clinic**. The same person at two clinics is two unrelated records (no cross-clinic sharing).
- Super-admin acts at platform level. Opening a clinic's data is "support access": a reason is required, access is time-limited and audited, and the clinic sees a banner.

## Core entities

Key fields only. Every tenant table also has `id` (UUIDv7), `clinic_id`, `created_at`, `updated_at`, and where it applies `branch_id`, `created_by` and `deleted_at`.

| Entity | Key fields |
|---|---|
| `clinics` | `slug`, `name_ar`, `name_en`, `specialty_pack`, `brand_color`, `logo_key`, `plan`, `status` (lifecycle below), `trial_ends_at`, `paid_until`, `settings` (jsonb: booking rules, reminder rules, discount limits) |
| `branches` | `name`, `address`, `map_url`, `phone`, `working_hours` (jsonb per weekday), `timezone` (default `Asia/Amman`) |
| `users` | Better Auth user: `name`, `email?`, `phone?`, `locale`, `two_factor_enabled` |
| `members` | `user_id`, `role` (key), `is_practitioner`, `branch_ids[]`, `discount_limit_pct?`, `status` (invited/active/disabled) |
| `patients` | `file_no` (per-clinic sequence), `name_ar`, `name_en?`, `phone` (E.164), `national_id?` (no longer asked or shown since 2026-12-03; the column is kept so old rows aren't lost), `dob?`, `sex?`, `emergency_contact?` (`{name, phone (E.164), relation?}`, set in the patient form since 2026-12-05), `insurance?` (free text, set in the patient form), `alerts` (allergies, conditions, medications), `whatsapp_opt_in`, `data_consent_at`, `source` (staff/online), `online_verified_at?`, `treating_member_id?` (الطبيب المعالج: an active practitioner; a label and list filter, not an access rule) |
| `services` | `name_ar`, `name_en`, `duration_min`, `price_fils`, `is_bookable_online`, `pack_key?` |
| `appointments` | `patient_id`, `practitioner_id`, `service_id`, `extra_service_ids[]` (more services in the same visit, same practitioner: the block is as long as all of them), `room_id?`, `series_id?` (visits booked together from a schedule: set weekdays, each with its time, ending after N weeks, N visits or a date; at most 13 weeks or 40 visits, `src/features/appointments/schedule.ts`), `pending_approval` + `manage_token_hash?` (online bookings), `starts_at`, `ends_at`, `status` (below), `source` (staff/online/walk-in), `confirmed_at?`, `arrived_at?`, `started_at?`, `ended_at?`, `note?` |
| `visits` | `appointment_id?`, `patient_id`, `practitioner_id`, `date`, `signed_at?` (`form_responses` is unused: forms live in `form_entries`) |
| `form_entries` | `visit_id`, `patient_id`, `author_id`, `template_key`, `template_version`, `values` (jsonb, validated against the template), `signed_at?` (locked by trigger), `amends_entry_id?` |
| `clinical_notes` | `visit_id`, `body`, `template_key?`, `signed_at?`, amendments as new rows linked to the original |
| `tracked_measurements` | `patient_id`, `key` (e.g. `pain_vas`, `rom_knee_flex`, `weight`), `value`, `unit`, `measured_at` |
| `dental_chart_entries` | `patient_id`, `tooth` (free text, at most 40 characters: «16», «upper right 6», «bridge 14–16»; entries before 2026-12-03 hold their FDI number as text), `condition` (a starting key, or `custom`), `condition_label?` and `colour?` (copied from the clinic's condition when written, so renaming it never rewrites the record), `status` (existing/planned/done), `note?`, `surface?` (old entries only), `visit_id?`. Append-only |
| `dental_conditions` | The clinic's own tooth conditions: `preset?` (decay, filling, crown, root_canal, implant, missing, healthy: written the first time the list is opened, shown in the reader's language until renamed), `name?`, `colour` (#RRGGBB), `sort`, `archived_at?` (removing archives). Edited by anyone with `chart.view_edit` write (owner, doctors) |
| `treatment_plans` / `plan_items` | phases → items: `description`, `tooth?`, `price_fils`, `status` (planned/booked/done/cancelled), `appointment_id?` |
| `orders` | `patient_id`, `type` (lab/dental_lab/imaging/other; `dental_lab` is work sent to a dental laboratory, apart from blood tests), `name`, `status` (below), `due_at?`, `result_file_id?`, `reviewed_by?` |
| `files` | `patient_id?`, `kind` (xray/photo/pdf/consent/other), `folder_id?`, `storage_key`, `mime`, `size_bytes`, `tooth?` |
| `file_folders` | The clinic's own folders for patient files: `preset?` (one per kind, written the first time the list is read, shown in the reader's language until renamed), `name?`, `sort`, `hidden_at?`. Owner only (`settings.manage`) adds, renames, reorders, hides and shows; nothing is deleted, and at least one folder stays shown. A file with no `folder_id` shows in its kind's starting folder |
| `packages` | `patient_id`, `service_id`, `sessions_total`, `sessions_used`, `price_fils`, `expires_at?`, `plan_id?` + `plan_title?` (lines of one mixed plan share a plan id), `bill_mode` (`upfront` or `per_visit`) |
| `bundles` | a ready course set up beside the services: `name_ar`, `name_en?`, `price_fils`, `lines` (service, sessions), `valid_days?`, `is_bookable_online`, `active`. `appointments.bundle_id` and `packages.bundle_id` point at it |
| `invoices` / `invoice_items` | `number` (per-clinic sequence), `patient_id`, `status` (below), `subtotal_fils`, `discount_fils`, `total_fils`, `paid_fils`, `issued_at`; items: `service_id?`, `appointment_id?`, `description`, `qty`, `unit_price_fils`, `extra`. Ending a session bills each booked service once (`extra = false`, unique per appointment and service; a package session covers its own service only); reception, or the visit's own doctor, can add more services done in a visit that ended today (`extra = true`, same appointment, the service's own price, so they count for that visit's doctor). «هذه الزيارة» in the payment window is every line of the latest visit |
| `payments` | `invoice_id`, `amount_fils`, `method` (cash/card/cliq/insurance/bank), `received_by`, `received_at`, `cash_box_id`, `deleted_at?` + `deleted_by` + `delete_reason` (see Deleting a receipt) |
| `cash_boxes` | `branch_id`, `date`, `expected_cash_fils`, `counted_cash_fils?`, `closed_by?`, `closed_at?` |
| `expenses` | `category` (rent/salaries/materials/lab/utilities/other), `amount_fils` (what was paid, tax included), `tax_fils` (sales tax inside it, 0 when none, ≤ amount, can't be edited), `date`, `note?`, `receipt_file_id?` |
| `debts` | Debts that aren't a patient's invoice. `direction` (payable = the clinic owes; receivable = someone who isn't a patient owes the clinic), `party` (who), `category` (expense category, payable only), `amount_fils`, `due_date?`, `note?`, `cancelled_at?` + `cancel_reason`. Never deleted, amount can't change; cancelled with a reason. Owner and accountant only |
| `debt_payments` | `debt_id`, `amount_fils` (≤ what's left), `date`, `expense_id?`, `voided_at?` + `void_reason`. Paying a payable also records an expense (debt's category, note = party); voiding the payment voids that expense. Money received on a receivable is not added to income |
| `practitioner_shares` | `member_id`, `share_bp` (basis points, 4000 = 40%), optional `service_id`, `effective_from` (first of a month). Insert-only: a new rate is a new row; UPDATE and DELETE are revoked. Share = the practitioner's collected money (each invoice line × paid ÷ subtotal, void invoices excluded) × the rate in force that month, per-service rate before the general one. A report, not a payout (every plan) |
| `reminder_rules` | `offsets_min[]` (e.g. `[1440]` = 24h), `template_key`, `quiet_hours`, `enabled` |
| `messages` | `appointment_id?`, `patient_id`, `template_key`, `channel` (api/manual), `status` (below), `meta_message_id?`, `error?` |
| `whatsapp_accounts` | `waba_id`, `phone_number_id`, `display_phone`, `token_encrypted`, `status` (connected/error/disconnected), `quality_rating?` |
| `subscriptions` / `subscription_payments` | `plan`, `extra_practitioners`, `extra_branches`, `period`, `amount_fils`, `method`, `recorded_by` (super-admin) |
| `audit_log` | `actor_user_id`, `actor_role`, `action`, `entity`, `entity_id`, `patient_id?`, `ip`, `at`, `reason?` (support access) |

## State machines

### Appointment

```
booked ──(confirm via WhatsApp button / staff)──▶ confirmed
booked|confirmed ──(وصل, check-in)──▶ arrived ──(استدعاء, call in)──▶ in_session ──(إنهاء, end session)──▶ completed
booked|confirmed ──▶ cancelled        (by staff, or the patient's WhatsApp "cancel" button)
booked|confirmed ──(not arrived N min after start, staff marks it)──▶ no_show
arrived ──(غادر دون كشف, left without being seen)──▶ cancelled        (`appointments.move_cancel`, nothing billed)

undo, one step, same day: arrived → booked|confirmed · in_session → arrived · completed → in_session · no_show → booked|confirmed
```

- UI columns on Today: **قادمون** (coming) = booked + confirmed · **ينتظرون** (waiting) = arrived · **عند الطبيب** (with the doctor) = in_session · **للدفع** (to pay) = completed, with an unpaid invoice line added today, and not yet checked out. An older debt alone does not put a patient here.
- **Checked out** (`appointments.checked_out_at`, 2026-12-12): taking any payment or discount stamps the patient's completed visits of today, so someone who pays part leaves the queue and the rest is a debt on their account. Adding a service to the visit or deleting the receipt clears the stamp.
- **Undo** (2026-12-12): whoever may run that doctor's flow can take back the last step, from the toast right after it or from the appointment window, on the same Amman day. Undoing «إنهاء» takes the visit's line off the invoice (`invoice_items.removed_at`; an invoice left with no lines is voided), gives a package session back (`package_uses.undone_at`) and reopens the plan items. It is refused once the bill was paid, discounted or added to (delete the receipt first), and a no-show can't come back if the slot was given to someone else. Rows are marked, never deleted.
- "Unconfirmed" means `booked` and less than 24h before start. It shows amber in the UI.
- Waiting minutes = now − `arrived_at`. Amber after **15 min** (clinic setting).
- Completing a visit creates or extends the patient's open invoice from the service price, and uses a package session if the patient has an active package for that service.
- **Plans (decided 2026-12-08).** Reception (anyone with `payments.collect`) sells a plan from the patient's panel: one or more lines, each a service, a session count and a price they set freely (it starts at service price × sessions), with an optional name and validity. Each line is one `packages` row; the rows of a plan share `plan_id`. One line is the old single package. The plan is billed either **now** (`upfront`: every line goes on the invoice at sale, as before) or **per visit** (`per_visit`: nothing at sale; ending a visit that uses a session adds that session's share to the invoice, the price split evenly with the last session taking the remainder, so a finished line totals exactly its price). A patient who stops early owes only the sessions used. A session is taken from the package with the earliest expiry, then the oldest. Up to 12 lines per plan. Shown in every specialty's patient panel except dental (dental has its own treatment plan; changed 2026-12-09), beside the measurement or tooth summary. Not built: cancelling a plan part-way, editing a sold line. Not connected to the doctor's clinical treatment plan (`plan_items`), which stays doctor-only.
- **Bundles (decided 2026-12-20).** The owner sets them up under Settings › Services (`settings.manage`): one or more services with session counts and one price. A bundle is booked like a service, at the desk or online, one at a time. **Booking charges nothing.** The bundle starts, and its whole price goes on the bill, when the desk presses «إضافة إلى الفاتورة» on the patient panel (to collect ahead) or when its first visit ends. The price is split over the lines by what each would cost alone, and becomes ordinary `upfront` package rows. While a patient has sessions left, booking the bundle again is a normal visit that uses one; in a repeat series only the first visit can start a bundle. Online, the first visit is the bundle's first service (or one that still has sessions, without saying so). A price change doesn't touch started bundles; a booked, unstarted one takes the current price. Un-ending the first visit gives the session back but leaves the bundle on the bill (end it to remove the charge). Walk-in doesn't offer bundles.
- **Ending a bundle or package early («إنهاء الباقة»):** `payments.delete`. Cancels the remaining sessions. The refund typed (never more than was paid) is a **negative payment** in today's cash box, so takings, the box and the reports follow; refused if the box is closed. What is no longer owed is cancelled too. Both come off the bill as one negative line. A refund can't be deleted.
- **Doctor shares for up-front plans (2026-12-20):** each used session counts for the practitioner who did it: its share of the plan's price, collected as far as that bill is paid. Before this, up-front package money counted for no one, so earlier months' share reports change.
- Moving a `confirmed` appointment resets it to `booked` (the patient reconfirms the new time) and makes any reminder already sent pending again. Staff can also confirm by hand (booked → confirmed).
- Moving or cancelling an appointment reschedules or cancels its pending reminder jobs and, if WhatsApp is connected, sends the patient an update.

### Invoice

`draft → issued → partially_paid → paid`, or `issued|partially_paid → void` (owner only, with a reason, audited; built: the owner voids from the patient panel). A receipt page per payment can be printed or sent on WhatsApp. The patient's balance = the sum of `total − paid` over issued and partially paid invoices.

**Old balance («رصيد سابق», 2026-12-20):** whoever has `payments.collect` can add a debt with no visit or sessions behind it (from paper records, before the clinic used the app). It is a line with no service on the patient's bill, so it is collected like any other; it counts as billed on the invoice's date (an open invoice it joins keeps its own date). A wrong one is removed by voiding the invoice (owner).

### Order / test

`requested → scheduled → result_uploaded → reviewed`. Overdue when `due_at` has passed and there's no result → amber in the patient panel, the record and the doctor's day.

### Reminder message

`scheduled → sent → delivered → read`, or `failed`; also `skipped` (the visit was booked too late or too close) and `cancelled` (the visit changed or was cancelled before sending). `scheduled` rows carry `due_at`; the sender retries up to 3 times, then the first reminder and the follow-up return to the manual list (`pending_manual`) (error shown to the owner). Automatic sending is outbound only: with Mersal a message stops at `sent`, patients reply to the clinic's own WhatsApp, and staff update the appointment. Automatic messages use a standard wording; the clinic's own texts apply to messages sent by hand. In manual mode, a row is `pending_manual` until staff explicitly confirm sending after opening WhatsApp. A `sent_manual` entry records a staff report, never delivery. Active, approved bookings require both patient and appointment opt-in at launch and confirmation.

### Clinic lifecycle (subscription)

```
active ─▶ past_due (7-day grace, banner) ─▶ read_only ─▶ suspended ─▶ archived
  ▲            │                              │              │
  └────────── payment recorded ◀──────────────┴──────────────┘
```

- **No trial (2026-12-04).** Every clinic is created `active`: they are registered, working clients. Its period starts with the first payment recorded; until then it has no `paid_until` and nothing lapses it (the console's «تجديدات خلال ١٤ يومًا» tile notes how many have no payment yet, and Reports lists them). Migration `0061_no_trial.sql` moved every trial clinic, and every clinic past due or read-only only because a trial ran out, to `active` (audited), and cleared `trial_ends_at`. `trial` stays a valid value for old rows only.
- **read_only**: everyone can view and export, nobody can create or edit. Online booking is off and reminders are paused. In code this is one rule (`src/server/session.ts`): the member is `readOnly` (as in a view-only support visit), so `can()` refuses every write and no screen shows an add or edit control the server would refuse.
- **suspended**: login is blocked. Data export is available on request (super-admin "export data").
- **archived**: no sign-in, hidden from the console's clinics list (under «المؤرشفة»). It deletes nothing; permanent deletion after the legally required retention period is still an open question (PLAN §11). Never automatic deletion of medical records.
- **Pause, resume, archive (super-admin console, clinic page):** «إيقاف العيادة» sets `suspended`, «أرشفة العيادة» sets `archived`, «استئناف العيادة» returns a paused or archived clinic to the status its dates allow (`resumeStatus` in `src/features/admin/rules.ts`: active, or past due / read-only if its period lapsed); it refuses when the dates would suspend it anyway, and a payment brings it back instead. Each needs a reason and is audited. There is no delete button. A recorded payment also reactivates a paused clinic (not an archived one).
- A daily job moves clinics between states based on `paid_until`. Every transition is audited.

## Roles and permissions

One role per member. Permission keys (`area.action`), with an optional **scope** or **limit**:

| Permission key | Owner | Co-owner | Doctor | Receptionist | Accountant | Assistant |
|---|---|---|---|---|---|---|
| `appointments.view_book` | ✓ | ✓ | own appointments | ✓ | — | ✓ |
| `appointments.move_cancel` | ✓ | ✓ | own appointments | ✓ | — | — |
| `patients.manage` (register, edit details) | ✓ | ✓ | ✓ | ✓ | — | ✓ |
| `clinical.view_edit` (notes, record) | ✓ | ✓ | ✓ (every patient; an owner can make a custom role limited to own patients) | — | — | read only |
| `chart.view_edit` (specialty chart, treatment plan) | ✓ | ✓ | ✓ | — | — | read only |
| `orders.results` | ✓ | ✓ | ✓ | upload only (can't view) | — | ✓ |
| `payments.collect` | ✓ | ✓ | — | ✓ | ✓ | — |
| `payments.discount` | ✓ | ✓ | up to 20% | up to 10% | ✓ | — |
| `payments.delete` (delete a receipt) | ✓ | ✓ | — | — | — | — |
| `cashbox.manage` (today, its payments, close; **reopening** a closed day needs `settings.manage` and a reason) | ✓ | ✓ | — | ✓ | ✓ | — |
| `finance.view` (reports, expenses) | ✓ | ✓ | own income only | — | ✓ | — |
| `team.manage` | ✓ | ✓ | — | — | — | — |
| `settings.manage` (clinic, booking, WhatsApp) | ✓ | ✓ | — | — | — | — |
| `messages.templates` (WhatsApp timing; the texts too while the clinic sends by hand) | ✓ | ✓ | — | — | — | — |

- These are the **defaults**. The owner or a co-owner can **edit each default role for their own clinic** (Settings › Roles): every permission to a level it allows, or reset to these defaults. The edit applies to everyone on that role in that clinic only; other clinics keep the defaults. Discount limits are per member (`discount_limit_pct`), defaulting from the role.
- **Co-owner** (`co_owner`, decided 2026-12-05): every permission, like the owner, and two-step login is required. Only the owner gives or takes away the co-owner role; a co-owner can't change, disable or reset the owner or another co-owner, and can't make anyone a co-owner (`src/features/team/service.ts`, error `owner_only` / `owner_protected`). Neither role can be edited. The owner role itself is changed only by the platform.
- "Own patients" means patients with at least one appointment or visit with that practitioner.
- **Allergy and medical alerts are visible to every role** that can see the patient (safety).
- Menus follow permissions. Receptionist menu: اليوم · التقويم · المرضى · الصندوق.
- Enforcement: `can(member, key, resource?)` on the server in every action and query; RLS isolates tenants, permissions isolate roles.

## Plans and limits

Branches (Pro, phase 6): a clinic has one or more branches (Basic 1, Pro 3, custom set by the platform, plus `clinics.extra_branches` bought). The branch in use is chosen per browser (cookie `tebbdesk_branch`, checked to be a live branch of the clinic on every transaction); appointments, the day and calendar, rooms, working hours, new blocks and the cash box follow it; patients, services, finance totals and the team are clinic-wide. Online booking asks for the branch first when there are several. Branches are archived, never deleted.

Custom roles (every plan): `clinic_roles` holds two kinds of row (grants per permission; archived not deleted). `builtin = true` is the clinic's edit of a default role (`base_role`; at most one live row per role, reset archives it); members on that role without a clinic role use it. `builtin = false` is a role the clinic made itself with `members.custom_role_id`; **no new ones can be made since 2026-12-05** (owner's decision: edit the default roles instead), existing ones keep working and can be edited or archived. Either replaces the default matrix for the member (`grantOf`, recorded per request by `getStaffContext` in `src/server/permissions/custom-grants.ts`); the owner and co-owner roles are never customised; a role with full team, settings or finance access requires two-step login; allowed levels per permission are `ALLOWED_LEVELS` in `matrix.ts`.

Message texts (every plan; **the clinic writes them while it sends by hand, only the platform admin once sending is automatic**): the reminder, the follow-up and its two optional lines are stored in `clinics.settings` (`reminderText`, `followupText`, `followupNextLine`, `followupMoneyLine`), validated (`src/features/reminders/custom-text.ts`: each allows only its own placeholders; no links; 600 characters). The platform admin edits them on the clinic's page in super-admin (`setMessageText`, audited), in either mode. `messages.templates` (owner and co-owner; grantable to a role) lets the clinic choose the timing and, only while `whatsapp_mode` is manual, edit these texts under Settings › WhatsApp messages (`saveMessageText`, audited); under automatic sending it sees them read-only, including the ones used when a failed message is sent by hand. The follow-up is sent by hand from Today › «متابعة» for today's finished visits of patients who agreed to WhatsApp: thanks, the next booked visit if any, and the amount owed only when staff tick it. One `messages` row (`visit_followup`) per visit, `sent_manual` once staff confirm.

The numbers below live in code in one place, `src/features/subscription/catalog.ts` (prices, seats, branches, storage, features and which features are built yet); seats, storage and Pro features are enforced from there. Names on screen: Basic «الأساسية», Pro «المتقدمة», Custom «للمراكز الطبية» (same as the landing page).

| | Basic | Pro | Custom |
|---|---|---|---|
| Price (incl. 16% tax) | 20 JD/mo · 200 JD/yr | 39 JD/mo · 390 JD/yr | quote |
| Branches | 1 | 3 (+12 JD each extra) | 4+ |
| Practitioners | 3 (+5 JD each extra) | 8 (+5 JD each extra) | custom |
| Non-clinical staff | unlimited | unlimited | unlimited |
| File storage | 25 GB | 100 GB | custom |
| Custom roles, doctor shares | ✓ | ✓ | ✓ |
| Cross-branch reports | — | ✓ | ✓ |

All clinical features, specialty packs, online booking, WhatsApp reminders, finance and reports are in every plan. Limits are enforced on invite (practitioner seats), branch creation and upload (storage).

**Storage use** (`src/features/subscription/storage-use.ts`, the one rule for the upload check, the clinic's plan page and the super-admin console): the sum of `size_bytes` of every file that is in storage: uploaded files, **including deleted ones** (deleting hides a file but medical files are never removed from storage), plus uploads started in the last 10 minutes (so two uploads at once can't both slip under the limit); an upload abandoned longer than that doesn't count. Receipts and patient files count; the logo and data exports don't. Objects live at `clinics/{clinic}/patients/{patient}/{kind}/{file}` (receipts `clinics/{clinic}/receipts/`), one folder per clinic, patient and kind; files uploaded before 2026-12-04 sit directly in the patient's folder. On screen the Files tab sorts them into the clinic's own folders (`file_folders`, Settings › File folders): uploading into a folder files it there and takes its kind from the folder (a clinic-made folder gives `other`, or `pdf` for a PDF); staff who may write the record can move a file to another shown folder (audited `file.move`). Folder names are never part of a storage key, so renaming or hiding a folder moves nothing in storage. Exceeding a limit shows the upgrade path; it never deletes data.

## Specialty packs

A pack is **config + widgets**, chosen in the setup wizard and changeable later:

- Config: services (name, duration, price), note/assessment templates (JSON schema), tracked measurements, enabled widgets, wording.
- Generic widgets: form engine, tracked measurements chart, body/region chart, photo series, session packages, vitals/diagnoses/prescriptions, orders, treatment plan.
- Photo series areas are a short list per specialty (`photoAreasFor` in `src/features/body/regions.ts`): dental gets the dental series (face, smile, front teeth, right/left side, upper/lower jaw); dermatology, aesthetics, physio (posture views), orthopedics, ENT (ear, nose, throat, neck, face), ophthalmology (each eye, both eyes, face) and general get their own. Paired areas (knee, hand…) are one entry with a right/left switch, filed as `knee_r`/`knee_l`. Packs without their own list use general.
- **Tier 1** (native work): Dental (findings per tooth or area written freely, the clinic's own condition list, per-tooth plan, X-rays per tooth, lab work) and Physio (packages, assessments, progress charts, exercise sheets).
- **Tier 2** (config only): dermatology, aesthetics/laser, GP/family, pediatrics, internal medicine, OB/GYN, ENT, ophthalmology, orthopedics, cardiology, urology, nutrition, speech/occupational therapy, "Other" (general).
- Psychiatry and psychology/counselling are out of scope.

## Booking rules (online)

Clinic settings: on/off; which services and practitioners are bookable; minimum notice (default 2h); how far ahead (default 30 days); auto-confirm vs needs approval; buffer between appointments. Show prices to patients (default on): when off, the server leaves service prices out of the public booking page and the change/cancel link, so they never reach the browser. Each clinic's switch lives in its own `clinics.settings.booking`; only that clinic's owner can change it.

- Public management links and calendar downloads expire at the scheduled end of the visit, including after a move. Before expiry the minimum notice period still governs changes and cancellation. Invalid and expired links reveal no visit details.
- Slots = working hours − existing appointments − blocks/breaks − buffers, at the service's duration.
- The patient gives name + phone. If the phone matches an existing patient, link the booking; otherwise create a patient with `source = online` for reception to verify. No patient accounts.
- Anti-abuse: Turnstile + a rate limit per phone and per IP, and at most 2 future online bookings per phone.

## Money and time

Finance ranges include both dates in Amman. This week begins Saturday and ends today. Reports and CSV use the same interval. Doctor shares apply the rate in effect in each visit’s month. The rate editor and recurring bills use the final selected month. Outstanding balances and today’s cash remain current snapshots.

- **Money**: integer **fils** (`bigint`), 1 JD = 1000 fils. Never floats. Shown as `٣٥ د.أ` (fils shown only when non-zero: `٣٥٫٥٠٠ د.أ`). Prices are **tax-inclusive**. Store the tax portion on the invoice once the accountant confirms the rule (PLAN §10–11, `TODO(legal)`).
- **Discounts** need `payments.discount` and stay within the member's limit, a percentage of what is being collected (this visit, or everything owed); staff may type them as an amount or a percentage, the server checks the amount. «Forgive the rest» is a discount equal to the unpaid part, so it follows the same limit (owner and accountant: no limit); with nothing paid it closes the bill with no payment. Discounts are spread over the open invoices oldest first, like payments. Each one is audited with the amount and reason.
- **Doctor's price** (decided 2026-12-19): whoever holds `payments.discount` with a limit may set what the patient pays for the unpaid amount of their own visits, and of package or plan bills of their patients («تحديد السعر»: Today › finished and unpaid, and the patient record). **No percentage limit** there. The difference is a discount, audited with their name; no money moves, money already paid is never touched, and it can't be undone. A visit billed before a discount can't be un-ended (`invoices.discounted_at`). Taking `payments.discount` away from a role switches it off. **It is also part of collecting** (2026-12-20): the payment window's «تحديد السعر أو خصم» takes what the patient pays (or JD off, or %), with the same no-limit rule on the member's own work (every discount is listed in Finance › «الخصومات» with who and why, for full finance access) and the note optional for them; a doctor who may collect gets only «تحصيل».
- **Where money is collected:** Today, the patient panel, and the patient balances list (`/finance/debts`, «تحصيل» on each row, for members with full `finance.view` and `payments.collect`). The list is the accountant's way to take payments: they can't open Today or patients, and names there link to the patient only for members with `patients.manage` (2026-12-20).
- **Receipts** cover one collection: a payment spread over several invoices is one receipt (its rows share the patient, the person and the time).
- **Deleting a receipt** (`payments.delete`; owner and co-owner by default, grantable to another role; decided 2026-12-07): from the receipt page or the patient's account, with a required reason. The whole receipt goes (every payment row of the collection), never a single row. Two choices: **reopen**: the bills it paid go back to issued or part-paid and the patient owes that money again; **with bill**: the bills are voided too and the patient owes nothing. *With bill* is offered only when the receipt is the only money on every live bill it paid and no session of a package sold on them was used (an unused package is cancelled with the bill). It is never a real DELETE: the rows get `deleted_at`, `deleted_by`, `delete_reason`, and every total (cash box, finance month, CSV, patient account, doctor shares) ignores them; the audit log keeps `payment.delete` (and `invoice.void` per voided bill) with the amount and reason. A cash box that was already closed stays closed: its expected cash is always what the books say now, so the deleted cash shows as a difference. Deleting can't be undone: the clinic collects again. `TODO(legal)`: whether deleting a receipt after the day's close is acceptable under the sales-tax rules.
- **Time**: store `timestamptz` in UTC. Display and schedule in the branch timezone (`Asia/Amman`). Use the tz database, never fixed offsets. Working hours are local wall-clock times.
- **Phones**: store E.164 (`+962791234567`), display local format (`0791 234 567`), search by the last 9 digits. The same boxes also find a whole file number (listed first).

## Removing record entries

Anything on a patient's record can be removed except prescriptions, which keep their own void: notes, forms, tests and lab orders, files and progress photos, tooth findings, body findings, exercises, treatment plans and plan items (`src/features/records/removal.ts`).

- **Who:** the owner (anyone with `settings.manage`) removes any entry; anyone else removes only what they wrote. Both need write access to that patient's record, so read-only sessions can't.
- **A reason is required** (up to 200 characters). Signed notes and forms can be removed too; the database still refuses any other change to them (`0065_record_removal.sql`).
- **Never a real delete:** the row gets `deleted_at`, `deleted_by` and `delete_reason` and disappears from every screen and list. A note's or form's corrections go with it, and so do the Progress readings a form wrote.
- **Restoring:** only the owner sees «المحذوفة (n)» at the foot of a tab and can restore an entry; its corrections and readings come back with it.
- **Audit:** `record.remove` and `record.restore` with the entry's kind and id. The reason stays on the row, never in the audit log, because it can describe the patient.

## Audit events (must be written)

Viewing a patient's panel or record · viewing a patient's account (`patient.account.view`) · creating/editing/signing clinical notes, chart entries and treatment plans · uploading or viewing files · record entry removed or restored · invoice void · discounts · payment collected or refunded · receipt deleted (`payment.delete`) · cash box closed (with any difference) or reopened (`cashbox.reopen`, reason and the old count) · a step undone (`appointment.undo`) · role or permission changes (`role.default_update`, `role.default_reset` for a clinic's edit of a default role; `member.role`) · member invited/disabled · settings changes · data export · clinic status transitions · a test clinic's data cleared (`clinic.data_cleared`, by the operator script; counts only) · super-admin support access (with reason and mode: `support.start` view, `support.start_edit` edit, `support.enter`, `support.end`; changes made under an edit grant carry `actor_role = platform_support`) · WhatsApp connect/disconnect.

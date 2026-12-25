> **Update 2026-12-25:** a clinic edits its message texts only while it sends by hand; under automatic sending only the platform admin does, in super-admin. Clinics keep the timing choices. Anything below about owners editing the wording is history.

> **Status 2026-12-22:** built. Outbound only (owner's decision): reminders and after-visit follow-ups through Mersal's send-template call, with two standard templates every clinic creates by hand. Mersal documents no template submission, delivery reports, replies or message id, so the parts of this plan about approval of clinic wording, webhooks and buttons are not used. No real message has been sent yet; nothing is deployed. Current steps: docs/RUNBOOK.md.

# Automatic WhatsApp reminders and follow-ups: detailed plan

Status: **plan only, nothing built** (written 2026-12-21). Provider: **Mersal** (mersalapp.com). Steps 1 and 2a do not depend on Mersal and can start now. Steps 2b to 4 are blocked until Mersal sends its API docs (see §12).

Read with: `docs/ARCHITECTURE.md` › WhatsApp and Jobs, `docs/DOMAIN.md` › Reminder message, `src/features/reminders/`, `src/server/jobs/index.ts`.

## 1. Goal and non-goals

**Goal.** A clinic can have its appointment reminders and post-visit follow-ups sent automatically on WhatsApp.
- The **platform owner** (super-admin) decides per clinic: `manual` or `automatic`.
- The **clinic owner** (and anyone they grant `messages.templates`) decides what is sent and when, for the reminder and for the follow-up.
- Staff and the patient see what happened: sent, delivered, read, failed.

**Non-goals (for this plan).**
- Marketing or bulk messages, chatbots, free-form two-way chat. Only the two business-initiated messages plus the patient's confirm/cancel/reschedule buttons.
- Sending from anything other than a template Meta approved (WhatsApp rule).
- Sending without the patient's WhatsApp opt-in (`patients.whatsapp_opt_in` and `appointments.reminder_opt_in`).
- Removing manual mode. It stays, always works, and is the fallback.

**Anti-goals.** Do not add a server that someone has to maintain; do not add a paid service without recording its monthly cost in `PLAN.md` §10; do not let a send failure lose a reminder.

## 2. What exists today (verified in the repo, 2026-12-21)

- `messages` table (`src/server/db/schema/messages.ts`): `appointment_id`, `patient_id`, `template_key`, `channel` (`api|manual`), `status` (`scheduled|sent|delivered|read|failed|pending_manual|sent_manual`), `meta_message_id`, `error`, `sent_at`, `sent_by`; unique `(appointment_id, template_key)`; RLS; platform count view.
- `whatsapp_connections` table: `waba_id`, `phone_number_id`, `token_encrypted` (AES-256-GCM via `src/server/secrets.ts`, key `WHATSAPP_TOKEN_KEY`), `status`; unique per clinic; RLS. Not used yet.
- Reminder (manual): daily pg-boss job `reminders.daily` at 16:00 Asia/Amman builds tomorrow's `pending_manual` rows (`ensureReminders` in `src/features/reminders/service.ts`); staff open a `wa.me` link and confirm.
- Follow-up (manual): Today › «متابعة» (`src/features/reminders/follow-up.ts`): finished visits, preview, amount tick, `wa.me` link, `visit_followup` row.
- Four editable texts in `clinics.settings` (`reminderText`, `followupText`, `followupNextLine`, `followupMoneyLine`), validated in `custom-text.ts`; permission `messages.templates`.
- Super-admin clinic page (`src/features/admin/clinic-detail.tsx`, `actions.ts`, `service.ts`) already has per-clinic controls (status, limits, contact, payments); actions run through `runAdmin` with two-step login and audit.
- `docs/DOMAIN.md` mentions a `reminder_rules` table that was **never created**. This plan replaces it (§5.1).
- No webhook route exists (`src/app/api` has `admin`, `auth`, `book`, `finance`, `logo` only).

## 3. Decisions (mine, to be confirmed in the chat)

| # | Decision | Why |
|---|---|---|
| D1 | Mode is a column on `clinics`, set only by the super-admin | The platform pays or arranges the provider relationship and must control rollout and cost. |
| D2 | Timing and message choices live in `clinics.settings.messaging` (zod-validated JSON), not a new table | Two messages, a handful of fields. A table is speculative. Keeps "boring and small". |
| D3 | Wording stays the four existing texts; in automatic mode they become **template bodies** that Meta must approve | WhatsApp only lets a business start a chat with an approved template. |
| D4 | Until a new wording is approved, the **last approved** wording keeps being sent | A pending or rejected edit must never stop reminders. |
| D5 | In automatic mode the remaining amount is a setting (`never` default, or `when owed`), not a per-message tick | No staff member is there to tick. |
| D6 | Failed automatic messages fall back to the manual list | Nothing is lost; matches rule 7 in CLAUDE.md. |
| D7 | One provider adapter (interface + Mersal implementation + a fake for tests) | Mersal is unproven; keeps the option to go to Meta directly. |
| D8 | Quiet hours default 21:00 to 08:00 Asia/Amman, owner-editable | Patients should not be messaged at night. |
| D9 | In manual mode only the "days before" choice and on/off apply | Hour-level timing needs an automatic sender. |
| D10 | **Each clinic sends from its own WhatsApp number** (owner's decision, 2026-12-21). No shared TebbDesk sender | Patients recognise their clinic; keeps CLAUDE.md rule 7. Consequence: one connected number per clinic, so Mersal must price per number (open question 2) and every clinic goes through number onboarding (open question 3). |

## 4. Mode and who controls what

| Thing | Super-admin | Clinic owner / `messages.templates` | Reception, doctors |
|---|---|---|---|
| Mode manual/automatic | sets | sees (read only) | see in the lists |
| Connect / disconnect number, test send | yes | no | no |
| On/off, timing, quiet hours | no | yes | no |
| Wording, amount setting | no | yes | no |
| Send by hand in manual mode | n/a | yes | yes (existing permissions) |
| See delivery status | yes (counts and failures) | yes | yes (own scope) |

Automatic needs a connection with `status = connected`; the switch is disabled with the reason shown until then. Switching back to manual is always allowed (pending automatic rows move to the manual list, §7.6).

## 5. Data model (one migration, `drizzle/0075_whatsapp_automation.sql (the number may move)`)

### 5.1 Columns and settings

- `clinics.whatsapp_mode text not null default 'manual' check (whatsapp_mode in ('manual','automatic'))`. Written only by the platform role (grants migration: `app_user` gets no UPDATE on this column; the platform role does, like the plan and limits columns; check how `setLimits` is granted and copy it).
- `clinics.settings.messaging` (zod `messagingSettingsSchema`, defaults applied on read):
  ```
  reminder: { enabled: true, first: { daysBefore: 1, at: "16:00" } | { hoursBefore: 24 },
              second: null | { hoursBefore: 2 } }
  followup: { enabled: false, delay: { hoursAfter: 1 } | { nextMorning: "09:00" },
              includeNextVisit: true, amount: "never" | "when_owed" }
  quietHours: { from: "21:00", to: "08:00" }
  ```
  Choices in the UI are a fixed list (1 day, 2 days, 3 hours, 2 hours, 1 hour; follow-up 1 h, 3 h, next morning), stored as numbers. No free typing of times except the time of day.
- `messages`: add `due_at timestamptz`, `attempts int not null default 0`, `next_attempt_at timestamptz`, `provider_template text`, `wording_hash text` (which approved wording was sent), `delivered_at`, `read_at`, `error_code text`. Extend the TS union with `cancelled` and `skipped` (the column is plain text, so no enum change). Index `(clinic_id, status, due_at)` for the dispatcher.
- Template keys (the unique `(appointment_id, template_key)` stays): `appointment_reminder_24h` (first reminder, existing key kept so history stays valid), `appointment_reminder_2` (second), `visit_followup` (existing).

### 5.2 New tables (each with `clinic_id`, `tenantIsolation()`, an index starting with `clinic_id`, and a case in `rls.test.ts`)

- `whatsapp_templates`: `id`, `clinic_id`, `kind` (`reminder|followup`), `language` (`ar`), `wording_hash`, `body` (text with `{{1}}..{{n}}`), `variable_order` (jsonb: which placeholder is `{{n}}`), `provider_template_name`, `status` (`draft|pending|approved|rejected|paused`), `rejected_reason`, `submitted_at`, `decided_at`. Unique `(clinic_id, kind, wording_hash)`. One `approved` row per kind is "current" (latest `decided_at`).
- Extend `whatsapp_connections` (it is unused, so this is safe): `provider text not null default 'mersal'`, `external_account_id text`, `display_phone text`, `last_checked_at`, `last_error`. Keep `waba_id` / `phone_number_id` nullable if Mersal does not expose them (decide when the docs arrive). Statuses stay `connected|revoked|error`.

### 5.3 Platform-level (no RLS, like `rate_limits`)

- `provider_events (provider text, event_id text, received_at, primary key (provider, event_id))`: webhook dedupe. Holds no patient data; purge after 30 days in the nightly lifecycle job.

### 5.4 Grants

`messages` keeps its current grants (no DELETE for `app_user`, as medical-adjacent). `whatsapp_templates`: INSERT/UPDATE for `app_user`, no DELETE (history). `provider_events`: INSERT/SELECT for the webhook role only.

## 6. Provider adapter (`src/server/whatsapp/`)

```
provider.ts   interface WhatsAppProvider {
                sendTemplate(conn, { to, templateName, language, variables[] }) → { providerMessageId } | ProviderError
                submitTemplate(conn, { name, language, category: "utility", body }) → { providerTemplateId }
                templateStatus(conn, name) → pending|approved|rejected(+reason)
                checkConnection(conn) → connected|error(+reason)
                verifyWebhook(headers, rawBody) → boolean
                parseWebhook(rawBody) → ProviderEvent[]   // status | button_reply | template_status
              }
              ProviderError = { retryable: boolean; code: string }   // 429/5xx/network = retryable; invalid number, opt-out, template not approved = permanent
mersal.ts     the implementation (written when the docs arrive; every method is a thin fetch with zod-parsed responses)
fake.ts       in-memory provider for unit tests and an HTTP stub for e2e
index.ts      getProvider(conn.provider)
```
- Token decrypted only inside `getProvider` calls, never logged, never returned to the client.
- Every outgoing call has a timeout (10 s) and no patient text in error messages or Sentry (ids only).
- New env vars (validated in `src/server/env.ts`, optional so manual-only deployments keep working): `MERSAL_API_BASE_URL`, `MERSAL_WEBHOOK_SECRET` (on/off is per clinic, on its super-admin card; there is no switch for all clinics). Names are placeholders until the docs arrive. Document them in `docs/ARCHITECTURE.md` env list.

## 7. Behaviour

### 7.1 Planner (creates rows)

pg-boss queue `messages.plan`, every 5 minutes (also run once on mode switch). For each clinic with `whatsapp_mode='automatic'` and a connected number and a status that may send (`trial|active|past_due`):

**Reminder.** For appointments in the next 3 days that are `booked|confirmed`, not pending approval, not deleted, with both opt-ins: compute `due_at` for the first and second slot from the clinic's settings. Then:
1. Apply quiet hours: if `due_at` falls inside quiet hours, move it to the quiet end.
2. If the moved `due_at` is later than `starts_at − 30 min`, or `now` is already past `starts_at`, record the row as `skipped` (reason `too_late`) so it is visible and not re-planned.
3. Insert `status='scheduled'`, `channel='api'`, `due_at`, with `on conflict (appointment_id, template_key) do nothing`.
4. A booking made after the slot's time (for example booked an hour before the visit with a 1-day slot) gets no first reminder; it is `skipped` (`booked_late`). The second slot still applies if in time.

**Follow-up.** For appointments with `ended_at` set, status completed, not undone, patient opted in: `due_at = ended_at + delay` (or the next morning at the chosen time), then quiet hours as above. Skip if the visit ended more than 24 h ago when the feature was switched on (no back-sending to old visits).

### 7.2 Dispatcher (sends rows)

pg-boss queue `messages.dispatch`, every minute. One transaction per batch of up to 50 rows:
1. Claim: `select … where channel='api' and status='scheduled' and due_at <= now() and (next_attempt_at is null or next_attempt_at <= now()) order by due_at limit 50 for update skip locked`.
2. Re-check at send time (state may have changed): appointment still active and not moved (compare the stored `due_at` plan to the current start; if the start moved, cancel the row and let the planner create a new one), opt-ins still true, clinic still allowed to send, global kill switch on, connection `connected`. Otherwise `cancelled` with a reason.
3. Build variables from the approved template's `variable_order` (patient, clinic, doctor, date, time, plus follow-up fields). Amount line is computed now from the patient balance, only when the setting is `when_owed` and the balance is above zero. Dates are numeric in Arabic digits via `src/lib/format.ts`.
4. Call `sendTemplate`. Success: `status='sent'`, `meta_message_id` (the provider id), `sent_at`, `wording_hash`. Retryable error: `attempts+1`, `next_attempt_at = now + 2^attempts minutes`; after 3 attempts treat as permanent. Permanent error: §7.6 fallback.
5. If there is no approved template of that kind, do not send: leave the row `scheduled` and show the owner "waiting for WhatsApp approval"; after the visit has passed, mark it `skipped` (`no_template`).
6. Audit nothing per message (volume); audit mode changes, connection changes and template submissions (§9). Counts go to the admin clinic row.

### 7.3 Webhook (`src/app/api/webhooks/whatsapp/route.ts`)

- Read the raw body, `verifyWebhook` (HMAC with `MERSAL_WEBHOOK_SECRET`, constant-time), reject otherwise with 401. Rate limit by IP like the booking API. Respond 200 fast; work after verifying.
- Dedupe by `(provider, event_id)` in `provider_events`; replays do nothing.
- Resolve the clinic from the provider message id (`messages.meta_message_id`) using a narrow platform-level lookup, then continue inside `runAsTenant` for that clinic only.
- Status events move the row forward only (`sent → delivered → read`, any → `failed`); never backwards (out-of-order events are ignored). Failure code is stored in `error_code`, not the patient's number.
- Button replies map to appointment transitions with the existing state machine: `confirm` → booked→confirmed; `cancel` → cancelled (audit actor "patient via WhatsApp"); `reschedule` → add a flag so reception sees "patient asked to reschedule" in Today; nothing is moved automatically. Only act if the appointment is still in a state the transition allows and the message belongs to it.
- Template status events update `whatsapp_templates` (approved/rejected with reason).
- Unknown event types are stored nowhere and answered 200.

### 7.4 Template approval flow

- Saving wording in automatic mode: validate as today, compute `wording_hash`, map placeholders to `{{n}}`, upsert a `whatsapp_templates` row `draft`, then submit (`submitTemplate`, category utility, Arabic) and set `pending`. The wording page shows "Waiting for WhatsApp approval (usually minutes to a day)" and which wording is **currently being sent** (the last approved).
- Approved: becomes current. Rejected: show Meta's reason in plain words, keep the old approved wording, let the owner edit again.
- Guidance on the page: keep the follow-up a thank-you/service message, no offers, no links, no promotional words, so Meta does not reclassify it as marketing (about four times the price) or reject it.
- In manual mode the wording is used directly (no approval) as today. Switching a clinic from manual to automatic creates and submits templates for its current wording, then waits.

### 7.5 Appointment changes

- Moved or cancelled appointment: pending `scheduled` rows for it become `cancelled`; the planner recreates for the new time. A `confirmed` appointment moved resets to booked (existing rule), and any reminder already sent becomes pending again (DOMAIN rule): a **new** row is allowed by making the unique key include the slot's start (`template_key` stays, add `slot_starts_at` to the unique index) or by deleting-then-recreating. **Decision to make in step 2a:** extend the unique index to `(appointment_id, template_key, slot_starts_at)`; needs the manual list to keep working.
- Visit undone (`appointment.undo`): a `scheduled` follow-up for it is cancelled.
- Patient withdraws WhatsApp consent: all their `scheduled` rows are cancelled.

### 7.6 Fallback and switching

- Permanent failure (invalid number, patient blocked the business, template rejected/paused): `channel='manual'`, `status='pending_manual'` for reminders still before the visit, so reception sees it in «تذكيرات للإرسال» with a note "automatic sending failed". Follow-ups that failed appear in «متابعة» the same way. `error_code` is kept.
- Switch automatic → manual: all `scheduled` api rows become `pending_manual` manual rows (if still useful) and the planner stops. Switch manual → automatic: planner starts; already-sent manual rows stay and block duplicates through the unique key.
- Connection error (`checkConnection` fails, token revoked): connection `status='error'`, mode stays `automatic` but sending pauses, rows stay `scheduled` and, once within 2 hours of the visit, fall back to manual. The super-admin row shows a red "connection error"; the owner sees a one-line warning.

## 8. Screens

All strings in `messages/ar.json` and `en.json`, Arabic RTL first, logical CSS, all states (loading, empty, error, validation, saving, disabled, offline). A canvas or lab page with two or three variants of the settings page is built **before** the real one (CLAUDE.md "show, don't describe").

**8.1 Super-admin, clinic page, new card «واتساب».** Shows: mode (two radio buttons «يدوي» / «تلقائي»), connection state (connected with the display number / error with reason / not connected), «ربط الرقم» form (fields depend on Mersal's onboarding: §12), «إرسال رسالة تجريبية» to a number the admin types (a fixed test template, no patient data), counters for the last 7 days (sent, delivered, read, failed), the last error. Changing mode asks for confirmation and writes an audit event. Automatic is disabled until connected, with the reason beside it. The clinics list gets the existing WhatsApp column value changed from the fixed word "manual" to the clinic's real mode.

**8.2 Owner, `/settings/reminders` (rename the page «رسائل واتساب»).** Top card: status line: «الإرسال: يدوي» (with a short line "to send automatically, contact TebbDesk") or «تلقائي: متصل برقم 07…», plus a warning row if the connection has an error. Then two cards, **التذكير** and **رسالة المتابعة**, each with:
- an on/off switch;
- «متى» with plain dropdowns: reminder «قبل الموعد بـ [يوم | يومين | ٣ ساعات | ساعتان | ساعة]» + «تذكير ثانٍ (اختياري) [بدون | ٣ ساعات | ساعتان | ساعة]»; follow-up «بعد انتهاء الزيارة بـ [ساعة | ٣ ساعات | صباح اليوم التالي]»; in manual mode the hour choices are disabled with the note from D9;
- «ماذا» the wording box with field chips, live preview and the approval badge (§7.4); follow-up also «أضف موعد الزيارة القادمة» and «المبلغ المتبقي: لا تضف | أضف إذا كان هناك مبلغ»;
- «حفظ» and «استخدام النص الافتراضي».
A shared card: «ساعات الهدوء» (from/to). A short "what happens next" sentence under the timing: «سيُرسل التذكير يوم الاثنين الساعة ٤:٠٠ م لموعد الثلاثاء ١٠:٠٠ ص» computed from the chosen settings, so the owner sees the effect.

**8.3 Delivery log** (`/settings/reminders/log`, `appointments.view_book`): last 14 days, one row per message: patient name, visit time, kind, status chip (scheduled, sent, delivered, read, failed, skipped, cancelled) with the reason in words, and for failed ones a «إرسال يدويًا» button that opens the manual flow. Doctors see only their own patients (existing scope helper). No message text and no phone number in the list.

**8.4 Today.** The existing tabs keep working; rows that were sent automatically show «أُرسلت تلقائيًا» with the status instead of the send button; failed ones show the manual button and the reason.

## 9. Permissions, audit, privacy

- Reuse `messages.templates` for wording, timing and the log's edit actions. No new key. Mode and connection are platform-only (no clinic permission), checked in `runAdmin`.
- Audit events: `whatsapp.mode.change` (from, to), `whatsapp.connect`, `whatsapp.disconnect`, `whatsapp.template.submit/approved/rejected` (kind and hash only), `settings.messaging.update` (field names, not texts), `whatsapp.test_send`. Per-message events are not audited (the `messages` table is the record) but webhook-driven appointment changes are audited with actor "patient via WhatsApp".
- Patient data: only ids in jobs and logs; no phone or text in Sentry (extend the existing scrub if needed); the amount line is off by default and the owner is told in the UI that it will appear in WhatsApp.
- Webhook: signature check, dedupe, rate limit, raw-body handling, body size cap, constant-time compare.
- Consent: sending needs the patient and appointment opt-ins as today. A patient replying STOP (or the provider's opt-out signal, if exposed) sets `whatsapp_opt_in=false` and cancels pending rows.

## 10. Build steps

Each step is one PR, ends with `pnpm lint && pnpm typecheck && pnpm exec prettier --check . && pnpm test && pnpm test:e2e` green and `pnpm build`, and is deployed only when the owner says so. Every step updates its docs in the same change.

### Step 1: mode switch and timing settings (no provider needed)
Files: new migration (next number after 0074: `clinics.whatsapp_mode`, grants), `src/features/messaging/settings.ts` (schema, defaults, `nextSendDescription`), `src/features/reminders/service.ts` (`ensureReminders` honours enabled and `daysBefore`; daily job builds for the right days), `src/app/[locale]/settings/reminders/page.tsx` (new cards, state line), `src/features/admin/{service,actions,clinic-detail,controls}.tsx` (mode control, disabled until connected so for now always manual), messages, `docs/DOMAIN.md`, `docs/DESIGN.md`, `PLAN.md` decisions row.
Acceptance: owner can switch reminder and follow-up on/off and choose days-before; manual list follows it; follow-up tab hides when off; super-admin can read the mode but Automatic stays disabled ("no connected number yet"); invalid settings are refused by zod; audit rows exist; a lab page with variants of the settings page was reviewed by the owner first.
Tests: settings schema unit tests (defaults, bad values), service tests (on/off, days-before 1/2/3), permission tests (owner yes, reception no, platform-only mode), RLS case unchanged, e2e: owner edits timing in ar and en, super-admin sees the mode card.

### Step 2a: engine with the fake provider (no Mersal yet)
Files: migration (`messages` columns, `whatsapp_templates`, `provider_events`, `whatsapp_connections` columns, unique-index change from §7.5), `src/server/whatsapp/{provider,fake,index}.ts`, `src/features/messaging/{planner,dispatcher,templates}.ts`, `src/server/jobs/index.ts` (two queues), RLS tests for new tables, env vars, kill switch.
Acceptance: with the fake provider and `WHATSAPP_SENDING_ENABLED=true` on a test clinic set to automatic, reminders and follow-ups are planned, sent once, retried on retryable errors, and fall back to manual on permanent ones; quiet hours, skip reasons, cancellation on move/cancel/undo/consent-withdrawn and the manual↔automatic switch all behave as §7; running the planner and dispatcher twice or concurrently never sends twice.
Tests (all against real Postgres): planner (offsets, quiet hours, too_late, booked_late, no back-sending, idempotency), dispatcher (success, retry then permanent, claim with two workers, stale appointment, no template, kill switch off, connection error), switch behaviour, RLS isolation per new table, template mapping (`{{n}}` order, hash stability).

### Step 2b: Mersal implementation and connection screen (blocked on §12)
Files: `src/server/whatsapp/mersal.ts` (+ recorded-response contract tests from the docs' examples), super-admin «ربط الرقم» form and test send, connection check job (hourly `checkConnection`), admin counters.
Acceptance: a test number connects, a test message arrives, token is encrypted and never shown, a bad token shows a clear error, disconnect stops sending and moves rows to manual.

### Step 3: webhook, delivery status, buttons
Files: `src/app/api/webhooks/whatsapp/route.ts`, `src/features/messaging/webhook.ts`, delivery log page, Today status chips, opt-out handling.
Acceptance: statuses advance only forward; button confirm/cancel change the appointment with an audit row; replays and bad signatures change nothing; out-of-order events are safe.
Tests: signature (good, bad, missing), dedupe, ordering, each button against each appointment state, opt-out, cross-clinic isolation (event for clinic A's message cannot touch clinic B), e2e with an HTTP stub posting signed events.

### Step 4: template approval flow
Files: `templates.ts` submit/poll, the approval badge and guidance on the settings page, nightly poll of `pending` templates as a safety net for missed webhooks, switch manual→automatic creating templates.
Acceptance: edited wording shows pending, old wording keeps being sent, approved switches over, rejected shows the reason in plain Arabic and keeps the old one.

### Step 5: pilot and rollout
- Pilot on the demo clinic with Mersal's sandbox or a test number first, then one real, friendly clinic with the owner's agreement, automatic reminders only for one week, then follow-ups.
- Runbook page in `docs/RUNBOOK.md`: connect a clinic, switch mode, read the counters, kill switch (`WHATSAPP_SENDING_ENABLED=false` on Render stops all sending at once), what to do when Mersal is down (rows stay scheduled, fall back to manual within 2 h of the visit).
- Add Sentry tags `messaging.dispatch` and an alert on the failed share per clinic.
- Cost: record Mersal's fee and Meta's per-message rate in `PLAN.md` §10 before any clinic is switched on.

## 11. Cross-cutting checklist (every step)

- New tenant table: `clinic_id`, `tenantIsolation()`, index, `rls.test.ts` case, REVOKE where needed.
- Every server action checks `can()`; platform actions go through `runAdmin`.
- Zod at every boundary: settings, webhook payloads, provider responses, env vars.
- No hard-coded copy; Arabic first; dates numeric; times in Asia/Amman; money in fils.
- Docs updated in the same change: `docs/DOMAIN.md` (Reminder message states incl. `skipped`/`cancelled`, remove the `reminder_rules` row), `docs/ARCHITECTURE.md` (WhatsApp section rewritten for Mersal, env vars, jobs), `docs/DESIGN.md` (screens), `docs/RUNBOOK.md`, `docs/TRACKER.md`, `PLAN.md` (decisions log, §10 costs, §12 phase move).
- `docs/guides` (staff guides) get a short «الإرسال التلقائي» paragraph for owner and reception when step 3 ships.

## 12. Open questions (need answers; the first three block step 2b)

1. **Mersal API**: docs, authentication, send-template call, webhook format and signature, template submission, sandbox. Their pages only say "contact the team".
2. **Mersal price for many clinics**: public plans are about $99 to $150 per business per month, which breaks the "cost per clinic near zero" rule on a 20 JD plan. We need an API-only or reseller price per number.
3. **Connecting a number**: does one TebbDesk account manage many clinic numbers, and how does a clinic connect its own number (QR and coexistence through Mersal, or something else)? This decides the shape of the «ربط الرقم» form.
4. ~~Own number or one shared TebbDesk number?~~ **Decided 2026-12-21: each clinic's own number (D10).**
5. **Who creates and submits templates to Meta**: our code through the API (assumed here) or the clinic.
6. Opt-out signal: does Mersal expose STOP replies or block events?
7. Meta rates and categories: confirm a thank-you follow-up with an amount line is accepted as utility.

Known risks: Mersal may not expose template submission or status webhooks (then step 4 becomes manual: we submit templates by hand); a coexistence number disconnects after about 14 days of inactivity in the Business app (the connection check must catch this); Meta may reject wording (the design keeps the old wording running).

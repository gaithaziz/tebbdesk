# Architecture

How Tebbak is built. Principle: **one boring monolith, one database, no per-clinic infrastructure.** A new clinic should cost close to nothing until it stores files.

## Stack

| Concern | Choice |
|---|---|
| Language / runtime | TypeScript (strict), Node 24 LTS, pnpm |
| App | Next.js 16, App Router, server components + server actions, `output: "standalone"` |
| Database | Postgres (Neon, `aws-eu-central-1` Frankfurt), plain SQL features only |
| ORM / migrations | Drizzle + drizzle-kit |
| Auth | Better Auth, self-hosted in our DB: organization plugin (clinic membership), two-factor (TOTP) for owners |
| Validation | Zod |
| UI | Tailwind CSS (logical properties), shadcn/ui on Radix (restyled to our tokens), Lucide icons |
| i18n | next-intl: `ar` (default, RTL) and `en` |
| Charts | Hand-built SVG/CSS for tiles, sparklines and segmented bars; Recharts only for real charts (progress, finance) |
| Forms | React Hook Form + Zod; our own renderer for specialty JSON templates |
| Calendar | Our own day/week grid (CSS grid). Fallback: DayPilot Lite |
| Files | Cloudflare R2 (EU jurisdiction) via the S3 API, signed URLs |
| Jobs | pg-boss (Postgres-backed queue), running **inside the web app process** (started from `instrumentation.ts`) |
| Email | Resend through its HTTP API (no SDK), behind `sendEmail` in `src/server/email.ts`; without a key it prints to the console outside production and is off in production |
| WhatsApp | Meta Cloud API as a Tech Provider: Embedded Signup + coexistence |
| Hosting | **Fully managed, no server to run.** App on **Render** (Frankfurt, one web service from our Dockerfile, auto-deploy from GitHub). Database on **Neon** (Frankfurt). Files on **R2**. Cloudflare for DNS and Turnstile |
| Cost guardrails | Neon autoscaling max **1 CU** with scale-to-zero when idle; Render plan fixed (Starter $7 → Standard $25); R2 storage capped by plan limits. Expected ~$20–50/month at 50 clinics (PLAN.md §10) |
| Errors | Sentry (`@sentry/node`, server side only, off without `SENTRY_DSN`; `src/server/monitoring.ts` keeps only the error type, stack and a route or action label, and drops messages, requests, users and breadcrumbs because database errors carry query values; a database error's title still shows its SQLSTATE code and fixed name, e.g. `error: 53000 insufficient_resources`) |
| Tests | Vitest (unit, permissions, RLS against real Postgres), Playwright (flows in AR + EN) |

**Not used, on purpose:** a self-managed server (nobody on the team runs ops), Vercel (per-seat pricing, no in-process jobs, less portable), a separate worker service, Redis, microservices, GraphQL, a separate API server, Kubernetes, paid UI kits, a database per clinic. Add one only with a written reason in `PLAN.md`.

## Repo layout (target)

```
src/
  app/
    (staff)/[locale]/…        # clinic staff app on <slug>.app.tebbdesk.com: today, calendar, patients, cashbox, finance, settings
    (booking)/[locale]/…      # public booking pages on <slug>.app.tebbdesk.com/book
    (admin)/[locale]/…        # super-admin on admin.app.tebbdesk.com
    api/
      webhooks/whatsapp/      # Meta webhook (signature-verified)
      uploads/                # signed upload URLs
  middleware.ts               # host → clinic slug / admin; locale; auth gate
  features/
    today/  calendar/  patients/  appointments/  billing/  finance/
    packs/dental/  packs/physio/  packs/generic/
    booking/  reminders/  settings/  admin/
      └── each: components/, actions.ts, queries.ts, schemas.ts
  server/
    db/            # drizzle client, schema/, withTenant(), migrations/
    auth/          # Better Auth config
    permissions/   # keys, default role matrix, can()
    audit/         # audit(event)
    storage/       # S3 client, key builders, signed URLs
    whatsapp/      # Cloud API client, templates, webhook handlers
    jobs/          # pg-boss setup + job handlers
    env.ts         # Zod-validated env
  components/ui/   # shadcn components, restyled
  lib/             # formatting (dates, money, phone), i18n helpers
messages/ar.json, messages/en.json
tests/ (e2e)       # Playwright
docker-compose.yml # local Postgres + S3Mock
```

## Multi-tenancy

1. **Resolve the tenant.** `middleware.ts` reads the host: `<slug>.app.tebbdesk.com` → clinic slug; `admin.app.tebbdesk.com` → super-admin. Unknown slug → 404.
2. **Check membership.** The session user must be an active member of that clinic. Load `member` (role, practitioner flag, branches, limits) once per request.
3. **Scope the database.** All tenant queries run inside `withTenant(clinicId, fn)`, which opens a transaction and runs `SET LOCAL app.clinic_id = '<uuid>'`.
4. **Enforce with RLS.** Every tenant table has `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` and a policy `clinic_id = current_setting('app.clinic_id')::uuid` for select/insert/update/delete.
5. **Custom roles (phase 5).** A clinic can make its own roles (`clinic_roles`, RLS); a member's custom grants are loaded by `getStaffContext()` and recorded per member (`src/server/permissions/custom-grants.ts`) before any check of that request, so every `can()` call, even one given only `{ id, role }`, uses them. The owner is never customised.
6. **Branch in use (phase 6).** `withTenant` also sets `app.branch_id` from the branch cookie; `currentBranch(tx)` (`src/server/branch.ts`) returns it only when it is a live branch of the clinic (RLS scopes the lookup), else the oldest branch. Code that needs a branch (hours, rooms, new appointments and blocks, the cash box, the appointment list) calls it; jobs and tests without a request get the first branch.
7. **Use separate DB roles.** `app_user` (RLS enforced) for the app; `migrator` for migrations; `platform_admin` for super-admin queries that span clinics. Those queries live only in `features/admin` and are audited. For counts and reports it may read only non-personal columns: `patients` (clinic_id, created_at, deleted_at), `files` (clinic_id, size_bytes, deleted_at), `appointments` (clinic_id, created_at, starts_at, source, status, deleted_at) and `messages` (clinic_id, status, sent_at, created_at) (migrations 0018 and 0050), never a name, phone, note or message text; `access.test.ts` checks it.
6. **Prove it with tests.** Every tenant table gets an isolation test in CI.

RLS is the safety net; permission checks (`can()`) are the business rules. Both are required.

## Auth and permissions

Built (2026-11-29):

- **Better Auth** (`src/server/auth.ts`, lazily created): email + password, **no self sign-up** (`disableSignUp`; staff are created by the owner or the platform), passwords ≥ 10 characters (scrypt). Tables `users`, `sessions`, `accounts`, `verifications`, `rate_limits` (`schema/auth.ts`, platform-level, no RLS). No SMS/WhatsApp login codes (they cost money).
- **Per-subdomain sessions:** the cookie (`tebbak.session_token`) stays on the clinic's own subdomain; no cross-subdomain cookies. `baseURL.allowedHosts` = `APP_BASE_DOMAIN` and `*.APP_BASE_DOMAIN`. Sessions last 12 hours (reception computers are shared), refreshed hourly.
- **Sign-in goes through `/api/auth/sign-in/email` from the browser** (`features/auth/login-form.tsx`, Better Auth client), so Better Auth's rate limit applies: 5 attempts per minute per IP, stored in Postgres. Server-side `auth.api.*` calls skip rate limiting, so never build sign-in as a server action.
- **Gates:** `src/proxy.ts` sends visitors without a session cookie on a clinic subdomain to `/login` (fast, no DB). The real check is `getStaffContext()` (`src/server/session.ts`): clinic from Host → session → clinic status (active/past_due/read_only may sign in; `trial` too, for old rows) → **active** membership via `withTenant()` (RLS). Results: `ok`, `signed_out`, `no_clinic`, `clinic_closed`, `not_member`.
- **Membership** is our own `members` table (no Better Auth organization plugin): `user_id`, `role`, `is_practitioner`, `status` (invited/active/disabled).
- `server/permissions`: permission keys and the default matrix from `docs/DOMAIN.md`, plus `can(member, key, ctx)` with scopes ("own") and limits (discount %), and `navFor(member)` for the role-based menu.
- **Every staff page and server action:** `getStaffContext()` → continue only on `kind: "ok"` → Zod input validation → `can()` → `withTenant()` → `audit()` where DOMAIN › Audit requires it.
- **Two-step login (TOTP)**, built 2026-11-29 with Better Auth's `twoFactor` plugin (table `two_factors`, `users.two_factor_enabled`):
  - **Required for owners** (`permissions/two-factor.ts`); everyone else may turn it on at `/account/security`. An owner without it gets `kind: "needs_two_factor"` and is sent to the setup page, which has no menu, until it's done.
  - Setup: confirm password → scan QR (`qrcode`, drawn in the browser) or type the key → confirm a code → save 10 single-use emergency codes (print/download, must tick "saved").
  - Sign-in: password → 6-digit code, or an emergency code; optional "remember this computer for 30 days" (warned against on shared reception computers).
  - Secret and emergency codes are stored encrypted with `BETTER_AUTH_SECRET`; 10 wrong codes lock the account for 15 minutes (plugin defaults).
- **Rate limits and the visitor's address** (security audit F1, 2026-12-01): the address is read only from `X-Forwarded-For`, counted from the right by `CLIENT_IP_HOPS` (`src/lib/client-ip.ts`); `cf-connecting-ip` and `x-real-ip` are never trusted because a visitor can send them. `/api/auth` goes through `guardAuth` (`src/features/auth/guard.ts`), which replaces the library's address header with ours and adds a per-account limit: 10 wrong passwords per email in 15 minutes, from any address (only failures count). Booking limits use the same address rule.
  - Lost phone with no emergency codes: the super-admin resets it after confirming identity (to build with the super-admin console; audited).
- **Staff invitations and password reset by email** (M1.4, built 2026-12-01): single-use links in `auth_tokens` (platform table, only the SHA-256 is stored; invitation 72 hours, reset 1 hour; a newer link of the same kind cancels the older one; consumed atomically). The owner's "Add a member" form sends an invitation when email is available (the person chooses their own password; the account starts with a random password nobody sees); otherwise it falls back to the one-time password. "Forgot your password?" on a clinic's sign-in page asks for an email and always answers the same way; a link is sent only to an active member of that clinic (3 per email and 5 per address an hour). Setting a password signs the person out everywhere, keeps two-step login as it was, and is audited (`member.invite_accepted`, `member.password_reset`). Server actions can't read the page language themselves (`getLocale()` is not supported in them), so the forms send it. The super-admin has no email reset: it is recreated with `pnpm db:create-admin` or two-step reset by another admin.
- **Changing a login email** (2026-12-26): only the platform admin, from a clinic's team list (Account recovery) or for any account by its current email on the console's settings page (`changeEmail`, `features/admin/service.ts`). Password, two-step login and open sessions stay; unused invitation and reset links are cancelled (migration 0078 lets `platform_admin` mark them used, nothing else). Audited as `user.email_change` with both addresses, once per clinic the person belongs to. Nobody is emailed about it.
- **Sign-in, sign-out and setup finish with a full page load** (`window.location.replace`), not `router.replace`: Next 16 keeps visited pages alive in the background, so typed passwords and codes would otherwise survive for the next person on a shared computer.
- **Never `redirect()` from a server action into a localized page:** `next/root-params` isn't available while an action renders, so next-intl can't find the locale and the page 404s. Sign-out is a client button calling `/api/auth/sign-out`.

Super-admin sign-in (built, M1.1): `admin.<domain>` uses the same Better Auth login. `getAdminContext()` (`src/server/admin-session.ts`) checks the session against `platform_admins`, read through the separate **`platform_admin` DB role** (`DATABASE_URL_PLATFORM`, `src/server/db/platform.ts`, imported only from `src/features/admin`). That role can read `platform_admins` and `users` and write/read platform events in `audit_log`; it has no grant on patients or members, and `app_user` has no access to `platform_admins`. Two-step login is always required for admins and the admin login never offers "remember this computer". Create the role outside migrations like `app_user` (docker init, CI step, Neon console).

Read-only clinics: every mutating server action goes through `runStaff` (`src/server/action.ts`), which refuses writes while `clinics.status = read_only` (reads stay allowed) and the staff shell shows a banner.

Not built yet:
- Staff invites and password reset (needs email: Resend). Until then the owner/platform sets passwords.
- **Before production:** behind Render's proxy, make sure Better Auth reads the client IP from `X-Forwarded-For` (`advanced.ipAddress`), otherwise every visitor shares one rate-limit bucket.

## Files

- A private R2 bucket. Keys: `clinics/{clinicId}/patients/{patientId}/{fileId}.{ext}` and `clinics/{clinicId}/branding/logo.{ext}`.
- Upload: the server issues a short-lived signed PUT URL after permission and storage-quota checks. The browser compresses images (max ~2000px, WebP/JPEG) before upload. X-rays are kept at original quality, with a size cap.
- Download: a signed GET URL (≤ 5 min), issued only after `can()` + an audit event.
- Locally, Adobe S3Mock serves the same S3 API (MinIO's images are no longer pullable). `src/server/storage` is the only code that talks to it; keys are ids plus a safe extension from an allow-list (jpeg, png, webp, pdf). Upload: `requestUpload` (permission + type/size limits, file row pending) → browser PUT → `confirmUpload` (storage HEAD must match the declared size). Result files of orders need `orders.results`; every view is audited (`file.view`).

## Jobs (pg-boss)

Built: pg-boss 10 (v12 needs Node ≥ 22.12) starts from `src/instrumentation.ts`; its schema is created by a migration run as the owner role (`0012_pgboss.sql`, from `PgBoss.getConstructionPlans`) so the app role needs no DDL rights, and `pgboss.create_queue` runs as its owner (`0014`). Queue `reminders.daily` (16:00 Asia/Amman) builds tomorrow's manual reminders for every clinic in trial/active/past_due. Jobs carry ids only. After upgrading pg-boss add a migration from `getMigrationPlans()`.


| Queue | Trigger | Does |
|---|---|---|
| `reminder.send` | Scheduled when an appointment is booked or changed (one job per offset in `reminder_rules`) | Sends the template if the appointment is still active and the clinic is connected; otherwise creates a `pending_manual` row |
| `reminder.reschedule` | Appointment moved or cancelled | Cancels or replaces pending reminder jobs |
| `clinic.lifecycle` | Daily cron (03:00 Amman) | Moves clinics between active/past_due/read_only/suspended (no trial); notifies owners |
| `export.clinic` | Owner or super-admin request | Builds a CSV + files ZIP and emails a signed link |
| `report.monthly` | Monthly cron | Pre-computes finance summaries (optional, only if queries get slow) |

pg-boss starts inside the web process from `src/instrumentation.ts` (`register()`, Node runtime only), so there's one service to pay for and run. Jobs are idempotent (safe to retry) and short (seconds). If jobs ever slow the web app down, move them to a Render background worker from the same image: no code changes beyond the entry point.

## WhatsApp

**Automatic sending (built 2026-12-22; outbound only, not yet tried with a real number).** Mersal's one call sends an approved template (`src/server/whatsapp/mersal.ts`); every clinic uses the same two standard templates, `tebbdesk_reminder` and `tebbdesk_followup` (docs/RUNBOOK.md). It offers no template submission, delivery reports or replies, so the approval states and webhook below are exercised only by the test fake. The platform owner sets each clinic to `manual` or `automatic` (`clinics.whatsapp_mode`, platform-only) and types the clinic's Mersal API key in the clinic page (stored encrypted (key derived from `BETTER_AUTH_SECRET`, or `WHATSAPP_TOKEN_KEY` if set), write-only, last 4 characters kept as a hint). The owner of the clinic picks timing under Settings › WhatsApp messages (`clinics.settings.messaging`). One pg-boss job `messages.tick` runs every minute: per automatic clinic `planClinic` writes `messages` rows with a `due_at` (`src/features/messaging/planner.ts`), then `dispatchClinic` sends what is due through the provider adapter (`src/server/whatsapp/`: `WhatsAppProvider` interface, `MersalProvider` stub with `ready=false`, `FakeProvider` for tests only). Business-initiated messages need approved templates, with one standard wording (clinics don't write any text): it becomes a template (`whatsapp_templates`, one row per wording hash); until it is approved the last approved wording is sent. Failures hand the message back to the manual list. Webhook: `/api/webhooks/whatsapp?provider=…` verifies the provider signature, dedupes in `provider_events`, finds the clinic through `provider_message_routes`, updates delivery state and handles confirm/cancel/reschedule buttons and opt-out. Plan and decisions: `docs/WHATSAPP-AUTOMATION-PLAN.md`. The Meta-direct notes below describe the earlier design and stay as the fallback option.

> **MVP: manual mode only** (built). Everything below about Meta, Embedded Signup and webhooks is Phase 2 (`PLAN.md` §12).

- Tebbak is a **Meta Tech Provider**. The clinic clicks "Connect WhatsApp", Meta's Embedded Signup links the clinic's own Business account and number, and coexistence keeps their WhatsApp Business app working on the same number.
- We store `waba_id`, `phone_number_id` and the **encrypted** access token (AES-256-GCM, key from env `WHATSAPP_TOKEN_KEY`).
- On connect we create our template library (AR + EN, utility category, variables `{patient} {clinic} {doctor} {date} {time} {map}`) in the clinic's account and track approval.
- Webhook (`/api/webhooks/whatsapp`): verify the `X-Hub-Signature-256`, dedupe by message id, map quick-reply payloads (`confirm`, `cancel`, `reschedule`) to appointment transitions, and record delivery statuses.
- The clinic pays Meta directly. We never send marketing templates.
- **Manual mode** needs no Meta: a «تذكيرات للإرسال» (reminders to send) list with `https://wa.me/<phone>?text=<prefilled>` links. It must always work.

## Security and privacy

- Patient data never goes into logs, URLs/query strings, analytics, Sentry payloads, emails' subject lines or test fixtures. Use IDs only.
- Encryption at rest (Neon, R2) + TLS everywhere. Daily backups + point-in-time restore (Neon). Rehearse a full restore before the first paying clinic.
- Rate limits on login, public booking and webhook endpoints. Turnstile on public booking.
- Security headers via Next config: built (nosniff, referrer, X-Frame-Options DENY, permissions policy, and a CSP limited to frame-ancestors/base-uri/form-action/object-src). The full CSP is set per request in `src/proxy.ts` from `src/lib/csp.ts` (runtime env: storage and Turnstile hosts): default-src, connect-src, img-src, frame-src and the rest are locked to our own origin, Turnstile and the file-storage host. `script-src` keeps `'unsafe-inline'` deliberately: Next's bootstrap and streamed page data are inline scripts, nonces need every page rendered per request (Cache Components can't), and a strict script-src was tried and left every page blank. SRI integrity hashes are on (`experimental.sri`). HSTS comes from Cloudflare.
- Super-admin support access: reason required, time-limited (30 minutes), audited, banner shown in the clinic. **Two modes, chosen each time** (2026-12-04, `support_grants.mode`, migration 0060): `view` is read-only; `edit` gives the owner's rights (everything the owner can do, including patients, clinical records and money). In edit mode every audit row written by a server action is marked `actor_role = platform_support` (`supportScope` in `src/server/audit.ts`, set by `runStaff`) with the admin's own user id, and the clinic's staff see a red banner saying support can make changes. Known limit: rows that keep a `created_by` member id record the clinic owner's membership (support acts as the owner); the audit log is the source of truth for who did it. Exports stay closed to support in both modes (data leaving the clinic). **Entering without a password** (2026-12-04, `src/features/admin/support-entry.ts`): sessions never cross subdomains, so «فتح العيادة» on the admin console asks for a one-use ticket (32 random bytes, only its SHA-256 stored in `auth_tokens` as kind `support`, valid 60 seconds, bound to the admin and the clinic, issued only while that admin has an open grant there). The browser opens `https://<slug>.<base>/support/enter#<ticket>`: the ticket is in the URL fragment, which is never sent to a server, so it can't reach logs, proxies or Referer headers, and the page strips it from the address bar at once. The page posts it to `/api/auth/support/enter` (a Better Auth plugin endpoint) on the clinic's own host, which uses it up atomically, checks the host is the clinic it was issued for, that the user is still a platform admin and the grant still open, then creates the session through Better Auth (signed, httpOnly, host-only, browser-session cookie, never refreshed) expiring with the grant, and audits `support.enter`. Ending or outliving the grant ends access even if the cookie remains. Ticket lookups are filtered by kind, so a support ticket can never be used as a password link (and the reverse).
- Data residency: EU (Frankfurt) **if the lawyer confirms it's allowed**; otherwise move to a Jordanian host (PLAN §11). Hence the portability rules below.

## Portability rules

- Plain Postgres only: a `pg_dump` / restore must be all it takes to move.
- Files only through the S3 API (R2 today, S3Mock locally, any S3-compatible store tomorrow).
- One Docker image; all config through env vars validated in `server/env.ts`; no host-specific runtime APIs.
- Jobs live in Postgres (pg-boss): no separate queue service.

## Environments and config

| Env | Where | Data |
|---|---|---|
| local | Docker Compose (Postgres + S3Mock) + `pnpm dev` | fake seed (Arabic demo clinic) |
| production | `*.app.tebbdesk.com`, Render (Frankfurt) + Neon main branch + R2 | real clinics |

Env vars (all validated): `DATABASE_URL`, `DATABASE_URL_PLATFORM`, `CLIENT_IP_HOPS` (default 1), `BETTER_AUTH_SECRET`, `APP_BASE_DOMAIN`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `RESEND_API_KEY`, `EMAIL_FROM`, `WHATSAPP_APP_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_TOKEN_KEY`, `WHATSAPP_FAKE_PROVIDER` (non-production only), `MERSAL_API_BASE_URL` (optional override; outside production nothing is sent to Mersal without it), `TURNSTILE_SECRET`, `SENTRY_DSN`.

## Deploy

1. **GitHub Actions** (`.github/workflows/ci.yml`): install → lint → typecheck → Vitest (with a Postgres service) → build. Playwright smoke tests join once flows exist.
2. **Render** builds the `Dockerfile` and deploys automatically on push to `main`, set to deploy only **after CI checks pass**. Migrations run in the CI deploy job (`scripts/migrate.ts` as the migrator role, secret `PRODUCTION_DATABASE_URL_MIGRATOR` in GitHub) **before** the deploy hook, so the owner database password is never in Render's environment. A failed migration stops the deploy; a failed deploy keeps the previous version running.
3. **Domains:** `app.tebbdesk.com`, `*.app.tebbdesk.com` and `admin.app.tebbdesk.com` are added as custom domains on the Render web service; Render issues and renews the certificates (wildcard included). In Cloudflare DNS, follow Render's wildcard instructions: the root domain must point to Render and stay **DNS-only (grey cloud)**, and `_acme-challenge` must not be proxied.
4. **No staging.** One environment, production. CI waits for an approval before each deploy; migrations must stay backward compatible (docs/RUNBOOK.md › Deploying).
5. **What a non-ops owner does:** create the accounts and payment methods, keep secrets in Render's environment settings (never in the repo), read Sentry alerts, and once before launch rehearse a Neon point-in-time restore (runbook to be written with the deploy step).

Moving hosts (e.g. to a Jordanian provider if required by law, PLAN.md §11) means the same Docker image + `pg_dump`/restore + an S3-compatible bucket, but that host would need someone to manage it.

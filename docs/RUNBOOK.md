# Runbook

How to run, deploy, back up and restore Tebbak. Anything marked **owner** needs an account or a decision only the owner can make; everything else is already in the repo.

## Environments

There is **no staging environment** (owner's decision, 2026-12-02): the first deploy is production, and a clinic's first real data goes in only after the checks below pass.

| | local | production |
|---|---|---|
| Address | `smile.localhost:3000` | `<clinic>.app.tebbdesk.com`, super-admin `admin.app.tebbdesk.com` |
| Database | Docker Postgres 17 (port 5433) | Neon `main` (Frankfurt) |
| Files | S3Mock | R2 bucket (EU) `tebbdesk-prod` |
| Data | fake (seed) | real |
| Service | `pnpm dev` | Render `tebbdesk-production` |

`render.yaml` describes both services. Secrets (`sync: false` values) are typed into Render's dashboard and never committed. Variables are listed in ARCHITECTURE › Environments, plus `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` (online booking stays **closed in production** until both are set).

Three database roles, created once in the Neon console (the migrations don't create roles): `app_user` (the running app, subject to row-level security), `tebbak_migrator` (owns the tables; migrations only), `platform_admin` (super-admin console only; explicit column grants, never BYPASSRLS).

## First-time setup (owner)

1. **Render** (Frankfurt): New → Blueprint → this repo. Add the secrets per service. Add the custom domains and, in Cloudflare DNS, follow Render's wildcard instructions (root domain DNS-only/grey cloud; `_acme-challenge` not proxied).
2. **Neon** (Frankfurt): project (branch `main` is production); create the three roles; cap autoscaling at 1 CU. Enable point-in-time restore (see Backups).
3. **R2**: one bucket (`tebbdesk-prod`) in the **EU jurisdiction**, private. CORS for signed uploads from the app origins (`PUT` and `GET`, headers `Content-Type`, `Content-Length`). **Lifecycle rule not created (2026-12-02):** R2 lifecycle rules match a fixed key prefix and cannot wildcard the middle of `clinics/*/exports/`; a rule on `clinics/` would delete patient files. The app already refuses downloads after expiry, but the expired zip stays in the bucket until something deletes it. **Open work:** an app-side cleanup job that deletes expired export objects, or a key layout with a top-level `exports/` prefix. Created 2026-12-02 via wrangler: buckets `tebbdesk-staging` and `tebbdesk-prod` (EU), CORS `GET`/`PUT` for `https://*.staging.tebbdesk.com` and `https://*.app.tebbdesk.com`. The wildcard origin is stored but not yet tested with a real browser preflight.
4. **Cloudflare Turnstile**: one widget for `app.tebbdesk.com` (covers every clinic subdomain); put the keys in Render.
5. **Sentry**: one project; `SENTRY_DSN` in Render.
6. **GitHub**: the secret `RENDER_PRODUCTION_DEPLOY_HOOK` (Render → service → Settings → Deploy Hook); an environment named `production` with a required reviewer.
7. Create the platform admin (the first super-admin) from your own machine: `ADMIN_EMAIL=… ADMIN_NAME="…" DATABASE_URL_MIGRATOR=<that environment's owner url> pnpm db:create-admin`. It asks for the password at a hidden prompt (12+ characters), refuses an email that already has a login, and prints no secret. Then sign in at `admin.<domain>` and set up two-step login. Never use `pnpm db:seed` on a real database (it refuses).
8. **Email and error reports (optional until needed):** `RESEND_API_KEY` and `EMAIL_FROM` (the sending domain verified in Resend with SPF, DKIM and DMARC) turn on staff invitations and "Forgot your password?"; without them owners hand out one-time passwords and the forgot link is hidden. `SENTRY_DSN` turns on server error reports (no patient data leaves: `src/server/monitoring.ts`). After setting `RESEND_API_KEY`, invite yourself from Settings → Team and open the link to prove delivery.
9. **Client address:** `CLIENT_IP_HOPS` is 1 when Render receives visitors directly (the DNS-only setup above). Set it to 2 only if you later put Cloudflare's proxy in front of Render. Wrong value = all visitors share one rate-limit bucket (sign-in becomes unusable: 5 a minute for everyone) or limits can be dodged; after deploying staging, check it (see Security checks below).
10. **GitHub secrets for migrations:** `PRODUCTION_DATABASE_URL_MIGRATOR` (in the `production` environment). These are the owner-role URLs; they must **not** be added to Render.
11. **Landing page:** the root `tebbdesk.com` and `www` are the separate landing page and must never point at this Render service; only `app.tebbdesk.com` (and `*.app`) and the `admin.app` / clinic names under `app` do.

## Deploying

- **Production (the only environment):** every push to `main` runs CI (lint, typecheck, tests with Postgres, build, end-to-end). When CI is green the `deploy-production` job waits for your approval of the `production` environment in GitHub (Actions → the run → Review deployments). On approval it applies migrations (`pnpm exec tsx scripts/migrate.ts`, as the migrator role, using the GitHub secret), then calls the deploy hook; Render builds the Docker image. A failed migration stops the deploy before anything changes; a failed deploy keeps the old version serving. Migrations must be backward-compatible with the previous version for the minutes between the two steps (add columns and tables first, remove them in a later release).
- **One-step ship:** `scripts/ship.sh "<PR title>" <pr-body-file>` from a committed feature branch pushes it, opens the PR, waits for CI, merges, approves the `production` gate through the GitHub API (only on the owner's instruction), waits for the deploy job and for Render to report the new deploy live. Needs `gh` and the Render CLI signed in.
- **Manual run:** GitHub → Actions → CI → Run workflow (branch `main`) does the same, with the same approval.
- **Rolling back code:** Render → service → Deploys → redeploy the previous image. Migrations are forward-only; a bad migration is fixed with a new migration, or by restoring (below) if data was damaged.
- **Migrations by hand** (rarely): `DATABASE_URL_MIGRATOR=… pnpm exec tsx scripts/migrate.ts` from your machine, or `pnpm db:migrate` locally.

## Landing page

`landing/` is live on `tebbdesk.com` and `www`, served by the Cloudflare Worker `tebbdesk-landing` (static files only). It is
separate from the app: merging to `main` does **not** publish it, and publishing it does not touch the app. Only when the
owner says to deploy:

1. Raise the `?v=` numbers in `landing/index.html` if a stylesheet or script changed, and `git add` new files (only tracked files are sent).
2. `scripts/landing-site.sh <empty-folder>` collects the public files and the Worker's config.
3. In that folder: `npx wrangler@4 deploy --config wrangler.jsonc` (needs Node 22 or newer and `wrangler login`). The domains stay attached.
4. Open `https://tebbdesk.com`, then merge the change so `main` matches what is live.

To go back: Cloudflare › Workers › `tebbdesk-landing` › Deployments › choose the earlier version › Rollback.

## Demo clinics

Fake clinics for checking every screen, one per specialty (`demo-…`): GitHub → Actions → **Seed demo clinics**, then
approve `production`. No passwords; enter with a support visit. Details, reset and storage secrets:
[DEMO-DATA.md](DEMO-DATA.md).

## Clearing a clinic's data (test clinics only)

Deletes one clinic's working data **for good** and keeps its setup and logins, so a test clinic starts clean:
GitHub → Actions → **Clear clinic data** → Run workflow → type the address twice → approve `production`.

- **Deleted:** patients and everything recorded about them (notes, forms, tests, files, teeth, plans, prescriptions,
  exercises, readings), appointments, calendar blocks, visits, bills, payments, cash boxes, expenses, debts, packages,
  messages, data exports, and the clinic's audit log. One `clinic.data_cleared` audit row is written instead.
- **Kept:** the clinic and its settings, branches, staff and their passwords and two-step login, roles, services, rooms,
  dental conditions, the exercise library, file folders, share rates, recurring bills, subscription payments, support
  grants and the WhatsApp connection. The list lives in `KEEP` in `scripts/clear-clinic-data.ts`; a new table is
  cleared unless it is added there.
- Uploaded files stay in R2 (the workflow has no storage keys); nothing links to them any more. Only a Neon
  point-in-time restore can bring the rows back.
- Locally: `CLEAR_CLINIC_CONFIRM=<slug> pnpm exec tsx scripts/clear-clinic-data.ts <slug>`.

## Backups and restore

Neon keeps a history (point-in-time restore); the window depends on the plan. **Owner:** confirm the retention window on the chosen plan and note it here: `____ days`.

**Restore a database to a moment in time (production)**

1. Neon console → the branch → *Restore* (or *Create branch* from a timestamp, which leaves the original untouched; prefer this for investigations).
2. If restoring over `main`: put the clinic in maintenance first (Render → suspend the service, or switch every clinic to read-only from the super-admin console), restore, then resume.
3. Check: sign in to a clinic, open Today, open a patient and a file; the nightly lifecycle job and reminders resume by themselves.
4. Files are not in the database. R2 versioning is off by default; a deleted file cannot be recovered unless bucket versioning was enabled. **Owner:** decide whether to enable versioning (cost: storage of old versions).

**Rehearsal (do before the first pilot, then each quarter).** `scripts/restore-rehearsal.sh <source-url> <admin-url>` dumps a database, restores it into a scratch database and compares the row count of every table; it prints counts only. For the real rehearsal, create a Neon branch from a past point in time, then run the script with that branch as the source and the staging server's admin URL as the target. Record the result here:

| Date | Source | Result | Time taken | By |
|---|---|---|---|---|
| 2026-11-30 | local Postgres 17 (fake data) | OK: 52 tables, 350 rows identical after restore | under 10 s | automated rehearsal while building M6 |
| | Neon `main`, point-in-time (on a branch) | | | **owner: pending** |

## Moving to another host

The app needs only a Postgres, an S3-compatible bucket and the env vars: restore a dump (or a Neon branch export) into the new Postgres, copy the bucket (`rclone`), change the env vars and DNS. No vendor features are used (ARCHITECTURE › Portability).

## Data export

Settings → «تصدير البيانات» (owner only): CSV per table plus a ZIP of files, built by a background job, downloadable for 7 days through short-lived links; every request and download is audited. Available in read-only status; never in a support session. If it fails, the row shows «فشل»; check the server log for `pg-boss` errors, then request again.

## Routine support

- **A clinic can't sign in:** the owner resets a member's password from Settings → Team. Owner locked out of two-step login: super-admin console → clinic → «إعادة ضبط التحقق بخطوتين» (reason required, audited).
- **Someone needs a different login email:** super-admin console → the clinic → Account recovery → Change email, or Settings → «تغيير بريد تسجيل الدخول» for any account.
- **Looking at a clinic's data:** super-admin console → clinic → «بدء دخول الدعم» (reason required): read-only for 30 minutes, visible to the clinic's team. Never ask for passwords.
- **A clinic hasn't paid:** record the payment in the console; the nightly job moves statuses (active → past due → read-only → suspended, from the paid period; there is no trial, and a clinic with no payment recorded never lapses, so record the first payment). Nothing is ever deleted for non-payment.
- **Pausing or closing a clinic:** super-admin console → clinic → «إيقاف العيادة» (sign-in and online booking stop), «أرشفة العيادة» (also leaves the clinics list), «استئناف العيادة» to undo either. Reason required, audited. Nothing is deleted; there is no delete.
- **Demo data:** `pnpm db:reset-demo` wipes and reseeds «عيادة سمايل» (local only; it refuses anything else).

## Alerts to watch

Sentry (errors, no patient data), Render service health, Neon storage and compute, R2 storage. A rise in `429` responses on `/api/book` means someone is probing the public booking page; Turnstile and the rate limits already cap it.

## Security checks after the first deploy

Do these once after the first deploy, before any real clinic's data goes in (they are the "needs checking online" items of `docs/SECURITY-AUDIT-2026-12-01.md`):

1. **Rate-limit address.** Sign in with a wrong password six times in a minute from your laptop: the sixth must be refused (429). Then from a phone on mobile data, sign in once with a wrong password: it must **not** be refused. If both are refused, `CLIENT_IP_HOPS` is too high or the proxy doesn't send the header you expected; if you are never refused, it is too low.
2. **HSTS.** `curl -sI https://<clinic>.app.tebbdesk.com/login | grep -i strict-transport` shows one `max-age=31536000; includeSubDomains` line.
3. **Direct address.** Open `https://<service>.onrender.com/login` (Render's own address) and confirm what it does; if it serves the app, forged `X-Forwarded-For` values reach it only through Render's proxy, which appends the real address on the right (that is the entry we use).
4. **R2 buckets** are private (no public URL) and CORS allows only the app origins.
5. **Neon roles:** `select rolname, rolsuper, rolbypassrls from pg_roles where rolname in ('app_user','tebbak_migrator','platform_admin');` shows `false` for `app_user` and `platform_admin` on both columns, and `rolsuper` false for the migrator.
6. **GitHub:** the `production` environment has a required reviewer; Settings → Actions → General → Workflow permissions is "Read repository contents".

## Automatic WhatsApp sending (a clinic on the Mersal plan)

Status 2026-12-22: built, and tested against a fake and a stubbed Mersal. **No real message has been sent yet.** Test one clinic end to end before relying on it. It is outbound only (reminders and after-visit follow-ups): patients reply to the clinic's own WhatsApp and staff answer there.

Per clinic:

1. The clinic's own Mersal account (admin.mersalapp.com): connect its WhatsApp number (Connect WhatsApp; it can keep using the WhatsApp Business app). Leave Mersal's auto-reply off.
2. In the same account, create two templates, category **Utility**, language **Arabic (`ar`)**, with exactly these names and texts, and wait for Meta's approval. The clinic's WhatsApp card in super-admin has both under «قوالب مرسال», with copy buttons.

   `tebbdesk_reminder` ({{1}} patient, {{2}} clinic, {{3}} date, {{4}} time, {{5}} doctor):

   ```text
   مرحبًا {{1}}، نذكّرك بموعدك في {{2}} يوم {{3}} الساعة {{4}} مع {{5}}. للتأكيد أو الإلغاء ردّ على هذه الرسالة.
   ```

   `tebbdesk_followup` ({{1}} patient, {{2}} clinic, {{3}} details; `details` is the next visit and, if the clinic chose it, the amount owed):

   ```text
   مرحبًا {{1}}، شكرًا لزيارتك {{2}}. {{3}} نتمنى لك دوام الصحة.
   ```

3. Developer Portal › API Keys: copy the key. Super-admin › the clinic › «واتساب التلقائي»: flip the switch, paste it, press «تشغيل». The key is never shown again; the switch then turns it off and on, and «تغيير» replaces or deletes it.
4. The clinic chooses timing under Settings › WhatsApp messages. While it sends by hand it also edits its own message texts there; once you switch automatic sending on it only sees them. You can edit a clinic's texts for messages sent by hand in either mode in super-admin › the clinic › «نصوص الرسائل اليدوية»; automatic messages always use the two templates above.

Behaviour and limits:

- "Sent" means Mersal accepted the message. Mersal documents no delivery or read reports.
- A refused message, a bad key or a missing template puts the reminder or follow-up on the staff's manual list. So does a timeout (the message may have gone out, so staff should check before resending); only 429 and 503 are retried.
- To stop a clinic, turn off the switch; nearby messages return to its manual list.
- Delivery log: Settings › WhatsApp messages › automatic message log.
- Nothing to set on Render: clinics' keys are encrypted with a key derived from `BETTER_AUTH_SECRET` (an explicit `WHATSAPP_TOKEN_KEY` wins). Do not rotate `BETTER_AUTH_SECRET` without re-typing them.
- Outside production nothing reaches Mersal unless `MERSAL_API_BASE_URL` is set.

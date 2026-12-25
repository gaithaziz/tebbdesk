# Tracker: what is left before a real clinic

Last updated 2026-12-03. Tick a box (`[x]`) when it is done and write the date. "Me" means Claude can do it entirely in the repository; "You" means it needs an account, a person or a decision only the owner can make. Detail for each lives in `docs/RUNBOOK.md`, `docs/LAUNCH-CHECKLIST.md`, `docs/SECURITY-AUDIT-2026-12-01.md` and `docs/MVP-COMPLETION-PLAN.md`.

## 1. Code and docs (Me)

Suggested order: 1.1 → 1.2 → 1.3 → rest.

- [x] 1.1 2026-12-01 Commit the security fixes on `fix/security-audit` and open a PR (#2)
- [x] 1.2 2026-12-01 Merge that PR (merged)
- [x] 1.3 2026-12-01 M1.4 email invites and password reset: built and tested; goes live after item 2.5
- [x] 1.4 2026-12-01 Setup wizard screen (`/settings/setup`)
- [x] 1.5 2026-12-01 Sentry wiring (`@sentry/node`, opt-in, scrubbed); receives nothing until item 2.1 gives a DSN
- [x] 1.6 2026-12-01 Pin the CI actions to commit hashes
- [x] 1.7 2026-12-01 Booking approval screen shows the booker's typed name when it differs (audit F7)
- [x] 1.8 2026-12-01 Separate table with row-level security and encryption for WhatsApp tokens (audit F9)
- [x] 1.9 2026-12-01 "Visit 3 of 8" on recurring appointments
- [ ] 1.14 Automatic WhatsApp (Mersal): send one real message end to end on a test number before any clinic relies on it (docs/RUNBOOK.md)
- [ ] 1.15 TODO(legal): automatic sending passes patient names, phones and visit times (and amounts owed, if the clinic chose that) to Mersal and Meta; cover it in the privacy page and the clinic DPA
- [x] 1.16 2026-12-24 Screen review fixes (docs/UI-ACCESS-PLAN.md), with migration `0077_dental_lab_orders`: released 2026-12-25 with search by file number and WhatsApp message texts edited by the platform admin only
- [ ] 1.17 Forms for the 13 specialties that only have the general ones: a clinician says what each asks
- [ ] 1.18 `pnpm db:reset-demo` stops with a `cash_boxes_branch_id_branches_id_fk` error when «سمايل» already has a cash box day (seen 2026-12-24 on a local copy; it works on a fresh database)
- [ ] 1.10 Invoice tax line (blocked until item 3.2)
- [ ] 1.11 Privacy, terms and DPA pages and the final booking consent wording (blocked until item 3.1)
  - 2026-12-01: terms, privacy and cookies pages are drafted (the DPA page was removed the same day, its key points are in the terms) in `landing/` (unreviewed): see `docs/LEGAL.md` for the assumptions and what is still open. The booking consent wording is not done.

- [x] 1.12 2026-12-03 Plan details, clinic icons, admin reports and the Pro features: see `docs/PLANS-PRO-ADMIN-PLAN.md`. Phases 1–6 live 2026-12-03 (PR #10–#15); phase 7 (doctor shares, every plan; money by branch, Pro) 2026-12-03 (PR #16)

- [x] 2026-12-12 Daily-flow batch shipped (undo, cash box, finance wording, doctor's Today, record overview), with migration `0071_undo_and_cashbox`
- [x] 2026-12-13 Cash box closed and reopened on the live `demo-dental` clinic (support visit, edit mode)
- [x] 2026-12-17 Staff, booking and finance redesign (95 review items): reviewed and shipped
- [x] 2026-12-20 A collect button on the doctor's Today when the clinic lets the doctor role take payments; price inside the payment window; Finance › discounts list
- [x] 2026-12-19 Several services per booking, extra services at checkout, doctor's price (online booking too, from 2026-12-19)
- [ ] Staff pilot of that redesign: one receptionist and one practicing owner, fictional data, no coaching. No observations yet
- [x] 2026-12-12 Today and patient record layouts chosen by the owner (Today: one list; record: overview first); the others deleted

## 2. Accounts and setup (You)

Follow `docs/RUNBOOK.md` › First-time setup.

- [x] 2.1 2026-12-02 Render, Neon, R2, Cloudflare and Resend accounts made (Sentry account made, project and DSN still to do)
- [x] 2.2 2026-12-02 Neon project `tebbdesk` (EU Frankfurt, Postgres 18; tests run on 17): roles created, `main` is production (the `staging` branch is dropped), compute fixed at 0.25 CU. The row-level-security tests have not yet been run against Postgres 18
- [ ] 2.3 R2: bucket `tebbdesk-prod` and CORS done 2026-12-02 (the staging bucket is dropped); **lifecycle rule not possible as written** (see RUNBOOK), needs an app-side cleanup job; access keys still to create
- [x] 2026-12-02 2.4 Cloudflare Turnstile: widget `tebbdesk production` for `app.tebbdesk.com`; keys are in Render
- [x] 2026-12-02 2.5 Resend: domain `tebbdesk.com` (Ireland) verified; sending-only key in Render; DNS in Cloudflare
- [x] 2026-12-02 2.6 Render: service `tebbdesk-production` (Frankfurt, Starter) created through the dashboard, variables pasted from private files; auto-deploy off
- [x] 2026-12-02 2.7 GitHub: `RENDER_PRODUCTION_DEPLOY_HOOK` and `PRODUCTION_DATABASE_URL_MIGRATOR` in the `production` environment (staging secrets deleted)
- [x] 2.8 2026-12-02 GitHub: `production` environment with a required reviewer; workflow permissions read-only
- [x] 2026-12-02 2.9 Cloudflare DNS: zone active; `app` and `*.app` point to Render (DNS-only); landing page on the root and `www`; Google mail and Resend records in place

## 3. People and legal (You)

- [ ] 3.1 Register the company and engage a lawyer: where patient data may be stored, transfer abroad, Data Protection Officer, record retention, clinic contract and DPA
- [ ] 3.2 Accountant: how tax shows on invoices and whether clinics need JoFotara
- [ ] 3.2b Accountant: is deleting a receipt acceptable under the sales-tax rules, especially after the day's cash box is closed (owners can delete receipts since 2026-12-07; every deletion is audited)
- [ ] 3.3 Clinicians review the draft specialty packs (services, prices, form templates)
- [ ] 3.4 Line up 2–3 pilot clinics

## 4. After the first deploy (there is no staging; checks run on production before the first real patient)

- [x] 2026-12-02 4.1 Super-admin `tech@tebbdesk.com` created on production (password given to the owner once); two-step login is set up at the first sign-in
- [ ] 4.2 Rate-limit address: six wrong sign-ins in a minute from your laptop are refused; one from a phone on mobile data is not (decides `CLIENT_IP_HOPS`)
- [ ] 4.3 HSTS: `curl -sI https://<clinic>.app.tebbdesk.com/login | grep -i strict-transport` shows one `max-age=31536000; includeSubDomains` line
- [ ] 4.4 Open Render's own `*.onrender.com` address and confirm what it does
- [ ] 4.5 R2 buckets are private and CORS allows only the app origins
- [ ] 4.6 Neon roles: `app_user` and `platform_admin` are not superuser and do not bypass row-level security; the migrator is not superuser
- [ ] 4.7 GitHub settings from 2.8 verified
- [ ] 4.8 Restore rehearsal on a Neon point-in-time branch; write the retention window into `docs/RUNBOOK.md`
- [ ] 4.9 Dry run on a throwaway clinic with fake data: book, check in, call in, finish, collect, close the cash box, in Arabic and English

## 5. Before the first real patient

- [ ] 5.1 Items 3.1 and 1.11 done (lawyer's answers, privacy/terms/DPA pages, consent wording)
- [ ] 5.2 Everything in section 4 passed
- [ ] 5.3 Production deployed by hand (Actions → CI → Run workflow → approve), then `pnpm db:create-admin` against production
- [ ] 5.4 Turnstile keys set in production before any clinic turns online booking on
- [ ] 5.5 Pilot per `docs/LAUNCH-CHECKLIST.md` section D

## Done

- [x] 2026-12-01 Audit fixes F1–F6 and F10 merged (PR #2)

- [x] 2026-12-01 Staff UI design pass, language switch, month day window merged to `main` (PR #1)
- [x] 2026-12-01 Security audit written (`docs/SECURITY-AUDIT-2026-12-01.md`)
- [x] 2026-12-01 Audit fixes F1–F6 and F10 built and verified on `fix/security-audit` (uncommitted)

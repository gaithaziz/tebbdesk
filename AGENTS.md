# TebbDesk: instructions for any AI coding agent

**Read [`CLAUDE.md`](CLAUDE.md) in full before doing anything.** It is the project guide for every agent, not only Claude: the non-negotiable rules, conventions, commands and shipping steps all apply to you. Then read the `docs/` files it lists for the area you are touching, and `docs/TRACKER.md` at the start and end of a session.

The rules that cause the most damage when missed:

- **Never commit, push or deploy unless the owner asks in the chat.** An earlier "deploy" covers only that batch.
- **Tenant isolation:** all clinic data goes through `withTenant`; never bypass RLS. Every new tenant table needs a policy and an isolation test.
- **Permissions are checked on the server** with `can()`, never only by hiding a button.
- **Patient data is sensitive:** never in logs, URLs, errors, fixtures or screenshots. Audit every view or change of a record.
- **Arabic RTL first,** with all copy in `messages/ar.json` and `messages/en.json`.
- **Never print or commit secrets,** including anything in `.env.local`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

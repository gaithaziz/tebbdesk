# Tebbak (طبّك)

Clinic management for Jordan: patients, appointments, finance, online booking and WhatsApp reminders, one branded workspace per clinic.

- **Working on the code?** Start with [CLAUDE.md](CLAUDE.md), then [docs/](docs/). Arabic staff guides per clinic type: [docs/guides/](docs/guides/README.md).
- **Why things are the way they are:** [PLAN.md](PLAN.md).

## Run it locally

Needs Node 20.9+ (24 recommended), pnpm and Docker.

```bash
cp .env.example .env.local
pnpm install
pnpm db:up        # Postgres in Docker
pnpm db:migrate
pnpm db:seed      # fake demo clinic
pnpm db:seed-demo # one fake clinic per specialty, every case (docs/DEMO-DATA.md)
pnpm dev          # http://localhost:3000 · demo clinic: http://smile.localhost:3000
```

Checks: `pnpm lint && pnpm typecheck && pnpm test`.

# Staff guides (Arabic PDFs)

One guide per clinic type: every role (owner, co-owner, doctor, assistant, receptionist, accountant), the patient's online booking, and common cases. Written in Arabic for clinic staff, using the app's own screen and button names.

The PDFs are generated into `docs/guides/pdf/tebbdesk-guide-<type>.pdf` and are **not** committed. Screenshots come from the fake demo clinics ([DEMO-DATA.md](../DEMO-DATA.md)), so no real patient data appears in them.

## Short role guides

A second set for handing to staff: one short guide per role (reception, doctor, assistant, accountant, owner) for each clinic type, in `docs/guides/pdf/short/<type>/`. Each has the daily tasks, then what is special about that clinic type (none for the accountant). Reception and owner also get `src/10-existing.md` (moving the clinic's current patients in). The long guides stay as the full reference.

```bash
pnpm exec tsx scripts/guides/build.mjs --short
```

Their text is in `src/short/`. A change to how something works needs both the long chapter and the short one.

## Folder map

| Path | What |
|---|---|
| `src/*.md` | Shared chapters (sign-in, one per role, patient booking, cases, moving current patients in) |
| `src/packs/<type>.md` | What differs for each clinic type |
| `src/short/*.md` | The short role guides |
| `.capture/` | Screenshots and demo sign-in state (ignored by git) |
| `pdf/` | The built guides (ignored by git) |
| `../../scripts/guides/` | `capture.mjs` (screens), `flows.mjs` (operations), `build.mjs` (PDFs) |

## Rebuild only the text

After editing a chapter, with the screenshots already in `.capture/`:

```bash
pnpm exec tsx scripts/guides/build.mjs
```

Add clinic types to build only those (`... build.mjs dental physio`).

## Retake the screenshots

Needed when a screen changes. **Local only**: `db:seed-demo --reset` deletes and recreates the demo clinics, so check that `.env.local` points at your own machine first.

```bash
pnpm db:up
```

```bash
pnpm db:migrate
```

```bash
pnpm db:seed-demo --reset
```

Start the app in a second terminal and leave it running:

```bash
pnpm dev
```

Then take the screens (one `type:roles` argument per clinic) and run the three groups of operations. The clinic types are the file names in `src/packs/`.

```bash
node scripts/guides/capture.mjs dental:owner,doctor,assistant,reception,accounts
```

```bash
node scripts/guides/flows.mjs booking dental
```

```bash
node scripts/guides/flows.mjs desk dental
```

```bash
node scripts/guides/flows.mjs day dental
```

To use another local copy of the app (its own port and database) in place of `pnpm dev`, set `GUIDES_PORT` and `GUIDES_DB`. Its sign-ins are kept apart, in `.capture/state-<database>/`.

`ONLY=<step>` reruns single steps. The operations change demo data (they book, collect money and close the cash box), so reseed before a full retake.

Reading the output:

- `capture.mjs` and `flows.mjs` print `FAIL` for a step they could not do. A button renamed in `messages/ar.json` must also be renamed in the script and in the chapter.
- `build.mjs` lists **missing** pictures and **borrowed** ones (taken from another clinic type and captioned as such).

## Limits

- Demo services, prices and forms are drafts, not clinically reviewed. The guides say so.
- The co-owner section was written from the code; there is no demo co-owner to photograph.
- Not every action was performed on screen (for example cancel, no-show, series booking, receipt deletion, adding a staff member, password reset). Their text comes from the code and the app's strings.

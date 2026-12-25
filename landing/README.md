# TebbDesk landing page (طبّ ديسك)

The marketing page for clinic owners: what TebbDesk does, prices, questions, and a lead form to register a
clinic. Static HTML, Arabic, right to left. It is separate from the Next.js app and is live on
https://tebbdesk.com (how to publish it: `../docs/RUNBOOK.md` › Landing page).

## Run it

```bash
python3 -m http.server 5410 --bind 127.0.0.1 --directory landing
```

Then open http://127.0.0.1:5410. It has to be served over http: the scripts are ES modules, which
browsers do not run from `file://`. In the Claude desktop app the `landing` entry in
`.claude/launch.json` starts the same server.

## Files

| Path | What |
|---|---|
| `index.html` | The page: copy and the drawn product screens |
| `page.css` | Styles shared by the whole page: sections, spacing, the drawn screens, the clinic-day scene, the form |
| `best.css`, `best.js` | The 2026-12-25 version: the wide hero and its six-step story, the team photographs, specialty tabs, booking pair, plans, questions |
| `looks.css` | The navy ground, the cooler panels and the four-promises row (`look-*` classes on `<html>`) |
| `rtl.css` | Turns the design kit's left-to-right rules around for Arabic, and removes letter spacing (it breaks Arabic letter joins) |
| `steps.js` | Shows the lead form one group at a time. Without it, every field shows and the form still works |
| `scene.js` | The clinic-day scroll scene (see Design decisions) |
| `assets/` | A trimmed copy of the `design-taste-frontend` skill's kit: `system.css/js` (grid, buttons, nav, forms), `motion/` (hover and the hero entrance), `layout/` (the split hero). Don't edit these files; override them in `rtl.css` or the page CSS |
| `img/` | The logo and the folder mark, cropped from `../logo/` |
| `share.jpg` | The picture shown when the link is shared (1200 × 630): the logo, the headline and the «اليوم» screen. Remake it if the headline changes |
| `photos/` | Four **AI-made stand-in photographs**. Replace with photographs from real clinics under the same file names |

`index.html` loads `page.css`, `best.css`, `best.js` and `scene.js` with a `?v=` number. Raise it whenever one of them
changes, so returning visitors do not get an old copy.

## Design decisions

- **Swiss style, medium motion** (the owner chose these on 2026-12-01). The colours are ink on white with
  the logo's navy `#12313f` as the only accent. The fonts are the app's own (IBM Plex Sans Arabic, and
  Alexandria for numbers), per `docs/DESIGN.md`.
- **Spacing:** each section is as tall as its content, with one even gap between sections (128px on
  desktop, 104 on tablet, 80 on phone). This replaces the kit's rule that every section fills exactly one or two
  screens, which left large empty gaps. The owner asked for this change on 2026-12-01. Only the hero still fills
  the first screen on desktop. After the pinned clinic-day scene, `scene.js` pulls the next section up by the
  empty space under the stage, so that gap matches the rest.
- **Customisation wording:** the page says the clinic's *identity* («هوية عيادتك»: name and logo), never its colour (owner's call, 2026-12-01). The product itself still lets a clinic pick a brand colour; the page just doesn't lead with it.
- **2026-12-25 version:** the owner compared the live page with a redesign made with the Juice plugin and asked for the best
  of both. From the live page: the identity, fonts, three-question headline, clinic-day scene, specialty tabs and WhatsApp
  form. From the redesign: the centred hero over one wide screen, photographs of the team and a patient, a button on
  every plan, questions that open.
- **Hero headline:** «من ينتظر؟ ومن عند الطبيب؟ وكم دخل الصندوق؟», chosen by the owner on 2026-12-01 from six options. The
  line under it says what the product is («برنامج لإدارة عيادتك…»), because the questions alone do not.
- **Hero story** (`best.js`): six steps of about 3 seconds (who waits, who is with the doctor, the cash box, taking a
  payment, a WhatsApp reminder, an online booking). Each lights its place on the «اليوم» screen and explains itself in a
  card. Visitors can open any step or pause it; it stops off screen, and does not play by itself with reduced motion.
- **Questions:** all closed at first, one open at a time, in two separate columns so an answer never moves the other column.
- **Other specialties:** eleven names and «تخصص آخر؟ اسألنا» make twelve equal cells, so every row is full.
- **Booking:** the photograph and the phone stand side by side at one height, or stacked on a phone. They must not overlap.
- **Four built features** (`look-trust`): a hairline row on desktop; four rounded tiles in two columns on tablets
  and phones, each with its icon in a circle.
- **Motion:** the hero enters once on load, and every button and link responds on hover. The
  "يوم العيادة" section (`scene.js`) stays on screen while the visitor's own scroll moves through four
  steps: booking, WhatsApp reminder, session, payment. Each step gets 85% of a screen of scroll, and there
  is 45% more after the last step, so a step is never left half done. The WhatsApp messages are tied to
  scroll position within their step, not to timers. The scene runs only where a whole step fits (at least 360 × 640 on a
  phone, 660px tall on anything wider): on a
  desktop the steps sit beside the screen; on tablets and phones the screen sits on top with the current step
  under it. On shorter screens and with reduced motion, the steps show as a plain list. The lead form moves between its steps.
- **Every product screen on the page is drawn in HTML**, using fake patient names, so no real data or
  screenshots appear.
- **Facts come from the repo:** prices and plans from `PLAN.md` §10, features from what is built
  (`CLAUDE.md` status). Doctor commissions and the WhatsApp Cloud API aren't built, so the page doesn't
  claim them. WhatsApp reminders are described as one tap from the clinic's own number (manual mode).

## Legal pages

`terms.html`, `privacy.html` and `cookies.html` (styled by `legal.css`) are Arabic drafts written from
how the product works and from Jordan's Personal Data Protection Law No. 24 of 2023. **They are not reviewed by a
lawyer.** `../docs/LEGAL.md` lists what they assume, what must be true at launch and what only the owner can fill
in (a registered company, a data protection officer, an email address). The footer links to all three, and the form
says that sending a request accepts the terms and privacy policy. The page offers no free trial (removed
2026-12-01), and the separate data processing agreement page was removed the same day at the owner's request (its key commitments sit in Terms §8). The pages name no hosting or storage companies and no storage country. The terms say a subscription starts when the account is activated and the first period is paid.

## Not done yet

- **English version** of the page.
- **A lawyer's review of the legal pages** (see Legal pages below).
- **Real photographs** and a word from a real clinic.

## Lead form

Registration requests go to WhatsApp (the owner chose this on 2026-12-01, replacing Web3Forms). The form asks two short
steps (clinic and specialty; city, number of practitioners and the visitor's name). On submit, WhatsApp opens a
chat with our number and this message already typed; the visitor presses Send:

```
مرحبًا طبّ ديسك، أريد تسجيل عيادتي.
العيادة: …
التخصص: …
المدينة: …
عدد الأطباء والمعالجين: …
الاسم: …
```

There is no phone field, because WhatsApp already shows us the sender's number. No form service and no cost.

**The number** is set after `wa.me/` in the `action` of `form#lead` (`index.html`), in international format
with digits only. That is the only place it is set. If it is ever removed, submitting shows
«لم يُضبط رقم واتساب لهذا النموذج بعد.» and nothing opens.

How it behaves (`steps.js`):
- A wrong or empty field shows its reason under it, and opens the step it is in.
- **Limit:** we only get the request if the visitor presses Send in WhatsApp. Nothing is stored anywhere else.
- **Without script:** both steps show, and submitting opens the WhatsApp chat without the typed message.

## Checks

The skill's checker (`node ~/.claude/skills/design-taste-frontend/scripts/gate.mjs index.html`) measures
text from the left edge. On this right-to-left page it reports about 26 findings (`edge-left`,
`stagger`, `off-grid`, `container-edges`, `lines`) that are measuring artefacts, not layout faults.
It also objects to the pinned clinic-day scene and to the real phone number. Since the 2026-12-01 spacing change, the page also intentionally breaks the kit's one-section-per-screen rule,
so its `section-height`/`sparse` findings no longer apply. Nothing on the page scrolls sideways at 320px.

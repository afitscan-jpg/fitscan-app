# Generative AI declaration — Calibreta

For the Play Console "App content → Generative AI" questionnaire (introduced under
Play's AI-Generated Content policy). Answers reflect app `main` `ded0ecf` and
backend `79bfc53` (2026-10-20).

## Does the app use generative AI? — Yes

Four features call a hosted large language model (OpenAI, via our backend; the
app never calls OpenAI directly and never sends the account id, name or email):

| Feature | Input to the model | Output | Where in the app |
|---|---|---|---|
| Text meal logging | The meal description the user typed or dictated (text only; dictation is transcribed on-device by the Android speech service first) | Structured food entities (food, quantity, unit, preparation) which our own registry then prices; the model is asked for a calorie estimate only when the registry has no match | Log tab |
| Photo meal logging | One meal photo (JPEG) the user chose to log by photo, plus their country | An itemised list of foods with estimated amounts and per-100 g values, shown in an editable "Ready to log" sheet before anything is saved | Log tab → camera / gallery |
| Weekly insight and tomorrow's plan | The user's own logged totals, targets, goal and recent entries | A short written summary and a next-day meal plan | Home (trial/premium only) |
| Assistant | The user's question plus a grounding context of their own data (today's totals, goal, targets, weight, recent logs, this week's workouts) | A brief text answer, or a proposed log action the user must confirm in the app | Assistant screen (floating button) |

Content types generated: **text** (and structured numbers). No images, audio or
video are generated.

## Safeguards

**Scope and refusal.** The assistant is deliberately narrow (`assistant_router.py`):
it may only answer about the user's own logged data, help log food or exercise by
returning an action the app confirms, and give brief non-medical suggestions
grounded in that data. Diagnoses, symptoms, supplements, medications, "is X safe
for my condition" and off-topic requests are refused with a redirect. The screen
is labelled "Your logs · not medical advice". The privacy policy and terms carry a
"not medical advice" section.

**The model never writes to the diary.** Every generated entry is shown for review
and confirmed by the user; the assistant returns actions, the app performs them.

**Estimates are labelled.** Every AI-derived number carries the provenance
`ai_estimate`, the badge "Rough estimate", a range rather than a point value, and
counts as an estimate in totals ("1 estimate"). Verified registry values are
preferred whenever a food matches; the model is a fallback, not the source of truth.

**Plausibility gates.** Model outputs are checked before use: per-100 g values
must be internally consistent (Atwater 4/4/9 band, energy density caps), portions
must be physically plausible for the unit, and an absurd portion is held for
confirmation rather than logged. Photos over ~1.5 MB decoded are rejected before a
vision call.

**Cost and abuse guard.** Per-user daily ceilings on AI actions (3 free, 200 on a
7-day trial, 1000 fair-use on premium), a 10-per-minute burst limit, bounded input
length (500 characters for text logs), bounded assistant history and output tokens,
30-second model timeouts. Limits are enforced server-side on the authenticated
user, and the app shows the server's reason when a request is refused.

**Data minimisation.** Requests to the model carry no name, email or account id.
Meal photos are not stored by us. OpenAI's API data policy: no training on API
data, abuse-monitoring retention up to 30 days.

**No open-ended generation.** There is no free-form content generator, no image
generation, no persona chat, and no user-to-user sharing of generated content.

## Reporting mechanism (built 2026-10-20, app branch `play-prep` @ `1108d5e`, backend `6ebd2d5`)

Play's AI-generated-content policy expects an in-app way for users to report or
flag generated content. Every AI-estimated row now carries a "Report this
estimate" link: on the text-log card for estimate-tier and ranged (low-band)
rows, and on every row of the photo "Ready to log" sheet. It opens a short sheet
(reason: wrong food / wrong amount / wrong calories / something else, plus an
optional note) that posts to `POST /report/estimate`, which writes a triage row
to `estimate_reports` (migration 032; user id from the verified JWT, optional
diary row id, item snapshot). Ten reports per user per day; the server's refusal
message is shown as written. Ships when `play-prep` is merged, migration 032 is
applied and the backend is deployed; tick "yes" to the reporting question only
after that.

## Questionnaire crib

- Uses generative AI: Yes. Types: text.
- Can users create/prompt content: Yes (assistant questions, meal descriptions).
- Model provider: third-party API (OpenAI), via our server.
- Safeguards in place: input/output scoping, grounding, labelling, plausibility
  checks, rate limits, no medical advice, human confirmation before any write.
- Reporting mechanism: yes once play-prep + migration 032 are live (see above).

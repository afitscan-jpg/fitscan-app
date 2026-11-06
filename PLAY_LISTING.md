# Play Store listing — Calibreta

Written for the Play Console "Main store listing" and "App content" forms. Every claim
below is checked against the app at app `main` `ded0ecf` and the deployed backend
`79bfc53` on 2026-10-20. Do not add a claim the app cannot keep.

## Identity

| Field | Value |
|---|---|
| App name (≤ 30) | `Calibreta: Calorie & Food Log` (29 chars) |
| Package name | `com.sr8mu.fitscan` |
| Default language | English (India), `en-IN` |
| Category | Health & Fitness |
| Tags | Calorie counter, Food diary, Nutrition, Weight tracker |
| Contact email | afitscan@gmail.com |
| Contact website | https://calibreta.fit |
| Privacy policy URL | https://calibreta.fit/privacy |
| Terms URL (optional field) | https://calibreta.fit/terms |
| Account deletion URL (Data safety form) | https://calibreta.fit/delete-account |

**Domain:** live since 2026-11-06. calibreta.fit is a Render custom domain on
fitscan-backend (Namecheap DNS: A `@` → 216.24.57.1, CNAME `www` →
fitscan-backend.onrender.com; www and http 301 to https://calibreta.fit). Certificate from
Google Trust Services, renewed by Render. `/`, `/privacy`, `/terms` and
`/delete-account` return 200 (GET and HEAD). Play fetches the privacy URL during review.

## Short description (≤ 80)

`Honest calorie tracking for Indian food. Scan, speak or snap. No sign-up.` (73 chars)

## Full description (≤ 4000; 2634 chars)

```
Calibreta is a calorie and food log built for how people in India actually eat, and built to be honest about numbers.

LOG THE WAY YOU TALK
Type or say "2 roti, dal and a bowl of rice" and Calibreta works out the calories and macros. Dictation uses your phone's own speech recognition, so it understands Hindi and Hinglish food names. Photograph a plate and get an itemised estimate you can edit before anything is logged.

INDIAN FOODS, MEASURED NOT GUESSED
Roti, dal, poha, paneer, idli, upma, khichdi, sabzi: the foods you eat every day are in the registry with measured values, not approximations borrowed from other cuisines. Portions come in katori, piece, bowl and spoon, with grams shown alongside.

NUMBERS YOU CAN TRUST
Every entry shows where its number came from: a verified source, a calculation from ingredients, your own entry, or an estimate. Estimates are labelled as estimates and shown as a range. If a food cannot be matched, Calibreta says so instead of inventing a figure. Totals are the sum of exactly what is on screen.

FREE BARCODE SCAN
Point the camera at a packet and get the label values from Open Food Facts, graded for completeness. Scanning is free and unlimited.

YOUR OWN FOODS AND RECIPES
Add a food from its label. Build a recipe from raw ingredients and Calibreta computes the cooked per-serving values, showing its working. Your foods are private and match first when you log.

LOG AGAIN IN ONE TAP
Recents, favourites, saved meals and "repeat yesterday". A home-screen widget shows today's calories with one-tap Log and Scan.

NO ACCOUNT NEEDED
Start logging the moment the app opens. Create an email account later only if you want your log on another device. Delete your account and every record from inside the app whenever you like.

PROGRESS WITHOUT PRESSURE
A calorie ring that never turns red. A weight trend, 7-day insights, water and workout logs, and an assistant that answers questions about your own day. Optional midday and evening reminders are scheduled on your phone, never sent from a server, and skip the days you have already logged. Calibreta does not shame, nag or guilt. Going over target is information, not failure.

WHAT IT IS NOT
Calibreta gives estimates for general wellness. It is not a medical device, does not diagnose or treat any condition, and is not a substitute for a doctor or dietitian. Progress photos stay on your phone and are never uploaded.

Free to use with a daily allowance of AI-assisted logs; barcode scanning, manual logging and your own foods are always free. Paid plans are not yet available.

Built in India. calibreta.fit · afitscan@gmail.com
```

## App content answers

**Ads:** No, the app contains no ads.

**App access:** All functionality is available without special access. No login
is required: the app creates an anonymous session on first launch. (If a reviewer
asks for credentials, none are needed; an email account is optional.)

**Target audience and content:** Target age group 13 and over (also 18+ is fine).
Not designed for children; do not opt into the Families programme. NOTE: onboarding
currently accepts ages 10–120 (`OnboardingFlow.tsx` `handleCalculate`), while the
privacy policy says the app is not for under-13s. Raise the floor to 13 before
submission so the two agree.

**Health apps declaration (required for Health & Fitness):** Declare the health
features actually present: food/nutrition logging, calorie and macro targets, weight
tracking, water and exercise logging. Not a medical device, no diagnosis, no
clinical use, no connection to a healthcare provider, no Health Connect integration.

**Government apps:** No. **Financial features:** None. **News app:** No (the News
tab shows nutrition articles from public feeds with outbound links; it is a feature,
not a news app under Play's definition). **COVID-19:** No.

**In-app purchases:** None at launch. The Premium screen reads "Coming soon:
subscribe" and there is no billing SDK in the build. Do not declare in-app products;
revisit when Play Billing is integrated.

**Generative AI:** Yes, see `GENAI_DECLARATION.md`.

**Data safety:** see `DATA_SAFETY.md`.

## Content rating (IARC questionnaire)

Choose the "Utility, Productivity, Communication, or Other" category when asked
(there is no Health category in IARC; this is the correct bucket for a tracker).
Expected result: Everyone / PEGI 3 / equivalent. Answers:

| Question (paraphrased; read the console's wording) | Answer |
|---|---|
| Violence, blood, gore, realistic injury | No |
| Sexual content, nudity, suggestive themes | No |
| Profanity or crude humour | No |
| Drugs, alcohol, tobacco references or use | No (food logging may name alcoholic drinks a user types; this is user input, not app content) |
| Gambling, simulated gambling, lotteries | No |
| Fear, horror | No |
| Discrimination, hate speech | No |
| Users can interact or exchange content with other users | No (the social/friends feature is NOT in this build) |
| Users can share their location with others | No |
| Digital purchases | No |
| Unrestricted web access (an in-app browser the user can navigate freely) | No (News links open in the system browser) |
| Promotes or provides instructions for extreme weight loss / unhealthy eating | No. Targets are capped at a safe floor and the app does not reward under-eating; state this if the questionnaire asks about dieting content |
| Contains user-generated content | No (the user's own log is private to them) |
| Miscellaneous: contests, loot boxes | No |

## Store presence notes

- Feature graphic (1024 × 500 PNG/JPEG, required) and app icon (512 × 512 PNG,
  32-bit, required) still need to be produced.
- Screenshots: see the list in the hand-over message (phone set on the hygiene build).
- Release notes for 1.0.0 (≤ 500 chars): "First release. Log meals by text, voice,
  photo or barcode. Indian foods with measured values. Your own foods and recipes.
  Weight, water and workout logs, 7-day insights, a home-screen widget. No account
  needed; delete everything from inside the app."

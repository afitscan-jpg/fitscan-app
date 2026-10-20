# Play Data safety form — Calibreta

Answers for the Play Console "Data safety" section, derived from what the app at
`main` `ded0ecf` actually does (checked 2026-10-20 against the code and the live
privacy page at https://fitscan-backend.onrender.com/privacy, which must stay in
step with this form).

Play's definitions, applied: "collected" = sent off the device to us or a
processor; "shared" = sent to a third party that is not our processor. OpenAI,
Supabase and Render act as processors on our behalf, so nothing is declared as
"shared" with a third party. Play requires processor transfers to be covered by
the "collected" disclosure, which this does.

## Section 1 — Overview

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** (HTTPS to Render and Supabase; Supabase client uses TLS) |
| Do you provide a way for users to request that their data is deleted? | **Yes** — in app: Settings → Delete account (calls `DELETE /me`, removes every row); web: https://calibreta.fit/delete-account once the domain points at the Render page (today: https://fitscan-backend.onrender.com/delete-account) |
| Have you committed to follow the Play Families policy? | No (not for children) |
| Has your app been independently validated against a global security standard (MASA)? | No |

## Section 2 — Data types

Mark each as Collected (C) and/or Shared (S), Required or Optional, and the purposes.

### Personal info
| Type | C/S | Required? | Purposes | Notes |
|---|---|---|---|---|
| Email address | C | Optional | Account management | Only if the user creates an email account (`auth.updateUser` / `signInWithPassword`). Anonymous use never collects it |
| User IDs | C | Required | App functionality, Account management | Anonymous Supabase user id created on first launch; the only identifier tied to logs |
| Name | — | | | Not collected (no name field on main; the social build is not shipped) |
| Address, phone, race/ethnicity, political/religious beliefs, sexual orientation, other | — | | | Not collected |

### Health and fitness
| Type | C/S | Required? | Purposes | Notes |
|---|---|---|---|---|
| Health info | C | Required for core use | App functionality, Personalisation | Sex, birth year, height, weight, goal weight, goal, activity level, diet preference (profile); weight logs; food logs with calories and macros; water logs; weekly summaries and meal plans generated from them |
| Fitness info | C | Optional | App functionality, Personalisation | Exercise/workout logs |

### Photos and videos
| Type | C/S | Required? | Purposes | Notes |
|---|---|---|---|---|
| Photos | C | Optional | App functionality | A meal photo the user chooses to log by photo is sent (base64 JPEG) to our server and on to OpenAI for estimation. We do not store it; OpenAI may retain API data up to 30 days for abuse monitoring, so it does not qualify as "ephemeral processing" under Play's definition and must be declared. **Progress photos are never uploaded**: they are stored with expo-file-system on the device only |
| Videos | — | | | Not collected |

### Audio
| Type | C/S | Notes |
|---|---|---|
| Voice or sound recordings | — (not collected by the app) | Dictation uses the Android speech recogniser (`expo-speech-recognition`, Google's service `com.google.android.googlequicksearchbox`). The app receives text only; it never captures or transmits audio itself. State this in the privacy policy (already stated) rather than in the form |

### Messages
Not collected. The AI assistant is a conversation with our service, not with other users; its text is covered under "Other user-generated content" below.

### App activity
| Type | C/S | Required? | Purposes | Notes |
|---|---|---|---|---|
| Other user-generated content | C | Optional | App functionality | The meal text the user types or dictates (sent to our server, then OpenAI); assistant questions; custom foods and recipes the user creates; saved meals and favourites |
| In-app search history | C | Optional | App functionality | Food search queries (`/foods/search`) are sent to the server to answer them; not stored as history. Unmatched food names are recorded without the account id to improve the database — declare under this type to be safe |
| App interactions | C | Required | Analytics (our own), App functionality | Daily counts of AI actions used, trial/subscription status (server-side usage counters for the free/trial limits). No analytics SDK |
| Installed apps, other actions | — | | | Not collected |

### App info and performance
| Type | C/S | Notes |
|---|---|---|
| Crash logs | — | No crash-reporting SDK in the build |
| Diagnostics | C, Optional, App functionality | Server request logs (time, endpoint, status, scanned barcode, errors) held by Render; the scan diagnostic record. No device-side diagnostics are sent beyond the request itself |

### Device or other IDs
Not collected (no advertising ID, no device ID; Supabase user id is declared under User IDs).

### Reminders
Local notifications only (`expo-notifications`, scheduled on the device from the user's own settings). No push token, no server involvement; nothing to declare. Disclosed in the privacy policy under "What stays on your phone".

### Location, Financial info, Contacts, Calendar, Files and docs, Web browsing
Not collected. Country comes from the phone's region setting or the user's choice in Settings; it is a profile field (Health info / Personalisation), not location data.

## Section 3 — Data usage and handling, per type

For every type marked C above:
- Collected, not shared.
- Processed ephemerally: **No** for all (OpenAI retention and our storage rule this out).
- Required or optional: as in the tables.
- Purposes: as in the tables; never Advertising or marketing, never Fraud prevention beyond rate limiting, never Compliance.

## Section 4 — Deletion and retention (for the policy text and the account-deletion URL field)

- In app: Settings → Delete account → `DELETE /me` removes profile, food/weight/water/exercise logs, favourites, saved meals, custom foods, recipes, plans, summaries, usage counts; the auth user is deleted; the app reports which of 200 deleted / 502 not deleted / 503 unconfirmed / 500 data left behind actually happened.
- Web: https://fitscan-backend.onrender.com/delete-account describes the in-app path and an email fallback (afitscan@gmail.com).
- Retention: until deletion. Server logs expire on Render's schedule. OpenAI: up to 30 days abuse-monitoring retention, no training on API data (their stated policy).
- Anonymous users who uninstall without deleting: the id is lost with the install; the rows cannot be attributed to them afterwards. The policy says so.

## Processors to name in the privacy policy (already named)

OpenAI (meal text, meal photos, assistant context), Open Food Facts (barcode number only), Supabase (database and auth hosting), Render (API hosting and request logs).

## Keep in step

When any of these ship, update this form and the privacy page in the same change:
social/friends (adds Name, "Other" social info, user interaction), Google sign-in
(adds Personal info from the identity provider), Play Billing (adds Purchase history),
push notifications (adds a push token under Device or other IDs).

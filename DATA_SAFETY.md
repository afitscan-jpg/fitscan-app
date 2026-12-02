# Play Data safety form — Calibreta

Answers for the Play Console "Data safety" section, derived from what the app at
`rc-1` actually does (re-checked 2026-11-04 against the code, after the label
fallback, "Report this estimate" and reminders v3 were merged, and against the
privacy page in backend `pages_router.py`, which must stay in step with this form).

Play's definitions, applied: "collected" = sent off the device to us or a
processor; "shared" = sent to a third party that is not our processor. OpenAI,
Supabase, Render and RevenueCat act as processors on our behalf, so nothing is declared as
"shared" with a third party. Play requires processor transfers to be covered by
the "collected" disclosure, which this does.

## Section 1 — Overview

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** (HTTPS to Render and Supabase; Supabase client uses TLS) |
| Do you provide a way for users to request that their data is deleted? | **Yes** — in app: Settings → Delete account (calls `DELETE /me`, removes every row); web: https://calibreta.fit/delete-account |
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
| Photos | C | Optional | App functionality | Two kinds, both sent to our server and on to OpenAI, neither stored by us: (1) a **meal photo** the user chooses to log by photo (`/ai/parse`, base64 JPEG) for estimation; (2) a **nutrition-label photo** the user takes when a barcode isn't found (`/scan/label`, `label.ts` → `label_router.py` → `label_reader.py`), read into per-100 g values. For a label we keep the barcode, the values read and confirmed, and a sha256 of the photo (`label_reads`), never the image. OpenAI may retain API data up to 30 days for abuse monitoring, so neither is "ephemeral processing" under Play's definition and both must be declared. **Progress photos are never uploaded**: they are stored with expo-file-system on the device only |
| Videos | — | | | Not collected |

### Audio
| Type | C/S | Notes |
|---|---|---|
| Voice or sound recordings | — (not collected by the app) | Dictation uses the phone's speech recogniser (`expo-speech-recognition`; on most Android phones Google's service `com.google.android.googlequicksearchbox`). **It is NOT forced on-device**: `ExpoSpeechRecognitionModule.start` (`text-log-card.tsx`) does not set `requiresOnDeviceRecognition`, so the service may send the audio to Google's servers under Google's terms. The app receives text only; it never captures or transmits audio itself, so Play does not treat it as collected by us. The privacy policy says so ("Who else receives data" → Google) |

### Messages
Not collected. The AI assistant is a conversation with our service, not with other users; its text is covered under "Other user-generated content" below.

### App activity
| Type | C/S | Required? | Purposes | Notes |
|---|---|---|---|---|
| Other user-generated content | C | Optional | App functionality | The meal text the user types or dictates (sent to our server, then OpenAI); assistant questions; custom foods and recipes the user creates; products saved from a label photo; saved meals and favourites; the reason and optional note sent with "Report this estimate" (`report.ts` → `estimate_reports`) |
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

### SDKs that run on the phone (not our servers)
- **Google ML Kit / Play services code scanner** (`expo-camera`, `android/build.gradle`:
  `play-services-code-scanner`, `mlkit:barcode-scanning`) decodes barcodes on the phone;
  no image leaves the phone through it. Google documents that ML Kit may send it
  anonymous performance and usage metrics. **Before submitting, check Google's
  ML Kit "Data disclosure" page and copy its required answers** (typically App info and
  performance → Diagnostics, collected, not shared, for analytics) into this form.
  NOT VERIFIED here: no network capture of the scanner was made.
- **Google Play in-app review** (`expo-store-review`): the rating flow is Google Play's.
- **RevenueCat** (`react-native-purchases` 11.0.3, added on `billing-v1`) talks to Google Play
  Billing on the phone and sends purchase data to RevenueCat's servers (Purchase history
  above). It is configured with the Supabase user id; it is not given the email, health
  data or logs. Adds `com.android.vending.BILLING` to the manifest.

### Reminders
Local notifications only (`expo-notifications`, scheduled on the device from the user's own settings). No push token, no server involvement; nothing to declare. Disclosed in the privacy policy under "What stays on your phone".

### Financial info
| Type | C/S | Required? | Purposes | Notes |
|---|---|---|---|---|
| Purchase history | C | Optional | App functionality, Account management | Only if the user subscribes to Premium (`billing.ts`, `react-native-purchases`). RevenueCat (our processor) receives the Google Play purchase token, product id, purchase/expiry times and the Supabase user id as its app user id; our server stores subscription status and expiry (`entitlements`) and each RevenueCat event (`revenuecat_events`, deleted with the account). **Payment details (card, UPI) never reach us or RevenueCat** — Google Play takes the payment |
| Credit/debit card or bank account, credit score, other financial info | — | | | Not collected (Google Play handles payment) |

### Location, Contacts, Calendar, Files and docs, Web browsing
Not collected. Country comes from the phone's region setting or the user's choice in Settings; it is a profile field (Health info / Personalisation), not location data.

## Section 3 — Data usage and handling, per type

For every type marked C above:
- Collected, not shared.
- Processed ephemerally: **No** for all (OpenAI retention and our storage rule this out).
- Required or optional: as in the tables.
- Purposes: as in the tables; never Advertising or marketing, never Fraud prevention beyond rate limiting, never Compliance.

## Section 4 — Deletion and retention (for the policy text and the account-deletion URL field)

- Deleting the account does **not** cancel a Google Play subscription; the app warns about this in the delete confirmation and offers "Manage subscription". RevenueCat keeps its purchase records under the (now deleted) user id per its own retention.
- In app: Settings → Delete account → `DELETE /me` removes profile, food/weight/water/exercise logs, favourites, saved meals, custom foods, recipes, plans, summaries, usage counts; the auth user is deleted; the app reports which of 200 deleted / 502 not deleted / 503 unconfirmed / 500 data left behind actually happened.
- Web: https://calibreta.fit/delete-account describes the in-app path and an email fallback (afitscan@gmail.com).
- Retention: until deletion. Server logs expire on Render's schedule. OpenAI: up to 30 days abuse-monitoring retention, no training on API data (their stated policy).
- Anonymous users who uninstall without deleting: the id is lost with the install; the rows cannot be attributed to them afterwards. The policy says so.

## Third parties (named in the privacy policy, "Who else receives data")

Every third party that receives data, and what:

| Recipient | What | Via |
|---|---|---|
| OpenAI | meal text, meal photos, **nutrition-label photos**, assistant questions with their grounding context, weekly-insight and meal-plan inputs (totals, targets, goal, diet, country) | our server only; no name, email or account id |
| Open Food Facts | the barcode number | our server |
| Supabase | everything stored (profile, logs, plans, label reads, reports) and sign-in | app + server |
| Render | every API request; request logs | — |
| Google (speech service on the phone) | dictation audio, may be processed on Google's servers | the phone's recogniser, not our code |
| Google (ML Kit / Play services) | barcode-scanner usage metrics, per Google | on-device SDK |
| Google Play | in-app review prompt; Premium subscription payment (Google takes the payment) | on-device SDK |
| RevenueCat | subscription purchase records (purchase token, product, dates) and the Supabase user id; webhook events back to our server | on-device SDK + server |

Not sent anywhere: progress photos (device only), reminders (scheduled on the device),
USDA / CoFID / IFCT (bundled reference data, nothing is sent to them). No analytics,
crash-reporting, advertising or push SDK is in the build (`package.json`); the only
third-party SDK besides Google's that sends data off the phone is RevenueCat (subscriptions).

## Keep in step

When any of these ship, update this form and the privacy page in the same change:
social/friends (adds Name, "Other" social info, user interaction), Google sign-in
(adds Personal info from the identity provider), Play Billing (adds Purchase history),
push notifications (adds a push token under Device or other IDs).

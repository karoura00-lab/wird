# Wird RN — Stage 1 (Android)

Status: Stage 10 built and signed. `build/wird-2.0.apk` (package `com.wirdapp`,
v2.0 / versionCode 11, minSdk 24, targetSdk 34). The JS is smoke-tested in Node
(20/20, see below); native behaviour (audio, microphone, notifications, gestures)
is still unproven — no emulator or device here.

## Files
- `App.tsx` — auth vs home switch.
- `src/api.js` — REST client for https://wird-iota-ten.vercel.app/api; sends
  `Authorization: Bearer <token>` (RN's fetch has no cookie jar).
- `src/AuthScreen.js` — login + signup, Arabic RTL, Wird colours.
- `src/SessionScreen.js` — the core loop: plan card, surah picker when there is no
  plan (`/api/surahs` + `POST /api/plan`), today's verse with «خبّيها وقولها» reveal,
  the previous verse for the connect step, and the three grade buttons
  (جبتها / اتلخبطت شوية / نسيتها) posting `POST /api/grade {verseId, grade, step}`,
  then the next verse from the response. `kind: 'done'` shows the day's summary.
- `src/Shell.js` — two bottom tabs: «وردي» (session) and «تقدّمي» (progress).
- `src/ProgressScreen.js` — `GET /api/progress?off=-120`: the Arabic summary lines,
  solid-of-total, and the ayah strip (solid / shaky / due / not introduced).
- `src/AuthScreen.js` — also has «نسيت الباسورد؟», which opens the web reset page
  (`https://wird-iota-ten.vercel.app/#/forgot`) in the system browser; the reset
  flow is deliberately not reimplemented natively.
- `src/HomeScreen.js` — Stage 1 home, no longer used.
- `src/theme.js` — colours from the web app.

## API change (deployed 2026-12-30)
`api/[...path].js`: `currentUser` and `signout` also accept
`Authorization: Bearer <64-hex token>`; `signin`/`signup` return `token` in the
JSON body. The cookie path is unchanged. Verified live: signup → token → `/api/state`
200 with the header, and cookie sign-in still 200.

## Build recipe (no gradle)
1. `bash build/fetch.sh` — downloads the AAR/JAR closure into `prebuilt/libs`.
2. Install deps where the filesystem is fast. `/workspace` is object storage and
   making ~20k files there takes minutes; `/tmp` is local:
   `rsync -a --exclude node_modules ./ /tmp/rnb/ && cd /tmp/rnb && pnpm install --config.node-linker=hoisted --ignore-scripts`
   (finishes in <1s from the pnpm store).
3. Bundle: `npx react-native bundle --platform android --dev false --entry-file index.js --bundle-output out/index.android.bundle --assets-dest out/res`
4. Hermes bytecode (required, release builds do not run plain JS):
   `node_modules/react-native/sdks/hermesc/linux64-bin/hermesc -emit-binary -O -out out/index.android.bundle.hbc out/index.android.bundle`
   then copy the .hbc over `android/app/src/main/assets/index.android.bundle`.
5. `bash build/apk.sh` — merges lib resources, aapt2 link, javac, d8, zipalign,
   apksigner with `/workspace/apps/wird-android/build/debug.keystore`.

## Audio (Stage 3, wired)
`react-native-sound` 0.13.0 is Kotlin + TurboModule codegen — unusable without
kotlinc/codegen. **0.11.2 is pure Java** and is what the build uses:
- the two sources live in `android/app/src/main/java/com/zmxv/RNSound/` (javac
  picks them up from the source tree, no gradle needed);
- `MainApplication.getPackages()` returns `new RNSoundPackage()` next to
  `MainReactPackage()`, module name `RNSound`;
- JS side is installed in the Metro project (`/tmp/rnb`), `package.json` records
  `react-native-sound@0.11.2`.
SessionScreen plays `verse.audio` (the reciter's published mp3 from
cdn.islamic.network, verified 200) with a single Sound instance: «سمّع» / «إيقاف»,
released on verse change and unmount, with an Arabic error line if playback fails.
Nothing is synthesised.

## «سمّع» (Stage 5)
- `android/app/src/main/java/com/wirdapp/speech/SpeechModule.java` — hand-written
  wrapper over Android's own `android.speech.SpeechRecognizer` (ar-SA, partial
  results, no Firebase, no new dependency). Emits one `wirdSpeech` event stream
  with `type: ready | speech | end | partial | result | error`; module name
  `WirdSpeech`, registered by `SpeechPackage`.
- `src/speech.js` — event subscription, start/stop/destroy, and Android's error
  codes said in Arabic (network, no match, permission, language not supported).
- `src/recite.js` — the same normalisation and word alignment as the web app's
  `listen.js` (tashkeel stripped, أإآٱ→ا, ة→ه, ى→ي, ؤ→و, ئ→ي, ء dropped,
  Levenshtein-based `near`), so both apps give the same percent.
- SessionScreen: «🎙 سمّع» asks for RECORD_AUDIO at runtime, shows live text, then
  the percent, the verdict, the coloured words and «ده تقدير من اللي سمعه
  الميكروفون…». Under three understood words there is no score and no grade.
  At 85%+ / 50–85 / under 50 the estimate is saved as solid / shaky / forgot, the
  three buttons stay visible, and picking a different one wins (picking the same
  one just advances without re-posting).
- The reciter button is labelled «اسمع الآية» so the two are not both «سمّع».
Tested: the scoring module was run in Node against exact, missing-word, near,
junk, one-word and empty inputs — 100 / 75 / 100 / 0 / 25 / 0, and the
under-three-words guard blocks the junk and one-word cases.

## Account tab (Stage 6)
`src/AccountScreen.js`, third tab «حسابي»: email, account type, reciter, plus
state from `GET /api/plus/state?off=-120`. Free accounts see «اختيار القارئ في
وِرد بلس» and a «افتح وِرد بلس» button that opens the web `#/plus` page — the
price and InstaPay stay on the web, nothing about payment is restated natively
and nothing promises automatic confirmation. A pending plus request shows «طلب
بلس وصل، ومستني مراجعة الدفع.» Premium accounts get the reciter list from
`GET /api/surahs` and `POST /api/reciter` (verified live: free account gets 402
with the same Arabic message). Privacy and terms open the web pages.

## Session persistence and offline (Stage 7)
- `android/app/src/main/java/com/wirdapp/store/StoreModule.java` — `WirdStore`,
  SharedPreferences `wird_store` with MODE_PRIVATE: get/set/remove a string.
- `src/store.js` — wrapper that falls back to memory if the module is missing.
- `src/api.js` — `setToken` now saves the token; `loadSavedToken()` restores it.
- `App.tsx` — on start: restore the token, confirm it with `GET /api/me`
  (verified live: 200 with a bearer token, 401 with a bogus one). 401 clears the
  session; a network failure keeps the saved user and opens the app offline.
  Sign-out clears the token and the saved user.
- SessionScreen — every successful `/api/state` is cached; when the request fails
  for a network reason the cached portion is shown with «مش متصل — ده آخر ورد
  محفوظ عندك.». Nothing pretends to be fresh.

## Account deletion (Stage 8)
`src/AccountScreen.js` has an «امسح حسابي» card with the web app's wording: the
warning about losing progress, reviews, the push subscription and any plus
request, «اكتب الباسورد عشان تتأكد», an error line, and «امسح حسابي نهائيًا».
It posts `POST /api/account/delete {password}`, clears the cached state, token
and user, and returns to the auth screen. Verified live end to end: wrong
password → 401 «الباسورد غلط» with the account untouched (`/api/me` still 200);
correct password → 200 and the session dead (`/api/me` 401).

## Smoke test (Stage 9)
`smoke.cjs` renders every screen with `react-test-renderer`, a mocked
`react-native` (View/Text/Pressable/StyleSheet/Platform/Linking/
PermissionsAndroid/NativeModules/NativeEventEmitter), a mocked
`react-native-sound`, and a stubbed `fetch` — no network, no device. It covers:
AuthScreen sign-in, the sign-up switch and a real sign-in that calls `onDone`;
SessionScreen for a new verse, a hidden review, grading that advances to the
day's end, the surah picker when there is no plan, sign-out on 401, and the
offline fallback to the saved state; the «سمّع» result path (100% → posts
`solid`, shows «ده تقدير»), a manual grade overriding the saved estimate
(posts `forgot`), and junk speech that must not be graded; ProgressScreen with
and without a plan; AccountScreen free, premium (reciter list), a pending plus
request, and the delete-account error path.
It cannot prove: native module behaviour (audio playback, the recogniser),
permissions dialogs, gestures and scrolling, layout and RTL rendering on a real
screen, or anything about the signed APK on a device.

Run it (needs the Metro project on a fast filesystem):
    rsync -a --exclude node_modules --exclude build ./ /tmp/rnb/
    cd /tmp/rnb && pnpm add -D react-test-renderer@18.2.0 --config.node-linker=hoisted
    node smoke.cjs
Expected: `18/18 passed`. It found no crash in the app code; the four failures it
did produce during development were bugs in the test harness itself (text
traversal order, a leaked fetch stub, clearing the speech listener too early).

## Daily reminder (Stage 10)
`android/app/src/main/java/com/wirdapp/reminder/` — `ReminderModule` (`WirdReminder`)
schedules one inexact repeating daily alarm (fixed request code 7001) and
`ReminderReceiver` posts one notification (fixed id 7001, channel «تذكير وِرد»)
that opens the app; POST_NOTIFICATIONS is declared and requested at runtime on
Android 13+ only when the learner turns the reminder on. Notification text is
plain: «ورد النهاردة مستنيك.»
Duplicate guard, by design: the «حسابي» tab reads `GET /api/push/state`. If the
account already has an active browser push subscription the app shows «التذكير
شغال من المتصفح» and refuses to schedule a local alarm, and it cancels a local
alarm it had set earlier. Only accounts with no active subscription are offered
the local times (06:00 / 12:00 / 18:00 / 21:00).

## Known gaps
- No runtime proof: no emulator, no device here.
- Package name differs from the old WebView APK (`com.instinct.wird`), so it
  installs side by side instead of updating.
- Push notifications are not wired (needs FCM, deliberately deferred).

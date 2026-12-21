# NG Placements – student Android app

A small Android app for students, installed directly from an APK (no Play Store).
It uses the same backend and database as the website.

| Tab | What it does |
|---|---|
| **Home** | Application counts, latest updates, my applications with status history and interview rounds |
| **Jobs** | Open jobs for the student (search, Jobs / Internships / Paid projects), job details with status (cancelled, filled, on hold…), match score, **Apply** (job questions, resume, cover letter) and **Show interest** (reason, plan, resume; shows the PoC's decision) |
| **Alerts** | Notifications list, mark as read, tap to open the related job or application |
| **Profile** | Photo, phone, LinkedIn, GitHub, portfolio, about, resumes (add, set main, delete), submit for approval |
| **More** | Links that open the website: job readiness, self applications, ATS checker, scam check, post placement |

Skills, education and English level stay on the website (a button in the app opens it):
those forms are large, and any profile change sends an approved profile back for approval. **Push notifications** come from the backend:
every notification it creates for a student also goes to their phone
(see `docs/PUSH_NOTIFICATIONS.md`).

- Package name: `org.navgurukul.placements` (can never change after students install the app)
- Tech: React + Vite + Tailwind inside Capacitor 9; Google sign-in with Android Credential Manager
- APK size: about 5–8 MB

---

## One-time setup (about 30 minutes)

You need: access to the Firebase project, the Google Cloud project that has the
website's Google OAuth client (`GOOGLE_CLIENT_ID` on Render), and admin on this
GitHub repository. **This repository is public: never commit the keystore, its passwords or the Firebase
service-account key.** They go into GitHub secrets only.

### 1. Firebase: add the Android app (for push)
Done: the Firebase project is `placements-592dd`, and its `google-services.json` is committed at
`mobile/android/app/google-services.json` (its values ship inside every APK; they are not a password).
Restrict its API key in Google Cloud → APIs & Services → Credentials → the "Android key" → Android apps:
package `org.navgurukul.placements` + the release SHA-1. A `GOOGLE_SERVICES_JSON` repository secret,
if set, replaces the committed file in CI.

(The backend half — the service-account JSON on Render — is described in `docs/PUSH_NOTIFICATIONS.md`.
Both must come from the **same** Firebase project.)

### 2. Create the release signing key (do this once, keep it forever)
Every update must be signed with this same key, or phones will refuse to install it.
On any computer with Java installed:

```bash
keytool -genkeypair -v -keystore ng-placements-release.jks -alias ngplacements -keyalg RSA -keysize 2048 -validity 10000
```

Choose a strong password. Then **back up the `.jks` file and the password** somewhere safe
(e.g. the team password manager / a private drive). Losing it means every student must
uninstall and reinstall the app.

Add four more GitHub secrets:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | output of `base64 -w0 ng-placements-release.jks` (macOS: `base64 -i ng-placements-release.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_ALIAS` | `ngplacements` |
| `ANDROID_KEY_PASSWORD` | the key password (same as keystore password if you pressed Enter) |

Get the key's SHA-1 fingerprint (needed in the next step):

```bash
keytool -list -v -keystore ng-placements-release.jks -alias ngplacements | grep SHA1
```

### 3. Google sign-in: register the app
In **Google Cloud Console → APIs & Services → Credentials**, in the **same project** as the
website's OAuth client:
1. **Create credentials → OAuth client ID → Android**.
2. Package name `org.navgurukul.placements`, SHA-1 from step 2. Save.

That's all. The app asks Google for a token for the website's existing **Web** client
(it reads the ID from the backend), and the backend checks it. You don't paste the Android
client ID anywhere. Also add the same SHA-1 in Firebase → Project settings → your Android app
(optional, but keeps both consoles in sync).

If the OAuth consent screen is in *Testing* mode, only listed test users can sign in;
set it to *In production* (no Google review is needed for email/profile scopes).

### 4. Backend settings on Render (`navgurukul-placement-api` → Environment)

| Variable | Value |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | service-account JSON (see `docs/PUSH_NOTIFICATIONS.md`) |
`GOOGLE_CLIENT_ID` is already set for the website and is reused.

The app's latest version, minimum version and download link are not Render settings: they
are in `backend/constants/mobileApp.js`.

---

## Building and releasing

There are two ways a change reaches students:

| Change | How it reaches students |
|---|---|
| Screens and app logic (`mobile/src`, styles, text) | **Live update**: automatic, no new APK |
| Native shell: Capacitor plugins, `capacitor.config.json`, `mobile/android/`, app icon or name | **New APK**: students install it over the old one |

### Live updates (most changes)

Merge to `main`. The **App live update** workflow (`.github/workflows/mobile-live-update.yml`) builds
`mobile/` into a zip and publishes it, with `live-manifest.json`, in the `app-live` GitHub release
(a prerelease, so "latest release" stays the APK). The backend passes the manifest on to the app
(`GET /api/auth/mobile/config` → `liveUpdate`, cached for 5 minutes).

On the phone (`src/lib/liveUpdate.js`, plugin `@capgo/capacitor-updater`, self-hosted, stats off):
- the app checks when it opens and when it comes back to the foreground (at most every 10 minutes),
  downloads a newer update quietly and checks its SHA-256;
- it switches to the update the next time the app is closed or sent to the background, so
  nobody is interrupted;
- an update that fails to start is rolled back to the last working version within 10 seconds, and
  is never tried again;
- an update is only used on an APK with the same **native fingerprint**
  (`node scripts/native-fingerprint.mjs`). After a native change, phones keep their current
  screens until they install the new APK.

**Which update is a phone on?** More screen → bottom line, e.g. `NG Placements v1.0.2 · update 7`.
**Undo a bad update:** revert the commit on `main`. That publishes the old code as a newer update.

### APK releases (native changes only)

The APK is built by GitHub Actions (`.github/workflows/android-apk.yml`), so nobody needs
Android Studio.

- **Test build:** any push that changes `mobile/` builds an APK. Open the run in the
  **Actions** tab → **Artifacts** → `ng-placements-apk`. Without the keystore secrets it is a
  *debug* build: Google sign-in will not work in it (its signing key changes every run).
- **Release:** set `"version"` in `mobile/package.json` and `LATEST_VERSION` in
  `backend/constants/mobileApp.js` to the new version, merge, then create a tag with the same
  version (the build stops if the three don't match):

  ```bash
  git tag app-v1.0.3
  ```

  ```bash
  git push origin app-v1.0.3
  ```

  The workflow builds a signed APK and publishes a GitHub Release with
  `ng-placements-1.0.3.apk` and `ng-placements.apk`. The run summary shows the SHA-1 of
  the signing key, which must match step 3.
- **Installed apps** learn about it from `LATEST_VERSION` once the backend has deployed the
  merge: students see "Update available" and download it over the old one (login kept).

### Installing on a phone (share with students)
1. Open the download link in Chrome and download `ng-placements.apk`.
2. Tap the file. If asked, allow **Install unknown apps** for Chrome.
3. If Play Protect warns about an unknown app, choose **Install anyway** (it is our app,
   not from the Play Store).
4. Open **NG Placements**, sign in with your @navgurukul.org Google account and
   **Allow notifications**.
5. Xiaomi / Redmi / Realme / Oppo / Vivo phones: Settings → Apps → NG Placements →
   Battery → **No restrictions**, otherwise notifications can arrive late.

---

## Developing

```bash
cd mobile && npm install
```

```bash
npm run dev
```

Opens on http://localhost:3100 against the backend at `http://localhost:5001`
(set `VITE_API_URL` to change). In the browser there is a *development login* with
email + password, because Google sign-in only works inside the Android app.

To build the Android project locally you need Node 24, JDK 21 and the Android SDK
(platform 37):

```bash
npm run sync
```

```bash
cd android && ./gradlew assembleDebug
```

App icons and splash screens are generated from `assets/` with `npm run icons`.

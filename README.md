# 🎒 BeePack (Smart Backpack)

**BeePack is a mobile app (Android & iOS) with a smart bag.** RFID tags on your belongings, an ESP32 with an RC522 reader inside the bag and a reed switch at its opening tell the app what's in the bag. When the bag closes it checks itself: if something you need today is missing, or the bag is opened while guard mode is on, your phone gets a notification.

Team project for the BACSE291 Innovative Design Project course, VIT Vellore (Project ID 22546IDP02). Domain: IoT, RFID, embedded systems, mobile & web development.

**Features:** Google sign-in · items linked to RFID tags (pair by tapping the tag on the reader) · live inventory (in bag / missing) · open/closed bag status · guard (security) mode · missing-item and security alerts by phone notification and email · bag days & reminders · event history · several bags per account · works on the website too.

---

## 🧰 Tech Stack

| Layer | Technology |
|:---|:---|
| **Mobile app** | [Capacitor 8](https://capacitorjs.com) (Android & iOS), one codebase with the website. Plugins: Push Notifications, Splash Screen, Status Bar, [@capgo/capacitor-social-login](https://github.com/Cap-go/capacitor-social-login) (native Google sign-in) |
| **Frontend (UI)** | HTML5, CSS3 (custom design system, dark theme, phone-first layouts), vanilla JavaScript (no framework), Canvas animations; Google Identity Services (web sign-in); Web Bluetooth (BLE demo) |
| **Backend (API)** | Node.js 20+, Express 4 REST API, `jose` (JWT: Google token checks, Firebase auth), Nodemailer (SMTP email) |
| **Database** | PostgreSQL on [Neon](https://neon.com) (serverless Postgres, cloud) via `pg` (node-postgres); [PGlite](https://pglite.dev) (Postgres in WebAssembly) for local development and tests; JSONB records with unique indexes and foreign keys |
| **Authentication** | Google Sign-In (OAuth 2.0 / OpenID Connect ID tokens, verified on the server), hashed session tokens, per-bag device keys for the ESP32 |
| **Notifications** | Firebase Cloud Messaging (HTTP v1) for phone notifications, email over SMTP |
| **Hardware** | ESP32 dev board (Wi-Fi), RC522 / MFRC522 13.56 MHz RFID reader (SPI), passive RFID tags, reed switch + magnet, 3.7 V Li-Po + TP4056 charger |
| **Firmware** | C++ on the Arduino framework (arduino-esp32), MFRC522 and ArduinoJson libraries, Wi-Fi + HTTP (JSON) to the API, flash storage (Preferences); built with Arduino CLI / PlatformIO |
| **Cloud & tools** | Neon CLI (`neon.ts`), Firebase, Google Cloud (OAuth clients), Git & GitHub, npm, Android Studio (Gradle), Xcode (Swift Package Manager) |
| **Testing** | 8 automated Node.js test suites (285 checks) against a throwaway database: API, multi-user isolation, security, Google sign-in, guard mode & notifications, tag pairing, email |

```
 Phone app / website  ──HTTPS──►  Node.js + Express API  ──►  PostgreSQL (Neon)
 (Capacitor, JS)                  │        ▲                   
                                  │        └── ESP32 in the bag (Wi-Fi, device key)
                                  ├──► Firebase Cloud Messaging ──► phone notifications
                                  └──► SMTP ──► email alerts
```

---

## 📁 Repository Structure

```
BeePack/
├── frontend/         # The app's UI (shared by the phone app and the website)
├── android/, ios/    # Native Android and iOS projects (Capacitor)
├── backend/          # Node.js/Express API: sign-in, bag checks, guard mode, notifications
├── database/         # PostgreSQL layer, schema, seed data, import/copy/view tools
├── esp32/            # ESP32 firmware (bag sensor + RFID) and wiring guide
├── scripts/          # Build check, Firebase check
├── neon.ts           # Neon project configuration
└── package.json      # npm scripts and dependencies
```

---

## 📱 Install the Android app

GitHub builds the app: **[download BeePack.apk](../../releases/download/android-latest/BeePack.apk)** (latest test build) on your Android phone, open it, and allow your browser to install apps when asked.

- To make a new build: **Actions → Build Android APK → Run workflow**. Enter your BeePack server's address (e.g. `http://192.168.1.10:3000`) to build it into the app, or leave it empty and set it in the app under **Settings → Device & server**. It also rebuilds when the app changes on `main`.
- The phone must be able to reach the server: while it runs on a laptop, put both on the same Wi-Fi (a phone hotspot works; some campus networks block devices from reaching each other).

---

## 🚀 Quick Start

### 1. Prerequisites
- **Node.js**: v20.19 or higher
- **Web Browser**: Chrome / Edge / Opera (for Web Bluetooth API support)
- **Hardware (Optional for physical build)**: ESP32 development board + RC522 RFID module

### 2. Install & Run Backend / Frontend
```bash
# Clone the repository
git clone <repo-url>
cd BeePack

# Install dependencies
npm install

# Start the fullstack development server
npm run dev
# or
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

Nothing else to install: without `DATABASE_URL`, the server runs a local PostgreSQL database (PGlite) stored in `database/data/pgdata/`. Have data in the old `database/data/bag_database.json`? Stop the server and run `npm run db:import` once.

### 3. Run Automated Tests
```bash
# Run every test suite (each uses its own throwaway database)
npm test
# or one suite
npm run test:api
npm run test:v2
npm run test:person2
npm run test:pairing    # RFID tag pairing
npm run test:security   # auth, data isolation, device keys
npm run test:google     # Google sign-in token checks

# Check that every JavaScript file is valid (BeePack has no compile step)
npm run build
```

---

## 🔐 Security & Configuration

- **Sign-in.** With Google. The web app uses the Google button (Google Identity Services); the Android/iOS app uses native Google sign-in. Either way the app gets an ID token from Google and the server checks it (Google's signature, our client ID, expiry, verified email) before signing the user in. An existing account with the same email is linked. In development the sheet also offers email-only sign-in (no password) for testing; `NODE_ENV=production` turns that off. `ALLOW_DEMO_LOGIN=true` turns it back on; don't do that for real users.
- **Your data only.** Every user-data API needs `Authorization: Bearer <token>`, and a user can only read or change their own items, bags, reminders, emails, activity and profile.
- **ESP32 device keys.** Each bag has a secret device key and the ESP32 sends it as `X-Device-Key`. The key also tells the server which bag (and owner) a scan belongs to. Find it in the app under **Settings → Device & server → Bag devices**, then put it on the device (see [esp32/README.md](esp32/README.md)). **New key** replaces it; the old one stops working.
- **Data.** A PostgreSQL database: hosted when `DATABASE_URL` is set, otherwise a local one in `database/data/pgdata/` (not in git). Each collection is a table, and each record is a row; emails, Google accounts and device keys are unique, and deleting a user deletes their data. A new database starts with demo data in development and empty in production. Sessions are stored in the database (only hashes of tokens).

| Variable | Default | Purpose |
|:---|:---|:---|
| `PORT` | `3000` | Server port |
| `NODE_ENV` | — | `production` turns off email sign-in and starts a new database empty |
| `DATABASE_URL` | from `.env.local` | PostgreSQL connection string (Neon pooled). Not set: local database in `database/data/pgdata/` |
| `DATABASE_URL_UNPOOLED` | from `.env.local` | Direct connection, used to create tables |
| `GOOGLE_CLIENT_ID` | — | Google OAuth **Web** client ID. Turns on Google sign-in (web and Android) |
| `GOOGLE_IOS_CLIENT_ID` | — | Google OAuth **iOS** client ID (iPhone app) |
| `ALLOW_DEMO_LOGIN` | — | `true` re-enables email-only sign-in in production (not recommended) |
| `ALLOW_DB_RESET` | — | `true` enables `POST /api/reset-db` (wipes all data; tests only) |
| `BEEPACK_PGLITE_DIR` | `database/data/pgdata` | Where the local database is stored |
| `REMINDER_RECHECK_MS` | 6 hours | Longest the reminder check sleeps without looking at the database |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | — | Real email delivery (otherwise emails are only recorded). Port 465 (SSL) or 587 (STARTTLS); the password is never sent without encryption |
| `APP_URL` | `http://localhost:3000` | Address of the BeePack web app, used for links in emails |
| `FIREBASE_SERVICE_ACCOUNT_FILE` | — | Path to the Firebase service account key (.json). Turns on phone notifications. Or `FIREBASE_SERVICE_ACCOUNT` with the file's contents |

### Seeing the data

- `npm run db:view` lists every table and how many records it has, in the database the server uses (Neon when `.env.local` is set, otherwise the local one). `npm run db:view -- items` shows one table, `--user <id>` one user's records, `--json` full records.
- Local database only: in development the server also opens it on `localhost:5433` (this computer only) for database apps such as TablePlus, DBeaver, pgAdmin or a VS Code PostgreSQL extension: user `postgres`, password `postgres`, database `postgres`, SSL off. `BEEPACK_DB_VIEWER_PORT=0` turns this off.
- Neon: open your project at [console.neon.tech](https://console.neon.tech) → **Tables** to browse and edit, or **SQL Editor** to run queries. Each record is in the `data` column.

### The hosted database (Neon)

BeePack's data lives in a [Neon](https://neon.com) Postgres project (linked in `.neon`, settings in `neon.ts`).

1. Install the Neon CLI and sign in: `npm i -g neon`, then `neon login`.
2. `neon env pull` writes the connection strings to `.env.local` (`DATABASE_URL` pooled, `DATABASE_URL_UNPOOLED` direct). This file holds the database password: it is gitignored, never commit or share it.
3. `npm start` reads `.env.local` and uses Neon. Tables are created on first start over the direct connection; normal traffic uses the pooled one.
4. Moving data in: `npm run db:copy-local-to-hosted` copies the local database (`database/data/pgdata`) into Neon, `npm run db:import` copies an old `bag_database.json`. Both skip records that already exist (add `--overwrite` to replace them).

Where it runs matters: every request makes one or two round trips to the database, so host the server in the same region as the Neon project. The server lets Neon sleep when nobody is using BeePack: the reminder check only wakes the database when a reminder is due (and every 6 hours), and `GET /api/health` doesn't touch the database (`/api/health?deep=1` does).

To run without Neon (offline), remove or rename `.env.local`: the server falls back to the local database.

Tests never use `.env.local`. To run them against a hosted database, give them a throwaway one (e.g. a temporary Neon branch): `BEEPACK_TEST_DATABASE_URL=… npm test`. They wipe it, and refuse to run against the database in `.env.local`.

### The online server (Neon Functions)

BeePack's server runs online as a **Neon Function** in the same region as its database (Singapore), so the app and the bag work anywhere, with no laptop:

**https://br-divine-feather-bik9yw6e-api.compute.c-5.ap-southeast-1.aws.neon.tech**

- The Android app built on GitHub has this address built in (repository variable `APP_SERVER_URL`), and the ESP32 firmware uses it by default (HTTPS, certificate checked).
- `backend/function.mjs` runs the same Express API (`npm start`) as a Neon Function; `neon.ts` declares it, its settings, and a schedule that fires due reminders every 30 minutes.
- Deploy changes: put the settings in `.env.deploy` (gitignored): `FIREBASE_SERVICE_ACCOUNT=<base64 of the Firebase key .json>`, `GOOGLE_CLIENT_ID=<Web client ID>` and `ALLOW_DEMO_LOGIN=false`. Then run `neon deploy --env .env.deploy`. After a deploy, the previous version can keep answering for a few minutes until it goes idle.
- Sign-in is **Google only** online. `npm start` on a laptop still offers email sign-in (development) and uses the same database, so only run it on a network you trust.
- `npm start` still runs the server (and the website) on your laptop, using the same database.

### Alerts: guard mode, missing items and phone notifications

- **Missing items:** when the bag closes, the ESP32 scans it. On a bag day (your schedule), any missing item sends an alert.
- **Guard mode:** switch it on in the app (dashboard → *Your bag*) or on the bag (`g` over USB serial). Opening the bag while it's on sends a **security alert** and the bag's LED flashes rapidly. The dashboard shows whether the bag is open or closed.
- **Where alerts go:** your phone (BeePack app) and your email. Choose which alerts you get in **Settings → Notifications**.

### Setting up phone notifications (Firebase)

Phone notifications use Firebase Cloud Messaging (free). Use the same Google Cloud project as Google sign-in if you like.

1. In the [Firebase console](https://console.firebase.google.com/), add a project (or add Firebase to your existing Google Cloud project).
2. **Add app → Android**, package name `com.beepack.rememberingbag`. Download `google-services.json` and put it in `android/app/`.
3. **Project settings → Service accounts → Generate new private key.** Save the file outside git (e.g. `firebase-service-account.json` in the project root, which is gitignored) and add `FIREBASE_SERVICE_ACCOUNT_FILE=firebase-service-account.json` to `.env`. This key is secret: anyone with it can send notifications to your users.
4. In `frontend/js/config.js` set `pushNotifications: true`, then `npx cap sync` and build the app in Android Studio.
5. Open the app, sign in and allow notifications. **Settings → Notifications → Send a test notification** should reach the phone.

iPhone: also needs an Apple Developer account (APNs key uploaded to Firebase, `GoogleService-Info.plist`, and the Push Notifications capability in Xcode).

### Setting up Google sign-in

In [Google Cloud Console](https://console.cloud.google.com/) (one project for everything):

1. **Google Auth Platform → Branding:** app name *BeePack*, support email. **Audience:** *External*. While it's in *Testing*, add the Google accounts that may sign in as test users (or publish the app).
2. **Clients → Create client → Web application.** Under *Authorized JavaScript origins* add every address the website is opened from, e.g. `http://localhost:3000`, `http://localhost` and your hosted URL. Its client ID is `GOOGLE_CLIENT_ID`.
3. **Android app:** create a client of type **Android** with package name `com.beepack.rememberingbag` and the SHA-1 of the key that signs the app (`cd android && ./gradlew signingReport` for debug builds; add the release / Play signing SHA-1 later). Nothing to copy into the app: Android uses the Web client ID.
4. **iPhone app:** create a client of type **iOS** with bundle ID `com.beepack.rememberingbag`. Its client ID is `GOOGLE_IOS_CLIENT_ID`. In Xcode add a URL type whose scheme is the *iOS URL scheme* shown for that client (`com.googleusercontent.apps.…`).
5. Restart the server with the variables set. The sign-in sheet shows the Google button; `GET /api/auth/config` shows what the app sees.

The phone app needs a server to sign in with Google: set its address in **Settings → Device & server**, or build it in by setting `serverUrl` in `frontend/js/config.js` and running `npx cap sync`. Without a server, the app runs in on-device demo mode with a local profile.

---

## 🏷️ Pairing RFID Tags with Items

Each item is linked to the UID of the RFID tag stuck on it. Items start with a demo UID and show **Not paired** until you pair a real tag.

1. Connect the app to the server the ESP32 posts to (**Settings → Device & server**; the web app served by `npm start` is already connected), and make sure the ESP32 has its bag's device key (see Security above).
2. Tap **Pair Tag** on an item (onboarding step 5, or **Settings → Bags & RFID Items**). Adding an item there goes straight to pairing.
3. Hold the item's tag against the bag's reader and press the bag's scan button (BOOT) within 60 seconds.
4. The scan must contain exactly one tag that isn't paired yet. Already-paired tags in the bag are ignored. The bag beeps green when the tag is paired, red if it should be retried (no new tag, or more than one).

No reader handy? Use **Enter the tag UID by hand** with the UID printed by `esp32/uid_scanner_test`. A tag can only be paired with one item.

API: `POST /api/rfid/capture` (`{ itemId? }`) opens the window, `GET /api/rfid/capture` polls it, `DELETE /api/rfid/capture` cancels. While a window is open, `/api/hardware/scan` treats the scan as a pairing scan and leaves it out of scan history.

---

## 📦 Folder Details

### 🖥️ 1. `frontend/`
Contains the modern, glassmorphic single-page web application with interactive controls:
- **`index.html`**: Core web application shell.
- **`css/style.css`**: Design system tokens, responsive layouts, and animations.
- **`js/`**:
  - `app.js`: Main frontend controller and view orchestrator.
  - `ble.js`: Web Bluetooth API integration for real-time ESP32 sync.
  - `dashboard.js`: Live packing status, readiness gauges, and item checklists.
  - `simulator.js`: Virtual RFID scanner and bag packing simulator.
  - `onboarding.js`: User type, schedule, bag, and tag registration wizard.
  - `compartments.js` & `bag-demo.js`: Interactive visual compartments and demo modes.

### ⚙️ 2. `backend/`
Contains the Express.js server providing REST APIs and business logic:
- **`server.js`**:
  - Google sign-in (`google_auth.js` checks the ID token) and database-backed sessions
  - Onboarding lifecycle and schedule management
  - Daily bag check engine (compares scanned RFID UIDs against schedule items)
  - Missing item notification dispatcher
  - Web Bluetooth & hardware sync endpoints
- **`test_api.js`**: Core API endpoint integration test suite.
- **`test_google_auth.js`**: Google sign-in: valid, forged, expired and wrong-app tokens, account linking, production mode.
- **`test_v2_flow.js`**: Full multi-user isolation and daily bag check automated test suite.

### ⚡ 3. `esp32/`
Contains embedded firmware and hardware wiring documentation:
- **`smart_bag_wifi/`**: Wi-Fi firmware used with the mobile app. POSTs scans to `/api/hardware/scan` and zipper events to `/api/bag/event` on the Node server.
- **`smart_bag_firmware/`**: BLE firmware (GATT service `4fafc201-1fb5-459e-8fcc-c5c9c331914b`) for Web Bluetooth in desktop Chrome.
- **`uid_scanner_test/`**: Diagnostic sketch for testing MFRC522 tag UID detection over Serial.
- **`platformio.ini`**: PlatformIO configuration file for ESP32 builds.
- **`WIRING.md`**: Pinout connection table between ESP32 and MFRC522 RFID reader.

### 💾 4. `database/`
PostgreSQL data layer:
- **`index.js`**: Tables, the `store` used by the server (`store.items.find({ userId })`, `insert`, `save`, `update`, `remove`), transactions, and first-start seeding.
- **`client.js`**: Connects to `DATABASE_URL`, or runs the local PGlite database.
- **`seed.js`**: Demo data for development.
- **`import_json.js`**: `npm run db:import` copies the old `bag_database.json` (and its sessions) into the database.
- Tables: `users`, `schedules`, `bags`, `items`, `reminders`, `scans`, `activities`, `notifications`, `notification_settings`, `sent_emails`, `lists`, `sessions`.

---

## 🔌 ESP32 Pinout Guide

| MFRC522 Pin | ESP32 Pin | Description |
|:---|:---|:---|
| **3.3V** | 3V3 | Power (Do NOT connect to 5V) |
| **GND** | GND | Ground |
| **RST** | GPIO 22 | Reset Pin |
| **SDA (SS)** | GPIO 5 | SPI Chip Select |
| **SCK** | GPIO 18 | SPI Clock |
| **MOSI** | GPIO 23 | SPI Master Out Slave In |
| **MISO** | GPIO 19 | SPI Master In Slave Out |
| **REED SWITCH (DO)** | GPIO 4 | Bag open/close sensor (closed = LOW) |
| **STATUS LED** | GPIO 2 | On-board LED: long blink = all present, fast = missing, rapid = security alert |
| **SCAN BUTTON** | GPIO 0 | The board's BOOT button |

Full guide: [esp32/WIRING.md](esp32/WIRING.md).

---

## 🛡️ License
MIT License. Built for the BeePack Smart Backpack IoT Project.

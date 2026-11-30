# 🎒 BeePack (Smart Backpack)

An intelligent, IoT-enabled backpack system that uses **RFID sensing (ESP32 + MFRC522)**, **Web Bluetooth Low Energy (BLE)**, and a **Fullstack Web Application** to detect packed items in real-time and alert you whenever essential items are missing before you leave.

---

## 📁 Repository Structure

```
BeePack/
├── frontend/         # Modern web UI, interactive bag dashboard, 3D/canvas simulator, BLE connector
├── backend/          # Node.js/Express REST API, Google Auth session manager, packing check engine
├── esp32/            # ESP32 C++ firmware (Arduino/PlatformIO), MFRC522 SPI RFID reader & BLE server
├── database/         # JSON database storage layer, seed dataset, and schema definitions
├── package.json      # Root NPM script runner and dependencies
└── README.md         # Project documentation & setup guide
```

---

## 🚀 Quick Start

### 1. Prerequisites
- **Node.js**: v18.0.0 or higher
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
```

---

## 🔐 Security & Configuration

- **Sign-in.** In development, sign-in is email-only (no password; any email works) so the demo is easy to run. **This is not secure.** With `NODE_ENV=production` it is switched off and returns *"Sign-in isn't available yet"* until real Google sign-in is set up. `ALLOW_DEMO_LOGIN=true` turns it back on explicitly; don't do that for real users.
- **Your data only.** Every user-data API needs `Authorization: Bearer <token>`, and a user can only read or change their own items, bags, reminders, emails, activity and profile.
- **ESP32 device keys.** Each bag has a secret device key and the ESP32 sends it as `X-Device-Key`. The key also tells the server which bag (and owner) a scan belongs to. Find it in the app under **Settings → Device & server → Bag devices**, then put it on the device (see [esp32/README.md](esp32/README.md)). **New key** replaces it; the old one stops working.
- **Data.** Stored in `database/data/bag_database.json` (not in git). It is created on first start: demo data in development, empty in production. Writes are atomic, and a damaged file is never overwritten with demo data. Sessions are kept in `database/data/sessions.json` (only hashes of tokens), so restarting the server doesn't sign anyone out.

| Variable | Default | Purpose |
|:---|:---|:---|
| `PORT` | `3000` | Server port |
| `NODE_ENV` | — | `production` disables demo sign-in and starts with an empty database |
| `ALLOW_DEMO_LOGIN` | — | `true` re-enables email-only sign-in in production (not recommended) |
| `ALLOW_DB_RESET` | — | `true` enables `POST /api/reset-db` (wipes all data; tests only) |
| `BEEPACK_DB_FILE` | `database/data/bag_database.json` | Database file location |
| `BEEPACK_SESSIONS_FILE` | next to the database | Sessions file location |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | — | Real email delivery (otherwise emails are only recorded). Port 465 (SSL) or 587 (STARTTLS); the password is never sent without encryption |
| `APP_URL` | `http://localhost:3000` | Address of the BeePack web app, used for links in emails |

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
  - Google OAuth / Mock Auth session provider
  - Onboarding lifecycle and schedule management
  - Daily bag check engine (compares scanned RFID UIDs against schedule items)
  - Missing item notification dispatcher
  - Web Bluetooth & hardware sync endpoints
- **`test_api.js`**: Core API endpoint integration test suite.
- **`test_v2_flow.js`**: Full multi-user isolation and daily bag check automated test suite.

### ⚡ 3. `esp32/`
Contains embedded firmware and hardware wiring documentation:
- **`smart_bag_wifi/`**: Wi-Fi firmware used with the mobile app. POSTs scans to `/api/hardware/scan` and zipper events to `/api/bag/event` on the Node server.
- **`smart_bag_firmware/`**: BLE firmware (GATT service `4fafc201-1fb5-459e-8fcc-c5c9c331914b`) for Web Bluetooth in desktop Chrome.
- **`uid_scanner_test/`**: Diagnostic sketch for testing MFRC522 tag UID detection over Serial.
- **`platformio.ini`**: PlatformIO configuration file for ESP32 builds.
- **`WIRING.md`**: Pinout connection table between ESP32 and MFRC522 RFID reader.

### 💾 4. `database/`
Persistent data storage layer:
- **`db.js`**: File-based database helper with automatic seed generation and JSON persistence.
- **`data/bag_database.json`**: Primary JSON store for:
  - `users`: User profiles, account types (Student / Employee / Freelancer / Traveler).
  - `schedules`: Active days (e.g. Mon–Fri) and departure times.
  - `bags`: Registered backpacks and hardware IDs.
  - `items`: Expected tracked items linked to RFID tag UIDs.
  - `scanHistory`: Historical scan records with timestamp and completeness logs.
  - `notificationSettings` & `notifications`: Alert history and dispatch logs.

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
| **REED SWITCH** | GPIO 4 | Zipper open/close sensor (to GND) |
| **BUZZER** | GPIO 26 | Audio beep on item scan |
| **RGB LED** | GPIO 27 / 14 / 12 | Red / Green / Blue status |

---

## 🛡️ License
MIT License. Built for the BeePack Smart Backpack IoT Project.

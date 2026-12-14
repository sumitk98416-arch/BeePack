# BeePack Smart Backpack — Firmware Flashing Guide

This directory contains the ESP32 embedded software for the BeePack Smart Backpack.

## Sketches Included

Each sketch is in its own folder (Arduino IDE requires the folder name to match the `.ino`).

1. **`smart_bag_wifi/smart_bag_wifi.ino`**: the bag's firmware, used with the app. It detects the bag opening and closing (reed switch, GPIO 4), scans the RFID tags when the bag closes (waits 0.8 s, scans 3 s, wakes every tag by switching the antenna off and on), and reports to the BeePack server, which alerts your phone. It knows the bag's item names (from the server, saved on the device for offline checks), prints unknown tag UIDs, and supports guard mode: opening the bag while it's on is a security alert. LED (GPIO 2): one long blink = all present, fast blinks = missing, rapid blinks = security alert.
   - **BOOT button:** press to scan the bag; **hold for 5 seconds** to open the setup page (Wi-Fi `BeePack-Setup`, password `beepack123`, http://192.168.4.1) to change Wi-Fi or connect the bag with the code from the app, even when it's already online.
   - Serial commands (115200 baud): `s` scan now, `g` guard mode on/off, `l` list items, `STATUS`, and for setup `WIFI:<ssid>|<password>`, `SERVER:<http://ip:3000>`, `KEY:<device key>`, `RESET_WIFI`. Or set Wi-Fi, server and key on the `BeePack-Setup` Wi-Fi page at 192.168.4.1.
   - Every event is also printed as one line: `EVENT:{"type":"missing_items|all_present|bag_opened|bag_closed|security_alert|guard_mode","detail":"...","ms":123}`.
2. **`smart_bag_firmware/smart_bag_firmware.ino`**: BLE firmware with GATT server, MFRC522 multi-tag scanning loop, reed switch trigger, buzzer & LED control. Web Bluetooth only works in desktop Chrome/Edge, not inside the mobile app.
3. **`uid_scanner_test/uid_scanner_test.ino`**: Simple diagnostic sketch to scan RFID stickers/cards and print their exact HEX UIDs over Serial Monitor.

---

## Device Key (required)

The server only accepts scans and zipper events from a device that sends its bag's key.

1. In the BeePack app open **Settings → Device & server → Bag devices** and copy the key for this bag (it starts with `dk_`).
2. Put it on the ESP32, either:
   - over USB: open the Serial Monitor (115200 baud) and send `KEY:<the key>`, or
   - on the setup page: join the `BeePack-Setup` Wi-Fi, open `192.168.4.1` and paste it into **Device Key**.
3. Send `STATUS`: it should show `Key=set`. If the server answers `401`, the key is missing or was replaced in the app; copy the current one and repeat.

---

## Pairing Tags with Items

No firmware change is needed. Start pairing in the app (**Pair Tag**), hold the tag against the reader and press the BOOT button. The server answers that scan as a pairing scan: green LED + double beep means the tag was paired, red means try again. See the main README for details.

---

## Option A: Flashing via Arduino IDE

1. **Install Arduino IDE 2.x** (from arduino.cc).
2. **Add ESP32 Board Support**:
   - Go to `Settings` -> `Additional Boards Manager URLs`.
   - Add: `https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json`
   - Open **Boards Manager** and install **esp32 by Espressif Systems**.
3. **Install Required Libraries** (via Library Manager `Ctrl+Shift+I` or `Cmd+Shift+I`):
   - `MFRC522` by GithubCommunity (v1.4.10+)
   - `ArduinoJson` by Benoit Blanchon (v6.21.3+)
4. **Select Board & Port**:
   - Board: `ESP32 Dev Module`
   - Port: Select your USB Serial COM/tty port (e.g., `/dev/cu.usbserial-0001` on Mac or `COM3` on Windows).
5. **Upload**:
   - Click the **Upload** button.
   - Open **Serial Monitor** at **115200 baud**.

---

## Option B: Flashing via PlatformIO (VS Code / CLI)

1. Open this `esp32/` folder in VS Code with the PlatformIO extension. It builds `smart_bag_wifi/` by default; change `src_dir` in `platformio.ini` to build another sketch.
2. Run build:
   ```bash
   pio run
   ```
3. Upload to connected ESP32:
   ```bash
   pio run --target upload
   ```
4. Open Serial Monitor:
   ```bash
   pio device monitor -b 115200
   ```

---

## Bluetooth Low Energy (BLE) Specifications

- **Device Name**: `SmartBackpack-ESP32`
- **Service UUID**: `4fafc201-1fb5-459e-8fcc-c5c9c331914b`
- **Characteristics**:
  - `beb5483e-36e1-4688-b7f5-ea07361b26a8` (**Scan Trigger**): Write `"SCAN"` to run a 2.5s multi-tag read.
  - `1c95d5e3-d8f7-413a-bf3d-7a2e5d7be87e` (**Scanned Tags**): Read / Notify JSON array of detected UIDs (e.g. `{"tags":["E2801160","04A23B9F"],"count":2,"battery":98}`).
  - `d28e4042-78d1-4d1e-ba78-4770387b99c0` (**Bag Status**): Read / Notify bag opened/closed and battery level.

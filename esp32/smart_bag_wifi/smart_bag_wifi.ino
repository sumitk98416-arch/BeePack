/**
 * BeePack — Smart Bag firmware (ESP32 + RC522 RFID + reed switch, Wi-Fi)
 *
 * What it does
 *  1. Bag open/close detection: reed switch at the bag opening (60 ms debounce).
 *     Every OPEN and CLOSED is logged and sent to the BeePack server.
 *  2. Automatic scan on close: when the bag closes it waits ~0.8 s, then scans
 *     for 3 s and reports the items that are present and MISSING.
 *  3. Multi-tag reading: the RC522 reads one tag at a time, so each tag is put
 *     to sleep (HaltA) after it is read and the next one can answer. At the
 *     start of every scan the antenna is switched off and on to wake all tags.
 *  4. Registered items: the bag's item list (UID + name) comes from the server
 *     (you add items in the app) and is kept on the device, so items are named
 *     on the serial console and can still be checked without Wi-Fi.
 *  5. Unknown tags: prints the UID of any tag that isn't registered, so it can
 *     be added in the app.
 *  6. Guard (security) mode: toggled with `g` on the serial console or in the
 *     app. Opening the bag while it's on is a SECURITY ALERT (phone + email).
 *  7. LED feedback: one long blink = all items present, fast blinks = items
 *     missing, rapid blinks = security alert.
 *  8. Serial commands: s = scan now, g = toggle guard mode, l = list items
 *     (plus WIFI:, SERVER:, LINK:, KEY:, STATUS, RESET_WIFI for setup).
 *  9. Event output: every event is printed as one JSON line:
 *     EVENT:{"type":"missing_items|all_present|bag_opened|bag_closed|security_alert|guard_mode","detail":"...","ms":123}
 *
 * Server: POST /api/bag/event, POST /api/hardware/scan, GET /api/device/status,
 * POST /api/device/guard, all with the bag's device key (X-Device-Key).
 * Connecting the bag: in the app, Settings > Device & server > Bag devices >
 * Get code, then type the code on the bag's setup page (Wi-Fi "BeePack-Setup")
 * or send LINK:<code> over USB. The bag swaps the code for its device key.
 *
 * Wiring (see esp32/WIRING.md)
 *   RC522: SDA->GPIO5, SCK->18, MOSI->23, MISO->19, RST->22, 3.3V, GND
 *   Reed switch module DO -> GPIO27      Status LED -> GPIO2 (on-board LED)
 */

#include <SPI.h>
#include <MFRC522.h>
#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <ArduinoJson.h>

// ================= PINS (change here if your wiring differs) =================
#define RST_PIN           22   // RC522 RST
#define SS_PIN            5    // RC522 SDA (chip select)
#define REED_SWITCH_PIN   27   // Reed switch module DO
#define STATUS_LED_PIN    2    // Status LED (the on-board LED on most ESP32 dev boards)
#define BUTTON_PIN        0    // BOOT button: press to scan
#define BUZZER_PIN        -1   // Optional piezo buzzer (-1 = none)
#define BATTERY_ADC_PIN   -1   // Optional battery voltage divider (-1 = none)

// Reed switch level when the bag is CLOSED (magnet next to the switch).
// If OPEN/CLOSED come out the wrong way round, change LOW to HIGH.
#define REED_CLOSED_LEVEL LOW

// ================= TIMING =================
const unsigned long REED_DEBOUNCE_MS = 60;    // reading must be stable this long
const unsigned long SCAN_DELAY_MS    = 800;   // after closing, before scanning
const unsigned long SCAN_WINDOW_MS   = 3000;  // how long a scan listens for tags

// ================= DEFAULT CONFIG =================
#define DEFAULT_SERVER_URL "http://192.168.1.10:3000"
#define HARDWARE_ID        "ESP32-BAG-01"
#define AP_SSID            "BeePack-Setup"
#define AP_PASS            "beepack123"
#define MAX_TAGS           20
#define MAX_ITEMS          20

// ================= GLOBALS =================
MFRC522 mfrc522(SS_PIN, RST_PIN);
Preferences prefs;
WebServer setupServer(80);

String wifiSsid = "";
String wifiPass = "";
String serverUrl = DEFAULT_SERVER_URL;
String deviceKey = "";      // identifies this bag to the server
String bagName = "";
bool apModeActive = false;
bool isScanning = false;
bool guardMode = false;
bool guardSyncPending = false; // guard changed on the bag while offline
String pendingLinkCode = "";   // code to swap for the device key once online
unsigned long lastWifiRetry = 0;
const unsigned long WIFI_RETRY_MS = 60000; // while the setup portal is open

struct Item { String uid; String name; };
Item items[MAX_ITEMS];
int itemCount = 0;

String detectedTags[MAX_TAGS];
int detectedTagCount = 0;

int bagState = -1;                 // 1 = closed, 0 = open, -1 = unknown
int reedCandidate = -1;
unsigned long reedCandidateSince = 0;
String serialBuffer = "";

// ================= FORWARD DECLARATIONS =================
void loadConfig();
void saveWifiConfig(const String& ssid, const String& pass);
void saveServerUrl(const String& url);
void saveDeviceKey(const String& key);
void saveItems();
void saveGuard();
bool connectToWifi();
void startConfigPortal();
void handlePortalRoot();
void handlePortalSave();
void handleSerialCommand(String cmd);
void onBagOpened();
void onBagClosed();
void triggerScan();
void reportScan();
void reportOffline();
void syncDeviceState();
void setGuard(bool on, bool fromDevice);
bool linkDevice(const String& code);
void retryWifiInBackground();
void listItems();
void emitEvent(const char* type, const String& detail);
String itemName(const String& uid);
int httpPost(const String& path, const String& payload, String& response);
int httpGet(const String& path, String& response);
void readItemList(JsonArrayConst list);
void ledBlink(int times, int onMs, int offMs);
void ledLong();
void ledMissing();
void ledAlarm();
void beep(int freq, int durationMs);
int readBatteryPercentage();
String htmlEscape(const String& s);

// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(400);
  Serial.println("\n==============================================");
  Serial.println("  BeePack Smart Bag (ESP32 + RC522, Wi-Fi)");
  Serial.println("==============================================");

  pinMode(REED_SWITCH_PIN, INPUT_PULLUP);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
  if (BUZZER_PIN >= 0) pinMode(BUZZER_PIN, OUTPUT);

  SPI.begin(18, 19, 23, SS_PIN); // SCK, MISO, MOSI, SS
  mfrc522.PCD_Init();
  delay(50);
  mfrc522.PCD_SetAntennaGain(mfrc522.RxGain_max);
  byte v = mfrc522.PCD_ReadRegister(mfrc522.VersionReg);
  Serial.printf(">> RC522 version: 0x%02X %s\n", v,
                (v == 0x91 || v == 0x92) ? "(OK)" : (v == 0x00 || v == 0xFF) ? "(NOT RESPONDING - check 3.3V and SPI wiring)" : "(detected)");

  loadConfig();
  Serial.printf(">> Server: %s | Device key: %s | Guard mode: %s | Items saved: %d\n",
                serverUrl.c_str(), deviceKey.length() ? "set" : "NOT SET (send KEY:<key>)",
                guardMode ? "ON" : "off", itemCount);

  if (wifiSsid.length() > 0 && connectToWifi()) {
    syncDeviceState();
  } else {
    if (wifiSsid.length() == 0) Serial.println(">> No Wi-Fi saved yet.");
    startConfigPortal();
  }

  // Start from the bag's current state without reporting it as a change
  bagState = (digitalRead(REED_SWITCH_PIN) == REED_CLOSED_LEVEL) ? 1 : 0;
  reedCandidate = bagState;
  reedCandidateSince = millis();
  Serial.printf(">> Bag is %s\n", bagState ? "CLOSED" : "OPEN");

  Serial.println(">> Commands: s = scan, g = guard mode on/off, l = list items | WIFI:<ssid>|<pass> SERVER:<url> LINK:<code> KEY:<key> STATUS RESET_WIFI");
  ledBlink(2, 80, 80);
}

void loop() {
  if (apModeActive) {
    setupServer.handleClient();
    retryWifiInBackground();
  }

  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      serialBuffer.trim();
      if (serialBuffer.length() > 0) handleSerialCommand(serialBuffer);
      serialBuffer = "";
    } else {
      serialBuffer += c;
    }
  }

  if (digitalRead(BUTTON_PIN) == LOW) {
    Serial.println(">> Scan button pressed");
    delay(200);
    triggerScan();
  }

  // Reed switch: a reading counts once it has been stable for REED_DEBOUNCE_MS
  int closed = (digitalRead(REED_SWITCH_PIN) == REED_CLOSED_LEVEL) ? 1 : 0;
  if (closed != reedCandidate) {
    reedCandidate = closed;
    reedCandidateSince = millis();
  }
  if (reedCandidate != bagState && millis() - reedCandidateSince >= REED_DEBOUNCE_MS) {
    bagState = reedCandidate;
    if (bagState) onBagClosed(); else onBagOpened();
  }

  delay(10);
}

// ============================================================================
// BAG EVENTS
// ============================================================================
void onBagOpened() {
  emitEvent("bag_opened", bagName.length() ? bagName : "Bag opened");

  StaticJsonDocument<192> doc;
  doc["event"] = "OPEN";
  doc["hardwareId"] = HARDWARE_ID;
  String payload, response;
  serializeJson(doc, payload);
  int code = httpPost("/api/bag/event", payload, response);

  bool alert = guardMode; // offline: decide with the guard mode saved on the bag
  if (code == 200) {
    StaticJsonDocument<64> filter;
    filter["securityAlert"] = true;
    filter["guardMode"] = true;
    StaticJsonDocument<96> reply;
    if (deserializeJson(reply, response, DeserializationOption::Filter(filter)) == DeserializationError::Ok) {
      alert = reply["securityAlert"] | false;
      if (reply.containsKey("guardMode") && (bool)reply["guardMode"] != guardMode && !guardSyncPending) {
        guardMode = reply["guardMode"];
        saveGuard();
      }
    }
  }

  if (alert) {
    emitEvent("security_alert", "Bag opened while guard mode is ON");
    Serial.println("!! SECURITY ALERT: the bag was opened while guard mode is on");
    ledAlarm();
  }
}

void onBagClosed() {
  emitEvent("bag_closed", bagName.length() ? bagName : "Bag closed");

  StaticJsonDocument<192> doc;
  doc["event"] = "CLOSE";
  doc["hardwareId"] = HARDWARE_ID;
  String payload, response;
  serializeJson(doc, payload);
  httpPost("/api/bag/event", payload, response);

  // Let the bag settle, then check what's inside
  delay(SCAN_DELAY_MS);
  triggerScan();
}

// ============================================================================
// RFID SCAN
// ============================================================================
void triggerScan() {
  if (isScanning) return;
  isScanning = true;
  Serial.printf(">> Scanning for %lu s...\n", SCAN_WINDOW_MS / 1000);
  digitalWrite(STATUS_LED_PIN, HIGH); // LED on while scanning

  detectedTagCount = 0;
  // Switch the antenna off and on: tags lose power and wake up, including
  // ones put to sleep (HaltA) by the previous scan
  mfrc522.PCD_AntennaOff();
  delay(30);
  mfrc522.PCD_AntennaOn();
  delay(30);

  unsigned long start = millis();
  while (millis() - start < SCAN_WINDOW_MS) {
    if (mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
      String uid = "";
      for (byte i = 0; i < mfrc522.uid.size; i++) {
        if (mfrc522.uid.uidByte[i] < 0x10) uid += "0";
        uid += String(mfrc522.uid.uidByte[i], HEX);
      }
      uid.toUpperCase();

      bool seen = false;
      for (int i = 0; i < detectedTagCount; i++) if (detectedTags[i] == uid) { seen = true; break; }
      if (!seen && detectedTagCount < MAX_TAGS) {
        detectedTags[detectedTagCount++] = uid;
        String name = itemName(uid);
        Serial.printf("   [+] %s%s%s\n", uid.c_str(), name.length() ? " = " : "", name.c_str());
      }
      // Put this tag to sleep so the next one can be read
      mfrc522.PICC_HaltA();
      mfrc522.PCD_StopCrypto1();
    }
    delay(20);
  }

  digitalWrite(STATUS_LED_PIN, LOW);
  Serial.printf(">> Scan done: %d tag(s)\n", detectedTagCount);
  reportScan();
  isScanning = false;
}

void reportScan() {
  StaticJsonDocument<1536> doc; // up to 20 UIDs of up to 20 hex characters
  doc["hardwareId"] = HARDWARE_ID;
  int battery = readBatteryPercentage();
  if (battery >= 0) doc["battery"] = battery;
  JsonArray tags = doc.createNestedArray("tags");
  for (int i = 0; i < detectedTagCount; i++) tags.add(detectedTags[i]);

  String payload, response;
  serializeJson(doc, payload);
  int code = httpPost("/api/hardware/scan", payload, response);
  if (code != 200) {
    reportOffline();
    return;
  }

  // Only the parts we use, so memory stays small however big the reply is
  StaticJsonDocument<256> filter;
  filter["mode"] = true;
  filter["pairing"]["status"] = true;
  filter["pairing"]["message"] = true;
  filter["scan"]["isAllPresent"] = true;
  filter["scan"]["missingItems"][0]["name"] = true;
  filter["scan"]["unknownUids"] = true;
  filter["registered"][0]["uid"] = true;
  filter["registered"][0]["name"] = true;
  filter["guardMode"] = true;
  DynamicJsonDocument reply(4096);
  if (deserializeJson(reply, response, DeserializationOption::Filter(filter)) != DeserializationError::Ok) {
    Serial.println("!! Couldn't read the server's reply");
    return;
  }

  // Pairing a new tag from the app
  if (reply["mode"] == "pairing") {
    const char* status = reply["pairing"]["status"] | "";
    Serial.printf(">> Pairing: %s\n", (const char*)(reply["pairing"]["message"] | ""));
    if (strcmp(status, "captured") == 0) ledLong(); else ledMissing();
    return;
  }

  if (reply.containsKey("registered")) readItemList(reply["registered"].as<JsonArrayConst>());
  if (reply.containsKey("guardMode") && !guardSyncPending && (bool)reply["guardMode"] != guardMode) {
    guardMode = reply["guardMode"];
    saveGuard();
  }

  for (JsonVariantConst u : reply["scan"]["unknownUids"].as<JsonArrayConst>()) {
    Serial.printf("   [?] Unknown tag %s (not registered: add it in the app)\n", u.as<const char*>());
  }

  if (reply["scan"]["isAllPresent"] | false) {
    emitEvent("all_present", String(detectedTagCount) + " item(s) in the bag");
    Serial.println(">> ALL ITEMS PRESENT");
    ledLong();
  } else {
    String names = "";
    for (JsonVariantConst m : reply["scan"]["missingItems"].as<JsonArrayConst>()) {
      if (names.length()) names += ", ";
      names += (const char*)(m["name"] | "?");
    }
    emitEvent("missing_items", names);
    Serial.printf(">> MISSING: %s\n", names.c_str());
    ledMissing();
  }
}

// No server: check against the item list saved on the device
void reportOffline() {
  if (itemCount == 0) {
    Serial.println(">> Offline and no saved item list: can't tell what's missing.");
    ledMissing();
    return;
  }
  String missing = "";
  for (int i = 0; i < itemCount; i++) {
    bool found = false;
    for (int t = 0; t < detectedTagCount; t++) if (detectedTags[t] == items[i].uid) { found = true; break; }
    if (!found) {
      if (missing.length()) missing += ", ";
      missing += items[i].name;
    }
  }
  for (int t = 0; t < detectedTagCount; t++) {
    if (itemName(detectedTags[t]).length() == 0) Serial.printf("   [?] Unknown tag %s\n", detectedTags[t].c_str());
  }
  if (missing.length() == 0) {
    emitEvent("all_present", String(detectedTagCount) + " item(s) in the bag (offline)");
    ledLong();
  } else {
    emitEvent("missing_items", missing + " (offline)");
    Serial.printf(">> MISSING (offline check): %s\n", missing.c_str());
    ledMissing();
  }
}

// ============================================================================
// GUARD MODE & DEVICE STATE
// ============================================================================
void setGuard(bool on, bool fromDevice) {
  guardMode = on;
  saveGuard();
  emitEvent("guard_mode", on ? "ON" : "OFF");
  Serial.printf(">> Guard mode %s\n", on ? "ON: opening the bag raises a security alert" : "OFF");
  if (!fromDevice) return;

  StaticJsonDocument<64> doc;
  doc["guardMode"] = on;
  String payload, response;
  serializeJson(doc, payload);
  int code = httpPost("/api/device/guard", payload, response);
  guardSyncPending = (code != 200);
  if (guardSyncPending) Serial.println(">> Offline: guard mode changed on the bag; the app will be updated when it's back online.");
  ledBlink(on ? 3 : 1, 120, 120);
}

// Ask the server for this bag's name, items and guard mode (and send a guard
// change made while offline)
void syncDeviceState() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (pendingLinkCode.length()) linkDevice(pendingLinkCode);
  if (deviceKey.length() == 0) return;
  if (guardSyncPending) {
    StaticJsonDocument<64> doc;
    doc["guardMode"] = guardMode;
    String payload, response;
    serializeJson(doc, payload);
    if (httpPost("/api/device/guard", payload, response) == 200) guardSyncPending = false;
  }

  String response;
  if (httpGet("/api/device/status", response) != 200) return;
  DynamicJsonDocument reply(3072);
  if (deserializeJson(reply, response) != DeserializationError::Ok) return;
  bagName = (const char*)(reply["bag"]["name"] | "");
  if (!guardSyncPending) {
    guardMode = reply["guardMode"] | false;
    saveGuard();
  }
  readItemList(reply["registered"].as<JsonArrayConst>());
  Serial.printf(">> Bag \"%s\": %d item(s), guard mode %s\n", bagName.c_str(), itemCount, guardMode ? "ON" : "off");
}

// Swap a code from the app (Settings > Device & server > Bag devices > Get code)
// for this bag's device key. Kept and retried if the bag isn't online yet.
bool linkDevice(const String& rawCode) {
  String code = rawCode;
  code.trim();
  code.toUpperCase();
  if (code.length() == 0) return false;
  if (WiFi.status() != WL_CONNECTED) {
    pendingLinkCode = code;
    Serial.println(">> Code saved: the bag will connect to your account once it's online.");
    return false;
  }
  StaticJsonDocument<96> doc;
  doc["code"] = code;
  String payload, response;
  serializeJson(doc, payload);
  int code200 = httpPost("/api/device/link", payload, response);
  StaticJsonDocument<512> reply;
  deserializeJson(reply, response);
  if (code200 == 200 && reply["deviceKey"].is<const char*>()) {
    saveDeviceKey(reply["deviceKey"].as<const char*>());
    pendingLinkCode = "";
    bagName = (const char*)(reply["bag"]["name"] | "");
    Serial.printf(">> Connected to your BeePack account: bag \"%s\"\n", bagName.c_str());
    ledBlink(3, 120, 120);
    return true;
  }
  if (code200 > 0) pendingLinkCode = ""; // the server answered: the code is wrong or expired
  Serial.printf("!! Couldn't connect with that code: %s\n", (const char*)(reply["error"] | "check the code and the server address"));
  return false;
}

// While the setup portal is open, keep trying the saved Wi-Fi (e.g. the
// hotspot was off when the bag started). Once connected, close the portal.
void retryWifiInBackground() {
  if (wifiSsid.length() == 0) return;
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf(">> Wi-Fi connected (%s): closing the setup portal\n", WiFi.localIP().toString().c_str());
    apModeActive = false;
    setupServer.stop();
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    digitalWrite(STATUS_LED_PIN, LOW);
    syncDeviceState();
    return;
  }
  if (millis() - lastWifiRetry >= WIFI_RETRY_MS) {
    lastWifiRetry = millis();
    Serial.printf(">> Trying Wi-Fi '%s' again...\n", wifiSsid.c_str());
    WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  }
}

void readItemList(JsonArrayConst list) {
  int n = 0;
  for (JsonVariantConst it : list) {
    if (n >= MAX_ITEMS) break;
    items[n].uid = (const char*)(it["uid"] | "");
    items[n].name = (const char*)(it["name"] | "");
    if (items[n].uid.length()) n++;
  }
  itemCount = n;
  saveItems();
}

String itemName(const String& uid) {
  for (int i = 0; i < itemCount; i++) if (items[i].uid == uid) return items[i].name;
  return "";
}

void listItems() {
  Serial.printf(">> %s: %d registered item(s), guard mode %s\n",
                bagName.length() ? bagName.c_str() : "This bag", itemCount, guardMode ? "ON" : "off");
  for (int i = 0; i < itemCount; i++) Serial.printf("   %2d. %-24s %s\n", i + 1, items[i].name.c_str(), items[i].uid.c_str());
  if (itemCount == 0) Serial.println("   (none yet: add items in the BeePack app, then press s or restart)");
}

// EVENT:{"type":"...","detail":"...","ms":123}
void emitEvent(const char* type, const String& detail) {
  StaticJsonDocument<384> doc;
  doc["type"] = type;
  doc["detail"] = detail;
  doc["ms"] = millis();
  Serial.print("EVENT:");
  serializeJson(doc, Serial);
  Serial.println();
}

// ============================================================================
// HTTP
// ============================================================================
void explainHttpError(int code) {
  if (code == 401) {
    Serial.println(deviceKey.length() == 0
      ? "!! The server needs this bag's device key. In the app open Settings > Device & server > Bag devices, copy the key, then send KEY:<key>."
      : "!! The server rejected the device key. It may have been replaced: copy the current key from the app and send KEY:<key>.");
  } else if (code < 0) {
    Serial.printf("!! Can't reach the server at %s (%s)\n", serverUrl.c_str(), HTTPClient::errorToString(code).c_str());
  }
}

int httpPost(const String& path, const String& payload, String& response) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("!! Wi-Fi not connected");
    return -1;
  }
  HTTPClient http;
  http.begin(serverUrl + path);
  http.setTimeout(6000);
  http.addHeader("Content-Type", "application/json");
  if (deviceKey.length()) http.addHeader("X-Device-Key", deviceKey);
  int code = http.POST(payload);
  if (code > 0) response = http.getString();
  if (code != 200) explainHttpError(code);
  http.end();
  return code;
}

int httpGet(const String& path, String& response) {
  if (WiFi.status() != WL_CONNECTED) return -1;
  HTTPClient http;
  http.begin(serverUrl + path);
  http.setTimeout(6000);
  if (deviceKey.length()) http.addHeader("X-Device-Key", deviceKey);
  int code = http.GET();
  if (code > 0) response = http.getString();
  if (code != 200) explainHttpError(code);
  http.end();
  return code;
}

// ============================================================================
// SERIAL COMMANDS
// ============================================================================
void handleSerialCommand(String cmd) {
  if (cmd == "s" || cmd == "S" || cmd.equalsIgnoreCase("SCAN")) {
    triggerScan();
  } else if (cmd == "g" || cmd == "G") {
    setGuard(!guardMode, true);
  } else if (cmd == "l" || cmd == "L") {
    syncDeviceState();
    listItems();
  } else if (cmd.startsWith("WIFI:")) {
    String rest = cmd.substring(5);
    int sep = rest.indexOf('|');
    if (sep > 0) {
      String ssid = rest.substring(0, sep);
      ssid.trim();
      saveWifiConfig(ssid, rest.substring(sep + 1));
      Serial.printf(">> Saved Wi-Fi '%s'. Connecting...\n", ssid.c_str());
      if (connectToWifi()) syncDeviceState(); else startConfigPortal();
    } else {
      Serial.println("!! Usage: WIFI:<ssid>|<password>");
    }
  } else if (cmd.startsWith("SERVER:")) {
    saveServerUrl(cmd.substring(7));
    Serial.printf(">> Saved server: %s\n", serverUrl.c_str());
    syncDeviceState();
  } else if (cmd.startsWith("LINK:")) {
    linkDevice(cmd.substring(5));
    syncDeviceState();
  } else if (cmd.startsWith("KEY:")) {
    saveDeviceKey(cmd.substring(4));
    Serial.printf(">> Saved device key (%d chars).\n", deviceKey.length());
    syncDeviceState();
  } else if (cmd.equalsIgnoreCase("RESET_WIFI")) {
    prefs.begin("beepack", false);
    prefs.remove("ssid");
    prefs.remove("pass");
    prefs.end();
    wifiSsid = "";
    wifiPass = "";
    Serial.println(">> Wi-Fi details cleared.");
    startConfigPortal();
  } else if (cmd.equalsIgnoreCase("STATUS")) {
    byte v = mfrc522.PCD_ReadRegister(mfrc522.VersionReg);
    Serial.printf("STATUS | WiFi=%s | IP=%s | Server=%s | Key=%s | RC522=0x%02X | Bag=%s | Guard=%s | Items=%d\n",
                  (WiFi.status() == WL_CONNECTED) ? "CONNECTED" : (apModeActive ? "SETUP_PORTAL" : "DISCONNECTED"),
                  WiFi.localIP().toString().c_str(), serverUrl.c_str(), deviceKey.length() ? "set" : "MISSING", v,
                  bagState == 1 ? "CLOSED" : bagState == 0 ? "OPEN" : "?", guardMode ? "ON" : "off", itemCount);
  } else {
    Serial.println("!! Unknown command. s = scan, g = guard mode, l = list items, STATUS, WIFI:<ssid>|<pass>, SERVER:<url>, LINK:<code from the app>, KEY:<key>, RESET_WIFI");
  }
}

// ============================================================================
// SETTINGS (saved in flash, kept across restarts)
// ============================================================================
void loadConfig() {
  prefs.begin("beepack", true);
  wifiSsid = prefs.getString("ssid", "");
  wifiPass = prefs.getString("pass", "");
  serverUrl = prefs.getString("server", DEFAULT_SERVER_URL);
  deviceKey = prefs.getString("devkey", "");
  guardMode = prefs.getBool("guard", false);
  String saved = prefs.getString("items", "");
  prefs.end();
  if (serverUrl.length() == 0) serverUrl = DEFAULT_SERVER_URL;

  if (saved.length()) {
    DynamicJsonDocument doc(3072);
    if (deserializeJson(doc, saved) == DeserializationError::Ok) {
      int n = 0;
      for (JsonVariantConst it : doc.as<JsonArrayConst>()) {
        if (n >= MAX_ITEMS) break;
        items[n].uid = (const char*)(it["uid"] | "");
        items[n].name = (const char*)(it["name"] | "");
        n++;
      }
      itemCount = n;
    }
  }
}

void saveWifiConfig(const String& ssid, const String& pass) {
  prefs.begin("beepack", false);
  prefs.putString("ssid", ssid);
  prefs.putString("pass", pass);
  prefs.end();
  wifiSsid = ssid;
  wifiPass = pass;
}

void saveServerUrl(const String& url) {
  String clean = url;
  clean.trim();
  while (clean.endsWith("/")) clean.remove(clean.length() - 1);
  prefs.begin("beepack", false);
  prefs.putString("server", clean);
  prefs.end();
  serverUrl = clean;
}

void saveDeviceKey(const String& key) {
  String clean = key;
  clean.trim();
  prefs.begin("beepack", false);
  prefs.putString("devkey", clean);
  prefs.end();
  deviceKey = clean;
}

void saveGuard() {
  prefs.begin("beepack", false);
  prefs.putBool("guard", guardMode);
  prefs.end();
}

void saveItems() {
  DynamicJsonDocument doc(3072);
  JsonArray arr = doc.to<JsonArray>();
  for (int i = 0; i < itemCount; i++) {
    JsonObject o = arr.createNestedObject();
    o["uid"] = items[i].uid;
    o["name"] = items[i].name;
  }
  String out;
  serializeJson(doc, out);
  prefs.begin("beepack", false);
  prefs.putString("items", out);
  prefs.end();
}

// ============================================================================
// WI-FI & SETUP PORTAL
// ============================================================================
bool connectToWifi() {
  apModeActive = false;
  setupServer.stop();
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());

  Serial.printf(">> Connecting to Wi-Fi '%s'", wifiSsid.c_str());
  unsigned long start = millis();
  bool led = false;
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    led = !led;
    digitalWrite(STATUS_LED_PIN, led ? HIGH : LOW);
    Serial.print(".");
    delay(400);
  }
  digitalWrite(STATUS_LED_PIN, LOW);
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf(">> Wi-Fi connected. IP %s, signal %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
    return true;
  }
  Serial.println("!! Wi-Fi connection failed (check the name/password; the ESP32 needs 2.4 GHz).");
  return false;
}

void startConfigPortal() {
  apModeActive = true;
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(AP_SSID, AP_PASS);
  IPAddress ip = WiFi.softAPIP();

  setupServer.on("/", HTTP_GET, handlePortalRoot);
  setupServer.on("/save", HTTP_POST, handlePortalSave);
  setupServer.begin();

  digitalWrite(STATUS_LED_PIN, HIGH); // LED stays on while the setup portal is open
  Serial.println("----------------------------------------------");
  Serial.println("  Wi-Fi setup: connect a phone or laptop to");
  Serial.printf("  Wi-Fi '%s' (password %s) and open http://%s\n", AP_SSID, AP_PASS, ip.toString().c_str());
  Serial.println("----------------------------------------------");
}

String htmlEscape(const String& s) {
  String out = s;
  out.replace("&", "&amp;");
  out.replace("<", "&lt;");
  out.replace(">", "&gt;");
  out.replace("\"", "&quot;");
  out.replace("'", "&#39;");
  return out;
}

void handlePortalRoot() {
  int n = WiFi.scanNetworks();
  String options = "";
  for (int i = 0; i < n; i++) {
    String s = WiFi.SSID(i);
    if (s.length() == 0) continue;
    options += "<option value=\"" + htmlEscape(s) + "\">" + htmlEscape(s) + " (" + String(WiFi.RSSI(i)) + " dBm)</option>";
  }

  String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
                "<title>BeePack Wi-Fi Setup</title>"
                "<style>body{font-family:-apple-system,sans-serif;background:#080B10;color:#F1F5F9;padding:24px;max-width:440px;margin:auto;}"
                "h1{color:#00E5FF;font-size:22px;}label{display:block;margin-top:14px;font-size:13px;color:#94A3B8;}"
                "input,select{width:100%;padding:11px;margin-top:6px;border-radius:8px;border:1px solid #1E293B;background:#111827;color:#FFF;box-sizing:border-box;}"
                "button{margin-top:20px;width:100%;padding:13px;border:none;border-radius:999px;background:#00E5FF;color:#000;font-weight:700;font-size:15px;cursor:pointer;}"
                ".card{background:#0F141D;border:1px solid #1E293B;border-radius:14px;padding:20px;}</style></head><body>"
                "<div class='card'><h1>BeePack Smart Bag Setup</h1>"
                "<p style='color:#94A3B8;font-size:13px;'>Connect the bag to 2.4 GHz Wi-Fi and your BeePack server.</p>"
                "<form method='POST' action='/save'>"
                "<label>Nearby Wi-Fi networks</label>"
                "<select onchange=\"if(this.value)document.getElementById('ssid').value=this.value\">"
                "<option value=''>-- Select a network --</option>" + options + "</select>"
                "<label>Wi-Fi name (2.4 GHz)</label><input id='ssid' name='ssid' value='" + htmlEscape(wifiSsid) + "' required>"
                "<label>Wi-Fi password</label><input name='pass' type='password' placeholder='" + String(wifiPass.length() ? "Saved. Leave empty to keep it" : "") + "'>"
                "<label>BeePack server</label><input name='server' value='" + htmlEscape(serverUrl) + "' required>"
                "<label>Device code (app: Settings &gt; Device &amp; server &gt; Get code)</label><input name='devkey' placeholder='" + String(deviceKey.length() ? "Connected. Leave empty to keep it" : "e.g. K7QX-M2PA") + "' autocomplete='off' autocapitalize='characters'>"
                "<button type='submit'>Save &amp; connect</button></form></div></body></html>";
  setupServer.send(200, "text/html", html);
}

void handlePortalSave() {
  String ssid = setupServer.arg("ssid");
  String pass = setupServer.arg("pass");
  String srv = setupServer.arg("server");
  String key = setupServer.arg("devkey");

  ssid.trim();
  srv.trim();
  key.trim();
  if (ssid.length() > 0) saveWifiConfig(ssid, pass.length() ? pass : (ssid == wifiSsid ? wifiPass : pass));
  if (srv.length() > 0) saveServerUrl(srv);
  // A device key (dk_...) is saved as is; anything else is a code from the app
  if (key.startsWith("dk_")) saveDeviceKey(key);
  else if (key.length() > 0) pendingLinkCode = key;

  setupServer.send(200, "text/html",
    "<html><body style='font-family:sans-serif;background:#080B10;color:#FFF;padding:32px;text-align:center;'>"
    "<h2 style='color:#00E5FF;'>Saved</h2><p>The bag is connecting to <b>" + htmlEscape(ssid) + "</b>.</p>"
    "<p style='color:#94A3B8;'>You can close this page.</p></body></html>");

  delay(800);
  if (connectToWifi()) syncDeviceState(); else startConfigPortal();
}

// ============================================================================
// LED, BUZZER, BATTERY
// ============================================================================
void ledBlink(int times, int onMs, int offMs) {
  for (int i = 0; i < times; i++) {
    digitalWrite(STATUS_LED_PIN, HIGH);
    delay(onMs);
    digitalWrite(STATUS_LED_PIN, LOW);
    if (i < times - 1) delay(offMs);
  }
}

void ledLong()    { ledBlink(1, 1000, 0);  beep(2600, 120); }       // all items present
void ledMissing() { ledBlink(6, 150, 150); beep(900, 300); }        // items missing
void ledAlarm()   { for (int i = 0; i < 4; i++) { ledBlink(10, 50, 50); beep(3200, 200); } } // security alert

void beep(int freq, int durationMs) {
  if (BUZZER_PIN < 0) return;
  tone(BUZZER_PIN, freq, durationMs);
  delay(durationMs);
  noTone(BUZZER_PIN);
}

// -1 when no battery sensor is fitted
int readBatteryPercentage() {
  if (BATTERY_ADC_PIN < 0) return -1;
  int raw = analogRead(BATTERY_ADC_PIN);
  if (raw <= 100) return -1;
  return constrain(map(raw, 2040, 2600, 0, 100), 0, 100);
}

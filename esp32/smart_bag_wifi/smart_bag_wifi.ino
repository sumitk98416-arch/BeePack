/**
 * BeePack — Smart Bag firmware (ESP32 + RC522 RFID + reed switch, Wi-Fi)
 *
 * What it does
 *  1. Bag open/close detection: reed switch at the bag opening (200 ms debounce).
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
 *  8. BOOT button: press = scan now; hold 5 s = open the setup page (Wi-Fi
 *     "BeePack-Setup", http://192.168.4.1) to change Wi-Fi or connect the bag.
 *     Serial commands: s = scan now, g = toggle guard mode, l = list items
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
 *   Reed switch module DO -> GPIO4       Status LED -> GPIO2 (on-board LED)
 */

#include <SPI.h>
#include <MFRC522.h>
#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include "esp_netif.h"
#include "lwip/ip_addr.h"
#include <Preferences.h>
#include <ArduinoJson.h>

// ================= PINS (change here if your wiring differs) =================
#define RST_PIN           22   // RC522 RST
#define SS_PIN            5    // RC522 SDA (chip select)
#define REED_SWITCH_PIN   4    // Reed switch module DO (checked on the real board)
#define STATUS_LED_PIN    2    // Status LED (the on-board LED on most ESP32 dev boards)
#define BUTTON_PIN        0    // BOOT button: press to scan
#define BUZZER_PIN        -1   // Optional piezo buzzer (-1 = none)
#define BATTERY_ADC_PIN   -1   // Optional battery voltage divider (-1 = none)

// Reed switch level when the bag is CLOSED (magnet next to the switch).
// If OPEN/CLOSED come out the wrong way round, change LOW to HIGH.
#define REED_CLOSED_LEVEL LOW

// ================= TIMING =================
// The reed switch flickers for up to ~70 ms as the magnet comes close (measured
// on the real board), so a reading must hold for 200 ms before it counts.
// Still instant for a zipper, and it prevents false open/close (and false
// security alerts).
const unsigned long REED_DEBOUNCE_MS = 200;
const unsigned long SCAN_DELAY_MS    = 800;   // after closing, before scanning
const unsigned long SCAN_WINDOW_MS   = 4000;  // how long a scan listens for tags
// Reader receive gain. The maximum (48 dB) garbles replies from a card close
// to the coil on some RC522 boards; 43 dB read every time in testing and still
// reaches tags further inside the bag.
const byte READER_GAIN = MFRC522::RxGain_43dB;

// ================= DEFAULT CONFIG =================
#define DEFAULT_SERVER_URL "https://br-divine-feather-bik9yw6e-api.compute.c-5.ap-southeast-1.aws.neon.tech" // BeePack online server
#define HARDWARE_ID        "ESP32-BAG-01"
#define AP_SSID            "BeePack-Setup"
#define AP_PASS            "beepack123"
#define MAX_TAGS           20
#define MAX_ITEMS          20

// Root certificates the online server's HTTPS certificate chains up to
// (Amazon Root CA 1, and Starfield Services Root G2 which cross-signs it).
// The bag only talks to a server with a valid certificate, so nobody can
// pretend to be the server and collect its device key.
static const char ROOT_CA[] =
"-----BEGIN CERTIFICATE-----\n"
"MIIDQTCCAimgAwIBAgITBmyfz5m/jAo54vB4ikPmljZbyjANBgkqhkiG9w0BAQsF\n"
"ADA5MQswCQYDVQQGEwJVUzEPMA0GA1UEChMGQW1hem9uMRkwFwYDVQQDExBBbWF6\n"
"b24gUm9vdCBDQSAxMB4XDTE1MDUyNjAwMDAwMFoXDTM4MDExNzAwMDAwMFowOTEL\n"
"MAkGA1UEBhMCVVMxDzANBgNVBAoTBkFtYXpvbjEZMBcGA1UEAxMQQW1hem9uIFJv\n"
"b3QgQ0EgMTCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBALJ4gHHKeNXj\n"
"ca9HgFB0fW7Y14h29Jlo91ghYPl0hAEvrAIthtOgQ3pOsqTQNroBvo3bSMgHFzZM\n"
"9O6II8c+6zf1tRn4SWiw3te5djgdYZ6k/oI2peVKVuRF4fn9tBb6dNqcmzU5L/qw\n"
"IFAGbHrQgLKm+a/sRxmPUDgH3KKHOVj4utWp+UhnMJbulHheb4mjUcAwhmahRWa6\n"
"VOujw5H5SNz/0egwLX0tdHA114gk957EWW67c4cX8jJGKLhD+rcdqsq08p8kDi1L\n"
"93FcXmn/6pUCyziKrlA4b9v7LWIbxcceVOF34GfID5yHI9Y/QCB/IIDEgEw+OyQm\n"
"jgSubJrIqg0CAwEAAaNCMEAwDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMC\n"
"AYYwHQYDVR0OBBYEFIQYzIU07LwMlJQuCFmcx7IQTgoIMA0GCSqGSIb3DQEBCwUA\n"
"A4IBAQCY8jdaQZChGsV2USggNiMOruYou6r4lK5IpDB/G/wkjUu0yKGX9rbxenDI\n"
"U5PMCCjjmCXPI6T53iHTfIUJrU6adTrCC2qJeHZERxhlbI1Bjjt/msv0tadQ1wUs\n"
"N+gDS63pYaACbvXy8MWy7Vu33PqUXHeeE6V/Uq2V8viTO96LXFvKWlJbYK8U90vv\n"
"o/ufQJVtMVT8QtPHRh8jrdkPSHCa2XV4cdFyQzR1bldZwgJcJmApzyMZFo6IQ6XU\n"
"5MsI+yMRQ+hDKXJioaldXgjUkK642M4UwtBV8ob2xJNDd2ZhwLnoQdeXeGADbkpy\n"
"rqXRfboQnoZsG4q5WTP468SQvvG5\n"
"-----END CERTIFICATE-----\n"
"-----BEGIN CERTIFICATE-----\n"
"MIID7zCCAtegAwIBAgIBADANBgkqhkiG9w0BAQsFADCBmDELMAkGA1UEBhMCVVMx\n"
"EDAOBgNVBAgTB0FyaXpvbmExEzARBgNVBAcTClNjb3R0c2RhbGUxJTAjBgNVBAoT\n"
"HFN0YXJmaWVsZCBUZWNobm9sb2dpZXMsIEluYy4xOzA5BgNVBAMTMlN0YXJmaWVs\n"
"ZCBTZXJ2aWNlcyBSb290IENlcnRpZmljYXRlIEF1dGhvcml0eSAtIEcyMB4XDTA5\n"
"MDkwMTAwMDAwMFoXDTM3MTIzMTIzNTk1OVowgZgxCzAJBgNVBAYTAlVTMRAwDgYD\n"
"VQQIEwdBcml6b25hMRMwEQYDVQQHEwpTY290dHNkYWxlMSUwIwYDVQQKExxTdGFy\n"
"ZmllbGQgVGVjaG5vbG9naWVzLCBJbmMuMTswOQYDVQQDEzJTdGFyZmllbGQgU2Vy\n"
"dmljZXMgUm9vdCBDZXJ0aWZpY2F0ZSBBdXRob3JpdHkgLSBHMjCCASIwDQYJKoZI\n"
"hvcNAQEBBQADggEPADCCAQoCggEBANUMOsQq+U7i9b4Zl1+OiFOxHz/Lz58gE20p\n"
"OsgPfTz3a3Y4Y9k2YKibXlwAgLIvWX/2h/klQ4bnaRtSmpDhcePYLQ1Ob/bISdm2\n"
"8xpWriu2dBTrz/sm4xq6HZYuajtYlIlHVv8loJNwU4PahHQUw2eeBGg6345AWh1K\n"
"Ts9DkTvnVtYAcMtS7nt9rjrnvDH5RfbCYM8TWQIrgMw0R9+53pBlbQLPLJGmpufe\n"
"hRhJfGZOozptqbXuNC66DQO4M99H67FrjSXZm86B0UVGMpZwh94CDklDhbZsc7tk\n"
"6mFBrMnUVN+HL8cisibMn1lUaJ/8viovxFUcdUBgF4UCVTmLfwUCAwEAAaNCMEAw\n"
"DwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAQYwHQYDVR0OBBYEFJxfAN+q\n"
"AdcwKziIorhtSpzyEZGDMA0GCSqGSIb3DQEBCwUAA4IBAQBLNqaEd2ndOxmfZyMI\n"
"bw5hyf2E3F/YNoHN2BtBLZ9g3ccaaNnRbobhiCPPE95Dz+I0swSdHynVv/heyNXB\n"
"ve6SbzJ08pGCL72CQnqtKrcgfU28elUSwhXqvfdqlS5sdJ/PHLTyxQGjhdByPq1z\n"
"qwubdQxtRbeOlKyWN7Wg0I8VRw7j6IPdj/3vQQF3zCepYoUz8jcI73HPdwbeyBkd\n"
"iEDPfUYd/x7H4c7/I9vG+o1VTqkC50cRRj70/b17KSa7qWFiNyi2LSr2EIZkyXCn\n"
"0q23KXB56jzaYyWf/Wi3MOxw+3WKt21gZ7IeyLnp2KhvAotnDU0mV3HaIPzBSlCN\n"
"sSi6\n"
"-----END CERTIFICATE-----\n";

// ================= GLOBALS =================
MFRC522 mfrc522(SS_PIN, RST_PIN);
WiFiClientSecure secureClient; // https:// servers (the online server)
WiFiClient plainClient;        // http:// servers (a laptop on the same Wi-Fi)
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
bool manualPortal = false;      // setup page opened by holding BOOT (stays open while online)
unsigned long manualPortalSince = 0;
const unsigned long SETUP_HOLD_MS = 5000;               // hold BOOT this long
const unsigned long MANUAL_PORTAL_MS = 10UL * 60 * 1000; // then it closes by itself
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
  mfrc522.PCD_SetAntennaGain(READER_GAIN);
  byte v = mfrc522.PCD_ReadRegister(mfrc522.VersionReg);
  Serial.printf(">> RC522 version: 0x%02X %s\n", v,
                (v == 0x91 || v == 0x92) ? "(OK)" : (v == 0x00 || v == 0xFF) ? "(NOT RESPONDING - check 3.3V and SPI wiring)" : "(detected)");

  secureClient.setCACert(ROOT_CA);
  WiFi.onEvent(onWifiGotIp, ARDUINO_EVENT_WIFI_STA_GOT_IP);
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

  // BOOT button: a short press scans the bag; holding it for 5 seconds opens
  // the setup page (change Wi-Fi, connect to an account), even when online
  if (digitalRead(BUTTON_PIN) == LOW) {
    unsigned long pressedAt = millis();
    while (digitalRead(BUTTON_PIN) == LOW && millis() - pressedAt < SETUP_HOLD_MS) delay(10);
    if (millis() - pressedAt >= SETUP_HOLD_MS) {
      Serial.println(">> BOOT held: opening the setup page");
      ledBlink(5, 60, 60);
      manualPortal = true;
      manualPortalSince = millis();
      startConfigPortal();
      while (digitalRead(BUTTON_PIN) == LOW) delay(10); // wait for release
    } else {
      Serial.println(">> Scan button pressed");
      triggerScan();
    }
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
  // Gains to cycle through: how strong the reply is depends on how far the tag
  // is from the coil, and on some boards the highest gain garbles close tags
  const byte scanGains[] = {READER_GAIN, MFRC522::RxGain_38dB, MFRC522::RxGain_max};
  unsigned int attempt = 0;
  while (millis() - start < SCAN_WINDOW_MS) {
    // Alternate two ways of asking: "any new card?" (REQA) reaches tags not
    // read yet, "every card, wake up" (WUPA) also reaches tags that missed
    // REQA. Clone RC522 readers with Ultralight/NTAG tags often only answer
    // WUPA. A tag read twice is only counted once.
    bool wakeAll = attempt % 2 == 1;
    if (attempt % 2 == 0) mfrc522.PCD_SetAntennaGain(scanGains[(attempt / 2) % 3]);
    attempt++;
    if (cardAnswers(wakeAll) && mfrc522.PICC_ReadCardSerial()) {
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

  mfrc522.PCD_SetAntennaGain(READER_GAIN);
  digitalWrite(STATUS_LED_PIN, LOW);
  Serial.printf(">> Scan done: %d tag(s)\n", detectedTagCount);
  reportScan();
  isScanning = false;
}

// Does any card answer? wakeAll also wakes cards put to sleep (HaltA).
bool cardAnswers(bool wakeAll) {
  if (!wakeAll) return mfrc522.PICC_IsNewCardPresent();
  byte atqa[2];
  byte size = sizeof(atqa);
  MFRC522::StatusCode st = mfrc522.PICC_WakeupA(atqa, &size);
  return st == MFRC522::STATUS_OK || st == MFRC522::STATUS_COLLISION;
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
  // Opened by holding BOOT: stays open (even though Wi-Fi works) until it's
  // used or 10 minutes pass
  if (manualPortal) {
    if (millis() - manualPortalSince < MANUAL_PORTAL_MS) return;
    Serial.println(">> Setup page closed (not used for 10 minutes)");
    manualPortal = false;
    apModeActive = false;
    setupServer.stop();
    WiFi.softAPdisconnect(true);
    if (WiFi.status() == WL_CONNECTED) WiFi.mode(WIFI_STA);
    digitalWrite(STATUS_LED_PIN, LOW);
    return;
  }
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

// Reader troubleshooting (serial RFIDTEST): is the antenna on, does any card
// answer, and what type is it? Hold a card on the reader while it runs.
void rfidTest() {
  Serial.println(">> RFID test (16 s): hold a card flat on the reader...");
  mfrc522.PCD_AntennaOn();
  byte version = mfrc522.PCD_ReadRegister(mfrc522.VersionReg);
  byte tx = mfrc522.PCD_ReadRegister(mfrc522.TxControlReg);
  Serial.printf("   chip 0x%02X | antenna %s (TxControl 0x%02X)\n",
                version, (tx & 0x03) == 0x03 ? "ON" : "OFF", tx);
  // Try each receiver gain: a card right on the coil can be read badly at
  // the highest gain, a card further away needs it
  const byte gains[] = {0x20, 0x40, 0x50, 0x60, 0x70};
  const int dB[] = {23, 33, 38, 43, 48};
  String lastUid = "";
  for (int g = 0; g < 5; g++) {
    mfrc522.PCD_SetAntennaGain(gains[g]);
    int reads = 0, silent = 0, errors = 0;
    unsigned long start = millis();
    while (millis() - start < 3000) {
      byte atqa[2];
      byte size = sizeof(atqa);
      MFRC522::StatusCode st = mfrc522.PICC_WakeupA(atqa, &size);
      if ((st == MFRC522::STATUS_OK || st == MFRC522::STATUS_COLLISION) && mfrc522.PICC_ReadCardSerial()) {
        reads++;
        lastUid = "";
        for (byte i = 0; i < mfrc522.uid.size; i++) { if (mfrc522.uid.uidByte[i] < 0x10) lastUid += "0"; lastUid += String(mfrc522.uid.uidByte[i], HEX); }
        lastUid.toUpperCase();
        mfrc522.PICC_HaltA();
      } else if (st == MFRC522::STATUS_TIMEOUT) {
        silent++;
      } else {
        errors++;
      }
      delay(50);
    }
    Serial.printf("   gain %d dB: card read %d | no answer %d | errors %d\n", dB[g], reads, silent, errors);
  }
  mfrc522.PCD_SetAntennaGain(READER_GAIN);
  if (lastUid.length()) Serial.printf(">> RFID test done: card %s\n", lastUid.c_str());
  else Serial.println(">> RFID test done: no card read");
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
    if (serverUrl.startsWith("https://")) {
      char reason[128] = "";
      secureClient.lastError(reason, sizeof(reason));
      if (reason[0]) Serial.printf("   Secure connection: %s\n", reason);
    }
  }
}

// HTTPS checks the certificate's dates, so the clock must be right: it's set
// from the internet every time Wi-Fi connects (however it connected)
void onWifiGotIp(WiFiEvent_t event, WiFiEventInfo_t info) {
  useReliableDns();
  configTime(0, 0, "pool.ntp.org", "time.google.com");
}

// Some Wi-Fi networks (e.g. phone hotspots on IPv6-only mobile networks)
// answer address lookups badly for IPv4 devices like the ESP32. Look up names
// through Google's DNS first; the Wi-Fi's own DNS stays as the backup for
// networks that block outside DNS.
IPAddress networkDns;
void useReliableDns() {
  esp_netif_t* sta = esp_netif_get_handle_from_ifkey("WIFI_STA_DEF");
  if (!sta) return;
  esp_netif_dns_info_t current;
  if (esp_netif_get_dns_info(sta, ESP_NETIF_DNS_MAIN, &current) == ESP_OK &&
      current.ip.type == ESP_IPADDR_TYPE_V4 && current.ip.u_addr.ip4.addr != ipaddr_addr("8.8.8.8")) {
    networkDns = IPAddress(current.ip.u_addr.ip4.addr);
    if (networkDns != IPAddress(0, 0, 0, 0)) esp_netif_set_dns_info(sta, ESP_NETIF_DNS_BACKUP, &current);
  }
  esp_netif_dns_info_t google;
  google.ip.type = ESP_IPADDR_TYPE_V4;
  google.ip.u_addr.ip4.addr = ipaddr_addr("8.8.8.8");
  esp_netif_set_dns_info(sta, ESP_NETIF_DNS_MAIN, &google);
}

bool clockIsSet() { return time(nullptr) > 1700000000; } // after Nov 2023

bool waitForClock(unsigned long maxMs) {
  unsigned long start = millis();
  while (!clockIsSet() && millis() - start < maxMs) delay(100);
  return clockIsSet();
}

// Start a request to the server: HTTPS (certificate checked) or plain HTTP
void beginRequest(HTTPClient& http, const String& path) {
  useReliableDns();
  String url = serverUrl + path;
  if (url.startsWith("https://") && !waitForClock(10000)) {
    Serial.println("!! The bag's clock isn't set yet (needed for HTTPS). Check that the Wi-Fi has internet.");
  }
  if (url.startsWith("https://")) http.begin(secureClient, url);
  else http.begin(plainClient, url);
  http.setTimeout(8000);
  if (deviceKey.length()) http.addHeader("X-Device-Key", deviceKey);
}

int httpPost(const String& path, const String& payload, String& response) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("!! Wi-Fi not connected");
    return -1;
  }
  int code = -1;
  for (int attempt = 1; attempt <= 2; attempt++) { // one retry if the server couldn't be reached
    HTTPClient http;
    beginRequest(http, path);
    http.addHeader("Content-Type", "application/json");
    code = http.POST(payload);
    if (code > 0) response = http.getString();
    http.end();
    if (code > 0) break;
    if (attempt == 1) delay(700);
  }
  if (code != 200) explainHttpError(code);
  return code;
}

int httpGet(const String& path, String& response) {
  if (WiFi.status() != WL_CONNECTED) return -1;
  int code = -1;
  for (int attempt = 1; attempt <= 2; attempt++) {
    HTTPClient http;
    beginRequest(http, path);
    code = http.GET();
    if (code > 0) response = http.getString();
    http.end();
    if (code > 0) break;
    if (attempt == 1) delay(700);
  }
  if (code != 200) explainHttpError(code);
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
  } else if (cmd.equalsIgnoreCase("RFIDTEST")) {
    rfidTest();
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
    Serial.printf("DNS | main=%s backup(network)=%s\n", WiFi.dnsIP(0).toString().c_str(), WiFi.dnsIP(1).toString().c_str());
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
  manualPortal = false;
  setupServer.stop();
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());

  Serial.printf(">> Connecting to Wi-Fi '%s'", wifiSsid.c_str());
  unsigned long start = millis();
  bool led = false;
  while (WiFi.status() != WL_CONNECTED && millis() - start < 25000) {
    led = !led;
    digitalWrite(STATUS_LED_PIN, led ? HIGH : LOW);
    Serial.print(".");
    delay(400);
  }
  digitalWrite(STATUS_LED_PIN, LOW);
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf(">> Wi-Fi connected. IP %s, signal %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
    configTime(0, 0, "pool.ntp.org", "time.google.com"); // clock for HTTPS certificate checks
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

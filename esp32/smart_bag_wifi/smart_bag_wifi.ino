/**
 * BeePack — Wi-Fi + RFID ESP32 Firmware
 *
 * Features:
 * - MFRC522 SPI RFID Reader with 2.5s multi-pass tag detection
 * - Connects over 2.4 GHz Wi-Fi and POSTs live scans & zipper events to Backend API
 *   - POST /api/hardware/scan  (multi-tag bag inventory check -> Green/Red LED + Buzzer)
 *   - POST /api/bag/event      (Reed switch OPEN / CLOSE -> Backend Activity & Email)
 * - Persistent NVS configuration (Preferences) for Wi-Fi SSID, Password, Server URL
 *   and the bag's device key (sent as X-Device-Key; copy it from the app:
 *   Settings > Device & server > Bag devices)
 * - Serial Console provisioning:
 *     WIFI:<ssid>|<password>
 *     SERVER:<http://ip:3000>
 *     KEY:<device key>
 *     SCAN
 *     STATUS
 *     RESET_WIFI
 * - Automatic SoftAP Setup Portal ("BeePack-Setup" / pass: "beepack123" @ 192.168.4.1)
 *   whenever Wi-Fi isn't configured or cannot connect.
 */

#include <SPI.h>
#include <MFRC522.h>
#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <ArduinoJson.h>

// ================= PIN DEFINITIONS (matches esp32/WIRING.md) =================
#define RST_PIN         22      // MFRC522 Reset pin
#define SS_PIN          5       // MFRC522 Chip Select (SDA) pin
#define REED_SWITCH_PIN 4       // Zipper / Flap sensor (Active LOW when closed)
#define BUTTON_PIN      0       // Manual scan push button (BOOT button on DevKit)
#define BUZZER_PIN      26      // Piezo buzzer
#define LED_RED_PIN     27      // RGB Red (Missing item / Wi-Fi error)
#define LED_GREEN_PIN   14      // RGB Green (All items packed)
#define LED_BLUE_PIN    12      // RGB Blue (Wi-Fi Connected / Setup AP)
#define BATTERY_ADC_PIN 34      // Optional LiPo voltage divider pin

// ================= DEFAULT CONFIG =================
#define DEFAULT_SERVER_URL "http://172.16.33.107:3000"
#define HARDWARE_ID        "ESP32-BAG-01"
#define AP_SSID            "BeePack-Setup"
#define AP_PASS            "beepack123"
#define MAX_TAGS           20

// ================= GLOBALS =================
MFRC522 mfrc522(SS_PIN, RST_PIN);
Preferences prefs;
WebServer setupServer(80);

String wifiSsid = "";
String wifiPass = "";
String serverUrl = DEFAULT_SERVER_URL;
String deviceKey = "";   // identifies this bag to the server
bool apModeActive = false;
bool isScanning = false;

String detectedTags[MAX_TAGS];
int detectedTagCount = 0;
int lastReedState = HIGH;          // last state we acted on
int reedCandidate = HIGH;          // latest raw reading
unsigned long reedCandidateSince = 0;
const unsigned long REED_STABLE_MS = 200;
String serialBuffer = "";

// ================= FORWARD DECLARATIONS =================
void loadConfig();
void saveWifiConfig(const String& ssid, const String& pass);
void saveServerUrl(const String& url);
void saveDeviceKey(const String& key);
void addAuthHeaders(HTTPClient& http);
void explainHttpError(int code);
bool connectToWifi();
void startConfigPortal();
void handlePortalRoot();
void handlePortalSave();
void triggerScan();
void sendHardwareScan();
void sendBagEvent(const char* eventName);
void handleSerialCommand(String cmd);
void setLedStatus(bool red, bool green, bool blue);
void beep(int freq, int durationMs);
int readBatteryPercentage();
String htmlEscape(const String& s);

void setup() {
  Serial.begin(115200);
  delay(400);
  Serial.println("\n==============================================");
  Serial.println("  BeePack Smart Backpack (Wi-Fi + RFID) Boot  ");
  Serial.println("==============================================");

  pinMode(REED_SWITCH_PIN, INPUT_PULLUP);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(LED_RED_PIN, OUTPUT);
  pinMode(LED_GREEN_PIN, OUTPUT);
  pinMode(LED_BLUE_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
  setLedStatus(false, false, false);

  lastReedState = digitalRead(REED_SWITCH_PIN);
  reedCandidate = lastReedState;
  reedCandidateSince = millis();

  // Initialize SPI & MFRC522 RFID
  SPI.begin(18, 19, 23, SS_PIN); // SCK=18, MISO=19, MOSI=23, SS=5
  mfrc522.PCD_Init();
  delay(50);
  mfrc522.PCD_SetAntennaGain(mfrc522.RxGain_max);

  byte v = mfrc522.PCD_ReadRegister(mfrc522.VersionReg);
  Serial.printf(">> MFRC522 Version Reg: 0x%02X ", v);
  if (v == 0x91 || v == 0x92) {
    Serial.println("(OK - Reader detected)");
  } else if (v == 0x00 || v == 0xFF) {
    Serial.println("(WARNING: Not responding - check 3.3V & SPI wiring)");
  } else {
    Serial.println("(Detected)");
  }

  loadConfig();
  Serial.printf(">> Hardware ID: %s\n", HARDWARE_ID);
  Serial.printf(">> Backend URL: %s\n", serverUrl.c_str());
  Serial.printf(">> Device key: %s\n", deviceKey.length() ? "set" : "NOT SET (send KEY:<key>)");

  if (wifiSsid.length() > 0) {
    if (!connectToWifi()) {
      startConfigPortal();
    }
  } else {
    Serial.println(">> No Wi-Fi saved yet.");
    startConfigPortal();
  }

  Serial.println(">> Serial Commands: WIFI:<ssid>|<pass> | SERVER:<url> | KEY:<device key> | SCAN | STATUS | RESET_WIFI");
  beep(2000, 90);
  delay(60);
  beep(2800, 120);
}

void loop() {
  // Handle Setup AP HTTP requests if active
  if (apModeActive) {
    setupServer.handleClient();
  }

  // Handle incoming Serial commands
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      serialBuffer.trim();
      if (serialBuffer.length() > 0) {
        handleSerialCommand(serialBuffer);
        serialBuffer = "";
      }
    } else {
      serialBuffer += c;
    }
  }

  // Manual BOOT button trigger (Active LOW)
  if (digitalRead(BUTTON_PIN) == LOW) {
    Serial.println(">> Manual Button Triggered Scan!");
    delay(200);
    triggerScan();
  }

  // Reed switch zipper trigger. Only a reading that has stayed the same for
  // REED_STABLE_MS counts, so contact bounce or a brief glitch (e.g. while the
  // buzzer or Wi-Fi draws current) doesn't report a false open/close.
  int reedReading = digitalRead(REED_SWITCH_PIN);
  if (reedReading != reedCandidate) {
    reedCandidate = reedReading;
    reedCandidateSince = millis();
  }
  if (reedCandidate != lastReedState && millis() - reedCandidateSince >= REED_STABLE_MS) {
    int currentReedState = reedCandidate;
    {
      lastReedState = currentReedState;
      if (currentReedState == LOW) {
        Serial.println(">> Bag CLOSED (Reed switch LOW). Sending CLOSE event & scanning...");
        beep(2400, 70);
        sendBagEvent("CLOSE");
        triggerScan();
      } else {
        Serial.println(">> Bag OPENED (Reed switch HIGH). Sending OPEN event...");
        beep(1800, 70);
        sendBagEvent("OPEN");
      }
    }
  }

  delay(20);
}

void loadConfig() {
  prefs.begin("beepack", true);
  wifiSsid = prefs.getString("ssid", "");
  wifiPass = prefs.getString("pass", "");
  serverUrl = prefs.getString("server", DEFAULT_SERVER_URL);
  deviceKey = prefs.getString("devkey", "");
  prefs.end();
  if (serverUrl.length() == 0) serverUrl = DEFAULT_SERVER_URL;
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

void addAuthHeaders(HTTPClient& http) {
  http.addHeader("Content-Type", "application/json");
  if (deviceKey.length() > 0) {
    http.addHeader("X-Device-Key", deviceKey);
  }
}

void explainHttpError(int code) {
  if (code == 401) {
    Serial.println(deviceKey.length() == 0
      ? "!! Server needs this bag's device key. In the app open Settings > Device & server > Bag devices, copy the key, then send KEY:<key>."
      : "!! Server rejected the device key. It may have been replaced: copy the current key from the app and send KEY:<key>.");
  }
}

bool connectToWifi() {
  apModeActive = false;
  setupServer.stop();
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());

  Serial.printf(">> Connecting to 2.4GHz Wi-Fi '%s'", wifiSsid.c_str());
  unsigned long start = millis();
  bool ledToggle = false;

  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    ledToggle = !ledToggle;
    setLedStatus(false, false, ledToggle);
    Serial.print(".");
    delay(400);
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    setLedStatus(false, false, true);
    Serial.printf(">> Wi-Fi CONNECTED! IP: %s | RSSI: %d dBm\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
    return true;
  }

  setLedStatus(true, false, false);
  Serial.println("!! Wi-Fi connection failed (check SSID/password or ensure 2.4GHz band).");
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

  setLedStatus(false, false, true);
  Serial.println("----------------------------------------------");
  Serial.println("  Wi-Fi Setup Portal Active!");
  Serial.printf("  Connect phone/laptop to Wi-Fi: %s\n", AP_SSID);
  Serial.printf("  Password: %s\n", AP_PASS);
  Serial.printf("  Open browser to: http://%s\n", ip.toString().c_str());
  Serial.println("----------------------------------------------");
}

String htmlEscape(const String& s) {
  String out = s;
  out.replace("&", "&amp;");
  out.replace("<", "&lt;");
  out.replace(">", "&gt;");
  out.replace("\"", "&quot;");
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
                "<p style='color:#94A3B8;font-size:13px;'>Connect your ESP32 to 2.4 GHz Wi-Fi and point it to your BeePack backend.</p>"
                "<form method='POST' action='/save'>"
                "<label>Nearby Wi-Fi Networks</label>"
                "<select onchange=\"if(this.value)document.getElementById('ssid').value=this.value\">"
                "<option value=''>-- Select a network --</option>" + options + "</select>"
                "<label>Wi-Fi SSID (2.4 GHz)</label><input id='ssid' name='ssid' value='" + htmlEscape(wifiSsid) + "' required>"
                "<label>Wi-Fi Password</label><input name='pass' type='password' value='" + htmlEscape(wifiPass) + "'>"
                "<label>Backend Server URL</label><input name='server' value='" + htmlEscape(serverUrl) + "' required>"
                "<label>Device Key (app: Settings &gt; Device &amp; server)</label><input name='devkey' placeholder='" + String(deviceKey.length() ? "Saved. Leave empty to keep it" : "dk_...") + "' autocomplete='off'>"
                "<button type='submit'>Save & Connect</button></form></div></body></html>";
  setupServer.send(200, "text/html", html);
}

void handlePortalSave() {
  String ssid = setupServer.arg("ssid");
  String pass = setupServer.arg("pass");
  String srv  = setupServer.arg("server");
  String key  = setupServer.arg("devkey");

  ssid.trim();
  if (ssid.length() > 0) saveWifiConfig(ssid, pass);
  if (srv.length() > 0) saveServerUrl(srv);
  key.trim();
  if (key.length() > 0) saveDeviceKey(key);

  setupServer.send(200, "text/html",
    "<html><body style='font-family:sans-serif;background:#080B10;color:#FFF;padding:32px;text-align:center;'>"
    "<h2 style='color:#00E5FF;'>Saved!</h2><p>ESP32 is connecting to <b>" + htmlEscape(ssid) + "</b>...</p>"
    "<p style='color:#94A3B8;'>You can close this page and check Serial Monitor or your BeePack dashboard.</p></body></html>");

  delay(800);
  if (!connectToWifi()) {
    startConfigPortal();
  }
}

void handleSerialCommand(String cmd) {
  Serial.printf(">> Serial CMD: %s\n", cmd.c_str());

  if (cmd.startsWith("WIFI:")) {
    String rest = cmd.substring(5);
    int sep = rest.indexOf('|');
    if (sep > 0) {
      String newSsid = rest.substring(0, sep);
      String newPass = rest.substring(sep + 1);
      newSsid.trim();
      saveWifiConfig(newSsid, newPass);
      Serial.printf(">> Saved Wi-Fi '%s'. Connecting...\n", newSsid.c_str());
      if (!connectToWifi()) startConfigPortal();
    } else {
      Serial.println("!! Usage: WIFI:<ssid>|<password>");
    }
  } else if (cmd.startsWith("SERVER:")) {
    String newSrv = cmd.substring(7);
    saveServerUrl(newSrv);
    Serial.printf(">> Saved Backend URL: %s\n", serverUrl.c_str());
  } else if (cmd.startsWith("KEY:")) {
    saveDeviceKey(cmd.substring(4));
    Serial.printf(">> Saved device key (%d chars).\n", deviceKey.length());
  } else if (cmd.equalsIgnoreCase("SCAN")) {
    triggerScan();
  } else if (cmd.equalsIgnoreCase("RESET_WIFI")) {
    prefs.begin("beepack", false);
    prefs.remove("ssid");
    prefs.remove("pass");
    prefs.end();
    wifiSsid = "";
    wifiPass = "";
    Serial.println(">> Wi-Fi credentials cleared.");
    startConfigPortal();
  } else if (cmd.equalsIgnoreCase("STATUS")) {
    byte v = mfrc522.PCD_ReadRegister(mfrc522.VersionReg);
    Serial.printf("STATUS | WiFi=%s | IP=%s | Server=%s | Key=%s | MFRC522=0x%02X | Reed=%s\n",
                  (WiFi.status() == WL_CONNECTED) ? "CONNECTED" : (apModeActive ? "AP_SETUP" : "DISCONNECTED"),
                  WiFi.localIP().toString().c_str(),
                  serverUrl.c_str(),
                  deviceKey.length() ? "set" : "MISSING",
                  v,
                  (digitalRead(REED_SWITCH_PIN) == LOW) ? "CLOSED" : "OPEN");
  } else {
    Serial.println("!! Unknown command. Try: WIFI:<ssid>|<pass>, SERVER:<url>, KEY:<device key>, SCAN, STATUS, RESET_WIFI");
  }
}

void triggerScan() {
  if (isScanning) return;
  isScanning = true;

  Serial.println("\n----------------------------------------------");
  Serial.println(">> [SCANNING] Multi-pass 2.5s RFID scan...");
  setLedStatus(true, true, false); // Yellow during scan
  beep(1800, 90);

  detectedTagCount = 0;
  for (int i = 0; i < MAX_TAGS; i++) detectedTags[i] = "";

  unsigned long scanStart = millis();
  while (millis() - scanStart < 2500) {
    if (mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
      String uidStr = "";
      for (byte i = 0; i < mfrc522.uid.size; i++) {
        if (mfrc522.uid.uidByte[i] < 0x10) uidStr += "0";
        uidStr += String(mfrc522.uid.uidByte[i], HEX);
      }
      uidStr.toUpperCase();

      bool alreadyFound = false;
      for (int i = 0; i < detectedTagCount; i++) {
        if (detectedTags[i] == uidStr) {
          alreadyFound = true;
          break;
        }
      }
      if (!alreadyFound && detectedTagCount < MAX_TAGS) {
        detectedTags[detectedTagCount++] = uidStr;
        Serial.printf("   [+] Detected RFID UID: %s (Total: %d)\n", uidStr.c_str(), detectedTagCount);
        beep(3200, 40);
      }
      mfrc522.PICC_HaltA();
      mfrc522.PCD_StopCrypto1();
    }
    delay(40);
  }

  sendHardwareScan();
  isScanning = false;
}

void sendHardwareScan() {
  // Room for MAX_TAGS UIDs of up to 20 hex chars each (7- and 10-byte tags)
  StaticJsonDocument<1536> doc;
  doc["hardwareId"] = HARDWARE_ID;
  doc["battery"] = readBatteryPercentage();
  JsonArray tags = doc.createNestedArray("tags");
  for (int i = 0; i < detectedTagCount; i++) {
    tags.add(detectedTags[i]);
  }

  String payload;
  serializeJson(doc, payload);
  Serial.printf(">> Scan Payload: %s\n", payload.c_str());

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("!! Skipping HTTP POST: Wi-Fi not connected.");
    setLedStatus(detectedTagCount == 0, detectedTagCount > 0, false);
    return;
  }

  HTTPClient http;
  String endpoint = serverUrl + "/api/hardware/scan";
  http.begin(endpoint);
  http.setTimeout(5000);
  addAuthHeaders(http);
  int code = http.POST(payload);
  explainHttpError(code);

  if (code > 0) {
    String resp = http.getString();
    Serial.printf(">> HTTP %d from %s: %s\n", code, endpoint.c_str(), resp.c_str());

    // Only scan.isAllPresent is needed; the filter keeps memory use tiny no
    // matter how big the reply is (it grows with the number of items).
    StaticJsonDocument<64> filter;
    filter["scan"]["isAllPresent"] = true;
    StaticJsonDocument<128> respDoc;
    if (deserializeJson(respDoc, resp, DeserializationOption::Filter(filter)) == DeserializationError::Ok) {
      bool allPresent = respDoc["scan"]["isAllPresent"] | false;
      if (allPresent) {
        setLedStatus(false, true, false); // Green = all packed
        beep(2400, 90);
        delay(60);
        beep(3000, 140);
      } else {
        setLedStatus(true, false, false); // Red = missing items
        beep(900, 220);
        delay(80);
        beep(900, 220);
      }
    }
  } else {
    Serial.printf("!! HTTP POST failed (%d): %s\n", code, http.errorToString(code).c_str());
    setLedStatus(true, false, false);
  }
  http.end();

  delay(800);
  setLedStatus(false, false, WiFi.status() == WL_CONNECTED);
}

void sendBagEvent(const char* eventName) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("!! Skipping /api/bag/event: Wi-Fi not connected.");
    return;
  }

  StaticJsonDocument<256> doc;
  doc["event"] = eventName;
  doc["hardwareId"] = HARDWARE_ID;

  String payload;
  serializeJson(doc, payload);

  HTTPClient http;
  String endpoint = serverUrl + "/api/bag/event";
  http.begin(endpoint);
  http.setTimeout(5000);
  addAuthHeaders(http);
  int code = http.POST(payload);
  Serial.printf(">> Bag Event '%s' -> HTTP %d\n", eventName, code);
  explainHttpError(code);
  http.end();
}

int readBatteryPercentage() {
  int raw = analogRead(BATTERY_ADC_PIN);
  if (raw <= 100) return 95;
  int pct = map(raw, 2040, 2600, 0, 100);
  return constrain(pct, 0, 100);
}

void setLedStatus(bool red, bool green, bool blue) {
  digitalWrite(LED_RED_PIN, red ? HIGH : LOW);
  digitalWrite(LED_GREEN_PIN, green ? HIGH : LOW);
  digitalWrite(LED_BLUE_PIN, blue ? HIGH : LOW);
}

void beep(int freq, int durationMs) {
  tone(BUZZER_PIN, freq, durationMs);
  delay(durationMs);
  noTone(BUZZER_PIN);
}

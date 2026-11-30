# BeePack Smart Backpack — Hardware Wiring & Assembly Guide

This document details the circuit schematic, pin mapping, power architecture, and physical installation guidelines for building the **BeePack Smart Backpack**.

---

## 1. Bill of Materials (what we built with, ₹1,045 total)

| # | Component | Model / Specs | Qty | Notes |
|---|---|---|---|---|
| 1 | **Microcontroller** | ESP32 dev board (Wi-Fi + Bluetooth, CP2102 USB) | 1 | Main controller |
| 2 | **RFID Reader** | RC522 / MFRC522, 13.56 MHz, SPI | 1 | **3.3 V only.** Reads tags about 3–5 cm away |
| 3 | **RFID Tags** | 13.56 MHz passive cards / tags | 5 | One per item, no battery |
| 4 | **Bag sensor** | Reed switch module + magnet | 1 | At the bag opening: detects open / closed |
| 5 | **Battery** | 3.7 V 500 mAh Li-Po | 1 | Portable power |
| 6 | **Charger** | TP4056 Li-Po charging module | 1 | Charges the battery from USB |
| 7 | **Prototyping** | Breadboard + jumper wires | 1 set | A PCB later |

The status LED is the ESP32 board's own LED (GPIO 2). A buzzer and a battery voltage divider are optional: set `BUZZER_PIN` / `BATTERY_ADC_PIN` at the top of the firmware if you add them.

---

## 2. Pin Connection Diagram

### A. ESP32 to MFRC522 RFID Reader (SPI Interface)

> [!WARNING]
> The **MFRC522 operates at 3.3V ONLY**. Connecting it to 5V will permanently damage the module.

| MFRC522 Pin | ESP32 Pin (Standard SPI) | Description |
|---|---|---|
| **VCC (3.3V)** | **3V3 (Pin 1 / 3.3V Rail)** | Power (3.3V DC) |
| **RST** | **GPIO 22** | Reset Pin |
| **GND** | **GND** | Ground |
| **MISO** | **GPIO 19** | SPI Master In / Slave Out |
| **MOSI** | **GPIO 23** | SPI Master Out / Slave In |
| **SCK** | **GPIO 18** | SPI Clock |
| **SDA / SS** | **GPIO 5** (Chip Select / Slave Select) | SPI Chip Select |
| **IRQ** | *Unconnected* | Not needed for polling |

---

### B. Reed switch, LED and button

| Component | Pin | ESP32 Pin | Notes |
|---|---|---|---|
| **Reed switch module** | VCC | **3V3** | |
| | GND | **GND** | |
| | DO | **GPIO 27** | Read with `INPUT_PULLUP`. Bag **closed** (magnet near) = LOW. If open/closed come out reversed, change `REED_CLOSED_LEVEL` to `HIGH` in the firmware. |
| **Status LED** | — | **GPIO 2** | The board's own LED. One long blink = all items present, fast blinks = items missing, rapid blinks = security alert. On while scanning and while the Wi-Fi setup portal is open. |
| **Scan button** | — | **GPIO 0** | The board's BOOT button: press to scan. |

---

### C. Power Circuit & Charging (TP4056 + Li-Po)

```
[5V USB Charger] ───► [TP4056 IN+/IN-]
                             │
                  [BAT+/BAT-] ◄───► [3.7V LiPo Battery]
                             │
                  [OUT+/OUT-] ───► [Power Switch] ───► [ESP32 5V/VIN & GND]
```

1. Connect Li-Po battery positive to **TP4056 B+** and negative to **TP4056 B-**.
2. Connect **TP4056 OUT+** through a slide switch to **ESP32 VIN (5V)**.
3. Connect **TP4056 OUT-** to **ESP32 GND**.
4. The ESP32's onboard LDO voltage regulator steps down the 3.7V–4.2V LiPo output to a clean 3.3V.

---

## 3. Physical Placement & Antenna Tuning

1. **Electronics Location**: Mount the ESP32, battery, and TP4056 module inside an internal side pocket or dedicated electronics pouch (as shown in the reference 45×30×18 cm layout).
2. **Antenna Positioning**: The MFRC522 reader has a typical read range of **3 to 6 cm**. Place the reader facing the interior main compartment.
3. **Anti-Metal RFID Tags**: For metallic items (laptops, metal water bottles, keychains), standard RFID stickers detune when placed on metal. Use ferrite-backed **Anti-Metal RFID tags** or attach the tag to a plastic tag/keychain.
4. **Reed Switch Zipper Sensor**:
   - Affix the tiny neodymium magnet to the zipper pull tab.
   - Stitch the reed switch near the top seam where the zipper rests when fully closed.
   - When the bag is zipped closed, the reed switch triggers an automated scan!

---

## 4. Power Optimization & Deep Sleep

- In active scanning mode, ESP32 draws **~80–120mA**.
- In **BLE deep sleep**, ESP32 draws **< 15µA**.
- The current firmware stays awake (Wi-Fi on) so it can report the bag opening at any moment; with the 500 mAh battery expect hours, not weeks.
- For long battery life (future work): a bare ESP32 module instead of a dev board, and deep sleep woken by the reed switch (GPIO 27 is an RTC pin, so it can wake the chip).

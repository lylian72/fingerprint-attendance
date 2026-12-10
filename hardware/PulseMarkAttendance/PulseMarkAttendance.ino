#include <Wire.h>
#include <bitset>
#include <esp_system.h>
#include <Adafruit_Fingerprint.h>

// PulseMark attendance sketch. Keep the Logic Design demo in its own sketch.
#define SCREEN_TYPE 1
#if SCREEN_TYPE == 3
#include <LiquidCrystal_I2C.h>
#else
#include <U8g2lib.h>
#endif

const int RX_PIN = 26;
const int TX_PIN = 27;
const int SDA_PIN = 23;
const int SCL_PIN = 25;
const int SENSOR_BAUD = 57600;
const int USB_SERIAL_BAUD = 115200;

#if SCREEN_TYPE == 3
LiquidCrystal_I2C lcd(0x27, 16, 2);
#elif SCREEN_TYPE == 2
U8G2_SH1106_128X64_NONAME_F_HW_I2C lcd(U8G2_R0, U8X8_PIN_NONE, SCL_PIN, SDA_PIN);
#else
U8G2_SSD1306_128X64_NONAME_F_HW_I2C lcd(U8G2_R0, U8X8_PIN_NONE, SCL_PIN, SDA_PIN);
#endif

HardwareSerial uart(2);
Adafruit_Fingerprint finger(&uart);
bool online = false;
bool lifted = true;
uint32_t bootNonce = 0;
uint32_t scanSequence = 0;

void screen(const String& message) {
#if SCREEN_TYPE == 3
  lcd.clear();
  lcd.print(message.substring(0, 16));
#else
  lcd.clearBuffer();
  lcd.setFont(u8g2_font_6x12_tf);
  lcd.drawStr(0, 14, "PulseMark");
  lcd.drawStr(0, 40, message.c_str());
  lcd.sendBuffer();
#endif
}

void step(const String& message) {
  screen(message);
  Serial.print("STEP ");
  Serial.println(message);
}

void errorMsg(const String& message) {
  screen("Try again");
  Serial.print("ERROR ");
  Serial.println(message);
}

bool waitImage(bool wantFinger) {
  const unsigned long start = millis();
  while (millis() - start < 20000) {
    const int result = finger.getImage();
    if (result == (wantFinger ? FINGERPRINT_OK : FINGERPRINT_NOFINGER)) return true;
    if (result != FINGERPRINT_OK && result != FINGERPRINT_NOFINGER) return false;
    delay(60);
  }
  return false;
}

int freeSlot() {
  const uint8_t readTemplateIndex = 31;
  for (int page = 0; page * 256 < finger.capacity; page++) {
    uint8_t request[] = {readTemplateIndex, static_cast<uint8_t>(page)};
    Adafruit_Fingerprint_Packet reply(FINGERPRINT_COMMANDPACKET, sizeof(request), request);
    finger.writeStructuredPacket(reply);
    if (finger.getStructuredPacket(&reply) != FINGERPRINT_OK ||
        reply.type != FINGERPRINT_ACKPACKET || reply.length < 35 ||
        reply.data[0] != FINGERPRINT_OK) return -1;

    for (int group = 0; group < 32; group++) {
      const std::bitset<8> occupied(reply.data[1 + group]);
      for (int position = 0; position < 8; position++) {
        const int slot = page * 256 + group * 8 + position;
        if (slot >= finger.capacity) return -1;
        if (slot > 0 && !occupied.test(position)) return slot;
      }
    }
  }
  return -1;
}

void enroll() {
  lifted = false;
  step("Place finger");
  if (!waitImage(true) || finger.image2Tz(1) != FINGERPRINT_OK) {
    errorMsg("First scan failed");
    return;
  }

  const int found = finger.fingerSearch();
  if (found == FINGERPRINT_OK) {
    Serial.printf("EXISTS %u\n", finger.fingerID);
    screen("Finger found");
    return;
  }
  if (found != FINGERPRINT_NOTFOUND) {
    errorMsg("Search failed");
    return;
  }

  step("Lift finger");
  if (!waitImage(false)) {
    errorMsg("Lift timeout");
    return;
  }
  step("Scan same finger");
  if (!waitImage(true) || finger.image2Tz(2) != FINGERPRINT_OK ||
      finger.createModel() != FINGERPRINT_OK) {
    errorMsg("Second scan failed or fingers differ");
    return;
  }

  const int slot = freeSlot();
  if (slot < 0) {
    errorMsg("No verified empty slot or unsupported sensor index");
    return;
  }
  if (finger.storeModel(slot) != FINGERPRINT_OK) {
    errorMsg("Sensor write failed");
    return;
  }

  Serial.printf("SAVED %d\n", slot);
  screen("Scan saved");
}

void setup() {
  Serial.begin(USB_SERIAL_BAUD);
  Serial.setTimeout(100);
  bootNonce = esp_random();
  Wire.begin(SDA_PIN, SCL_PIN);

#if SCREEN_TYPE == 3
  lcd.init();
  lcd.backlight();
#else
  for (uint8_t address = 0x3C; address <= 0x3D; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      lcd.setI2CAddress(address * 2);
      break;
    }
  }
  lcd.begin();
#endif

  uart.begin(SENSOR_BAUD, SERIAL_8N1, RX_PIN, TX_PIN);
  online = finger.verifyPassword() && finger.getParameters() == FINGERPRINT_OK;
  screen(online ? "Scan finger" : "Sensor error");
  if (online) Serial.println("READY PM2");
  else Serial.println("ERROR Check pin configuration and sensor");
}

void loop() {
  if (Serial.available()) {
    String command = Serial.readStringUntil('\n');
    command.trim();
    if (!online) {
      Serial.println("ERROR Check pin configuration and sensor");
      return;
    }
    if (command == "HELLO") Serial.println("READY PM2");
    if (command == "ENROLL") enroll();
  }

  if (!online) {
    delay(50);
    return;
  }

  const int imageResult = finger.getImage();
  if (imageResult == FINGERPRINT_NOFINGER && !lifted) {
    lifted = true;
    Serial.println("FINGER_REMOVED");
  }
  if (imageResult == FINGERPRINT_OK && lifted) {
    lifted = false;
    if (finger.image2Tz() != FINGERPRINT_OK) {
      errorMsg("Scan unreadable");
      return;
    }

    const int result = finger.fingerSearch();
    if (result != FINGERPRINT_OK && result != FINGERPRINT_NOTFOUND) {
      errorMsg("Sensor search failed");
      return;
    }

    const int slot = result == FINGERPRINT_OK ? static_cast<int>(finger.fingerID) : -1;
    const String eventId = String(bootNonce, HEX) + "-" + String(scanSequence++);
    Serial.printf("SCAN %d %s\n", slot, eventId.c_str());
    screen("Checking...");

    const unsigned long start = millis();
    bool granted = false;
    bool responseReceived = false;
    while (millis() - start < 10000) {
      if (Serial.available()) {
        String reply = Serial.readStringUntil('\n');
        reply.trim();
        const String grantPrefix = "GRANT " + eventId;
        const String denyPrefix = "DENY " + eventId;
        if (reply == grantPrefix || reply == denyPrefix) {
          granted = reply == grantPrefix;
          responseReceived = true;
          break;
        }
        if (reply == "ENROLL") Serial.println("ERROR Lift finger and retry registration");
        if (reply == "HELLO") Serial.println("READY PM2");
      }
      delay(10);
    }

    screen(responseReceived && granted ? "Access granted" : "Access denied");
    delay(850);
    screen("Scan finger");
  }
  delay(45);
}

#include <Wire.h>
#include <bitset>
#include <esp_system.h>
#include <Adafruit_Fingerprint.h>
#include <U8g2lib.h>

#define LCD_SDA 23
#define LCD_SCL 25
#define FP_RX 26
#define FP_TX 27
#define SENSOR_BAUD 57600
#define USB_SERIAL_BAUD 115200
#define USE_SH1106 0

#if USE_SH1106
U8G2_SH1106_128X64_NONAME_F_HW_I2C lcd(U8G2_R0, U8X8_PIN_NONE, LCD_SCL, LCD_SDA);
#else
U8G2_SSD1306_128X64_NONAME_F_HW_I2C lcd(U8G2_R0, U8X8_PIN_NONE, LCD_SCL, LCD_SDA);
#endif

HardwareSerial fingerUART(2);
Adafruit_Fingerprint finger(&fingerUART);

const int A_PIN = 18;
const int B_PIN = 19;
const int C_PIN = 21;
const int D_PIN = 22;
const int PASS_PIN = 32;
const int STUDENT_PIN = 33;
const int TEACHER_PIN = 34;
const uint8_t READ_TEMPLATE_INDEX = 31;

enum OperatingMode { ATTENDANCE_MODE, LOGIC_MODE };
OperatingMode operatingMode = ATTENDANCE_MODE;
bool displayConnected = false;
bool sensorConnected = false;
bool waitingForBinary = false;
bool lifted = true;
uint32_t bootNonce = 0;
uint32_t scanSequence = 0;
String serialBuffer;

void centeredText(const char* text, int y) {
  int x = (128 - lcd.getStrWidth(text)) / 2;
  lcd.drawStr(x < 0 ? 0 : x, y, text);
}

void showLCD(const String& line1, const String& line2 = "") {
  if (!displayConnected) return;
  lcd.clearBuffer();
  lcd.setFont(u8g2_font_6x10_tf);
  centeredText(line1.c_str(), 26);
  centeredText(line2.c_str(), 46);
  lcd.sendBuffer();
}

void showLogicAccess(const String& line1, const String& line2) {
  if (!displayConnected) return;
  lcd.clearBuffer();
  if (line1 == "ACCESS GRANTED" || line1 == "ACCESS DENIED") {
    if (line1 == "ACCESS GRANTED") {
      lcd.drawLine(10, 24, 23, 37);
      lcd.drawLine(23, 37, 45, 12);
      lcd.drawLine(10, 25, 23, 38);
      lcd.drawLine(23, 38, 45, 13);
      lcd.setFont(u8g2_font_logisoso32_tf);
      lcd.drawStr(77, 38, line2 == "TEACHER" ? "T" : "S");
    } else {
      lcd.drawLine(48, 10, 80, 38);
      lcd.drawLine(80, 10, 48, 38);
      lcd.drawLine(49, 10, 81, 38);
      lcd.drawLine(81, 10, 49, 38);
    }
    lcd.setFont(u8g2_font_6x10_tf);
    centeredText(line1.c_str(), 50);
    centeredText(line2.c_str(), 62);
  } else {
    lcd.setFont(u8g2_font_6x10_tf);
    centeredText(line1.c_str(), 25);
    centeredText(line2.c_str(), 45);
  }
  lcd.sendBuffer();
}

void sendDeviceStatus(const char* message) {
  Serial.printf(
    "{\"type\":\"device_status\",\"message\":\"%s\",\"firmware\":\"pulsemark-v3\",\"operatingMode\":\"%s\"}\n",
    message,
    operatingMode == ATTENDANCE_MODE ? "attendance" : "logic"
  );
}

void sendReady() {
  Serial.println("READY PM3");
  sendDeviceStatus(sensorConnected ? "ESP32 and fingerprint sensor are ready." : "ESP32 is connected, but the fingerprint sensor is offline.");
}

void resetBinary() {
  digitalWrite(A_PIN, LOW);
  digitalWrite(B_PIN, LOW);
  digitalWrite(C_PIN, LOW);
  digitalWrite(D_PIN, LOW);
}

void showModeReady() {
  if (operatingMode == ATTENDANCE_MODE) {
    showLCD(sensorConnected ? "PulseMark ready" : "Sensor offline", sensorConnected ? "Scan finger" : "Check sensor");
  } else {
    showLCD(sensorConnected ? "Logic Design" : "Manual only", sensorConnected ? "Scan fingerprint" : "Sensor offline");
    Serial.println("LOGIC DESIGN MODE");
    Serial.println("1 = Register Teacher");
    Serial.println("2 = Register Student");
    Serial.println("3 = Register Unauthorized");
    Serial.println("4 = Manual binary input");
    Serial.println("5 = Reconnect sensor");
  }
}

void setOperatingMode(OperatingMode nextMode) {
  operatingMode = nextMode;
  waitingForBinary = false;
  if (nextMode == LOGIC_MODE) {
    pinMode(A_PIN, OUTPUT);
    pinMode(B_PIN, OUTPUT);
    pinMode(C_PIN, OUTPUT);
    pinMode(D_PIN, OUTPUT);
    pinMode(PASS_PIN, INPUT);
    pinMode(STUDENT_PIN, INPUT);
    pinMode(TEACHER_PIN, INPUT);
    resetBinary();
  } else {
    pinMode(A_PIN, INPUT);
    pinMode(B_PIN, INPUT);
    pinMode(C_PIN, INPUT);
    pinMode(D_PIN, INPUT);
  }
  lifted = false;
  sendDeviceStatus(nextMode == ATTENDANCE_MODE ? "Attendance mode active." : "Logic Design mode active.");
  delay(100);
  showModeReady();
}

bool connectSensor() {
  sensorConnected = false;
  showLCD("Connecting", "Fingerprint reader");
  fingerUART.begin(SENSOR_BAUD, SERIAL_8N1, FP_RX, FP_TX);
  finger.begin(SENSOR_BAUD);
  delay(500);
  sensorConnected = finger.verifyPassword() && finger.getParameters() == FINGERPRINT_OK;
  if (sensorConnected) finger.getTemplateCount();
  showModeReady();
  return sensorConnected;
}

bool waitForFinger(bool wantFinger, unsigned long timeoutMs = 20000) {
  const unsigned long start = millis();
  while (millis() - start < timeoutMs) {
    const int result = finger.getImage();
    if (result == (wantFinger ? FINGERPRINT_OK : FINGERPRINT_NOFINGER)) return true;
    if (result != FINGERPRINT_OK && result != FINGERPRINT_NOFINGER) return false;
    delay(60);
  }
  return false;
}

bool waitForRemoval() {
  if (!waitForFinger(false)) return false;
  Serial.println("FINGER_REMOVED");
  lifted = true;
  return true;
}

int templateSlotState(int slot) {
  if (slot < 0 || slot >= finger.capacity) return -1;
  const uint8_t page = static_cast<uint8_t>(slot / 256);
  uint8_t request[] = {READ_TEMPLATE_INDEX, page};
  Adafruit_Fingerprint_Packet reply(FINGERPRINT_COMMANDPACKET, sizeof(request), request);
  finger.writeStructuredPacket(reply);
  if (finger.getStructuredPacket(&reply) != FINGERPRINT_OK ||
      reply.type != FINGERPRINT_ACKPACKET || reply.length < 35 ||
      reply.data[0] != FINGERPRINT_OK) return -1;
  const int bit = slot % 256;
  const std::bitset<8> occupied(reply.data[1 + bit / 8]);
  return occupied.test(bit % 8) ? 1 : 0;
}

int freeSlot() {
  for (int page = 0; page * 256 < finger.capacity; page++) {
    uint8_t request[] = {READ_TEMPLATE_INDEX, static_cast<uint8_t>(page)};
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
        if (slot >= 4 && !occupied.test(position)) return slot;
      }
    }
  }
  return -1;
}

void errorMsg(const String& message) {
  showLCD("Try again", message);
  Serial.print("ERROR ");
  Serial.println(message);
}

void attendanceEnroll() {
  if (!sensorConnected) {
    errorMsg("Sensor offline");
    return;
  }

  lifted = false;
  Serial.println("STEP Place finger");
  showLCD("Place finger", "First scan");
  if (!waitForFinger(true) || finger.image2Tz(1) != FINGERPRINT_OK) {
    errorMsg("First scan failed");
    return;
  }

  const int found = finger.fingerSearch();
  if (found == FINGERPRINT_OK) {
    Serial.printf("EXISTS %u\n", finger.fingerID);
    showLCD("Finger found", "Link existing slot");
    waitForRemoval();
    return;
  }
  if (found != FINGERPRINT_NOTFOUND) {
    errorMsg("Fingerprint search failed");
    return;
  }

  Serial.println("STEP Lift finger");
  showLCD("Lift finger", "Then scan again");
  if (!waitForRemoval()) {
    errorMsg("Lift timeout");
    return;
  }

  Serial.println("STEP Scan same finger");
  showLCD("Place same finger", "Second scan");
  if (!waitForFinger(true) || finger.image2Tz(2) != FINGERPRINT_OK ||
      finger.createModel() != FINGERPRINT_OK) {
    errorMsg("Second scan failed");
    waitForRemoval();
    return;
  }

  const int slot = freeSlot();
  if (slot < 0) {
    errorMsg("No verified empty slot");
    waitForRemoval();
    return;
  }
  if (finger.storeModel(slot) != FINGERPRINT_OK) {
    errorMsg("Sensor write failed");
    waitForRemoval();
    return;
  }

  Serial.printf("SAVED %d\n", slot);
  showLCD("Fingerprint saved", "Linking person");
  waitForRemoval();
}

void setBinary(int a, int b, int c, int d) {
  digitalWrite(A_PIN, a);
  digitalWrite(B_PIN, b);
  digitalWrite(C_PIN, c);
  digitalWrite(D_PIN, d);
}

void testBinary(const String& binaryCode) {
  if (binaryCode.length() != 4) {
    Serial.println("Enter exactly 4 bits!");
    showLogicAccess("INVALID INPUT", "USE 4 BITS");
    return;
  }
  for (int i = 0; i < 4; i++) {
    if (binaryCode[i] != '0' && binaryCode[i] != '1') {
      Serial.println("Only 0 and 1 allowed!");
      showLogicAccess("INVALID INPUT", "ONLY 0 AND 1");
      return;
    }
  }

  setBinary(binaryCode[0] - '0', binaryCode[1] - '0', binaryCode[2] - '0', binaryCode[3] - '0');
  delay(100);
  const int pass = digitalRead(PASS_PIN);
  const int student = digitalRead(STUDENT_PIN);
  const int teacher = digitalRead(TEACHER_PIN);

  Serial.println();
  Serial.println("============================");
  Serial.print("BINARY CODE: ");
  Serial.println(binaryCode);
  Serial.println("--- LOGIC GATE RESULTS ---");
  Serial.printf("PASS: %d\nSTUDENT: %d\nTEACHER: %d\n", pass, student, teacher);

  if (pass == 0) {
    Serial.println("ACCESS DENIED");
    showLogicAccess("ACCESS DENIED", "NOT AUTHORIZED");
  } else if (teacher == 1 && student == 0) {
    Serial.println("ACCESS GRANTED - TEACHER");
    showLogicAccess("ACCESS GRANTED", "TEACHER");
  } else if (student == 1 && teacher == 0) {
    Serial.println("ACCESS GRANTED - STUDENT");
    showLogicAccess("ACCESS GRANTED", "STUDENT");
  } else {
    Serial.println("ACCESS DENIED");
    Serial.println("Unexpected physical outputs");
    showLogicAccess("ACCESS DENIED", "NOT AUTHORIZED");
  }
  Serial.println("============================");
  delay(4000);
  resetBinary();
  showModeReady();
}

void enrollLogicFinger(int id) {
  if (!sensorConnected) {
    Serial.println("SENSOR OFFLINE - SEND 5");
    showLogicAccess("SENSOR OFFLINE", "5 TO RECONNECT");
    return;
  }

  const int slotState = templateSlotState(id);
  if (slotState < 0 || (slotState == 1 && id != 3)) {
    Serial.printf("ERROR Fixed logic slot %d is occupied or could not be verified; refusing to overwrite it.\n", id);
    showLogicAccess("SLOT IN USE", "NOT OVERWRITTEN");
    return;
  }

  lifted = false;
  Serial.printf("REGISTERING FINGERPRINT ID %d\n", id);
  const bool replacingUnauthorized = id == 3 && slotState == 1;
  if (replacingUnauthorized) {
    Serial.println("ID 3 WILL BE REPLACED ONLY AFTER BOTH SCANS SUCCEED");
  }
  showLogicAccess(
    id == 1 ? "REGISTER TEACHER" : id == 2 ? "REGISTER STUDENT" : "REGISTER ID 3",
    replacingUnauthorized ? "REPLACE AFTER SCANS" : "PLACE FINGER"
  );
  Serial.println("FIRST SCAN: Place finger");
  if (!waitForFinger(true) || finger.image2Tz(1) != FINGERPRINT_OK) {
    errorMsg("First scan failed");
    return;
  }

  Serial.println("FIRST SCAN SUCCESSFUL");
  Serial.println("REMOVE FINGER");
  showLogicAccess("FIRST SCAN OK", "REMOVE FINGER");
  if (!waitForRemoval()) {
    errorMsg("Lift timeout");
    return;
  }
  delay(700);
  Serial.println("SECOND SCAN: Same finger");
  showLogicAccess("SECOND SCAN", "SAME FINGER");
  if (!waitForFinger(true) || finger.image2Tz(2) != FINGERPRINT_OK) {
    errorMsg("Second scan failed");
    waitForRemoval();
    return;
  }

  uint8_t result = finger.createModel();
  if (result != FINGERPRINT_OK) {
    errorMsg(result == FINGERPRINT_ENROLLMISMATCH ? "Fingerprints differ" : "Model creation failed");
    waitForRemoval();
    return;
  }

  // Slot 3 is intentionally replaceable; slots 1 and 2 remain protected.
  const int currentSlotState = templateSlotState(id);
  if (currentSlotState < 0 ||
      (id != 3 && currentSlotState != 0) ||
      finger.storeModel(id) != FINGERPRINT_OK) {
    errorMsg("Slot changed or sensor write failed");
  } else {
    Serial.printf("FINGERPRINT REGISTERED - ID %d%s\n", id, replacingUnauthorized ? " (REPLACED)" : "");
    showLogicAccess(
      id == 1 ? "TEACHER SAVED" : id == 2 ? "STUDENT SAVED" : replacingUnauthorized ? "ID 3 REPLACED" : "ID 3 SAVED",
      "REGISTRATION OK"
    );
  }
  waitForRemoval();
  delay(1500);
  showModeReady();
}

void scanLogicFinger() {
  if (!sensorConnected) return;
  const uint8_t imageResult = finger.getImage();
  if (imageResult == FINGERPRINT_NOFINGER) {
    if (!lifted) {
      lifted = true;
      Serial.println("FINGER_REMOVED");
    }
    return;
  }
  if (imageResult != FINGERPRINT_OK || !lifted) return;
  lifted = false;
  if (finger.image2Tz(1) != FINGERPRINT_OK) {
    Serial.println("Processing error");
    showLogicAccess("SCAN FAILED", "REMOVE FINGER");
    waitForRemoval();
    showModeReady();
    return;
  }

  const uint8_t result = finger.fingerFastSearch();
  if (result == FINGERPRINT_NOTFOUND) {
    resetBinary();
    Serial.println("FINGERPRINT NOT REGISTERED");
    Serial.println("ACCESS DENIED - UNREGISTERED");
    showLogicAccess("ACCESS DENIED", "UNREGISTERED");
    delay(2000);
    waitForRemoval();
    showModeReady();
    return;
  }
  if (result != FINGERPRINT_OK) {
    Serial.println("Search error");
    resetBinary();
    showLogicAccess("SENSOR ERROR", "TRY AGAIN");
    waitForRemoval();
    showModeReady();
    return;
  }

  const int id = finger.fingerID;
  Serial.printf("FINGERPRINT ID: %d\n", id);
  if (id == 1) testBinary("1011");
  else if (id == 2) testBinary("1101");
  else if (id == 3) testBinary("1111");
  else {
    resetBinary();
    Serial.println("UNKNOWN REGISTERED ID");
    showLogicAccess("ACCESS DENIED", "UNKNOWN ID");
    delay(2000);
    showModeReady();
  }
  waitForRemoval();
}

bool readSerialLine(String& line) {
  while (Serial.available()) {
    const char ch = static_cast<char>(Serial.read());
    if (ch == '\n' || ch == '\r') {
      if (serialBuffer.length() == 0) continue;
      line = serialBuffer;
      serialBuffer = "";
      line.trim();
      return true;
    }
    if (serialBuffer.length() < 80) serialBuffer += ch;
  }
  return false;
}

void processSerialCommand(String command) {
  command.trim();
  if (command.length() == 0) return;
  if (command == "HELLO") {
    sendReady();
    return;
  }
  if (command == "MODE ATTENDANCE") {
    setOperatingMode(ATTENDANCE_MODE);
    return;
  }
  if (command == "MODE LOGIC") {
    setOperatingMode(LOGIC_MODE);
    return;
  }

  if (operatingMode == ATTENDANCE_MODE) {
    if (command == "ENROLL") attendanceEnroll();
    else if (command == "GRANT" || command.startsWith("GRANT ")) {
      // Access replies are consumed by the scan's event-correlated wait loop.
    } else if (command == "DENY" || command.startsWith("DENY ")) {
      // Access replies are consumed by the scan's event-correlated wait loop.
    } else {
      Serial.println("ERROR Attendance mode accepts ENROLL or a matching access response.");
    }
    return;
  }

  if (command == "ENROLL") {
    Serial.println("ERROR Switch to Attendance mode to enroll a person from PulseMark.");
  } else if (waitingForBinary) {
    if (command.length() != 4) {
      Serial.println("Enter exactly 4 bits!");
      showLogicAccess("INVALID INPUT", "ENTER 4 BITS");
      return;
    }
    for (int i = 0; i < 4; i++) {
      if (command[i] != '0' && command[i] != '1') {
        Serial.println("Only 0 and 1 allowed!");
        showLogicAccess("INVALID INPUT", "ONLY 0 AND 1");
        return;
      }
    }
    waitingForBinary = false;
    testBinary(command);
  } else if (command == "1") enrollLogicFinger(1);
  else if (command == "2") enrollLogicFinger(2);
  else if (command == "3") enrollLogicFinger(3);
  else if (command == "4") {
    waitingForBinary = true;
    resetBinary();
    Serial.println("MANUAL BINARY MODE - ENTER 4-BIT BINARY CODE:");
    showLogicAccess("MANUAL MODE", "ENTER 4 BITS");
  } else if (command == "5") {
    connectSensor();
    showModeReady();
  } else {
    Serial.println("UNKNOWN COMMAND - Use 1, 2, 3, 4 or 5");
  }
}

void handleAttendanceScan() {
  const int imageResult = finger.getImage();
  if (imageResult == FINGERPRINT_NOFINGER) {
    if (!lifted) {
      lifted = true;
      Serial.println("FINGER_REMOVED");
    }
    return;
  }
  if (imageResult != FINGERPRINT_OK || !lifted) return;

  lifted = false;
  if (finger.image2Tz() != FINGERPRINT_OK) {
    Serial.println("ERROR Scan unreadable");
    showLCD("Scan unreadable", "Lift and retry");
    return;
  }
  const int searchResult = finger.fingerSearch();
  if (searchResult != FINGERPRINT_OK && searchResult != FINGERPRINT_NOTFOUND) {
    Serial.println("ERROR Sensor search failed");
    showLCD("Sensor error", "Lift and retry");
    return;
  }

  const int slot = searchResult == FINGERPRINT_OK ? static_cast<int>(finger.fingerID) : -1;
  const String eventId = String(bootNonce, HEX) + "-" + String(scanSequence++);
  Serial.printf("SCAN %d %s\n", slot, eventId.c_str());
  showLCD("Checking PulseMark", "Please wait");

  const unsigned long start = millis();
  bool granted = false;
  bool responseReceived = false;
  while (millis() - start < 10000) {
    String reply;
    if (readSerialLine(reply)) {
      if (reply == "HELLO") {
        sendReady();
      } else if (reply == "MODE LOGIC") {
        setOperatingMode(LOGIC_MODE);
        break;
      } else if (reply == "MODE ATTENDANCE") {
        setOperatingMode(ATTENDANCE_MODE);
      } else if (reply == "GRANT " + eventId || reply == "DENY " + eventId) {
        granted = reply.startsWith("GRANT ");
        responseReceived = true;
        break;
      }
    }
    delay(10);
  }

  showLCD(responseReceived && granted ? "Access granted" : "Access denied", "Lift finger to scan");
  delay(850);
}

void initDisplay() {
  Wire.begin(LCD_SDA, LCD_SCL);
  for (uint8_t address = 0x3C; address <= 0x3D; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      lcd.setI2CAddress(address * 2);
      lcd.begin();
      displayConnected = true;
      break;
    }
  }
}

void setup() {
  Serial.begin(USB_SERIAL_BAUD);
  Serial.setTimeout(100);
  delay(1000);
  bootNonce = esp_random();
  initDisplay();
  showLCD("Starting PulseMark", "Please wait");
  sensorConnected = connectSensor();
  showModeReady();
  sendReady();
}

void loop() {
  String command;
  if (readSerialLine(command)) processSerialCommand(command);
  if (!sensorConnected) {
    delay(50);
    return;
  }
  if (operatingMode == ATTENDANCE_MODE) handleAttendanceScan();
  else if (!waitingForBinary) scanLogicFinger();
  delay(45);
}

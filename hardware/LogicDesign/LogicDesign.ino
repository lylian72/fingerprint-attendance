#include <Wire.h>
#include <U8g2lib.h>
#include <Adafruit_Fingerprint.h>

// =======================================
// LCD
// =======================================
#define LCD_SDA 23
#define LCD_SCL 25

// Set to 1 if the display uses SH1106 instead of SSD1306.
#define USE_SH1106 0
#if USE_SH1106
U8G2_SH1106_128X64_NONAME_F_HW_I2C lcd(U8G2_R0, U8X8_PIN_NONE, LCD_SCL, LCD_SDA);
#else
U8G2_SSD1306_128X64_NONAME_F_HW_I2C lcd(U8G2_R0, U8X8_PIN_NONE, LCD_SCL, LCD_SDA);
#endif
bool displayConnected = false;

// =======================================
// FINGERPRINT SENSOR
// =======================================
HardwareSerial fingerUART(2);
Adafruit_Fingerprint finger(&fingerUART);

#define FP_RX 26
#define FP_TX 27

// =======================================
// PHYSICAL LOGIC GATE INPUTS
// =======================================
const int A_PIN = 18;
const int B_PIN = 19;
const int C_PIN = 21;
const int D_PIN = 22;

// =======================================
// PHYSICAL LOGIC GATE OUTPUTS
// =======================================
const int PASS_PIN = 32;
const int STUDENT_PIN = 33;
const int TEACHER_PIN = 34;

bool waitingForBinary = false;
bool sensorConnected = false;

String serialBuffer = "";

// =======================================
// LCD DISPLAY
// =======================================
void centeredText(const char* text, int y) {
  int x = (128 - lcd.getStrWidth(text)) / 2;
  lcd.drawStr(x < 0 ? 0 : x, y, text);
}

void showLCD(String line1, String line2) {
  if (!displayConnected) return;
  lcd.clearBuffer();

  if (line1 == "ACCESS GRANTED" || line1 == "ACCESS DENIED") {
    bool granted = line1 == "ACCESS GRANTED";
    if (granted) {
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

void initDisplay() {
  Wire.begin(LCD_SDA, LCD_SCL);
  for (uint8_t address = 0x3C; address <= 0x3D; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      lcd.setI2CAddress(address << 1);
      lcd.begin();
      displayConnected = true;
      Serial.print("OLED I2C address: 0x");
      Serial.println(address, HEX);
      break;
    }
  }
  if (!displayConnected) {
    Serial.println("OLED NOT FOUND - check SDA 23, SCL 25 and display type");
  }
}

void showReady() {
  if (sensorConnected) {
    showLCD("SYSTEM READY", "SCAN FINGER");
  } else {
    showLCD("MANUAL ONLY", "SENSOR OFFLINE");
  }

  Serial.println();
  Serial.println("SYSTEM READY");
  Serial.println("1 = Register Teacher");
  Serial.println("2 = Register Student");
  Serial.println("3 = Register Unauthorized");
  Serial.println("4 = Manual binary input");
  Serial.println("5 = Reconnect sensor");
}

// =======================================
// SEND BINARY TO PHYSICAL ICs
// =======================================
void setBinary(int a, int b, int c, int d) {
  digitalWrite(A_PIN, a);
  digitalWrite(B_PIN, b);
  digitalWrite(C_PIN, c);
  digitalWrite(D_PIN, d);
}

void resetBinary() {
  setBinary(0, 0, 0, 0);
}

// =======================================
// CONNECT FINGERPRINT SENSOR
// =======================================
bool connectSensor() {
  sensorConnected = false;
  showLCD("CONNECTING", "FINGERPRINT");
  Serial.println("Starting fingerprint sensor...");
  fingerUART.begin(57600, SERIAL_8N1, FP_RX, FP_TX);
  finger.begin(57600);
  delay(1500);

  for (int attempt = 1; attempt <= 5; attempt++) {
    Serial.print("Connection attempt ");
    Serial.print(attempt);
    Serial.println("/5");
    if (finger.verifyPassword()) {
      sensorConnected = true;
      Serial.println("FINGERPRINT SENSOR CONNECTED");
      showLCD("SENSOR CONNECTED", "SUCCESS");
      delay(1000);
      return true;
    }
    delay(1000);
  }

  Serial.println("FINGERPRINT SENSOR NOT FOUND");
  Serial.println("Send 5 to reconnect");
  showLCD("SENSOR OFFLINE", "5 TO RECONNECT");
  delay(1500);
  return false;
}

// =======================================
// WAIT FOR FINGER REMOVAL
// =======================================
bool waitForFingerRemoval() {
  unsigned long start = millis();
  while (millis() - start < 20000) {
    if (finger.getImage() == FINGERPRINT_NOFINGER) {
      delay(500);
      return true;
    }
    delay(100);
  }
  Serial.println("Finger removal timeout");
  return false;
}

// =======================================
// BINARY TEST AND ACCESS DECISION
// =======================================
void testBinary(String binaryCode) {
  if (binaryCode.length() != 4) {
    Serial.println("Enter exactly 4 bits!");
    showLCD("INVALID INPUT", "USE 4 BITS");
    return;
  }

  for (int i = 0; i < 4; i++) {
    if (binaryCode[i] != '0' && binaryCode[i] != '1') {
      Serial.println("Only 0 and 1 allowed!");
      showLCD("INVALID INPUT", "ONLY 0 AND 1");
      return;
    }
  }

  int a = binaryCode[0] - '0';
  int b = binaryCode[1] - '0';
  int c = binaryCode[2] - '0';
  int d = binaryCode[3] - '0';
  setBinary(a, b, c, d);
  delay(100);

  int pass = digitalRead(PASS_PIN);
  int student = digitalRead(STUDENT_PIN);
  int teacher = digitalRead(TEACHER_PIN);

  Serial.println();
  Serial.println("============================");
  Serial.print("BINARY CODE: ");
  Serial.println(binaryCode);
  Serial.println("--- LOGIC GATE RESULTS ---");
  Serial.print("PASS: ");
  Serial.println(pass);
  Serial.print("STUDENT: ");
  Serial.println(student);
  Serial.print("TEACHER: ");
  Serial.println(teacher);

  if (pass == 0) {
    Serial.println("ACCESS DENIED");
    showLCD("ACCESS DENIED", "NOT AUTHORIZED");
  } else if (teacher == 1 && student == 0) {
    Serial.println("ACCESS GRANTED - TEACHER");
    showLCD("ACCESS GRANTED", "TEACHER");
  } else if (student == 1 && teacher == 0) {
    Serial.println("ACCESS GRANTED - STUDENT");
    showLCD("ACCESS GRANTED", "STUDENT");
  } else {
    Serial.println("ACCESS DENIED");
    Serial.println("Unexpected physical outputs");
    showLCD("ACCESS DENIED", "NOT AUTHORIZED");
  }

  Serial.println("============================");
  delay(4000);
  resetBinary();
  showReady();
}

// =======================================
// FINGERPRINT CAPTURE
// =======================================
bool captureFinger(int slot) {
  unsigned long start = millis();
  while (millis() - start < 60000) {
    uint8_t p = finger.getImage();
    if (p == FINGERPRINT_NOFINGER) {
      delay(150);
      continue;
    }
    if (p != FINGERPRINT_OK) {
      Serial.print("Image error: ");
      Serial.println(p);
      delay(300);
      continue;
    }

    Serial.println("Image captured");
    p = finger.image2Tz(slot);
    if (p == FINGERPRINT_OK) {
      Serial.println("Fingerprint processed");
      return true;
    }

    Serial.print("Processing error: ");
    Serial.println(p);
    if (p == FINGERPRINT_FEATUREFAIL) {
      Serial.println("Poor fingerprint quality");
    } else if (p == FINGERPRINT_IMAGEMESS) {
      Serial.println("Fingerprint image too messy");
    }
    Serial.println("REMOVE FINGER");
    showLCD("SCAN FAILED", "REMOVE FINGER");
    if (!waitForFingerRemoval()) return false;
    delay(700);
    Serial.println("PLACE FINGER AGAIN");
    showLCD("PLACE FINGER", "TRY AGAIN");
  }
  Serial.println("SCAN TIMEOUT");
  return false;
}

// =======================================
// REGISTER FINGERPRINT
// =======================================
void enrollFinger(int id) {
  if (!sensorConnected) {
    Serial.println("SENSOR OFFLINE - SEND 5");
    showLCD("SENSOR OFFLINE", "5 TO RECONNECT");
    return;
  }

  resetBinary();
  Serial.println();
  Serial.print("REGISTERING FINGERPRINT ID ");
  Serial.println(id);

  if (id == 1) showLCD("REGISTER TEACHER", "PLACE FINGER");
  else if (id == 2) showLCD("REGISTER STUDENT", "PLACE FINGER");
  else showLCD("REGISTER ID 3", "PLACE FINGER");

  Serial.println("FIRST SCAN: Place finger");
  if (!captureFinger(1)) {
    Serial.println("FIRST SCAN FAILED");
    showLCD("SCAN FAILED", "TRY AGAIN");
    delay(2000);
    showReady();
    return;
  }

  Serial.println("FIRST SCAN SUCCESSFUL");
  Serial.println("REMOVE FINGER");
  showLCD("FIRST SCAN OK", "REMOVE FINGER");
  if (!waitForFingerRemoval()) {
    showLCD("REGISTRATION", "TRY AGAIN");
    delay(2000);
    showReady();
    return;
  }

  delay(700);
  Serial.println("SECOND SCAN: Same finger");
  showLCD("SECOND SCAN", "SAME FINGER");
  if (!captureFinger(2)) {
    Serial.println("SECOND SCAN FAILED");
    showLCD("SCAN FAILED", "TRY AGAIN");
    delay(2000);
    showReady();
    return;
  }

  uint8_t p = finger.createModel();
  if (p != FINGERPRINT_OK) {
    Serial.print("MODEL ERROR: ");
    Serial.println(p);
    if (p == FINGERPRINT_ENROLLMISMATCH) {
      Serial.println("Fingerprints do not match");
      showLCD("FINGER MISMATCH", "TRY AGAIN");
    } else {
      showLCD("MODEL ERROR", "TRY AGAIN");
    }
    waitForFingerRemoval();
    delay(2000);
    showReady();
    return;
  }

  p = finger.storeModel(id);
  if (p == FINGERPRINT_OK) {
    Serial.println("FINGERPRINT REGISTERED");
    if (id == 1) {
      Serial.println("ID 1 - TEACHER - 1011");
      showLCD("TEACHER SAVED", "ID 1");
    } else if (id == 2) {
      Serial.println("ID 2 - STUDENT - 1101");
      showLCD("STUDENT SAVED", "ID 2");
    } else {
      Serial.println("ID 3 - UNAUTHORIZED - 1111");
      showLCD("ID 3 SAVED", "UNAUTHORIZED");
    }
  } else {
    Serial.print("Storage error: ");
    Serial.println(p);
    showLCD("SAVE FAILED", "TRY AGAIN");
  }

  waitForFingerRemoval();
  delay(2000);
  showReady();
}

// =======================================
// SCAN FINGERPRINT
// =======================================
void scanFinger() {
  if (!sensorConnected) return;

  uint8_t p = finger.getImage();
  if (p == FINGERPRINT_NOFINGER) return;
  if (p != FINGERPRINT_OK) return;
  p = finger.image2Tz(1);
  if (p != FINGERPRINT_OK) {
    Serial.print("Processing error: ");
    Serial.println(p);
    showLCD("SCAN FAILED", "REMOVE FINGER");
    waitForFingerRemoval();
    showLCD("PLACE FINGER", "TRY AGAIN");
    delay(1000);
    showReady();
    return;
  }

  p = finger.fingerFastSearch();
  if (p == FINGERPRINT_NOTFOUND) {
    resetBinary();
    Serial.println();
    Serial.println("FINGERPRINT NOT REGISTERED");
    Serial.println("ACCESS DENIED - UNREGISTERED");
    showLCD("ACCESS DENIED", "UNREGISTERED");
    delay(3000);
    waitForFingerRemoval();
    showReady();
    return;
  }
  if (p != FINGERPRINT_OK) {
    Serial.print("Search error: ");
    Serial.println(p);
    resetBinary();
    showLCD("SENSOR ERROR", "TRY AGAIN");
    waitForFingerRemoval();
    delay(1000);
    showReady();
    return;
  }

  int id = finger.fingerID;
  Serial.println();
  Serial.print("FINGERPRINT ID: ");
  Serial.println(id);
  if (id == 1) testBinary("1011");
  else if (id == 2) testBinary("1101");
  else if (id == 3) testBinary("1111");
  else {
    resetBinary();
    Serial.println("UNKNOWN REGISTERED ID");
    showLCD("ACCESS DENIED", "UNKNOWN ID");
    delay(3000);
    showReady();
  }
  waitForFingerRemoval();
}

// =======================================
// SERIAL COMMANDS
// =======================================
void processSerialCommand(String command) {
  command.trim();
  if (command.length() == 0) return;

  if (waitingForBinary) {
    if (command.length() != 4) {
      Serial.println("Enter exactly 4 bits!");
      showLCD("INVALID INPUT", "ENTER 4 BITS");
      return;
    }
    for (int i = 0; i < 4; i++) {
      if (command[i] != '0' && command[i] != '1') {
        Serial.println("Only 0 and 1 allowed!");
        showLCD("INVALID INPUT", "ONLY 0 AND 1");
        return;
      }
    }
    waitingForBinary = false;
    testBinary(command);
    return;
  }

  if (command == "1") enrollFinger(1);
  else if (command == "2") enrollFinger(2);
  else if (command == "3") enrollFinger(3);
  else if (command == "4") {
    waitingForBinary = true;
    resetBinary();
    Serial.println();
    Serial.println("MANUAL BINARY MODE");
    Serial.println("ENTER 4-BIT BINARY CODE:");
    showLCD("MANUAL MODE", "ENTER 4 BITS");
  } else if (command == "5") {
    connectSensor();
    showReady();
  } else {
    Serial.println("UNKNOWN COMMAND");
    Serial.println("Use 1, 2, 3, 4 or 5");
  }
}

// =======================================
// SETUP
// =======================================
void setup() {
  Serial.begin(115200);
  delay(1000);

  pinMode(A_PIN, OUTPUT);
  pinMode(B_PIN, OUTPUT);
  pinMode(C_PIN, OUTPUT);
  pinMode(D_PIN, OUTPUT);
  pinMode(PASS_PIN, INPUT);
  pinMode(STUDENT_PIN, INPUT);
  pinMode(TEACHER_PIN, INPUT);
  resetBinary();
  initDisplay();
  showLCD("SYSTEM STARTING", "PLEASE WAIT");
  connectSensor();
  showReady();
}

// =======================================
// MAIN LOOP
// =======================================
void loop() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\n' || ch == '\r') {
      if (serialBuffer.length() > 0) {
        String command = serialBuffer;
        serialBuffer = "";
        processSerialCommand(command);
      }
    } else if (serialBuffer.length() < 20) {
      serialBuffer += ch;
    }
  }
  if (!waitingForBinary && sensorConnected) scanFinger();
  delay(50);
}

# PulseMark: Fingerprint Attendance and Logic Design

PulseMark is a classroom project with two related but distinct parts:

1. **Logic Design demo** - an ESP32, fingerprint sensor, and physical combinational-logic circuit classify registered fingerprints as a teacher, student, or denied user.
2. **Software attendance app** - a local-first web application that manages people, links fingerprint-sensor slots to them, and records classroom entry and exit using the same ESP32 and sensor.

The combined ESP32 firmware switches between the two modes, so the projects use the same hardware without requiring a different wiring setup. The original Logic Design sketch is retained separately.

> This is a local classroom prototype, not a production access-control system. It does not operate a door lock and does not provide production-grade user authentication.

## Project layout

| Path | Purpose |
|---|---|
| `hardware/LogicDesign/LogicDesign.ino` | Preserved original Logic Design sketch |
| `hardware/PulseMarkAttendance/PulseMarkAttendance.ino` | Standalone attendance-only firmware |
| `hardware/PulseMarkCombined/PulseMarkCombined.ino` | Combined firmware; use this sketch for both modes |
| `src/app/` | Existing PulseMark pages and API route handlers |
| `src/app/api/` | People, attendance, enrollment, and device endpoints |
| `src/lib/attendance.ts` | Validates and records attendance transitions |
| `src/lib/device-bridge.ts` | Local USB serial bridge, outside React components |
| `src/lib/device-protocol.ts` | Serial message parsing and protocol helpers |
| `src/lib/device-service.ts` | Slot-to-person lookup and device access decisions |
| `prisma/schema.prisma` | SQLite data model |
| `tests/attendance-cycle.test.mjs` | Attendance-cycle and protocol tests |

## How the system works

### Logic Design mode

The fingerprint sensor returns a stored slot ID to the ESP32 over UART. In Logic Design mode the firmware maps fixed sensor IDs to four binary outputs, sends those signals to the physical logic circuit, reads the circuit's outputs, and shows the result on the OLED and in the serial console.

The ESP32 does not calculate the Boolean result in software: the physical gates determine `PASS`, `STUDENT`, and `TEACHER`.

### Attendance mode

In Attendance mode, the app manages people and their sensor-slot assignments. When the sensor recognizes a fingerprint, the ESP32 sends the slot ID and a unique scan-event ID over USB serial. The local Node.js bridge passes the event to the application, which looks up the person in SQLite and records attendance through the existing attendance service.

The app sends `GRANT` to the ESP32 only after the database operation succeeds. Unknown or unassigned slots, and failed database operations, are denied. A repeated delivery of the same event keeps the same idempotency key and does not create another attendance transition.

The ESP32 waits for a finger to be removed before it can emit another scan. This prevents holding a finger on the reader from generating repeated entries.

## Hardware

### Components

| Component | Purpose |
|---|---|
| ESP32 Dev Module | Runs the combined firmware and USB serial connection |
| ZA620_M5 fingerprint sensor | Captures fingerprints and stores biometric templates |
| CD4081BE | Four AND gates |
| SN74HC86N | XOR gate |
| SN74HC04N | NOT gate |
| 128 x 64 graphical OLED | Shows enrollment and access status |
| Breadboards and jumper wires | Circuit assembly |
| 100 nF capacitors | Supply decoupling for the logic ICs |
| Custom 3D-printed enclosure | Houses the prototype |

The logic ICs use the 3.3 V supply. All components share a common ground. The circuit documentation specifies a 100 nF decoupling capacitor between power and ground for each logic IC.

### ESP32 connections

| ESP32 pin | Signal | Direction / interface |
|---|---|---|
| GPIO 18 | A | Logic input |
| GPIO 19 | B | Logic input |
| GPIO 21 | C | Logic input |
| GPIO 22 | D | Logic input |
| GPIO 32 | PASS | Logic output to ESP32 |
| GPIO 33 | STUDENT | Logic output to ESP32 |
| GPIO 34 | TEACHER | Logic output to ESP32 |
| GPIO 23 | OLED SDA | I2C |
| GPIO 25 | OLED SCL | I2C |
| GPIO 26 | Sensor TXD | UART2 RX |
| GPIO 27 | Sensor RXD | UART2 TX |
| 3V3 | Sensor, OLED, and logic IC supply | Power |
| GND | Common ground | Power |

The sensor UART runs at **57600 baud**. USB serial, including the PulseMark bridge and Logic Design console, runs at **115200 baud**.

The OLED is 128 x 64 and uses U8g2. The combined sketch defaults to SSD1306; set its `USE_SH1106` configuration to `1` only if the installed display is SH1106. The display uses I2C address `0x3C` or `0x3D`, depending on the module.

> Follow the physical connector's markings and orientation when wiring the sensor. Do not infer sensor connector pin order from this table.

### Logic IC wiring

The following IC connections implement the documented circuit. IC pin numbers refer to the DIP package.

**CD4081BE (AND gates)**

| IC pin | Connection |
|---:|---|
| 1 | ESP32 GPIO 18 (A) |
| 2 | ESP32 GPIO 22 (D) |
| 3 | CD4081BE pin 5 |
| 4 | CD4081BE pin 8 and pin 12 (PASS) |
| 5 | CD4081BE pin 3 |
| 6 | SN74HC86N pin 3 |
| 7 | GND |
| 8 | CD4081BE pin 4 |
| 9 | SN74HC04N pin 2 |
| 10 | ESP32 GPIO 33 (STUDENT) |
| 11 | ESP32 GPIO 34 (TEACHER) |
| 12 | CD4081BE pin 4 |
| 13 | ESP32 GPIO 21 (C) |
| 14 | 3.3 V |

**SN74HC86N (XOR gate)**

| IC pin | Connection |
|---:|---|
| 1 | ESP32 GPIO 19 (B) |
| 2 | ESP32 GPIO 21 (C) |
| 3 | CD4081BE pin 6 |
| 4, 5, 7, 9, 10, 12, 13 | GND |
| 6, 8, 11 | Not connected |
| 14 | 3.3 V |

**SN74HC04N (NOT gate)**

| IC pin | Connection |
|---:|---|
| 1 | ESP32 GPIO 21 (C) |
| 2 | CD4081BE pin 9 |
| 3, 5, 7, 9, 11, 13 | GND |
| 4, 6, 8, 10, 12 | Not connected |
| 14 | 3.3 V |

Unused CMOS inputs are tied to GND to avoid floating inputs. Unused outputs are left unconnected.

## Logic Design

The four input bits are `A`, `B`, `C`, and `D`. Access is granted when `A = 1`, `D = 1`, and `B` differs from `C`. The `C` bit determines the role for an authorized result.

```text
PASS    = A AND D AND (B XOR C)
STUDENT = PASS AND NOT C
TEACHER = PASS AND C
```

### Truth table

Bits are listed in `A B C D` order.

| Input | PASS | STUDENT | TEACHER | Result |
|---|---:|---:|---:|---|
| 0000 | 0 | 0 | 0 | Denied |
| 0001 | 0 | 0 | 0 | Denied |
| 0010 | 0 | 0 | 0 | Denied |
| 0011 | 0 | 0 | 0 | Denied |
| 0100 | 0 | 0 | 0 | Denied |
| 0101 | 0 | 0 | 0 | Denied |
| 0110 | 0 | 0 | 0 | Denied |
| 0111 | 0 | 0 | 0 | Denied |
| 1000 | 0 | 0 | 0 | Denied |
| 1001 | 0 | 0 | 0 | Denied |
| 1010 | 0 | 0 | 0 | Denied |
| 1011 | 1 | 0 | 1 | Teacher |
| 1100 | 0 | 0 | 0 | Denied |
| 1101 | 1 | 1 | 0 | Student |
| 1110 | 0 | 0 | 0 | Denied |
| 1111 | 0 | 0 | 0 | Denied |

The fixed fingerprint-ID mapping in Logic Design mode is:

| Fingerprint slot | Binary code | Expected result |
|---:|---|---|
| 1 | 1011 | Teacher |
| 2 | 1101 | Student |
| 3 | 1111 | Denied |
| Other / unregistered | No code | Denied |

Slot 3 is the unauthorized demo slot. Logic Design command 3 can replace its template after two successful matching captures. Commands 1 and 2 do not overwrite occupied or unverifiable slots. The PulseMark attendance mode reserves slots 1-3 and allocates new enrollments from slot 4 onward.

## PulseMark attendance application

### Stack and architecture

- **Next.js App Router** and React provide the existing application screens and route handlers.
- **Prisma** accesses the existing **SQLite** database.
- **Zod** validates API inputs.
- **serialport** provides local USB serial communication from Node.js.
- The USB bridge and protocol logic live in `src/lib/`, not in React components.

The application reuses its existing people, enrollment, and attendance screens. It does not create a second database or store fingerprint images/templates.

### Data model

| Model | What it represents |
|---|---|
| `Person` | A classroom member, with an identifier, name, optional contact/department details, and active status |
| `FingerprintEnrollment` | A unique sensor slot linked to one person, with enrollment status and timestamps |
| `AttendanceRecord` | A timestamped attendance transition, its source, local-day key, optional duration, and unique idempotency key |

Prisma enforces one fingerprint enrollment per person and one owner per device slot. Removing a person cascades to their enrollment and attendance rows. Fingerprint imagery and biometric templates remain in the sensor; SQLite stores only the slot ID and related metadata.

### Attendance behavior

For each person and local calendar day:

1. The first recognized scan records `PRESENT` (entered).
2. The next distinct scan records `LEFT` (left) and stores the elapsed whole minutes since entry.
3. Later scans alternate between entering and leaving, allowing multiple visits in one day.

The existing attendance service validates and persists each transition. `POST /api/attendance` accepts an `idempotencyKey`; retries of one device event use the same key and do not toggle the person's state twice. A new physical scan receives a new event ID. The attendance history can show both the event time and completed visit duration.

### API routes

| Route | Methods | Purpose |
|---|---|---|
| `/api/people` | `GET`, `POST` | List and create people |
| `/api/people/[id]` | `PATCH` | Update a person |
| `/api/enrollment` | `POST`, `DELETE` | Manage a person's fingerprint enrollment link |
| `/api/attendance` | `GET`, `POST` | Read activity and record attendance through the attendance service |
| `/api/device/connect` | `POST` | Connect the local serial bridge or development simulator |
| `/api/device/disconnect` | `POST` | Disconnect the bridge |
| `/api/device/events` | `GET` | Read device/bridge events for the UI |
| `/api/device/enroll` | `POST` | Start fingerprint enrollment from the UI |
| `/api/device/mode` | `POST` | Switch between Attendance and Logic Design modes |
| `/api/device/logic-command` | `POST` | Send a Logic Design console command |
| `/api/device/test-message` | `POST` | Feed a simulated firmware message during development |

The simulator endpoints are disabled when `NODE_ENV` is `production`.

### Enrollment and access decisions

Create or select a person in the existing UI and start fingerprint enrollment. The app sends the enrollment command through the serial bridge. The physical screen and UI guide the user to place, lift, and place the finger again.

- A new template is linked to the selected person only after the firmware reports a successfully stored sensor slot.
- If the scanned finger already has a sensor template, an unassigned slot can be linked to the selected person without copying the template.
- If the slot already belongs to someone else, the operation reports an error instead of reassigning it.
- Failed or timed-out enrollment is not reported as successful.
- New app enrollments avoid the three fixed Logic Design slots.

In everyday Attendance mode, no UI scan button is required. A known slot is looked up in SQLite and recorded through the attendance service. The UI activity list refreshes from device events; the firmware displays `Access granted` only after successful attendance persistence. Unknown/unassigned fingerprints and database failures are denied.

## ESP32 firmware and operating modes

Use **`hardware/PulseMarkCombined/PulseMarkCombined.ino`** for normal use of both projects. Upload it once; it starts in Attendance mode. Switch modes from the existing PulseMark device panel rather than uploading a different sketch each time. The original Logic Design sketch remains at `hardware/LogicDesign/LogicDesign.ino`; use it only when you specifically want to run the original standalone demo.

The combined sketch uses the shared pins documented above. In Attendance mode, the physical logic outputs are not used for access decisions. In Logic Design mode, the firmware drives the four logic inputs and reads the physical gate outputs.

### Logic Design console commands

The PulseMark Logic Design panel provides a live serial-style console for command input and output; a separate Arduino Serial Monitor is not required while using the app.

| Command | Function |
|---:|---|
| 1 | Register the teacher fingerprint in slot 1; refuses unsafe overwrite |
| 2 | Register the student fingerprint in slot 2; refuses unsafe overwrite |
| 3 | Register or replace the unauthorized demo fingerprint in slot 3 |
| 4 | Enter manual four-bit testing mode |
| 5 | Reconnect to the fingerprint sensor |

Manual testing allows all 16 binary combinations to be applied to the physical gates. Command 3 only replaces slot 3 after both capture scans succeed; other fixed slots are protected.

### USB serial protocol

The combined firmware announces `READY PM3` when it is ready. It exchanges newline-delimited UTF-8 messages over USB serial at 115200 baud. The sensor itself remains on UART2 at 57600 baud.

| Message | Direction | Meaning |
|---|---|---|
| `MODE ATTENDANCE` / `MODE LOGIC` | App to ESP32 | Select operating mode |
| `ENROLL` | App to ESP32 | Begin app-managed enrollment in Attendance mode |
| `STEP ...` | ESP32 to app | Update enrollment instructions/status |
| `SAVED <slot>` | ESP32 to app | A new sensor template was stored in this slot |
| `EXISTS <slot>` | ESP32 to app | A template already exists in this slot |
| `ERROR ...` | ESP32 to app | Report a device or sensor error |
| `SCAN <slot\|-1> <eventId>` | ESP32 to app | Report a recognized or unknown fingerprint scan |
| `GRANT <eventId>` / `DENY <eventId>` | App to ESP32 | Respond to the matching pending scan |

Each scan event ID combines an ESP32 boot nonce and a per-boot counter. The firmware accepts a decision only for its currently pending scan, preventing a delayed response to an earlier database operation from granting a later scan.

## Run locally on Windows

### Requirements

- Node.js and npm
- Arduino IDE with Espressif ESP32 board support
- The Arduino libraries used by the firmware: **Adafruit_Fingerprint**, **U8g2**, and **Wire**
- The project hardware connected to the ESP32

### Start PulseMark

Open PowerShell in the repository directory:

```powershell
npm install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run db:generate
npm run db:push
npm run dev
```

Open `http://localhost:3000`. If you already have a local database, keep its existing configuration and make a backup before applying schema changes. Do not reset the database to set up the app.

For Prisma Studio, open a second PowerShell terminal in the project directory and run:

```powershell
npm run db:studio
```

Open the URL printed in that terminal (normally `http://localhost:5555`). Keep the app and Prisma Studio pointed at the same local database.

### Upload and connect the ESP32

1. Open `hardware/PulseMarkCombined/PulseMarkCombined.ino` in Arduino IDE.
2. Select the connected ESP32 board and its current COM port in Arduino IDE, then upload the sketch.
3. Keep the ESP32 connected to the computer by USB. Close Arduino Serial Monitor before PulseMark connects, since a COM port can normally be opened by only one application at a time.
4. In PulseMark's existing device panel, choose the ESP32 COM port and connect at **115200 baud**.
5. Confirm the UI reports the device ready and the firmware's `READY PM3` handshake has completed.
6. Use the existing UI to add/select a person and start fingerprint enrollment. Follow the on-screen and OLED place/lift/place prompts.
7. For daily attendance, leave the firmware in Attendance mode and scan a linked fingerprint. Scan again to record leaving.
8. To demonstrate gates, switch the UI to Logic Design mode and use its serial console commands.

The PC-to-ESP32 USB cable carries the app protocol; the fingerprint sensor's separate UART uses GPIO 26/27.

## Development simulator

The simulator uses the same serial protocol parser and device handling without a COM port. It is available only outside production.

1. Connect the simulator:

   ```powershell
   Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/device/connect -ContentType 'application/json' -Body '{"mode":"simulator"}'
   ```

2. Send a simulated firmware line:

   ```powershell
   Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/device/test-message -ContentType 'application/json' -Body '"SCAN 12 test-scan-001"'
   ```

3. Use a slot already linked to a person to exercise attendance; resend the same event ID to test idempotency.
4. Send an unknown or unassigned slot to exercise denial. Send `{"type":"finger_removed"}` between separate simulated physical scans.

The simulator does not prove that the real sensor, ESP32, display, wiring, or gate circuit works; verify those with the physical hardware.

## Verification

Run the project checks from PowerShell:

```powershell
npm test
npm run lint
npm run build
```

`npm test` covers attendance enter/leave cycles and device protocol behavior. Hardware-dependent enrollment, real sensor recognition, OLED behavior, and physical gate outputs require testing on the connected components.

For a complete logic verification, exercise all 16 combinations in manual mode and compare the physical outputs with the truth table above. Fingerprint testing should include a linked person, an unknown fingerprint, an unassigned stored slot, repeated delivery of the same event ID, and holding a finger on the reader.

## Privacy and repository hygiene

- Fingerprint images and biometric templates remain on the sensor; the database stores a slot ID and enrollment metadata.
- `.env*`, SQLite database files, build output, and dependencies are ignored by `.gitignore`; `.env.example` is the configuration template.
- Ignore rules only apply to files in the current working tree. Before publishing a repository, inspect its complete Git history as well as the current files for database snapshots, personal data, credentials, and generated artifacts.
- Do not commit `.env`, live SQLite databases, real attendance exports, or personal contact information.
- This project is intended for local classroom demonstration. Do not expose the development server or serial device endpoints to an untrusted network.

## Simulation and design work

The combinational logic was developed and simulated in **SimulIDE**. **EasyEDA** was used for the schematic documenting the ESP32, logic ICs, fingerprint sensor, OLED, power distribution, and decoupling capacitors. A custom enclosure was designed for the breadboard assembly.

The AND-gate section was revised from 74LS08 TTL parts to a CD4081BE CMOS IC to operate at the selected 3.3 V supply. The project uses one CD4081BE, one SN74HC86N, and one SN74HC04N.

## Known limitations

- Only two of the sixteen four-bit combinations grant access in the documented logic design.
- Logic Design provides one fixed teacher code and one fixed student code; slot 3 is reserved for an unauthorized demo fingerprint.
- The circuit is breadboard-based rather than a manufactured PCB.
- Recognition quality depends on fingerprint capture quality and sensor condition.
- There is no physical door-lock actuator.
- The planned expansion to twelve authorized binary combinations has not been implemented.
- This is a classroom prototype, not a hardened, internet-facing attendance or access-control service.

## Technologies

**Hardware:** ESP32, ZA620_M5 fingerprint sensor, CD4081BE, SN74HC86N, SN74HC04N, 128 x 64 OLED

**Firmware:** Arduino C++, Adafruit_Fingerprint, U8g2, Wire

**Application:** Next.js, React, TypeScript, Prisma, SQLite, Zod, Node.js serialport

**Communication:** USB serial, UART, I2C, digital GPIO

**Engineering:** Boolean algebra, combinational logic, SimulIDE, EasyEDA, 3D modelling and printing

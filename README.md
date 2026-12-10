# PulseMark

PulseMark is a local-first fingerprint attendance app. It manages people, links sensor slot IDs to people, and records fingerprint attendance through the existing Prisma/SQLite database and attendance service.

## Run locally

```powershell
npm install
Copy-Item .env.example .env
npm run db:push
npm run dev
```

Open http://localhost:3000. `npm run db:studio` opens the local SQLite database in Prisma Studio.
The default database is `prisma/pulsemark.db`; `.env` is local-only and is not committed.

To inspect or edit the same people, fingerprint links, and attendance records in a browser, open a second terminal in the project directory and run:

```powershell
npm run db:studio
```

Then open the Prisma Studio URL printed in that terminal (normally http://localhost:5555). Keep the app and Prisma Studio using the same `.env` so they show the same database.

## Architecture

- **Next.js App Router** provides pages and route handlers.
- **Prisma + SQLite** provide a zero-service local database.
- `src/lib/attendance.ts` is the service boundary for validated attendance operations.
- `POST /api/attendance` accepts attendance events using a stable `idempotencyKey`; repeated deliveries safely upsert the same record.
- Fingerprint enrollment stores only `deviceFingerprintId`, status, and timestamps. Raw fingerprint images and biometric templates are never persisted.
- The Node.js serial bridge lives in `src/lib/device-bridge.ts`; serial access is kept out of React components. Windows COM port and baud rate are entered in the existing person and attendance screens.

## ESP32 serial protocol

`hardware/PulseMarkAttendance/PulseMarkAttendance.ino` is the separate attendance sketch. It uses the hardware settings from the user's working sketch (UART2 RX 26/TX 27 at 57600 baud, I2C SDA 23/SCL 25, SSD1306 OLED, USB serial at 115200). It does not write binary gate values or read logic-gate outputs. Keep the Logic Design demo sketch unchanged.

On connection the app sends `HELLO`; the PulseMark sketch answers `READY PM2`. A compatible older sketch answers `READY` and receives plain `GRANT`/`DENY` responses. The bridge exchanges one UTF-8 text line at a time: `ENROLL` starts enrollment; `STEP ...` updates the UI; `SAVED <slot>` reports a new template; `EXISTS <slot>` reports a template already in the sensor; `ERROR ...` reports a sensor failure; `SCAN <slot|-1> <eventId>` reports an attendance scan; and the PulseMark sketch accepts `GRANT <eventId>` or `DENY <eventId>`. It generates each scan's event ID from an ESP32 boot nonce and a per-boot counter, and only accepts a response matching its current scan (so a slow previous database response cannot grant a later scan). The app binds sensor slots only after checking Prisma ownership. Fingerprint attendance uses the existing unique `idempotencyKey` to allow at most one `PRESENT` record per person per local calendar day; later same-day scans do not create duplicate attendance rows.

For attendance, the app resolves the slot through Prisma and the existing `recordAttendance` service, using `esp32:<personId>:<YYYY-MM-DD>` (the server's local calendar date) as the persisted idempotency key. Repeated scans by the same person on that day reuse one `PRESENT` record. It sends `GRANT` only after the attendance operation succeeds. Unknown and unassigned slots receive `DENY`.

## Development simulator

The simulator exercises the same serial protocol parser and message handling without a COM port. It is available only when `NODE_ENV` is not `production`:

1. Connect the simulator with `Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/device/connect -ContentType 'application/json' -Body '{"mode":"simulator"}'`.
2. Send device messages to `POST /api/device/test-message`, for example the firmware line as a JSON string: `Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/device/test-message -ContentType 'application/json' -Body '"SCAN 12 test-scan-001"'`.
3. Use a slot already linked to a person to test attendance, repeat the same `eventId` to test idempotency, and use `slotId:null` or an unassigned ID to test access denial. Send `{"type":"finger_removed"}` between distinct physical-scan simulations.

The simulator connect endpoint and test-message endpoint are disabled in production.

## Checks

```powershell
npm run lint
npm run build
```

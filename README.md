# PulseMark

PulseMark is a local-first fingerprint attendance foundation. It manages people, device-independent fingerprint enrollment metadata, and attendance records today; Arduino and reader communication can be added later without coupling hardware code to the UI.

## Run locally

```powershell
npm install
Copy-Item .env.example .env
npm run db:push
npm run dev
```

Open http://localhost:3000. `npm run db:studio` opens the local SQLite database in Prisma Studio.

## Architecture

- **Next.js App Router** provides pages and route handlers.
- **Prisma + SQLite** provide a zero-service local database.
- `src/lib/attendance.ts` is the service boundary for validated attendance operations.
- `POST /api/attendance` accepts future reader events using a stable `idempotencyKey`; repeated deliveries safely upsert the same record.
- Fingerprint enrollment stores only `deviceFingerprintId`, status, and timestamps. Raw fingerprint images and biometric templates are never persisted.

## Future Arduino integration

Add an adapter process or authenticated device endpoint that translates reader events into the existing `POST /api/attendance` contract:

```json
{
  "personId": "person-id",
  "occurredAt": "2026-10-25T08:45:00.000Z",
  "source": "FINGERPRINT_READER",
  "status": "PRESENT",
  "idempotencyKey": "reader-01:event-00042"
}
```

The adapter should resolve a reader slot/device fingerprint identifier to a person, authenticate requests, and retry safely with the same idempotency key. Keep serial-port and Arduino code outside the Next.js UI layer.

## Checks

```powershell
npm run lint
npm run build
```

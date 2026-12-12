import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateDurationMinutes,
  fingerprintEventIdempotencyKey,
  formatDurationMinutes,
  nextFingerprintAttendanceStatus,
} from "../src/lib/attendance-cycle.ts";
import { encodeDeviceCommand, parseDeviceMessage } from "../src/lib/device-protocol.ts";

test("fingerprint check-ins alternate between entry and exit", () => {
  assert.equal(nextFingerprintAttendanceStatus(null), "PRESENT");
  assert.equal(nextFingerprintAttendanceStatus("PRESENT"), "LEFT");
  assert.equal(nextFingerprintAttendanceStatus("LEFT"), "PRESENT");
});

test("elapsed on-site time is stored as whole, non-negative minutes", () => {
  const start = new Date("2026-12-12T08:00:00");
  assert.equal(calculateDurationMinutes(start, new Date("2026-12-12T10:42:59")), 162);
  assert.equal(calculateDurationMinutes(start, new Date("2026-12-12T07:59:00")), 0);
  assert.equal(formatDurationMinutes(162), "2 hr 42 min");
  assert.equal(formatDurationMinutes(60), "1 hr");
  assert.equal(formatDurationMinutes(42), "42 min");
});

test("re-delivery of one physical scan keeps the same idempotency key", () => {
  assert.equal(fingerprintEventIdempotencyKey("boot-1"), fingerprintEventIdempotencyKey("boot-1"));
  assert.notEqual(fingerprintEventIdempotencyKey("boot-1"), fingerprintEventIdempotencyKey("boot-2"));
});

test("combined firmware handshake and mode commands use the PM3 protocol", () => {
  assert.equal(parseDeviceMessage("READY PM3").firmware, "pulsemark-v3");
  assert.deepEqual(parseDeviceMessage('{"type":"device_status","message":"Logic Design mode active.","firmware":"pulsemark-v3","operatingMode":"logic"}'), {
    type: "device_status",
    message: "Logic Design mode active.",
    firmware: "pulsemark-v3",
    operatingMode: "logic",
  });
  assert.equal(encodeDeviceCommand({ type: "set_mode", mode: "logic" }, "pulsemark-v3"), "MODE LOGIC\n");
  assert.throws(() => encodeDeviceCommand({ type: "set_mode", mode: "logic" }, "pulsemark-v2"));
  assert.equal(encodeDeviceCommand({ type: "logic_command", command: "1011" }, "pulsemark-v3"), "1011\n");
  assert.throws(() => encodeDeviceCommand({ type: "logic_command", command: "invalid" }, "pulsemark-v3"));
});

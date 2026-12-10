import { AttendanceSource, AttendanceStatus, EnrollmentStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { attendanceEventSchema, recordAttendance } from "@/lib/attendance";
import { deviceBridge, type DeviceUpdate } from "@/lib/device-bridge";
import { parseDeviceMessage, type InboundDeviceMessage } from "@/lib/device-protocol";

type FingerLatch = { identity: string; promise: Promise<boolean>; granted?: boolean };
type ServiceState = {
  started: boolean;
  fingerLatch: FingerLatch | null;
  handleMessage?: (message: InboundDeviceMessage) => Promise<void>;
  handleUpdate?: (update: DeviceUpdate) => void;
};
const globalForService = globalThis as typeof globalThis & { pulseMarkDeviceService?: ServiceState };
const state = globalForService.pulseMarkDeviceService ??= { started: false, fingerLatch: null };

function emit(update: DeviceUpdate) {
  deviceBridge.publish(update);
}

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function bindFingerprintSlot(personId: string, slotId: number) {
  const deviceFingerprintId = String(slotId);
  return db.$transaction(async (transaction) => {
    const person = await transaction.person.findUnique({ where: { id: personId }, include: { fingerprint: true } });
    if (!person) throw new Error("The selected person no longer exists.");
    if (!person.active) throw new Error("Activate this person before enrolling a fingerprint.");

    const slotOwner = await transaction.fingerprintEnrollment.findUnique({ where: { deviceFingerprintId } });
    if (slotOwner && slotOwner.personId !== personId) throw new Error(`Fingerprint slot ${deviceFingerprintId} is already assigned to another person.`);
    if (person.fingerprint) {
      if (person.fingerprint.deviceFingerprintId === deviceFingerprintId) return person.fingerprint;
      throw new Error(`This person already has fingerprint slot ${person.fingerprint.deviceFingerprintId}. Remove that enrollment before assigning another slot.`);
    }
    return transaction.fingerprintEnrollment.create({
      data: { personId, deviceFingerprintId, status: EnrollmentStatus.ENROLLED },
    });
  });
}

async function processScan(eventId: string, slotId: number | null) {
  const identity = slotId === null ? "unknown" : String(slotId);
  const active = state.fingerLatch;
  if (active) {
    if (active.identity === identity) {
      const granted = await active.promise;
      await deviceBridge.send({
        type: "access",
        eventId,
        granted,
        message: granted ? "Access granted" : "Access denied",
      }).catch(() => undefined);
      return granted;
    }
    await deviceBridge.send({ type: "access", eventId, granted: false, message: "Access denied" }).catch(() => undefined);
    emit({ type: "scan", message: "Lift the current finger before scanning another one." });
    return false;
  }

  const promise = (async () => {
    if (slotId === null) {
      await deviceBridge.send({ type: "access", eventId, granted: false, message: "Access denied" });
      emit({ type: "scan", message: "Access denied. This fingerprint is not enrolled." });
      return false;
    }

    const enrollment = await db.fingerprintEnrollment.findUnique({
      where: { deviceFingerprintId: String(slotId) },
      include: { person: true },
    });
    if (!enrollment || enrollment.status !== EnrollmentStatus.ENROLLED || !enrollment.person.active) {
      await deviceBridge.send({ type: "access", eventId, granted: false, message: "Access denied" });
      emit({ type: "scan", message: `Access denied. Fingerprint slot ${slotId} is not assigned to an active person.` });
      return false;
    }

    const occurredAt = new Date();
    const idempotencyKey = `esp32:${enrollment.personId}:${localDateKey(occurredAt)}`;
    const priorAttendance = await db.attendanceRecord.findUnique({ where: { idempotencyKey } });
    const record = await recordAttendance(attendanceEventSchema.parse({
      personId: enrollment.personId,
      occurredAt,
      source: AttendanceSource.FINGERPRINT_READER,
      status: AttendanceStatus.PRESENT,
      idempotencyKey,
    }));
    if (!priorAttendance) {
      emit({ type: "attendance", personName: record.person.name, occurredAt: record.occurredAt.toISOString() });
    }
    await deviceBridge.send({ type: "access", eventId, granted: true, message: "Access granted" });
    const time = new Intl.DateTimeFormat("en", { timeStyle: "short" }).format(record.occurredAt);
    emit({
      type: "scan",
      message: priorAttendance
        ? `${record.person.name} is already checked in today at ${time}. No duplicate attendance was created.`
        : `${record.person.name} entered at ${time}.`,
    });
    return true;
  })();
  state.fingerLatch = { identity, promise };
  try {
    const granted = await promise;
    if (state.fingerLatch?.promise === promise) state.fingerLatch.granted = granted;
    return granted;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Attendance could not be recorded.";
    emit({ type: "error", message: `Attendance was not confirmed: ${message}` });
    try {
      await deviceBridge.send({ type: "access", eventId, granted: false, message: "Access denied" });
    } catch {
      emit({ type: "error", message: "Could not send the access result to the device." });
    }
    return false;
  }
}

async function handleMessage(message: InboundDeviceMessage) {
  if (message.type === "finger_removed") {
    state.fingerLatch = null;
    return;
  }
  if (message.type !== "scan") return;
  await processScan(message.eventId, message.slotId);
}

export function ensureDeviceService() {
  state.handleMessage = handleMessage;
  state.handleUpdate = (update) => {
    if (update.type === "status" && !update.status.connected) state.fingerLatch = null;
  };
  if (state.started) return;
  state.started = true;
  deviceBridge.on("message", (message: InboundDeviceMessage) => {
    void state.handleMessage?.(message).catch((error: unknown) => {
      emit({ type: "error", message: error instanceof Error ? error.message : "Unable to process a device message." });
    });
  });
  deviceBridge.on("update", (update: DeviceUpdate) => state.handleUpdate?.(update));
}

export async function enrollPerson(personId: string) {
  ensureDeviceService();
  const person = await db.person.findUnique({ where: { id: personId }, include: { fingerprint: true } });
  if (!person) throw new Error("The selected person does not exist.");
  if (!person.active) throw new Error("Activate this person before enrolling a fingerprint.");

  const { result } = await deviceBridge.requestEnrollment();
  try {
    const deviceResult = await result;
    if (deviceResult.result === "error") throw new Error(deviceResult.error || "The fingerprint sensor could not complete enrollment.");
    if (deviceResult.slotId === undefined) throw new Error("The fingerprint sensor did not return a slot ID.");
    const enrollment = await bindFingerprintSlot(personId, deviceResult.slotId);
    emit({
      type: "enrollment",
      state: "saved",
      slotId: Number(enrollment.deviceFingerprintId),
      message: deviceResult.result === "matched" ? "Existing sensor fingerprint linked to this person." : "Fingerprint saved and linked to this person.",
    });
    return enrollment;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to save fingerprint enrollment.";
    emit({ type: "enrollment", state: "error", message });
    throw error;
  }
}

export async function saveEnrollment(personId: string, deviceFingerprintId: string) {
  const slotId = Number(deviceFingerprintId);
  if (!Number.isSafeInteger(slotId) || slotId < 0) throw new Error("Fingerprint ID must be a non-negative sensor slot number.");
  return bindFingerprintSlot(personId, slotId);
}

export async function injectTestMessage(message: unknown) {
  ensureDeviceService();
  const line = typeof message === "string" ? message : JSON.stringify(message);
  const parsed = parseDeviceMessage(line);
  if (parsed.type === "scan" || parsed.type === "finger_removed") {
    await handleMessage(parsed);
    return;
  }
  await deviceBridge.receiveTestMessage(parsed);
}

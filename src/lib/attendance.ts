import { AttendanceSource, AttendanceStatus, EnrollmentStatus } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { calculateDurationMinutes, fingerprintEventIdempotencyKey, nextFingerprintAttendanceStatus } from "@/lib/attendance-cycle";

export const personSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters"),
  identifier: z.string().trim().min(2, "Identifier is required").max(40),
  email: z.string().trim().email("Enter a valid email").optional().or(z.literal("")),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
  department: z.string().trim().max(80).optional().or(z.literal("")),
  active: z.coerce.boolean().default(true),
});

export const enrollmentSchema = z.object({
  personId: z.string().min(1),
  deviceFingerprintId: z.string().trim().min(1, "Device fingerprint ID is required").max(120),
});

export const attendanceEventSchema = z.object({
  personId: z.string().min(1),
  occurredAt: z.coerce.date().default(() => new Date()),
  status: z.nativeEnum(AttendanceStatus).default(AttendanceStatus.PRESENT),
  source: z.nativeEnum(AttendanceSource).default(AttendanceSource.MANUAL),
  notes: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().trim().min(2).max(160),
});

export function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export async function recordAttendance(input: unknown) {
  const event = attendanceEventSchema.parse(input);
  const person = await db.person.findUnique({ where: { id: event.personId } });
  if (!person || !person.active) throw new Error("Person is not active or does not exist");

  return db.attendanceRecord.upsert({
    where: { idempotencyKey: event.idempotencyKey },
    update: {},
    create: {
      ...event,
      dateKey: localDateKey(event.occurredAt),
    },
    include: { person: true },
  });
}

export async function recordFingerprintAttendance(personId: string, eventId: string, occurredAt = new Date()) {
  const idempotencyKey = fingerprintEventIdempotencyKey(eventId);
  const dateKey = localDateKey(occurredAt);

  return db.$transaction(async (transaction) => {
    const existing = await transaction.attendanceRecord.findUnique({
      where: { idempotencyKey },
      include: { person: true },
    });
    if (existing) {
      return {
        record: existing,
        action: existing.status === AttendanceStatus.LEFT ? "left" as const : "entered" as const,
        durationMinutes: existing.durationMinutes,
        duplicate: true,
      };
    }

    const person = await transaction.person.findUnique({ where: { id: personId } });
    if (!person || !person.active) throw new Error("Person is not active or does not exist");

    const previous = await transaction.attendanceRecord.findFirst({
      where: {
        personId,
        dateKey,
        source: AttendanceSource.FINGERPRINT_READER,
        status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.LEFT] },
      },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
    });
    const nextStatus = nextFingerprintAttendanceStatus(
      previous?.status === AttendanceStatus.PRESENT ? "PRESENT" : previous?.status === AttendanceStatus.LEFT ? "LEFT" : null,
    );
    const status = nextStatus === "LEFT" ? AttendanceStatus.LEFT : AttendanceStatus.PRESENT;
    const durationMinutes = status === AttendanceStatus.LEFT && previous
      ? calculateDurationMinutes(previous.occurredAt, occurredAt)
      : null;
    const record = await transaction.attendanceRecord.create({
      data: {
        personId,
        occurredAt,
        dateKey,
        status,
        source: AttendanceSource.FINGERPRINT_READER,
        durationMinutes,
        idempotencyKey,
      },
      include: { person: true },
    });

    return {
      record,
      action: status === AttendanceStatus.LEFT ? "left" as const : "entered" as const,
      durationMinutes,
      duplicate: false,
    };
  });
}

export async function getDashboardData() {
  const today = localDateKey(new Date());
  const [people, enrolled, todayRecords, recent] = await Promise.all([
    db.person.count({ where: { active: true } }),
    db.fingerprintEnrollment.count({ where: { status: EnrollmentStatus.ENROLLED, person: { active: true } } }),
    db.attendanceRecord.findMany({ where: { dateKey: today }, include: { person: true }, orderBy: { occurredAt: "desc" } }),
    db.attendanceRecord.findMany({ include: { person: true }, orderBy: { occurredAt: "desc" }, take: 8 }),
  ]);
  return { people, enrolled, todayRecords, recent };
}

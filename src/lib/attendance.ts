import { AttendanceSource, AttendanceStatus, EnrollmentStatus } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";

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
  deviceFingerprintId: z.string().trim().min(2, "Device fingerprint ID is required").max(120),
});

export const attendanceEventSchema = z.object({
  personId: z.string().min(1),
  occurredAt: z.coerce.date().default(() => new Date()),
  status: z.nativeEnum(AttendanceStatus).default(AttendanceStatus.PRESENT),
  source: z.nativeEnum(AttendanceSource).default(AttendanceSource.MANUAL),
  notes: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().trim().min(2).max(160),
});

export async function recordAttendance(input: unknown) {
  const event = attendanceEventSchema.parse(input);
  const person = await db.person.findUnique({ where: { id: event.personId } });
  if (!person || !person.active) throw new Error("Person is not active or does not exist");

  return db.attendanceRecord.upsert({
    where: { idempotencyKey: event.idempotencyKey },
    update: {},
    create: {
      ...event,
      dateKey: event.occurredAt.toISOString().slice(0, 10),
    },
    include: { person: true },
  });
}

export async function getDashboardData() {
  const today = new Date().toISOString().slice(0, 10);
  const [people, enrolled, todayRecords, recent] = await Promise.all([
    db.person.count({ where: { active: true } }),
    db.fingerprintEnrollment.count({ where: { status: EnrollmentStatus.ENROLLED, person: { active: true } } }),
    db.attendanceRecord.findMany({ where: { dateKey: today }, include: { person: true }, orderBy: { occurredAt: "desc" } }),
    db.attendanceRecord.findMany({ include: { person: true }, orderBy: { occurredAt: "desc" }, take: 8 }),
  ]);
  return { people, enrolled, todayRecords, recent };
}

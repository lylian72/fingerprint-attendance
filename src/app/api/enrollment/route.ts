import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { enrollmentSchema } from "@/lib/attendance";

export async function POST(request: Request) {
  try {
    const body = enrollmentSchema.parse(await request.json());
    const enrollment = await db.fingerprintEnrollment.upsert({
      where: { personId: body.personId },
      update: { deviceFingerprintId: body.deviceFingerprintId, status: "ENROLLED" },
      create: body,
    });
    return NextResponse.json(enrollment);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to save enrollment" }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const personId = new URL(request.url).searchParams.get("personId");
  if (!personId) return NextResponse.json({ error: "personId is required" }, { status: 400 });
  await db.fingerprintEnrollment.deleteMany({ where: { personId } });
  return NextResponse.json({ ok: true });
}

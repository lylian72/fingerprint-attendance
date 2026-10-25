import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { attendanceEventSchema, recordAttendance } from "@/lib/attendance";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const date = url.searchParams.get("date");
  const personId = url.searchParams.get("personId");
  const records = await db.attendanceRecord.findMany({
    where: { ...(date ? { dateKey: date } : {}), ...(personId ? { personId } : {}) },
    include: { person: true },
    orderBy: { occurredAt: "desc" },
  });
  return NextResponse.json(records);
}

export async function POST(request: Request) {
  try {
    const body = attendanceEventSchema.parse(await request.json());
    const record = await recordAttendance(body);
    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to record attendance" }, { status: 400 });
  }
}

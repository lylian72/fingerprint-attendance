import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { personSchema } from "@/lib/attendance";

export async function GET() {
  const people = await db.person.findMany({ include: { fingerprint: true }, orderBy: { name: "asc" } });
  return NextResponse.json(people);
}

export async function POST(request: Request) {
  try {
    const body = personSchema.parse(await request.json());
    const person = await db.person.create({ data: body });
    return NextResponse.json(person, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to create person" }, { status: 400 });
  }
}

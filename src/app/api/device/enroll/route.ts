import { NextResponse } from "next/server";
import { z } from "zod";
import { enrollPerson } from "@/lib/device-service";

export const runtime = "nodejs";

const enrollmentRequestSchema = z.object({ personId: z.string().min(1) });

export async function POST(request: Request) {
  try {
    const { personId } = enrollmentRequestSchema.parse(await request.json());
    const enrollment = await enrollPerson(personId);
    return NextResponse.json(enrollment);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to enroll this fingerprint.";
    const status = /connect|serial|timed out|already in progress|disconnected|not open/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

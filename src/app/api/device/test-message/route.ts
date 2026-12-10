import { NextResponse } from "next/server";
import { deviceBridge } from "@/lib/device-bridge";
import { injectTestMessage } from "@/lib/device-service";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") return NextResponse.json({ error: "Test messages are disabled in production." }, { status: 404 });
  if (deviceBridge.status.mode !== "simulator") return NextResponse.json({ error: "Connect the development simulator first." }, { status: 409 });
  try {
    await injectTestMessage(await request.json());
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid simulated device message." }, { status: 400 });
  }
}

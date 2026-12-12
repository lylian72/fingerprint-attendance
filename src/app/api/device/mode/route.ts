import { NextResponse } from "next/server";
import { z } from "zod";
import { deviceBridge } from "@/lib/device-bridge";
import { ensureDeviceService } from "@/lib/device-service";

export const runtime = "nodejs";

const modeSchema = z.object({ mode: z.enum(["attendance", "logic"]) });

export async function POST(request: Request) {
  try {
    const { mode } = modeSchema.parse(await request.json());
    ensureDeviceService();
    return NextResponse.json(await deviceBridge.setOperatingMode(mode));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to change the device mode.";
    const status = /connect|serial|firmware|already in progress|disconnected|not open|did not confirm|finish fingerprint enrollment/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

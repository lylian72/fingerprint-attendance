import { NextResponse } from "next/server";
import { deviceBridge } from "@/lib/device-bridge";
import { ensureDeviceService } from "@/lib/device-service";

export const runtime = "nodejs";

export async function POST() {
  ensureDeviceService();
  try {
    await deviceBridge.disconnect();
    return NextResponse.json(deviceBridge.status);
  } catch {
    return NextResponse.json({ error: "Unable to close the USB serial connection." }, { status: 500 });
  }
}

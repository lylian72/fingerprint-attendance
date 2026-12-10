import { NextResponse } from "next/server";
import { z } from "zod";
import { deviceBridge } from "@/lib/device-bridge";
import { ensureDeviceService } from "@/lib/device-service";

export const runtime = "nodejs";

const connectionSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("serial"), port: z.string().trim().min(1), baudRate: z.coerce.number().int().positive() }),
  z.object({ mode: z.literal("simulator") }),
]);

export async function POST(request: Request) {
  try {
    const input = connectionSchema.parse(await request.json());
    ensureDeviceService();
    if (input.mode === "simulator" && process.env.NODE_ENV === "production") {
      return NextResponse.json({ error: "The simulator is available only in development." }, { status: 404 });
    }
    const status = input.mode === "simulator"
      ? deviceBridge.connectSimulator()
      : await deviceBridge.connect(input.port, input.baudRate);
    return NextResponse.json(status);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to connect to the device." }, { status: 400 });
  }
}

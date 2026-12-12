import { NextResponse } from "next/server";
import { z } from "zod";
import { deviceBridge } from "@/lib/device-bridge";
import { ensureDeviceService } from "@/lib/device-service";

export const runtime = "nodejs";

const commandSchema = z.object({
  command: z.string().trim().min(1).max(40).transform((command) => command.toUpperCase())
    .refine((command) => /^(?:[1-5]|[01]{4}|MODE (?:LOGIC|ATTENDANCE))$/.test(command), {
      message: "Use a Logic Design command (1–5), a four-bit code, or a mode command.",
    }),
});

export async function POST(request: Request) {
  try {
    const { command } = commandSchema.parse(await request.json());
    ensureDeviceService();
    await deviceBridge.send({ type: "logic_command", command });
    return NextResponse.json({ sent: true, command });
  } catch (error) {
    const message = error instanceof z.ZodError
      ? error.issues[0]?.message ?? "Invalid Logic Design command."
      : error instanceof Error
        ? error.message
        : "Unable to send the Logic Design command.";
    const status = /connect|serial|firmware|switch the device|not open|disconnected/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

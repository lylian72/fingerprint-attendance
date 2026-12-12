import { z } from "zod";
import { randomUUID } from "node:crypto";

const promptSchema = z.object({
  type: z.literal("prompt"),
  requestId: z.string().min(1).max(80),
  stage: z.enum(["place_finger", "remove_finger", "place_same_finger_again"]),
});

const enrollmentResultSchema = z.object({
  type: z.literal("enrollment_result"),
  requestId: z.string().min(1).max(80),
  result: z.enum(["matched", "stored", "error"]),
  slotId: z.number().int().nonnegative().optional(),
  error: z.string().trim().max(200).optional(),
}).refine((message) => message.result === "error" || message.slotId !== undefined, {
  message: "Successful enrollment messages require a slotId",
});

const scanSchema = z.object({
  type: z.literal("scan"),
  eventId: z.string().trim().min(1).max(120),
  slotId: z.number().int().nonnegative().nullable(),
});

const deviceStatusSchema = z.object({
  type: z.literal("device_status"),
  message: z.string().trim().min(1).max(200),
  firmware: z.enum(["pulsemark-v3", "pulsemark-v2", "legacy"]).optional(),
  operatingMode: z.enum(["attendance", "logic"]).optional(),
});

const inboundMessageSchema = z.discriminatedUnion("type", [
  promptSchema,
  enrollmentResultSchema,
  scanSchema,
  deviceStatusSchema,
  z.object({ type: z.literal("finger_removed") }),
]);

export type InboundDeviceMessage = z.infer<typeof inboundMessageSchema>;
export type EnrollmentResult = z.infer<typeof enrollmentResultSchema>;

export type OutboundDeviceMessage =
  | { type: "enroll"; requestId: string }
  | { type: "cancel_enroll"; requestId: string }
  | { type: "set_mode"; mode: "attendance" | "logic" }
  | { type: "logic_command"; command: string }
  | { type: "enrollment_ack"; requestId: string; ok: boolean; slotId?: number; message: string }
  | { type: "access"; eventId: string; granted: boolean; message: "Access granted" | "Access denied" };

export function parseDeviceMessage(line: string): InboundDeviceMessage {
  const trimmed = line.trim();
  if (trimmed.startsWith("{")) return inboundMessageSchema.parse(JSON.parse(trimmed));

  if (trimmed === "FINGER_REMOVED") return { type: "finger_removed" };

  const [command, ...args] = trimmed.split(/\s+/);
  if (command === "READY") {
    const firmware = args[0] === "PM3" ? "pulsemark-v3" : args[0] === "PM2" ? "pulsemark-v2" : "legacy";
    return { type: "device_status", message: "ESP32 and fingerprint sensor are ready.", firmware };
  }
  if (command === "STEP") {
    const text = args.join(" ");
    const normalized = text.toLowerCase();
    const stage = normalized.includes("lift")
      ? "remove_finger"
      : normalized.includes("same")
        ? "place_same_finger_again"
        : "place_finger";
    return promptSchema.parse({
      type: "prompt",
      requestId: "active",
      stage,
    });
  }
  if (command === "EXISTS" || command === "SAVED") {
    const slotId = Number(args[0]);
    return enrollmentResultSchema.parse({
      type: "enrollment_result",
      requestId: "active",
      result: command === "EXISTS" ? "matched" : "stored",
      slotId,
    });
  }
  if (command === "ERROR") {
    return enrollmentResultSchema.parse({
      type: "enrollment_result",
      requestId: "active",
      result: "error",
      error: args.join(" ") || "Fingerprint sensor error.",
    });
  }
  if (command === "SCAN") {
    const slot = Number(args[0]);
    return scanSchema.parse({
      type: "scan",
      eventId: args[1] || randomUUID(),
      slotId: Number.isSafeInteger(slot) && slot >= 0 ? slot : null,
    });
  }
  throw new Error("Unrecognized ESP32 serial message.");
}

export function encodeDeviceCommand(message: OutboundDeviceMessage, firmware: "pulsemark-v3" | "pulsemark-v2" | "legacy" | null): string | null {
  if (message.type === "enroll") return "ENROLL\n";
  if (message.type === "set_mode") {
    if (firmware !== "pulsemark-v3") throw new Error("Mode switching requires the combined PulseMark firmware.");
    return `MODE ${message.mode.toUpperCase()}\n`;
  }
  if (message.type === "logic_command") {
    if (firmware !== "pulsemark-v3") throw new Error("Logic Design commands require the combined PulseMark firmware.");
    const command = message.command.trim().toUpperCase();
    if (!/^(?:[1-5]|[01]{4}|MODE (?:LOGIC|ATTENDANCE))$/.test(command)) {
      throw new Error("Use a Logic Design command (1–5), a four-bit code, or a mode command.");
    }
    return `${command}\n`;
  }
  if (message.type === "access") {
    if (!firmware) throw new Error("The ESP32 firmware has not completed the serial handshake.");
    const result = message.granted ? "GRANT" : "DENY";
    return firmware === "pulsemark-v2" || firmware === "pulsemark-v3" ? `${result} ${message.eventId}\n` : `${result}\n`;
  }
  return null;
}

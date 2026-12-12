import { deviceBridge } from "@/lib/device-bridge";
import { ensureDeviceService } from "@/lib/device-service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  ensureDeviceService();
  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let listener: ((update: unknown) => void) | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (payload: unknown) => controller.enqueue(encoder.encode(`event: update\ndata: ${JSON.stringify(payload)}\n\n`));
      listener = send;
      deviceBridge.on("update", listener);
      send({ type: "status", status: deviceBridge.status });
      send({ type: "console_history", lines: deviceBridge.consoleHistory });
      heartbeat = setInterval(() => controller.enqueue(encoder.encode(": keep-alive\n\n")), 15_000);
      request.signal.addEventListener("abort", () => {
        if (heartbeat) clearInterval(heartbeat);
        if (listener) deviceBridge.off("update", listener);
      }, { once: true });
    },
    cancel() {
      if (heartbeat) clearInterval(heartbeat);
      if (listener) deviceBridge.off("update", listener);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

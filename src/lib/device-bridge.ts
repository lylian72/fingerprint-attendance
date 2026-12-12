import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { SerialPort } from "serialport";
import { encodeDeviceCommand, parseDeviceMessage, type EnrollmentResult, type InboundDeviceMessage, type OutboundDeviceMessage } from "@/lib/device-protocol";

export type DeviceStatus = {
  connected: boolean;
  mode: "serial" | "simulator" | null;
  operatingMode: "attendance" | "logic" | null;
  port: string | null;
  baudRate: number | null;
  firmware: "pulsemark-v3" | "pulsemark-v2" | "legacy" | null;
};

export type DeviceUpdate =
  | { type: "status"; status: DeviceStatus; error?: string }
  | { type: "prompt"; requestId: string; stage: string }
  | { type: "enrollment"; state: "started" | "saved" | "error"; message: string; slotId?: number }
  | { type: "scan"; message: string }
  | { type: "console"; direction: "device" | "sent"; line: string }
  | { type: "console_history"; lines: Array<{ direction: "device" | "sent"; line: string }> }
  | { type: "attendance"; action: "entered" | "left"; personName: string; occurredAt: string; durationMinutes: number | null }
  | { type: "error"; message: string }
  | { type: "command"; command: OutboundDeviceMessage };

type PendingEnrollment = {
  requestId: string;
  resolve: (value: EnrollmentResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type PendingModeChange = {
  mode: "attendance" | "logic";
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const ENROLLMENT_TIMEOUT_MS = 120_000;
const MAX_LINE_BYTES = 8_192;
const HANDSHAKE_TIMEOUT_MS = 3_000;
const MODE_CHANGE_TIMEOUT_MS = 30_000;

export class DeviceBridge extends EventEmitter {
  private port: SerialPort | null = null;
  private simulator = false;
  private receiveBuffer = "";
  private messageQueue: Promise<void> = Promise.resolve();
  private pendingEnrollment: PendingEnrollment | null = null;
  private pendingModeChange: PendingModeChange | null = null;
  private currentStatus: DeviceStatus = { connected: false, mode: null, operatingMode: null, port: null, baudRate: null, firmware: null };
  private firmwareHandshake: { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;

  get status(): DeviceStatus {
    return this.currentStatus;
  }

  get consoleHistory() {
    const globalState = globalThis as typeof globalThis & {
      pulseMarkDeviceConsoleHistory?: Array<{ direction: "device" | "sent"; line: string }>;
    };
    return globalState.pulseMarkDeviceConsoleHistory ??= [];
  }

  publish(update: DeviceUpdate) {
    if (update.type === "console") {
      this.consoleHistory.push({ direction: update.direction, line: update.line });
      if (this.consoleHistory.length > 250) this.consoleHistory.splice(0, this.consoleHistory.length - 250);
    }
    this.emit("update", update);
  }

  async connect(portName: string, baudRate: number) {
    if (!/^COM\d+$/i.test(portName)) throw new Error("Enter a Windows COM port such as COM3.");
    if (!Number.isSafeInteger(baudRate) || baudRate < 1) throw new Error("Enter the baud rate from the working Arduino sketch.");
    if (this.currentStatus.connected) {
      if (this.currentStatus.port?.toUpperCase() === portName.toUpperCase() && this.currentStatus.baudRate === baudRate) return this.status;
      throw new Error("Disconnect the current device before selecting another port.");
    }

    const serial = new SerialPort({ path: portName, baudRate, autoOpen: false });
    this.port = serial;
    this.receiveBuffer = "";
    serial.on("data", (chunk: Buffer) => this.receiveBytes(chunk));
    serial.on("error", (error: Error) => {
      this.failPendingEnrollment(error);
      this.failPendingModeChange(error);
      if (this.firmwareHandshake) {
        clearTimeout(this.firmwareHandshake.timer);
        this.firmwareHandshake.reject(error);
        this.firmwareHandshake = null;
      }
      this.publish({ type: "status", status: this.currentStatus, error: "The USB serial connection failed." });
    });
    serial.on("close", () => {
      this.port = null;
      this.currentStatus = { connected: false, mode: null, operatingMode: null, port: null, baudRate: null, firmware: null };
      this.failPendingEnrollment(new Error("The USB serial connection was closed."));
      this.failPendingModeChange(new Error("The USB serial connection was closed."));
      if (this.firmwareHandshake) {
        clearTimeout(this.firmwareHandshake.timer);
        this.firmwareHandshake.reject(new Error("The USB serial connection closed during firmware handshake."));
        this.firmwareHandshake = null;
      }
      this.publish({ type: "status", status: this.status, error: "The USB device disconnected." });
    });

    await new Promise<void>((resolve, reject) => {
      serial.open((error) => {
        if (error) {
          this.port = null;
          this.currentStatus = { connected: false, mode: null, operatingMode: null, port: null, baudRate: null, firmware: null };
          const message = /access denied|permission denied|resource busy|in use|already open/i.test(error.message)
            ? `${portName} is unavailable. Close Arduino Serial Monitor or any other app using this port, then reconnect.`
            : `Unable to open ${portName}. Check the port and baud rate.`;
          reject(new Error(message));
          return;
        }
        this.currentStatus = { connected: true, mode: "serial", operatingMode: null, port: portName.toUpperCase(), baudRate, firmware: null };
        this.publish({ type: "status", status: this.status });
        resolve();
      });
    });
    const handshake = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.firmwareHandshake = null;
        reject(new Error("No READY response from the ESP32. Verify that a PulseMark or compatible fingerprint sketch is uploaded."));
      }, HANDSHAKE_TIMEOUT_MS);
      this.firmwareHandshake = { resolve, reject, timer };
      serial.write("HELLO\n", (error) => {
        if (error) {
          clearTimeout(timer);
          this.firmwareHandshake = null;
          reject(error);
          return;
        }
        serial.drain((drainError) => {
          if (!drainError) return;
          clearTimeout(timer);
          this.firmwareHandshake = null;
          reject(drainError);
        });
      });
    });
    await handshake.catch(async (error: unknown) => {
      await this.disconnect().catch(() => undefined);
      throw error;
    });
    return this.status;
  }

  connectSimulator() {
    if (this.currentStatus.connected) throw new Error("Disconnect the current device before selecting another port.");
    this.simulator = true;
    this.currentStatus = { connected: true, mode: "simulator", operatingMode: "attendance", port: "SIMULATOR", baudRate: null, firmware: "pulsemark-v3" };
    this.publish({ type: "status", status: this.status });
    return this.status;
  }

  async disconnect() {
    this.failPendingEnrollment(new Error("The USB serial connection was closed."));
    this.failPendingModeChange(new Error("The USB serial connection was closed."));
    const port = this.port;
    this.simulator = false;
    if (!port) {
      this.currentStatus = { connected: false, mode: null, operatingMode: null, port: null, baudRate: null, firmware: null };
      this.publish({ type: "status", status: this.status });
      return;
    }
    if (!port.isOpen) {
      this.port = null;
      this.currentStatus = { connected: false, mode: null, operatingMode: null, port: null, baudRate: null, firmware: null };
      this.publish({ type: "status", status: this.status });
      return;
    }
    await new Promise<void>((resolve, reject) => {
      port.close((error) => error ? reject(error) : resolve());
    });
  }

  async send(message: OutboundDeviceMessage) {
    if (!this.currentStatus.connected) throw new Error("Connect the ESP32 before sending a command.");
    if (message.type === "logic_command" && this.currentStatus.operatingMode !== "logic") {
      throw new Error("Switch the device to Logic Design mode before sending a Logic Design command.");
    }
    if (this.simulator) {
      if (message.type === "logic_command") {
        const line = encodeDeviceCommand(message, this.currentStatus.firmware);
        if (line) this.publish({ type: "console", direction: "sent", line: `> ${line.trim()}` });
      } else {
        this.publish({ type: "command", command: message });
      }
      return;
    }
    const port = this.port;
    if (!port?.isOpen) throw new Error("The USB serial connection is not open.");
    const line = encodeDeviceCommand(message, this.currentStatus.firmware);
    if (line === null) return;
    await new Promise<void>((resolve, reject) => {
      port.write(line, (error) => error ? reject(error) : port.drain((drainError) => drainError ? reject(drainError) : resolve()));
    });
    if (message.type === "logic_command") {
      this.publish({ type: "console", direction: "sent", line: `> ${line.trim()}` });
    }
  }

  async setOperatingMode(mode: "attendance" | "logic") {
    if (!this.currentStatus.connected) throw new Error("Connect the ESP32 before changing its mode.");
    if (this.currentStatus.firmware !== "pulsemark-v3") throw new Error("Mode switching requires the combined PulseMark firmware.");
    if (this.pendingEnrollment) throw new Error("Finish fingerprint enrollment before switching device modes.");
    if (this.currentStatus.operatingMode === mode) return this.status;
    if (this.pendingModeChange) throw new Error("A device mode change is already in progress.");

    if (this.simulator) {
      this.currentStatus = { ...this.currentStatus, operatingMode: mode };
      this.publish({ type: "status", status: this.status });
      return this.status;
    }

    const confirmation = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingModeChange = null;
        reject(new Error("The ESP32 did not confirm the requested mode. Wait for the current device operation to finish and try again."));
      }, MODE_CHANGE_TIMEOUT_MS);
      this.pendingModeChange = { mode, resolve, reject, timer };
    });

    try {
      await this.send({ type: "set_mode", mode });
      await confirmation;
      return this.status;
    } catch (error) {
      this.failPendingModeChange(error instanceof Error ? error : new Error("Unable to change device mode."));
      throw error;
    }
  }

  async requestEnrollment() {
    if (!this.currentStatus.connected) throw new Error("Connect the ESP32 before enrolling a fingerprint.");
    if (this.pendingEnrollment) throw new Error("A fingerprint enrollment is already in progress.");

    const requestId = randomUUID();
    const result = new Promise<EnrollmentResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingEnrollment?.requestId !== requestId) return;
        this.pendingEnrollment = null;
        void this.send({ type: "cancel_enroll", requestId }).catch(() => undefined);
        reject(new Error("Fingerprint enrollment timed out. Check the device connection and try again."));
      }, ENROLLMENT_TIMEOUT_MS);
      this.pendingEnrollment = { requestId, resolve, reject, timer };
    });
    try {
      await this.send({ type: "enroll", requestId });
      this.publish({ type: "enrollment", state: "started", message: "Enrollment started. Follow the prompts on the device." });
    } catch (error) {
      this.failPendingEnrollment(error instanceof Error ? error : new Error("Unable to start enrollment."));
      throw error;
    }
    return { requestId, result };
  }

  async receiveTestMessage(message: unknown) {
    await this.handleMessage(parseDeviceMessage(JSON.stringify(message)));
  }

  private receiveBytes(chunk: Buffer) {
    this.receiveBuffer += chunk.toString("utf8");
    if (Buffer.byteLength(this.receiveBuffer, "utf8") > MAX_LINE_BYTES) {
      this.receiveBuffer = "";
      this.publish({ type: "error", message: "Ignored an oversized serial message." });
      return;
    }
    let newline = this.receiveBuffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.receiveBuffer.slice(0, newline).trim();
      this.receiveBuffer = this.receiveBuffer.slice(newline + 1);
      if (line) {
        if (this.currentStatus.firmware === "pulsemark-v3" &&
            (this.currentStatus.operatingMode === "logic" || this.pendingModeChange?.mode === "logic")) {
          this.publish({ type: "console", direction: "device", line });
        }
        try {
          this.enqueueMessage(parseDeviceMessage(line));
        } catch {
          if (this.currentStatus.firmware !== "pulsemark-v3" && this.currentStatus.operatingMode !== "logic") {
            this.publish({ type: "error", message: "Received an invalid device message. Check the serial protocol." });
          }
        }
      }
      newline = this.receiveBuffer.indexOf("\n");
    }
  }

  private enqueueMessage(message: InboundDeviceMessage) {
    this.messageQueue = this.messageQueue.then(() => this.handleMessage(message)).catch(() => {
      this.publish({ type: "error", message: "Unable to process a device message." });
    });
  }

  private async handleMessage(message: InboundDeviceMessage) {
    if (message.type === "prompt") {
      if (this.pendingEnrollment && (message.requestId === "active" || this.pendingEnrollment.requestId === message.requestId)) {
        this.publish({ type: "prompt", requestId: this.pendingEnrollment.requestId, stage: message.stage });
      }
      return;
    }
    if (message.type === "enrollment_result") {
      const pending = this.pendingEnrollment;
      if (!pending) {
        if (message.result === "error") this.publish({ type: "error", message: message.error || "Fingerprint sensor error." });
        return;
      }
      if (message.requestId !== "active" && pending.requestId !== message.requestId) return;
      clearTimeout(pending.timer);
      this.pendingEnrollment = null;
      pending.resolve({ ...message, requestId: pending.requestId });
      return;
    }
    if (message.type === "finger_removed") {
      this.emit("message", message);
      return;
    }
    if (message.type === "device_status") {
      this.currentStatus = {
        ...this.currentStatus,
        firmware: message.firmware ?? "legacy",
        operatingMode: message.operatingMode ?? this.currentStatus.operatingMode,
      };
      if (this.firmwareHandshake) {
        clearTimeout(this.firmwareHandshake.timer);
        this.firmwareHandshake.resolve();
      }
      this.firmwareHandshake = null;
      if (this.pendingModeChange && message.operatingMode === this.pendingModeChange.mode) {
        clearTimeout(this.pendingModeChange.timer);
        this.pendingModeChange.resolve();
        this.pendingModeChange = null;
      }
      this.publish({ type: "status", status: this.status });
      this.publish({ type: "scan", message: message.message });
      return;
    }
    this.emit("message", message);
  }

  private failPendingEnrollment(error: Error) {
    if (!this.pendingEnrollment) return;
    clearTimeout(this.pendingEnrollment.timer);
    this.pendingEnrollment.reject(error);
    this.pendingEnrollment = null;
  }

  private failPendingModeChange(error: Error) {
    if (!this.pendingModeChange) return;
    clearTimeout(this.pendingModeChange.timer);
    this.pendingModeChange.reject(error);
    this.pendingModeChange = null;
  }
}

const globalForBridge = globalThis as typeof globalThis & { pulseMarkDeviceBridge?: DeviceBridge };
export const deviceBridge = globalForBridge.pulseMarkDeviceBridge ??= new DeviceBridge();

"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Fingerprint, Usb } from "lucide-react";
import type { DeviceStatus, DeviceUpdate } from "@/lib/device-bridge";
import { formatDurationMinutes } from "@/lib/attendance-cycle";

type Props = {
  person?: { id: string; name: string };
  fingerprintSlot?: string | null;
};

const initialStatus: DeviceStatus = { connected: false, mode: null, operatingMode: null, port: null, baudRate: null, firmware: null };
const promptText: Record<string, string> = {
  place_finger: "Place your finger on the sensor.",
  remove_finger: "Lift your finger from the sensor.",
  place_same_finger_again: "Place the same finger on the sensor again.",
};

export default function DevicePanel({ person, fingerprintSlot }: Props) {
  const router = useRouter();
  const [status, setStatus] = useState(initialStatus);
  const [port, setPort] = useState("COM10");
  const [baudRate, setBaudRate] = useState("115200");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [consoleLines, setConsoleLines] = useState<Array<{ direction: "device" | "sent"; line: string }>>([]);
  const [logicCommand, setLogicCommand] = useState("");
  const [commandBusy, setCommandBusy] = useState(false);
  const consoleOutput = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const events = new EventSource("/api/device/events");
    const onUpdate = (event: Event) => {
      try {
        const update = JSON.parse((event as MessageEvent<string>).data) as DeviceUpdate;
        if (update.type === "status") {
          setStatus(update.status);
          if (update.error) setMessage(update.error);
        } else if (update.type === "prompt") {
          setEnrolling(true);
          setMessage(promptText[update.stage] ?? "Follow the prompt on the fingerprint reader.");
        } else if (update.type === "enrollment") {
          setEnrolling(update.state === "started");
          setMessage(update.message);
        } else if (update.type === "scan" || update.type === "error") {
          setMessage(update.message);
        } else if (update.type === "console_history") {
          setConsoleLines(update.lines.slice(-250));
        } else if (update.type === "console") {
          setConsoleLines((current) => [...current, { direction: update.direction, line: update.line }].slice(-250));
        } else if (update.type === "attendance") {
          const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(update.occurredAt));
          setMessage(update.action === "left"
            ? `${update.personName} left at ${time} after ${formatDurationMinutes(update.durationMinutes ?? 0)}.`
            : `${update.personName} entered at ${time}.`);
        }
      } catch {
        setMessage("Received an unreadable device status update.");
      }
    };
    events.addEventListener("update", onUpdate);
    events.onerror = () => setMessage("Live device updates are reconnecting.");
    return () => {
      events.removeEventListener("update", onUpdate);
      events.close();
    };
  }, []);

  useEffect(() => {
    if (consoleOutput.current) consoleOutput.current.scrollTop = consoleOutput.current.scrollHeight;
  }, [consoleLines]);

  async function connect() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/device/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "serial", port: port.trim(), baudRate }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to connect to the device.");
      setStatus(body as DeviceStatus);
      setMessage(`Connected to ${body.port}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to connect to the device.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      const response = await fetch("/api/device/disconnect", { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to disconnect the device.");
      setStatus(body as DeviceStatus);
      setEnrolling(false);
      setMessage("Device disconnected.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to disconnect the device.");
    } finally {
      setBusy(false);
    }
  }

  async function changeMode(mode: "attendance" | "logic") {
    setBusy(true);
    setMessage(`Switching to ${mode === "attendance" ? "Attendance" : "Logic Design"} mode…`);
    try {
      const response = await fetch("/api/device/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to change the device mode.");
      setStatus(body as DeviceStatus);
      setMessage(`${mode === "attendance" ? "Attendance" : "Logic Design"} mode is ready.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to change the device mode.");
    } finally {
      setBusy(false);
    }
  }

  async function submitLogicCommand(command: string) {
    command = command.trim();
    if (!command) return;
    setCommandBusy(true);
    try {
      const response = await fetch("/api/device/logic-command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to send the Logic Design command.");
      if (command !== "MODE LOGIC") setLogicCommand("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to send the Logic Design command.");
    } finally {
      setCommandBusy(false);
    }
  }

  async function sendLogicCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitLogicCommand(logicCommand);
  }

  async function enroll() {
    if (!person) return;
    setEnrolling(true);
    setMessage("Waiting for the fingerprint reader. Follow its prompts.");
    try {
      const response = await fetch("/api/device/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId: person.id }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Fingerprint enrollment failed.");
      setMessage(`Fingerprint slot ${body.deviceFingerprintId} is linked to ${person.name}.`);
      setEnrolling(false);
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Fingerprint enrollment failed.");
      setEnrolling(false);
    }
  }

  return (
    <section className="card device-panel" aria-live="polite">
      <div className="section-title">
        <h2><Usb size={17} /> Fingerprint reader</h2>
        <span className={`badge ${status.connected ? "green" : "gray"}`}>{status.connected ? `Connected${status.port ? ` · ${status.port}` : ""}` : "Disconnected"}</span>
      </div>
      {!status.connected ? (
        <div className="device-connect">
          <div className="field"><label htmlFor="device-port">Windows COM port</label><input id="device-port" value={port} onChange={(event) => setPort(event.target.value)} placeholder="e.g. COM3" /></div>
          <div className="field"><label htmlFor="device-baud">Serial baud rate</label><input id="device-baud" type="number" min="1" step="1" value={baudRate} onChange={(event) => setBaudRate(event.target.value)} /></div>
          <button type="button" className="button" onClick={connect} disabled={busy || !port.trim() || !baudRate}>{busy ? "Connecting…" : "Connect device"}</button>
          <p className="muted">Upload PulseMarkCombined.ino once, then switch between Attendance and Logic Design here without reflashing.</p>
        </div>
      ) : (
        <div className="device-connected">
          <p className="muted">{status.mode === "serial" ? `Serial at ${status.baudRate} baud. ${status.firmware === "pulsemark-v3" ? `Combined firmware · ${status.operatingMode ?? "detecting"} mode.` : status.firmware === "pulsemark-v2" ? "Attendance firmware is ready." : "Legacy firmware detected. Upload PulseMarkCombined.ino for mode switching."} ${status.operatingMode !== "logic" ? "Fingerprint scans are received automatically." : "Use this panel for Logic Design commands. Disconnect PulseMark first if you prefer Arduino Serial Monitor."}` : "Development simulator is connected."}</p>
          {status.firmware === "pulsemark-v3" && (
            <div className="device-mode">
              <strong>Device mode</strong>
              <div className="button-row">
                <button type="button" className={`button ${status.operatingMode !== "logic" ? "" : "secondary"}`} onClick={() => changeMode("attendance")} disabled={busy || enrolling || status.operatingMode === "attendance"}>Attendance</button>
                <button type="button" className={`button ${status.operatingMode === "logic" ? "" : "secondary"}`} onClick={() => changeMode("logic")} disabled={busy || enrolling || status.operatingMode === "logic"}>Logic Design</button>
              </div>
            </div>
          )}
          <button type="button" className="button secondary" onClick={disconnect} disabled={busy}>{busy ? "Disconnecting…" : "Disconnect"}</button>
        </div>
      )}
      {status.firmware === "pulsemark-v3" && status.operatingMode === "logic" && (
        <div className="logic-console">
          <div className="logic-console-heading">
            <strong>Logic Design serial monitor</strong>
            <div className="button-row">
              <button type="button" className="button secondary" onClick={() => void submitLogicCommand("MODE LOGIC")} disabled={commandBusy}>Refresh output</button>
              <button type="button" className="button secondary" onClick={() => setConsoleLines([])}>Clear</button>
            </div>
          </div>
          <div className="logic-console-output" ref={consoleOutput} role="log" aria-live="polite">
            {consoleLines.length === 0
              ? <span className="muted">No serial output has arrived yet. Click Refresh output to print the Logic Design menu.</span>
              : consoleLines.map((entry, index) => <div className={entry.direction === "sent" ? "logic-console-sent" : ""} key={`${index}-${entry.line}`}>{entry.line}</div>)}
          </div>
          <form className="logic-console-input" onSubmit={sendLogicCommand}>
            <input
              aria-label="Logic Design command"
              value={logicCommand}
              onChange={(event) => setLogicCommand(event.target.value)}
              placeholder="1–5, a 4-bit code, or MODE LOGIC"
              maxLength={40}
            />
            <button type="submit" className="button" disabled={commandBusy || !logicCommand.trim()}>{commandBusy ? "Sending…" : "Send"}</button>
          </form>
          <p className="muted">Commands: 1 teacher, 2 student, 3 unauthorized (replaces slot 3), 4 manual binary input, 5 reconnect sensor. After 4, enter the four-bit code.</p>
        </div>
      )}
      {person && (
        <div className="device-enrollment">
          <div>
            <strong><Fingerprint size={15} /> {person.name}</strong>
            <p className="muted">{fingerprintSlot ? `Current fingerprint slot: ${fingerprintSlot}` : "No fingerprint is linked to this person."}</p>
          </div>
          <button type="button" className="button" onClick={enroll} disabled={!status.connected || status.operatingMode === "logic" || busy || enrolling}>
            {enrolling ? "Waiting for scan…" : "Register or link fingerprint"}
          </button>
          {status.operatingMode === "logic" && <p className="muted">Switch to Attendance mode to register or link fingerprints.</p>}
        </div>
      )}
      {message && <p className="device-message">{message}</p>}
    </section>
  );
}

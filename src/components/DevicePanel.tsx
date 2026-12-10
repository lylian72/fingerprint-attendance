"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Fingerprint, Usb } from "lucide-react";
import type { DeviceStatus, DeviceUpdate } from "@/lib/device-bridge";

type Props = {
  person?: { id: string; name: string };
  fingerprintSlot?: string | null;
};

const initialStatus: DeviceStatus = { connected: false, mode: null, port: null, baudRate: null, firmware: null };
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
        } else if (update.type === "attendance") {
          setMessage(`${update.personName} entered at ${new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(update.occurredAt))}.`);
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
        </div>
      ) : (
        <div className="device-connected">
          <p className="muted">{status.mode === "serial" ? `Serial at ${status.baudRate} baud. ${status.firmware === "pulsemark-v2" ? "Event-correlated firmware is ready." : "Legacy serial protocol detected."} Fingerprint scans are received automatically.` : "Development simulator is connected."}</p>
          <button type="button" className="button secondary" onClick={disconnect} disabled={busy}>{busy ? "Disconnecting…" : "Disconnect"}</button>
        </div>
      )}
      {person && (
        <div className="device-enrollment">
          <div>
            <strong><Fingerprint size={15} /> {person.name}</strong>
            <p className="muted">{fingerprintSlot ? `Current fingerprint slot: ${fingerprintSlot}` : "No fingerprint is linked to this person."}</p>
          </div>
          <button type="button" className="button" onClick={enroll} disabled={!status.connected || busy || enrolling}>
            {enrolling ? "Waiting for scan…" : "Register or link fingerprint"}
          </button>
        </div>
      )}
      {message && <p className="device-message">{message}</p>}
    </section>
  );
}

export type FingerprintAttendanceStatus = "PRESENT" | "LEFT";

export function nextFingerprintAttendanceStatus(latestStatus: FingerprintAttendanceStatus | null): FingerprintAttendanceStatus {
  return latestStatus === "PRESENT" ? "LEFT" : "PRESENT";
}

export function calculateDurationMinutes(start: Date, end: Date) {
  return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 60_000));
}

export function formatDurationMinutes(durationMinutes: number) {
  const hours = Math.floor(durationMinutes / 60);
  const minutes = durationMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return `${hours} hr`;
  return `${hours} hr ${minutes} min`;
}

export function fingerprintEventIdempotencyKey(eventId: string) {
  return `esp32:${eventId}`;
}

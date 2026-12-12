import { db } from "@/lib/db";
import AttendanceFilters from "@/components/AttendanceFilters";
import DevicePanel from "@/components/DevicePanel";
import { formatDurationMinutes } from "@/lib/attendance-cycle";

export const dynamic = "force-dynamic";

function formatTime(date: Date) {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ date?: string; personId?: string }> }) {
  const filters = await searchParams;
  const [records, people] = await Promise.all([
    db.attendanceRecord.findMany({
      where: {
        ...(filters.date ? { dateKey: filters.date } : {}),
        ...(filters.personId ? { personId: filters.personId } : {}),
      },
      include: { person: true },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
    }),
    db.person.findMany({
      where: { active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const latestStatusByPersonDay = new Map<string, string>();
  for (const record of records) {
    const key = `${record.personId}:${record.dateKey}`;
    if (!latestStatusByPersonDay.has(key)) latestStatusByPersonDay.set(key, record.status);
  }

  return (
    <div>
      <header className="page-header">
        <div>
          <p className="eyebrow">Records</p>
          <h1>Attendance history</h1>
          <p className="subtitle">Review and filter attendance records.</p>
        </div>
      </header>
      <DevicePanel />
      <AttendanceFilters date={filters.date} personId={filters.personId} people={people} />
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Person</th><th>Date & time</th><th>Status</th><th>Time on site</th><th>Source</th><th>Notes</th></tr>
            </thead>
            <tbody>
              {records.map((record) => {
                const isCheckedIn = record.status === "PRESENT" &&
                  latestStatusByPersonDay.get(`${record.personId}:${record.dateKey}`) === "PRESENT";
                return (
                  <tr key={record.id}>
                    <td><strong>{record.person.name}</strong><div className="muted">{record.person.identifier}</div></td>
                    <td>{formatTime(record.occurredAt)}</td>
                    <td><span className={`badge ${record.status === "LEFT" ? "gray" : "green"}`}>{record.status}</span></td>
                    <td>{record.durationMinutes === null ? (isCheckedIn ? "In progress" : "—") : formatDurationMinutes(record.durationMinutes)}</td>
                    <td><span className="badge gray">{record.source.replace("_", " ")}</span></td>
                    <td className="muted">{record.notes ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!records.length && <div className="empty">No attendance records match these filters.</div>}
        </div>
      </section>
    </div>
  );
}

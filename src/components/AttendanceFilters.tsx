"use client";
import { useRouter } from "next/navigation";
export default function AttendanceFilters({ date, personId, people }: { date?: string; personId?: string; people: { id: string; name: string }[] }) {
  const router = useRouter();
  return <form className="toolbar" onSubmit={(e) => { e.preventDefault(); const form = new FormData(e.currentTarget); const params = new URLSearchParams(); if (form.get("date")) params.set("date", String(form.get("date"))); if (form.get("personId")) params.set("personId", String(form.get("personId"))); router.push(`/attendance?${params}`); }}><div className="field"><label htmlFor="date">Date</label><input id="date" type="date" name="date" defaultValue={date} /></div><div className="field"><label htmlFor="personId">Person</label><select id="personId" name="personId" defaultValue={personId}><option value="">Everyone</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></div><button className="button secondary">Filter</button></form>;
}

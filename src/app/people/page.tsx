import Link from "next/link";
import { Plus, Pencil, Fingerprint } from "lucide-react";
import { db } from "@/lib/db";
export const dynamic = "force-dynamic";
function initials(name: string) { return name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase(); }
export default async function PeoplePage() {
  const people = await db.person.findMany({ include: { fingerprint: true }, orderBy: { name: "asc" } });
  return <div><header className="page-header"><div><p className="eyebrow">Directory</p><h1>People</h1><p className="subtitle">Manage staff identities and their device enrollment metadata.</p></div><Link href="/people/new" className="button"><Plus size={16} /> Add person</Link></header><section className="card"><div className="table-wrap"><table className="table"><thead><tr><th>Person</th><th>Identifier</th><th>Department</th><th>Enrollment</th><th>Status</th><th /></tr></thead><tbody>{people.map((person) => <tr key={person.id}><td><div className="person-cell"><div className="avatar">{initials(person.name)}</div><div><strong>{person.name}</strong><div className="muted">{person.email ?? "No email"}</div></div></div></td><td>{person.identifier}</td><td>{person.department ?? "—"}</td><td>{person.fingerprint ? <span className="badge green"><Fingerprint size={12} /> Enrolled</span> : <span className="badge gray">Not enrolled</span>}</td><td><span className={`badge ${person.active ? "green" : "gray"}`}>{person.active ? "Active" : "Inactive"}</span></td><td><Link href={`/people/${person.id}`} className="button secondary"><Pencil size={13} /> Edit</Link></td></tr>)}</tbody></table>{!people.length && <div className="empty">No people yet. Add your first person to begin.</div>}</div></section></div>;
}

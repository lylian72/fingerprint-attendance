"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

type Person = { id?: string; name?: string; identifier?: string; email?: string | null; phone?: string | null; department?: string | null; active?: boolean; fingerprint?: { deviceFingerprintId: string } | null };

export default function PersonForm({ person }: { person?: Person }) {
  const router = useRouter(); const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  const [fingerprint, setFingerprint] = useState(person?.fingerprint?.deviceFingerprintId ?? "");
  async function submit(form: FormData) {
    setSaving(true); setError("");
    const payload = { name: form.get("name"), identifier: form.get("identifier"), email: form.get("email"), phone: form.get("phone"), department: form.get("department"), active: form.get("active") === "on" };
    const response = await fetch(person?.id ? `/api/people/${person.id}` : "/api/people", { method: person?.id ? "PATCH" : "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(payload) });
    if (!response.ok) { setError((await response.json()).error ?? "Unable to save person"); setSaving(false); return; }
    const saved = await response.json();
    if (fingerprint.trim()) await fetch("/api/enrollment", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ personId: saved.id, deviceFingerprintId: fingerprint }) });
    router.push("/people"); router.refresh();
  }
  return <form className="card form-card" action={submit}><div className="form-grid"><div className="field"><label htmlFor="name">Full name</label><input id="name" name="name" required defaultValue={person?.name} /></div><div className="field"><label htmlFor="identifier">Identifier</label><input id="identifier" name="identifier" required defaultValue={person?.identifier} /></div><div className="field"><label htmlFor="department">Department</label><input id="department" name="department" defaultValue={person?.department ?? ""} /></div><div className="field"><label htmlFor="phone">Phone</label><input id="phone" name="phone" defaultValue={person?.phone ?? ""} /></div><div className="field full"><label htmlFor="email">Email</label><input id="email" type="email" name="email" defaultValue={person?.email ?? ""} /></div><div className="field full"><label htmlFor="fingerprint">Device fingerprint ID</label><input id="fingerprint" value={fingerprint} onChange={(e) => setFingerprint(e.target.value)} /></div><label className="field full" style={{display:"flex",flexDirection:"row",alignItems:"center",gap:8}}><input type="checkbox" name="active" defaultChecked={person?.active ?? true} /> Active in attendance tracking</label></div>{error && <p style={{color:"#b83a3a",fontSize:13}}>{error}</p>}<div className="actions"><button className="button" disabled={saving}>{saving ? "Saving…" : person ? "Save changes" : "Create person"}</button><button type="button" className="button secondary" onClick={() => router.back()}>Cancel</button></div></form>;
}

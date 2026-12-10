import { notFound } from "next/navigation";
import PersonForm from "@/components/PersonForm";
import DevicePanel from "@/components/DevicePanel";
import { db } from "@/lib/db";
export default async function EditPersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const person = await db.person.findUnique({ where: { id }, include: { fingerprint: true } }); if (!person) notFound();
  return <div><header className="page-header"><div><p className="eyebrow">Directory</p><h1>Edit person</h1><p className="subtitle">Update profile details or enrollment metadata.</p></div></header><PersonForm person={person} /><div className="form-device"><DevicePanel person={{ id: person.id, name: person.name }} fingerprintSlot={person.fingerprint?.deviceFingerprintId} /></div></div>;
}

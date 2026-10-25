import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { personSchema } from "@/lib/attendance";
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) { try { const { id } = await params; const person = await db.person.update({ where: { id }, data: personSchema.parse(await request.json()) }); return NextResponse.json(person); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to update person" }, { status: 400 }); } }

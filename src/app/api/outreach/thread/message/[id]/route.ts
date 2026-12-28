import { NextResponse } from "next/server";
import { z } from "zod";
import { isCrossOriginRequest } from "@/lib/csrf";
import { deleteManualThreadMessage, resolveContactIdentity, updateEditableThreadMessage } from "@/lib/outreach-threads";
import { withUser } from "@/lib/with-user";

export const runtime = "nodejs";
const UUID = z.string().uuid();
const PatchBody = z.object({
  body: z.string().trim().min(1, "Message can't be empty.").max(10000),
  subject: z.string().trim().max(300).optional().nullable(),
  referral_id: z.string().uuid().optional(),
});

async function patch(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (isCrossOriginRequest(req)) return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  const { id } = await params;
  if (!UUID.safeParse(id).success) return NextResponse.json({ error: "Invalid message ID" }, { status: 400 });
  const p = PatchBody.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "Invalid update" }, { status: 400 });
  let filterKey: string | undefined;
  if (p.data.referral_id) {
    const resolved = await resolveContactIdentity(p.data.referral_id);
    if (!resolved) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    filterKey = resolved.contactKey;
  }
  const updated = await updateEditableThreadMessage(id, p.data.body, p.data.subject, filterKey);
  if (!updated) return NextResponse.json({ error: "Message not found or cannot be edited" }, { status: 404 });
  return NextResponse.json({ ok: true, message: updated });
}

async function del(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (isCrossOriginRequest(req)) return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  const { id } = await params;
  if (!UUID.safeParse(id).success) return NextResponse.json({ error: "Invalid message ID" }, { status: 400 });
  const url = new URL(req.url);
  const referralId = url.searchParams.get("referral_id");
  let filterKey: string | undefined;
  if (referralId) {
    if (!UUID.safeParse(referralId).success) return NextResponse.json({ error: "Invalid referral_id" }, { status: 400 });
    const resolved = await resolveContactIdentity(referralId);
    if (!resolved) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    filterKey = resolved.contactKey;
  }
  const deleted = await deleteManualThreadMessage(id, filterKey);
  if (!deleted) return NextResponse.json({ error: "Message not found or cannot be deleted" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export const PATCH = withUser(patch);
export const DELETE = withUser(del);

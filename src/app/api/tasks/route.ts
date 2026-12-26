import { NextResponse } from "next/server";
import { z } from "zod";
import { addTask, cancelTask, listTasks } from "@/lib/tasks";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
const get = async () => { const tasks = await listTasks(); return NextResponse.json({ ready: tasks !== null, tasks: tasks ?? [] }); };
async function post(req: Request) {
  const p = z.object({ instruction: z.string().trim().min(3, "Write what you want done.").max(4000) }).safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0].message }, { status: 400 });
  const t = await addTask(p.data.instruction);
  return t ? NextResponse.json(t, { status: 201 }) : NextResponse.json({ error: "20 instructions are already waiting. Let your AI finish some first." }, { status: 409 });
}
async function remove(req: Request) {
  const id = z.string().uuid().safeParse(new URL(req.url).searchParams.get("id"));
  return id.success && (await cancelTask(id.data)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found, or already finished" }, { status: 404 });
}
export const GET = withUser(get);
export const POST = withUser(post);
export const DELETE = withUser(remove);

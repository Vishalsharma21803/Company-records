// The instruction box: the person writes in the dashboard, their own AI picks it up.
import { sql } from "./db";
export type Task = { id: string; instruction: string; status: "waiting" | "working" | "done" | "failed" | "cancelled"; result: string | null; created_at: string; finished_at: string | null };
const out = (r: Record<string, unknown>) => ({ ...r, created_at: (r.created_at as Date).toISOString(), finished_at: r.finished_at ? (r.finished_at as Date).toISOString() : null }) as Task;
const noTable = (e: unknown) => (e as { code?: string })?.code === "42P01";

export async function listTasks(): Promise<Task[] | null> {
  try { return (await sql`select id, instruction, status, result, created_at, finished_at from agent_tasks order by created_at desc limit 30`).map(out); }
  catch (e) { if (noTable(e)) return null; throw e; }
}
export async function addTask(instruction: string) {
  const [{ n }] = await sql`select count(*)::int as n from agent_tasks where status in ('waiting','working')`;
  if (n >= 20) return null;
  return out((await sql`insert into agent_tasks(instruction) values (${instruction}) returning id, instruction, status, result, created_at, finished_at`)[0]);
}
export async function cancelTask(id: string) { return (await sql`update agent_tasks set status = 'cancelled', finished_at = now() where id = ${id} and status in ('waiting','working')`).count > 0; }
/** Takes the oldest instruction. One left "working" for 2 hours (the AI was closed) is offered again. */
export async function takeTask(): Promise<Task | null> {
  const [r] = await sql`update agent_tasks set status = 'working', started_at = now() where id = (
      select id from agent_tasks where status = 'waiting' or (status = 'working' and started_at < now() - interval '2 hours') order by created_at limit 1 for update skip locked)
    returning id, instruction, status, result, created_at, finished_at`;
  return r ? out(r) : null;
}
/** Taken but not finished, so an AI that was closed halfway can pick it up again without waiting for the 2 hours. */
export async function openTask(): Promise<(Task & { minutes: number }) | null> {
  const [r] = await sql`select id, instruction, status, result, created_at, finished_at, round(extract(epoch from now() - started_at) / 60)::int as minutes from agent_tasks where status = 'working' order by started_at limit 1`;
  return r ? { ...out(r), minutes: r.minutes } : null;
}
export async function finishTask(id: string, ok: boolean, result: string) {
  return (await sql`update agent_tasks set status = ${ok ? "done" : "failed"}, result = ${result}, finished_at = now() where id = ${id} and status = 'working'`).count > 0;
}
export async function waitingTasks(): Promise<number> {
  try { return (await sql`select count(*)::int as n from agent_tasks where status = 'waiting'`)[0].n; } catch (e) { if (noTable(e)) return 0; throw e; }
}

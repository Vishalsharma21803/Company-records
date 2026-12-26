import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { withUser } from "@/lib/with-user";

const UUID = z.string().uuid();

/** Records the most recently clicked Apply link from the dashboard so the Chrome extension can identify the job after ATS redirects. */
async function post(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.safeParse(id).success) return NextResponse.json({ error: "Invalid job id" }, { status: 400 });
  const payload = { job_id: id, clicked_at: new Date().toISOString() };
  await sql`insert into app_settings(key, value) values ('last_apply_click', ${sql.json(payload as never)})
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return NextResponse.json({ ok: true });
}

export const POST = withUser(post);

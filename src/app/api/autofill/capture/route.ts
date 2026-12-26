import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { withExtension } from "@/lib/with-user";
/** "Capture for dot": the form's structure (labels, types, options) so dot can add fixtures. Values are never sent. */
const F = z.object({ label: z.string().max(500), type: z.string().max(40), kind: z.string().max(60).optional(), name: z.string().max(200).optional(),
  required: z.boolean().optional(), options: z.array(z.string().max(200)).max(200).optional(), status: z.string().max(40).optional(), html: z.string().max(1500).optional() });
async function post(req: Request) {
  const p = z.object({ page_url: z.string().url().max(2000), job_id: z.string().uuid().nullable().optional(), fields: z.array(F).max(400), note: z.string().max(1000).optional() })
    .safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: "Invalid capture" }, { status: 400 });
  const host = new URL(p.data.page_url).host;
  const [r] = await sql`insert into form_captures(page_url, host, job_id, fields, note) values (${p.data.page_url.split("?")[0]}, ${host}, ${p.data.job_id ?? null}, ${sql.json(p.data.fields as never)}, ${p.data.note ?? null}) returning id`;
  return NextResponse.json({ id: r.id });
}

export const POST = withExtension(post);

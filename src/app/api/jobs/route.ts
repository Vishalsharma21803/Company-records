import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { listJobs, logEvent } from "@/lib/queries";
import { detectPlatform, normalizeUrl, normCompany } from "@/lib/stages";
import { withUser } from "@/lib/with-user";

export const dynamic = "force-dynamic";

async function get() {
  return NextResponse.json(await listJobs());
}

const AddSchema = z.object({
  url: z.string().trim().url("Enter a valid job link (https://…)"),
  company: z.string().trim().min(1, "Company is required").max(200),
  title: z.string().trim().min(1, "Job title is required").max(300),
  platform: z.string().trim().max(50).optional(),
  location: z.string().trim().max(200).optional(),
  experience: z.string().trim().max(50).optional(),
  jd_text: z.string().max(60000).optional(),
  notes: z.string().max(5000).optional(),
});

async function post(req: Request) {
  const parsed = AddSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const d = parsed.data;
  let url: string;
  try { url = normalizeUrl(d.url); } catch { return NextResponse.json({ error: "Enter a valid job link" }, { status: 400 }); }
  const [dup] = await sql`select j.id, c.name from jobs j left join companies c on c.id = j.company_id where j.url = ${url}`;
  if (dup) return NextResponse.json({ error: `Already tracked (${dup.name ?? "this job"})`, id: dup.id }, { status: 409 });
  const [co] = await sql`insert into companies (name, name_norm) values (${d.company}, ${normCompany(d.company) || d.company.toLowerCase()})
    on conflict (name_norm) do update set name = companies.name returning id`;
  const [job] = await sql`insert into jobs (company_id, title, platform, url, apply_url, location, experience, jd_text, notes, stage, created_by)
    values (${co.id}, ${d.title}, ${d.platform || detectPlatform(url)}, ${url}, ${url}, ${d.location || null}, ${d.experience || null},
            ${d.jd_text || null}, ${d.notes || null}, 'saved', 'you') returning id`;
  await logEvent(job.id, "created", { source: "added manually" });
  return NextResponse.json({ id: job.id }, { status: 201 });
}

export const GET = withUser(get);
export const POST = withUser(post);

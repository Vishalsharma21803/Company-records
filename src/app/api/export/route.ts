import JSZip from "jszip";
import { sql } from "@/lib/db";
import { withUser } from "@/lib/with-user";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

async function get() {
  const zip = new JSZip();
  const tables = {
    "jobs.csv": sql`select j.*, c.name as company from jobs j left join companies c on c.id = j.company_id order by j.created_at`,
    "companies.csv": sql`select * from companies order by name`,
    "referrals.csv": sql`select r.*, c.name as company from referrals r left join jobs j on j.id = r.job_id left join companies c on c.id = j.company_id order by r.created_at`,
    "emails.csv": sql`select * from emails order by received_at`,
    "events.csv": sql`select * from events order by created_at`,
    "scrape_runs.csv": sql`select * from scrape_runs order by started_at`,
    "treg_spend.csv": sql`select id, at, account, workstream, endpoint, http_status, charge_usd, outcome, run_id, source from treg_spend order by at`,
    "resumes.csv": sql`select id, job_id, label, filename, base_score, tailored_score, reviewer_decision, report, is_current, created_at from resumes order by created_at`,
  };
  for (const [name, q] of Object.entries(tables)) zip.file(name, toCsv((await q) as unknown as Record<string, unknown>[]));
  const pdfs = await sql`select r.id, r.filename, r.pdf, coalesce(c.name, 'unknown') as company from resumes r
    left join jobs j on j.id = r.job_id left join companies c on c.id = j.company_id`;
  for (const p of pdfs) zip.file(`resumes/${String(p.company).replace(/[^\w\- ]/g, "_")}__${String(p.id).slice(0, 8)}__${p.filename}`, p.pdf as Buffer);
  const buf = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(buf as unknown as BodyInit, {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="company-records-export-${stamp}.zip"` },
  });
}

export const GET = withUser(get);

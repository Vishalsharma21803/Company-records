import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { autofillAuth } from "@/lib/autofill-auth";
export const dynamic = "force-dynamic";

const CORP_WORDS = /\b(pvt|private|ltd|limited|inc|llc|llp|corp|corporation|technologies|technology|solutions|services|systems|software|consulting|india|global|group|labs)\b/g;
const STOP_WORDS = new Set(["the", "and", "for", "with", "from", "this", "that", "jobs", "job", "apply", "career", "careers", "hiring", "openings", "role", "position", "india", "remote", "full", "time", "application", "form"]);

function cleanCompany(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(CORP_WORDS, " ").replace(/\s+/g, " ").trim();
}
function compact(s: string) {
  return cleanCompany(s).replace(/\s+/g, "");
}
function tokens(s: string) {
  return [...new Set(s.toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w)))];
}

/** Find the Company Records job for the page the extension is on:
 *  exact link/ID -> page company + title + ATS host slug -> recent dashboard Apply click -> plus Ready jobs for 1-click pick. */
export async function GET(req: Request) {
  const denied = await autofillAuth(req); if (denied) return denied;
  const q = new URL(req.url).searchParams;
  const search = (q.get("q") ?? "").trim().toLowerCase();
  if (search) {   // manual pick from the extension: search company/title among jobs still in play
    const like = `%${search.replace(/[%_]/g, "")}%`;
    const rows = await sql`select j.id, j.title, c.name as company, j.stage, j.platform from jobs j join companies c on c.id=j.company_id
      where not j.archived and j.stage in ('saved','verify','tailoring','ready','blocked','applied') and (c.name ilike ${like} or j.title ilike ${like})
      order by (j.stage='ready') desc, j.priority nulls last limit 20`;
    return NextResponse.json({ matches: rows.map((r) => ({ ...r, score: 0 })), confident: false });
  }
  let u: URL; try { u = new URL(q.get("url") ?? ""); } catch { return NextResponse.json({ error: "Invalid url" }, { status: 400 }); }
  const bare = (s: string) => s.replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  const pageTitle = q.get("title") ?? "";
  const pageCompany = q.get("company") ?? "";
  const pageJobTitle = q.get("job_title") ?? "";
  const hostCompany = q.get("host_company") ?? "";
  const reqId = (q.get("req_id") ?? "").trim();

  const text = `${pageTitle} ${pageJobTitle} ${pageCompany} ${hostCompany} ${u.hostname.replace(/[.-]+/g, " ")} ${u.pathname.replace(/[-_/]+/g, " ")}`.toLowerCase();
  const pageCompanyCompact = compact(pageCompany);
  const hostCompanyCompact = compact(hostCompany);
  const titleTokens = new Set(tokens(`${pageJobTitle} ${pageTitle} ${u.pathname.replace(/[-_/]+/g, " ")}`));

  const rows = await sql`select j.id, j.title, c.name as company, j.url, j.apply_url, j.stage, j.platform, j.priority, j.updated_at from jobs j join companies c on c.id=j.company_id
    where not j.archived and j.stage in ('saved','verify','tailoring','ready','blocked','applied') limit 2000`;

  // Check if Vishal recently clicked Apply on a job in Company Records (within 10 minutes).
  let recentClickJobId: string | null = null;
  try {
    const [click] = await sql`select value from app_settings where key = 'last_apply_click'`;
    const v = click?.value as { job_id?: string; clicked_at?: string } | undefined;
    if (v?.job_id && v.clicked_at && Date.now() - Date.parse(v.clicked_at) <= 10 * 60 * 1000) {
      recentClickJobId = v.job_id;
    }
  } catch { /* ignore */ }

  const ext = [...new Set([...(u.pathname.match(/\d{6,}/g) ?? []), ...(reqId.length >= 6 ? [reqId] : [])])];

  const scoredAll = rows.map((r) => {
    const links = [r.url, r.apply_url].filter(Boolean).map((x: string) => bare(x));
    let s = links.includes(bare(u.href)) ? 100 : 0;
    if (!s && ext.some((e) => links.some((l) => l.includes(e)))) s = 90;

    const compClean = cleanCompany(String(r.company));
    const compCompact = compact(String(r.company));
    const compWords = compClean.split(/\s+/).filter((w) => w.length >= 3);
    let companyMatched = false;

    if (compCompact.length >= 3) {
      if ((pageCompanyCompact && (pageCompanyCompact === compCompact || pageCompanyCompact.includes(compCompact) || compCompact.includes(pageCompanyCompact))) ||
          (hostCompanyCompact && hostCompanyCompact.length >= 3 && (hostCompanyCompact === compCompact || hostCompanyCompact.includes(compCompact) || compCompact.includes(hostCompanyCompact)))) {
        s += 55;
        companyMatched = true;
      } else if (compClean.length >= 4 && text.includes(compClean)) {
        s += 45;
        companyMatched = true;
      } else if (compWords[0] && compWords[0].length >= 4 && new RegExp(`\\b${compWords[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text)) {
        s += 32;
        companyMatched = true;
      }
    }

    const tw = tokens(String(r.title));
    const titleHits = tw.filter((w) => titleTokens.has(w)).length;
    const titleRatio = tw.length ? titleHits / tw.length : 0;
    s += Math.min(35, titleHits * 7 + (titleRatio >= 0.6 && titleHits >= 2 ? 12 : 0));

    if (r.stage === "ready" || r.stage === "tailoring") s += 6;

    return { id: r.id, title: r.title, company: r.company, stage: r.stage, platform: r.platform, score: s, companyMatched };
  });

  // Only apply the recent-click hint if no OTHER company strongly matched this page.
  const strongOtherCompany = scoredAll.some((r) => r.companyMatched && r.id !== recentClickJobId && r.score >= 55);
  if (recentClickJobId && !strongOtherCompany) {
    const clicked = scoredAll.find((r) => r.id === recentClickJobId);
    if (clicked) {
      clicked.score += clicked.companyMatched ? 30 : 45;
    }
  }

  const scored = scoredAll
    .filter((r) => r.score >= 35)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  const top = scored[0];
  const second = scored[1];
  const confident = Boolean(
    top && (
      top.score >= 85 ||
      (top.companyMatched && top.score >= 60 && (!second || top.score - second.score >= 18))
    ),
  );

  // Also include recent Ready/Tailoring jobs so the extension picker always offers 1-click selection.
  const matchedIds = new Set(scored.map((r) => r.id));
  const readyJobs = rows
    .filter((r) => (r.stage === "ready" || r.stage === "tailoring") && !matchedIds.has(r.id))
    .sort((a, b) => ((a.priority ?? 9) - (b.priority ?? 9)) || (Date.parse(String(b.updated_at ?? 0)) - Date.parse(String(a.updated_at ?? 0))))
    .slice(0, 15)
    .map((r) => ({ id: r.id, title: r.title, company: r.company, stage: r.stage, platform: r.platform, score: 0 }));

  return NextResponse.json({
    matches: scored.map(({ companyMatched: _cm, ...rest }) => rest), // eslint-disable-line @typescript-eslint/no-unused-vars
    ready_jobs: readyJobs,
    confident,
  });
}

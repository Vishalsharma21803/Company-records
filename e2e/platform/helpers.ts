import { randomBytes } from "node:crypto";
import { expect, request, type APIRequestContext } from "@playwright/test";
export const BASE = `http://localhost:${process.env.E2E_PORT || 3101}`;
export const PASSWORD = "correct horse battery";
export async function owner() {
  const c = await request.newContext({ baseURL: BASE });
  expect((await c.post("/api/login", { data: { username: process.env.E2E_USER, password: process.env.E2E_PASS } })).ok()).toBe(true);
  return c;
}
export async function newUser(from: APIRequestContext, name: string) {
  const { code } = await (await from.post("/api/people", { data: { note: name } })).json();
  const c = await request.newContext({ baseURL: BASE }); const username = `${name}.${randomBytes(3).toString("hex")}`;
  const r = await c.post("/api/signup", { data: { code, username, name, password: PASSWORD } });
  expect(r.status(), await r.text()).toBe(200);
  return { c, username, code };
}
export async function pluginFor(c: APIRequestContext) {
  const { token } = await (await c.post("/api/tokens", { data: { name: "test" } })).json();
  const bare = await request.newContext({ baseURL: BASE });
  const rpc = async (method: string, params: object) => bare.post("/api/mcp", { headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method, params } });
  const call = async (name: string, args: object = {}) => {
    const r = await rpc("tools/call", { name, arguments: args }); expect(r.status()).toBe(200);
    const j = await r.json(); const text: string = j.result?.content?.[0]?.text ?? JSON.stringify(j.error); let data: any = text; try { data = JSON.parse(text); } catch { /* plain text */ } // eslint-disable-line @typescript-eslint/no-explicit-any
    return { error: !!j.result?.isError || !!j.error, text, data };
  };
  return { token: token as string, rpc, call };
}
export const RESUME = { name: "Asha Rao", headline: "Digital marketing executive", email: "asha@example.com", city: "Pune", links: [{ label: "LinkedIn", url: "https://www.linkedin.com/in/asha-example" }], summary: "",
  experience: [{ title: "Marketing Executive", org: "Bright Foods", start: "Jan 2024", end: "Present", points: ["Ran Google Ads campaigns with a budget of ₹3 lakh a month", "Grew the newsletter from 2,000 to 5,500 readers in one year", "Wrote weekly SEO articles"] }, { title: "Marketing Intern", org: "Kite Studio", start: "Jun 2023", end: "Dec 2023", points: ["Scheduled Instagram posts for 4 clients"] }],
  education: [{ title: "BBA", org: "Pune University", start: "2020", end: "2023" }], skills: [{ group: "Marketing", items: ["Google Ads", "SEO", "Email marketing", "Canva"] }] };
export const RULES = { roles: ["Marketing Executive", "Digital Marketing Specialist"], skills_know: [{ name: "Google Ads", aliases: ["AdWords"] }, { name: "SEO", aliases: [] }], skills_learning: ["HubSpot"], skills_never: ["Photoshop"], experience_total_months: 36, experience_fulltime_months: 29, max_years_asked: 4, countries: ["IN"], jobs_per_day: 4 };
export const job = (n: number, extra: object = {}) => ({ url: `https://jobs.example.com/view/${n}`, title: `Marketing Executive ${n}`, company: `Company ${n}`, platform: "Career site", description: `We need a marketing executive. ${"You will plan and run Google Ads and SEO work for our brands. ".repeat(8)} 2+ years of marketing experience required.`,
  open: { status: "open", evidence: "listed on the employer's live Lever board", checked_at: new Date().toISOString() }, min_years: 2, verdict: "fit", reason: "Google Ads and SEO are the main duties and both are proven in the résumé.", quote: "2+ years of marketing experience required", match_pct: 88, skills_matched: ["Google Ads", "SEO"], skills_missing: [], ...extra });

import "./test-database";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, request, test } from "@playwright/test";
import { BASE, PASSWORD, RULES, job, newUser, owner, pluginFor } from "./helpers";
import { clientFor, sql } from "../../src/lib/db";

const files = (glob: string) => execFileSync("git", ["ls-files", "-co", "--exclude-standard", glob], { encoding: "utf8" }).split("\n").filter(Boolean);

test("every route and page is tied to a signed-in user", () => {
  const open = new Set(["src/app/api/login/route.ts", "src/app/api/logout/route.ts", "src/app/api/signup/route.ts"]);
  const routes = files("src/app/api/**/route.ts").filter((f) => !open.has(f));
  expect(routes.length).toBeGreaterThan(35);
  for (const f of routes) {
    const s = readFileSync(f, "utf8");
    expect(s, `${f} exports an unwrapped handler`).not.toMatch(/export async function (GET|POST|PUT|PATCH|DELETE)/);
    for (const m of s.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = (.*)/g)) expect(m[2], f).toMatch(/^with(User|Extension|Plugin)\(|^\(\) => new Response\(null/);
  }
  for (const f of files("src/app/**/page.tsx").concat(["src/app/(home)/page.tsx"])) if (!/login|signup/.test(f)) expect(readFileSync(f, "utf8"), f).toContain("export default userPage(");
});
test("the owner's server keys are read only where the owner is checked, and no result is shared in memory", () => {
  const allowed: Record<string, string[]> = { "src/lib/mail-account.ts": ["GMAIL_ADDRESS", "GMAIL_APP_PASSWORD"], "src/lib/user-page.tsx": ["SLACK_THREAD_URL"], "src/lib/platform.ts": ["APP_USERNAME"], "src/lib/dot-queue.ts": ["DOT_QUEUE_SECRET"], "src/lib/session-response.ts": ["NODE_ENV", "INSECURE_COOKIE"],
    "src/lib/crypto-box.ts": ["DOT_QUEUE_SECRET", "SETTINGS_SECRET", "SESSION_SECRET"], "src/lib/auth.ts": ["SESSION_SECRET", "APP_USERNAME", "APP_PASSWORD"], "src/lib/outreach.ts": ["OUTREACH_DAILY_CAP"] };
  for (const f of files("src/**/*.ts").concat(files("src/**/*.tsx"))) {
    const s = readFileSync(f, "utf8");
    for (const m of s.matchAll(/process\.env\.(\w+)/g)) expect(allowed[f] ?? [], `${f} reads ${m[1]}`).toContain(m[1]);
    if (/^src\/(app\/api|lib)\//.test(f) && !/gmail-sync-client|platform\.ts|resume-pdf/.test(f)) expect(s, `${f} keeps something between requests`).not.toMatch(/^let /m);
  }
});
test("a query without a signed-in user fails instead of reading somebody's data", async () => {
  expect(() => sql`select 1`).toThrow(/No signed-in user/); expect(() => sql.begin).toThrow(/No signed-in user/);
  for (const bad of ["public", "u_0123456789ab", "test", "test_plat_u_zz", "test_plat_u_0123456789ab; drop"]) expect(() => clientFor(bad)).toThrow(/Unknown workspace/);
});

test("two people never see each other's data, by any door", async () => {
  const boss = await owner(), a = await newUser(boss, "asha"), b = await newUser(boss, "ben");
  const pa = await pluginFor(a.c), pb = await pluginFor(b.c);
  expect((await (await a.c.get("/api/jobs")).json())).toEqual([]);                      // a new account starts empty, not with the owner's jobs
  expect((await (await boss.get("/api/jobs")).json()).length).toBeGreaterThan(5);
  const id = (await (await a.c.post("/api/jobs", { data: { url: "https://jobs.example.com/a/1", company: "Acme", title: "Secret role" } })).json()).id;
  const ownerJob = (await (await boss.get("/api/jobs")).json())[0].id;
  await a.c.post("/api/tasks", { data: { instruction: "asha private instruction" } });
  await a.c.put("/api/settings", { data: { profile: { full_name: "Asha Private", phone: "999" } } });
  await a.c.put("/api/rules", { data: RULES });
  await a.c.put("/api/settings/keys", { data: { provider: "gemini", key: "asha-gemini-key-1234" } });
  const form = { file: { name: "asha.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 asha") } };
  const resume = (await (await a.c.post(`/api/jobs/${id}/resumes`, { multipart: form })).json()).id;
  const ref = (await (await a.c.post(`/api/jobs/${id}/referrals`, { data: { name: "Asha Contact" } })).json()).id;
  expect(resume).toBeTruthy(); expect(ref).toBeTruthy();

  for (const [who, c] of [["ben", b.c], ["owner", boss]] as const) {
    for (const [method, url, data] of [["get", `/api/jobs/${id}`], ["patch", `/api/jobs/${id}`, { notes: "x" }], ["get", `/api/resumes/${resume}`], ["patch", `/api/referrals/${ref}`, { status: "sent" }], ["post", `/api/jobs/${id}/referrals`, { name: "z" }]] as const) {
      const r = await c[method](url, data ? { data } : undefined); expect(r.status(), `${who} ${method} ${url}`).toBe(404);
    }
    expect(JSON.stringify(await (await c.get("/api/jobs")).json())).not.toContain("Secret role");
    expect(await (await c.get("/api/tasks")).text()).not.toContain("asha private");
    const settings = await (await c.get("/api/settings")).text(); expect(settings).not.toContain("Asha Private"); expect(settings).not.toContain("1234");
    expect((await (await c.get("/api/rules")).json()).rules.roles).toEqual([]);
  }
  for (const c of [a.c, b.c]) expect((await c.get(`/api/jobs/${ownerJob}`)).status()).toBe(404);
  expect((await pb.call("get_job", { job_id: id })).text).toBe("Job not found."); expect((await pb.call("update_job", { job_id: id, note: "x" })).error).toBe(true);
  expect((await pa.call("get_job", { job_id: id })).data.title).toBe("Secret role"); expect((await pb.call("get_profile")).text).not.toContain("Asha"); expect((await pb.call("next_task")).text).toBe("No instructions waiting.");
  // both at once: 40 mixed requests, each must answer for its own person
  await b.c.put("/api/settings", { data: { profile: { full_name: "Ben Private" } } });
  const mixed = await Promise.all(Array.from({ length: 40 }, async (_, i) => { const mine = i % 2 ? a : b; const r = await (await mine.c.get("/api/settings")).json(); return r.profile.full_name === (i % 2 ? "Asha Private" : "Ben Private"); }));
  expect(mixed.filter(Boolean).length).toBe(40);
  expect((await a.c.delete(`/api/tokens?id=${(await (await b.c.get("/api/tokens")).json()).tokens[0].id}`)).status()).toBe(404);
});

test("nobody gets the owner's keys, Gmail, Slack link or AI", async () => {
  const boss = await owner(), u = await newUser(boss, "nokeys");
  expect((await (await boss.get("/api/settings")).json()).keys.gemini.from).toBe("server"); // the made-up owner key is really there
  const s = await (await u.c.get("/api/settings")).json();
  expect(Object.values(s.keys as Record<string, { set: boolean }>).every((k) => !k.set)).toBe(true); expect(s.ai.provider).not.toContain("dot");
  expect((await (await u.c.get("/api/settings/gmail")).json()).address).toBeNull(); expect((await (await boss.get("/api/settings/gmail")).json()).address).toBe("owner-secret@example.com");
  expect((await u.c.post("/api/emails/sync")).status()).toBe(503);
  await u.c.put("/api/settings", { data: { profile: { full_name: "No Keys", resume_facts: "Marketing executive for three years at Bright Foods." } } });
  const t = await u.c.post("/api/settings/test"); expect(t.status()).toBe(502); expect(await t.text()).toContain("No API key saved");
  await u.c.put("/api/settings", { data: { ai: { provider: "dot-claude", model: "sonnet", reasoning: "low" } } });
  expect(await (await u.c.post("/api/settings/test")).text()).toContain("only for the dashboard owner");
  expect((await u.c.get("/api/outreach/settings").then((r) => r.json())).mode).toBe("capture");
  for (const p of ["/", "/board", "/inbox", "/outreach", "/sources", "/settings"]) { const r = await u.c.get(p); expect(r.status(), p).toBe(200); const html = await r.text(); for (const x of ["owner-secret", "Vishal", "LPU"]) expect(html, `${p} shows ${x}`).not.toContain(x); }
  expect((await u.c.get("/api/people")).status()).toBe(403); expect((await u.c.post("/api/people", { data: {} })).status()).toBe(403);
});

test("invites work once; passwords, tokens and turned-off accounts are honoured", async () => {
  const boss = await owner(), u = await newUser(boss, "cara"), p = await pluginFor(u.c);
  const again = await request.newContext({ baseURL: BASE });
  expect((await again.post("/api/signup", { data: { code: u.code, username: "someone", name: "", password: PASSWORD } })).status()).toBe(403);
  const { code } = await (await boss.post("/api/people", { data: { note: "x" } })).json();
  expect((await again.post("/api/signup", { data: { code, username: "shorty", name: "", password: "short" } })).status()).toBe(400);
  for (const name of [u.username, process.env.E2E_USER!]) expect((await again.post("/api/signup", { data: { code, username: name, name: "", password: PASSWORD } })).status()).toBe(409);
  const both = await Promise.all(["race1", "race2"].map(async (n) => (await (await request.newContext({ baseURL: BASE })).post("/api/signup", { data: { code, username: `${n}.${Date.now()}`, name: "", password: PASSWORD } })).status()));
  expect(both.sort()).toEqual([200, 403]); // the failed tries above didn't use it up, and two people can't share it
  expect((await again.post("/api/login", { data: { username: u.username, password: "wrong wrong wrong" } })).status()).toBe(401);
  expect((await again.post("/api/login", { data: { username: u.username.toUpperCase(), password: PASSWORD } })).status()).toBe(200);
  expect((await u.c.put("/api/account", { data: { current: PASSWORD, next: "another long password" } })).status()).toBe(200);
  expect((await again.get("/api/jobs")).status()).toBe(401); expect((await u.c.get("/api/jobs")).status()).toBe(200); // other devices out, this one stays
  // extension token: only for the extension; plugin token: only for the plugin
  const ext = (await (await u.c.post("/api/settings/token", { data: { name: "chrome" } })).json()).token; const bare = await request.newContext({ baseURL: BASE });
  expect((await bare.get("/api/autofill/profile", { headers: { authorization: `Bearer ${ext}` } })).status()).toBe(200);
  expect((await bare.get("/api/autofill/profile", { headers: { authorization: `Bearer ${p.token}` } })).status()).toBe(401);
  for (const h of [undefined, `Bearer ${ext}`, "Bearer crp_wrong"]) expect((await bare.post("/api/mcp", { headers: h ? { authorization: h } : {}, data: {} })).status()).toBe(401);
  expect((await u.c.post("/api/mcp", { data: {} })).status()).toBe(401); // a browser session is not enough
  const me = (await (await boss.get("/api/people")).json()).users.find((x: { username: string }) => x.username === u.username);
  await boss.patch("/api/people", { data: { id: me.id, disabled: true } });
  expect((await u.c.get("/api/jobs")).status()).toBe(401); expect((await p.rpc("tools/list", {})).status()).toBe(401); expect((await bare.get("/api/autofill/profile", { headers: { authorization: `Bearer ${ext}` } })).status()).toBe(401);
  expect((await again.post("/api/login", { data: { username: u.username, password: "another long password" } })).status()).toBe(401);
  // forged cookies
  for (const c of [`u%3A${me.id}%3A1.9999999999.x`, `${process.env.E2E_USER}.9999999999.AAAA`]) expect((await bare.get("/api/jobs", { headers: { cookie: `cr_session=${c}` } })).status()).toBe(401);
  let last = 0; for (let i = 0; i < 11; i++) last = (await bare.post("/api/login", { data: { username: "guess.me", password: "nope nope nope" } })).status(); expect(last).toBe(429);
});
void job;

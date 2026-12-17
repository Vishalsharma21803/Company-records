/* eslint-disable @typescript-eslint/no-explicit-any -- test code reads untyped page globals (DotCore, __state, chrome stubs) */
/* Runs the real extension scripts (core.js + content.js) inside a page with a stubbed chrome.* API, exactly as the service worker would drive them. */
import type { Page, Frame } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const EXT = path.join(__dirname, "..");
export const PROFILE = JSON.parse(fs.readFileSync(path.join(__dirname, "profile.fixture.json"), "utf8"));
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");

/** Background stub, installed in every frame. The top frame owns the log; child frames forward to it. */
function stub({ profile, pdf }: { profile: unknown; pdf: string }) {
  const T = window.top as any; const me = window as any;
  me.__listeners = [];
  if (window === window.top) { T.__frames = []; T.__rows = {}; T.__questions = []; T.__log = []; T.__profile = profile; T.__pdf = pdf; }
  const fake = (q: any) => {
    const t = String(q.question).toLowerCase();
    if (q.options?.length) {
      const no = q.options.find((o: string) => /^no\b/i.test(o)); const yes = q.options.find((o: string) => /^yes\b/i.test(o));
      if (/previously|relative|family member|license|certification|two-wheeler|live in|reside|subject to/.test(t) && no) return no;
      return yes || q.options[0];
    }
    const a = `Test answer: ${q.question}`.slice(0, q.max_length || 400);
    return a;
  };
  const deliver = (w: any, msg: any) => new Promise((res) => { const ls = w.__listeners || []; if (!ls.length) return res(null); ls[0](msg, {}, res); });
  const bg = async (msg: any) => {
    const fid = T.__frames.indexOf(me);
    T.__log.push(msg.cmd);
    switch (msg.cmd) {
      case "session": return { ok: true, profile: T.__profile, jobId: "11111111-1111-4111-8111-111111111111", matches: [{ id: "11111111-1111-4111-8111-111111111111", company: "Sifars Labs", title: "Software Engineer", platform: "LinkedIn" }], confident: true };
      case "answers":
        T.__questions.push(...msg.questions);
        if (T.__answerGate) await T.__answerGate;
        if (typeof T.__answerOverride === "function") return T.__answerOverride(msg);
        return { answers: msg.questions.map((q: any) => ({ id: q.id, answer: fake(q) })) };
      case "resume": return { ok: true, base64: T.__pdf, filename: "vishal_sharma_sifars.pdf", label: "Tailored for Sifars Labs", source: "job" };
      case "report": T.__rows[fid] = msg.rows; await deliver(T, { cmd: "rows", frameId: fid, rows: msg.rows }); return { ok: true };
      case "broadcast": for (const w of T.__frames) await deliver(w, msg.payload); return { ok: true };
      case "toFrame": await deliver(T.__frames[msg.frameId], msg.payload); return { ok: true };
      case "applied": T.__applied = msg.jobId; return { ok: true, changed: true, stage: "applied" };
      case "capture": return { ok: true, count: 0 };
      default: return { ok: true };
    }
  };
  T.__frames.push(me);
  me.chrome = { runtime: { lastError: undefined, sendMessage(msg: any, cb?: (r: unknown) => void) { bg(msg).then((r) => cb?.(r)); }, onMessage: { addListener(fn: any) { me.__listeners.push(fn); } } } };
}

/** Serve a fixture file at https://<host>/<name> (plus sibling assets such as widgets.js). Nothing else loads. */
export async function serve(page: Page, file: string, host: string) {
  const dir = path.dirname(file);
  await page.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (u.hostname !== host) return r.abort();
    const f = u.pathname === "/apply" ? file : path.join(dir, path.basename(u.pathname));
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" });
    return r.fulfill({ contentType: f.endsWith(".js") ? "application/javascript" : "text/html", body: fs.readFileSync(f) });
  });
  await page.goto(`https://${host}/apply`, { waitUntil: "load" });
}

/** Inject the extension into every frame (like chrome.scripting.executeScript allFrames) and press Start. */
export async function startExtension(page: Page, holdAnswers = false, profileOverride: Record<string, unknown> | null = null) {
  // like the extension: every frame we can script; cross-origin third-party frames (captchas) get their own isolated copy, which the guard in content.js skips
  const top = new URL(page.url()).origin;
  const frames = page.frames().filter((f) => { try { const u = new URL(f.url()); return f === page.mainFrame() || u.origin === top || f.url() === "about:srcdoc"; } catch { return false; } });
  for (const f of frames) await f.evaluate(stub, { profile: profileOverride ? { ...PROFILE, ...profileOverride } : PROFILE, pdf: PDF });
  if (holdAnswers) await page.evaluate(() => {
    const w = window as any;
    w.__answerGate = new Promise<void>((resolve) => { w.__releaseAnswer = resolve; });
  });
  for (const f of frames) { await f.addScriptTag({ path: path.join(EXT, "core.js") }); await f.addScriptTag({ path: path.join(EXT, "content.js") }); }
  // background.js sends {cmd:"start"} to all frames; the top frame mounts the panel
  for (const f of frames) await f.evaluate((hold) => {
    const started = new Promise((res) => (window as any).__listeners[0]({ cmd: "start" }, {}, res));
    if (!hold) return started;
  }, holdAnswers);
  if (!holdAnswers) await settle(page);
}

export async function settle(page: Page) {
  let stable = 0;
  for (let i = 0; i < 120 && stable < 4; i++) {
    await page.waitForTimeout(250);
    const busy = await Promise.all(page.frames().map((f: Frame) => f.evaluate(() => { const S = (globalThis as any).__dotApply; return !!S && (S.busy || S.items.some((x: any) => x.ui === "pending")); }).catch(() => false)));
    stable = busy.some(Boolean) ? 0 : stable + 1;
  }
}

export type Row = { idx: number; label: string; status: string; value: string; note: string; source: string; kind: string | null };
export async function rows(page: Page): Promise<Row[]> { return page.evaluate(() => Object.values((window as any).__rows).flat() as never); }
export async function state(page: Page, frame?: Frame) { return (frame ?? page.mainFrame()).evaluate(() => ({ ...(window as any).__state })); }
export async function questions(page: Page): Promise<{ question: string; options: string[] | null }[]> { return page.evaluate(() => (window as any).__questions); }
export async function clicked(page: Page): Promise<string[]> { return (await Promise.all(page.frames().map((f) => f.evaluate(() => (window as any).__clicked || []).catch(() => [])))).flat(); }

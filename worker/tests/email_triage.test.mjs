// node --test worker/tests/email_triage.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTask, companyMatches, extractLinks, nextStage, parseVerdict, resolveTriageJobId, stageKind, storageForCategory } from "../email_triage_lib.mjs";
import { judge } from "../email_triage.mjs";

const links = ["https://www.hackerrank.com/test/abc123", "https://calendly.com/acme/30min"];

test("a valid verdict is kept, an invented link is dropped", () => {
  const v = parseVerdict('Sure: {"category":"action","kind":"assessment","company_name":"Acme","summary":"HackerRank OA, 90 min.","due":"10 Dec 2026, 11:59 PM IST","link":"https://www.hackerrank.com/test/abc123"}', links);
  assert.deepEqual(v, { category: "action", kind: "assessment", company_name: "Acme", summary: "HackerRank OA, 90 min.", due: "10 Dec 2026, 11:59 PM IST", link: links[0] });
  const made = parseVerdict('{"category":"action","kind":"interview","summary":"x","due":null,"link":"https://evil.example/phish"}', links);
  assert.equal(made.link, null);
  assert.equal(made.company_name, null);
});
test("noise emails strip heavy HTML and trim body text for storage safety", () => {
  const big = "x".repeat(5000);
  const trimmed = storageForCategory("noise", big, "<html>big promo</html>");
  assert.equal(trimmed.bodyHtml, null);
  assert.equal(trimmed.bodyText.length, 2000);
  const kept = storageForCategory("action", big, "<p>interview</p>");
  assert.equal(kept.bodyHtml, "<p>interview</p>");
  assert.equal(kept.bodyText.length, 5000);
});
test("bad model output throws, so the email stays visible and is retried", () => {
  assert.throws(() => parseVerdict("no json here", links));
  assert.throws(() => parseVerdict('{"category":"urgent","kind":"other"}', links));
  assert.equal(parseVerdict('{"category":"update","kind":"weird","summary":"","due":"null","link":null}', links).kind, "other");
  assert.equal(parseVerdict('{"category":"update","kind":"rejection","summary":"","due":"null","link":null}', links).due, null);
});
test("stage moves are forward-only and never undo an offer", () => {
  assert.equal(nextStage("applied", "interview"), "interview");
  assert.equal(nextStage("applied", "take_home"), "screening");
  assert.equal(nextStage("interview", "assessment"), null);
  assert.equal(nextStage("interview", "rejection"), "rejected");
  assert.equal(nextStage("offer", "rejection"), null);
  assert.equal(nextStage("applied", "recruiter_request"), null);
  assert.equal(stageKind("take_home"), "assessment");
  assert.equal(stageKind("shortlisted"), "other");
});
test("links: unsubscribe/tracking images are skipped, html entities decoded", () => {
  const got = extractLinks('<a href="https://x.com/a?b=1&amp;c=2">t</a><a href="https://x.com/unsubscribe">u</a><img src="https://x.com/p.png">', "see https://calendly.com/acme/30min.");
  assert.deepEqual(got, ["https://x.com/a?b=1&c=2", "https://calendly.com/acme/30min"]);
});
test("the email is passed as data with its links and body", () => {
  const t = buildTask({ from_name: "Priya", from_addr: "priya@acme.com", subject: "Interview", received_at: "2026-12-07T05:00:00Z", body_text: "Pick a slot https://calendly.com/acme/30min", company: "Acme", job_title: "SDE" });
  assert.match(t, /FROM: Priya <priya@acme.com>/); assert.match(t, /JOB IT WAS MATCHED TO: Acme - SDE/); assert.match(t, /LINKS:\nhttps:\/\/calendly.com\/acme\/30min/);
});
test("Antigravity first, Gemini only when it fails", async () => {
  const email = { from_addr: "a@b.com", subject: "s", body_text: "b" };
  const ok = await judge(email, { agy: async () => '{"category":"receipt","kind":"receipt","summary":"","due":null,"link":null}', gemini: async () => { throw new Error("not called"); } });
  assert.equal(ok.by, "antigravity"); assert.equal(ok.category, "receipt");
  const fb = await judge(email, { agy: async () => { throw new Error("down"); }, gemini: async () => '{"category":"noise","kind":"other","summary":"","due":null,"link":null}' });
  assert.equal(fb.by, "gemini"); assert.equal(fb.category, "noise");
});
test("companyMatches never matches stop-word-only names like Solutions India", () => {
  assert.equal(companyMatches("ApexElement", "Solutions India Pvt. Ltd"), false);
  assert.equal(companyMatches("Mercor", "Solutions India"), false);
  assert.equal(companyMatches("micro1", "Solutions India"), false);
  assert.equal(companyMatches("GSPANN Technologies", "Mongodb"), false);
  assert.equal(companyMatches("Kenpath", "Kenpath Technologies"), true);
});
test("resolveTriageJobId unlinks noise and mismatched pre-linked companies", () => {
  assert.equal(resolveTriageJobId({ currentJobId: "job-google", currentCompany: "Google", category: "noise", companyName: "Foundit", matchedJobId: null }), null);
  assert.equal(resolveTriageJobId({ currentJobId: "job-mongo", currentCompany: "Mongodb", category: "update", companyName: "GSPANN Technologies", matchedJobId: "job-gspann" }), "job-gspann");
  assert.equal(resolveTriageJobId({ currentJobId: "job-mongo", currentCompany: "Mongodb", category: "update", companyName: "GSPANN Technologies", matchedJobId: null }), null);
  assert.equal(resolveTriageJobId({ currentJobId: "job-kenpath", currentCompany: "Kenpath Technologies", category: "action", companyName: "Kenpath", matchedJobId: null }), "job-kenpath");
});

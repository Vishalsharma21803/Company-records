// Apply Assistant settings: profile, AI choice, provider keys (AES-GCM encrypted), extension token (hashed).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sql } from "./db";
import { tenant } from "./tenant";
import { createToken, listTokens, revokeToken } from "./platform";
import { EMPTY_APPLICATION_PROFILE, type ApplicationProfile } from "./application-profile";
import { mergeScraper, type ScraperHealth, type ScraperSettings } from "./scraper-settings";

export const API_PROVIDERS = ["gemini", "anthropic", "openai", "opencode"] as const;
export const DOT_PROVIDERS = ["dot-claude", "dot-codex", "dot-antigravity"] as const;
export const PROVIDERS = [...DOT_PROVIDERS, ...API_PROVIDERS] as const;
export type DotProvider = (typeof DOT_PROVIDERS)[number];
export const isDot = (p: string): p is DotProvider => (DOT_PROVIDERS as readonly string[]).includes(p);
/** Models each dot-computer engine accepts. Claude and Antigravity pick a model; Codex uses its own default. */
export const DOT_MODELS: Record<DotProvider, string[]> = {
  "dot-claude": ["sonnet", "haiku", "opus"],
  "dot-codex": ["default"],
  "dot-antigravity": [
    "default",
    "gemini-4-neon-low",
    "gemini-4-neon-medium",
    "gemini-4-neon-high",
    "gemini-4-neon-xhigh",
    "gemini-4-carbon-low",
    "gemini-4-carbon-medium",
    "gemini-4-carbon-high",
    "gemini-4-hydrogen-low",
    "gemini-4-hydrogen-medium",
    "gemini-4-hydrogen-high",
    "gemini-4-hydrogen-xhigh",
    "claude-sonnet-5-5-low",
    "claude-sonnet-5-5-medium",
    "claude-sonnet-5-5-high",
    "claude-opus-5-5-low",
    "claude-opus-5-5-medium",
    "claude-opus-5-5-high",
  ],
};
export type ApiProvider = (typeof API_PROVIDERS)[number];
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<Provider, string> = { gemini: "Google Gemini", anthropic: "Anthropic Claude", openai: "OpenAI", opencode: "OpenCode Zen", "dot-claude": "dot computer · Claude", "dot-codex": "dot computer · ChatGPT (Codex)", "dot-antigravity": "dot computer · Antigravity" };
export const ENV_KEY: Record<ApiProvider, string> = { gemini: "GEMINI_API_KEY", anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", opencode: "OPENCODE_API_KEY" };
export const REASONING = ["off", "low", "medium", "high"] as const;
export type Reasoning = (typeof REASONING)[number];

export type Profile = ApplicationProfile & {
  full_name: string; email: string; phone: string; city: string; linkedin: string; github: string; portfolio: string; resume_link: string;
  college: string; degree: string; graduation_year: string; cgpa: string;
  current_company: string; current_title: string; current_title_since: string; total_experience: string;
  notice_period: string; earliest_joining: string; current_ctc: string; expected_ctc: string; expected_ctc_only_when_asked: boolean;
  relocation: string; work_authorization: string; needs_sponsorship: string; gender: string; disability: string;
  why_change: string; extra_notes: string; resume_facts: string;
};
export const EMPTY_PROFILE: Profile = {
  ...EMPTY_APPLICATION_PROFILE,
  full_name: "", email: "", phone: "", city: "", linkedin: "", github: "", portfolio: "", resume_link: "",
  college: "", degree: "", graduation_year: "", cgpa: "",
  current_company: "", current_title: "", current_title_since: "", total_experience: "",
  notice_period: "", earliest_joining: "", current_ctc: "", expected_ctc: "", expected_ctc_only_when_asked: true,
  relocation: "", work_authorization: "", needs_sponsorship: "", gender: "", disability: "",
  why_change: "", extra_notes: "", resume_facts: "",
};
export type AIChoice = { provider: Provider; model: string; reasoning: Reasoning };
export const DEFAULT_AI = { provider: "dot-claude", model: "sonnet", reasoning: "low" } satisfies AIChoice;
/** Gemini models tried in order when the chosen AI fails or Gemini is overloaded. */
export const GEMINI_FALLBACKS = ["gemini-flash-lite-latest", "gemini-3-flash-preview", "gemini-3.5-flash"];

// One query for all settings. Parallel queries through the Supabase pooler can stall (pipelining), so callers read once.
export async function allSettings(): Promise<Record<string, unknown>> {
  const rows = await sql`select key, value from app_settings`;
  return Object.fromEntries(rows.map((r) => [String(r.key), r.value]));
}
async function getSetting<T>(key: string, all?: Record<string, unknown>): Promise<T | undefined> {
  return ((all ?? (await allSettings()))[key] as T | undefined);
}
async function setSetting(key: string, value: unknown) {
  await sql`insert into app_settings(key, value) values (${key}, ${sql.json(value as never)})
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

export async function getProfile(all?: Record<string, unknown>): Promise<Profile> { return { ...EMPTY_PROFILE, ...((await getSetting<Partial<Profile>>("profile", all)) ?? {}) }; }
export async function saveProfile(p: Partial<Profile>) {
  const clean = Object.fromEntries(Object.entries(p).filter(([k]) => k in EMPTY_PROFILE));
  await setSetting("profile", { ...(await getProfile()), ...clean });
}
export async function getScraper(all?: Record<string, unknown>): Promise<ScraperSettings> { return mergeScraper(await getSetting("scraper", all), tenant().owner); }
export async function saveScraper(s: ScraperSettings) { await setSetting("scraper", mergeScraper(s, tenant().owner)); }
export async function getScraperHealth(all?: Record<string, unknown>): Promise<ScraperHealth | null> { return (await getSetting<ScraperHealth>("scraper_health", all)) ?? null; }
export async function getAI(all?: Record<string, unknown>): Promise<AIChoice> { return { ...(tenant().owner ? DEFAULT_AI : { provider: "gemini", model: GEMINI_FALLBACKS[0], reasoning: "low" } satisfies AIChoice), ...((await getSetting<Partial<AIChoice>>("ai", all)) ?? {}) }; }
export async function saveAI(a: AIChoice) { await setSetting("ai", a); }

// ---- provider keys: never sent to the browser; stored encrypted with a key derived from SESSION_SECRET ----
import { decrypt, encrypt } from "./crypto-box";
export { decrypt, encrypt };
type KeyStore = Partial<Record<ApiProvider, { enc: string; last4: string; saved_at: string }>>;
export async function saveKey(p: ApiProvider, key: string | null) {
  const store = (await getSetting<KeyStore>("ai_keys")) ?? {};
  if (key) store[p] = { enc: encrypt(key.trim()), last4: key.trim().slice(-4), saved_at: new Date().toISOString() };
  else delete store[p];
  await setSetting("ai_keys", store);
}
export async function providerKey(p: ApiProvider): Promise<string | null> {
  const s = (await getSetting<KeyStore>("ai_keys"))?.[p];
  if (s) { try { return decrypt(s.enc); } catch { return null; } }
  return tenant().owner ? process.env[ENV_KEY[p]]?.trim() || null : null; // the server's keys are the owner's
}
export async function keyStatus(all?: Record<string, unknown>): Promise<Record<ApiProvider, { set: boolean; last4: string | null; from: "dashboard" | "server" | null }>> {
  const store = (await getSetting<KeyStore>("ai_keys", all)) ?? {};
  return Object.fromEntries(API_PROVIDERS.map((p) => {
    const s = store[p]; const env = tenant().owner ? process.env[ENV_KEY[p]]?.trim() : undefined;
    return [p, s ? { set: true, last4: s.last4, from: "dashboard" } : env ? { set: true, last4: env.slice(-4), from: "server" } : { set: false, last4: null, from: null }];
  })) as never;
}

// ---- extension tokens: several at once (one per browser), each shown once and stored as a SHA-256 hash ----
// Older single-token settings ("extension_token", "dot_extension_token") keep working and are listed too.
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
type StoredToken = { id: string; name: string; hash: string; last4: string; created_at: string };
export type TokenInfo = Omit<StoredToken, "hash">;
const LEGACY: Record<string, string> = { extension_token: "Chrome extension", dot_extension_token: "dot's browser" };
async function storedTokens(all?: Record<string, unknown>): Promise<StoredToken[]> {
  const a = all ?? (await allSettings());
  const legacy = Object.entries(LEGACY).flatMap(([key, name]) => {
    const t = a[key] as { hash?: string; last4?: string; created_at?: string } | undefined;
    return t?.hash ? [{ id: `legacy:${key}`, name, hash: t.hash, last4: t.last4 ?? "", created_at: t.created_at ?? "" }] : [];
  });
  return [...legacy, ...(((a.extension_tokens as StoredToken[] | undefined) ?? []).filter((t) => t?.hash))];
}
export async function newExtensionToken(name?: string) {
  if (!tenant().owner) return createToken("extension", name ?? "");
  const token = "cr_" + randomBytes(24).toString("base64url");
  const list = ((await getSetting<StoredToken[]>("extension_tokens")) ?? []);
  const entry: StoredToken = { id: randomBytes(8).toString("hex"), name: (name ?? "").trim().slice(0, 60) || "Chrome extension",
    hash: hash(token), last4: token.slice(-4), created_at: new Date().toISOString() };
  await setSetting("extension_tokens", [...list, entry]);
  return { token, id: entry.id };
}
export async function listExtensionTokens(all?: Record<string, unknown>): Promise<TokenInfo[]> {
  if (!tenant().owner) return listTokens("extension");
  return (await storedTokens(all)).map((t) => ({ id: t.id, name: t.name, last4: t.last4, created_at: t.created_at }));
}
export async function revokeExtensionToken(id: string) {
  if (!tenant().owner) return revokeToken(id);
  if (id.startsWith("legacy:")) {
    const key = id.slice("legacy:".length);
    if (!(key in LEGACY)) return false;
    const r = await sql`delete from app_settings where key = ${key}`; return r.count > 0;
  }
  const list = ((await getSetting<StoredToken[]>("extension_tokens")) ?? []);
  const next = list.filter((t) => t.id !== id);
  if (next.length === list.length) return false;
  await setSetting("extension_tokens", next); return true;
}
/** Owner tokens only; everyone else's are looked up in lib/platform.ts. */
export async function checkExtensionToken(header: string | null) {
  const token = header?.replace(/^Bearer\s+/i, "").trim();
  if (!token || !token.startsWith("cr_")) return false;
  const a = Buffer.from(hash(token));
  for (const t of await storedTokens()) {
    const b = Buffer.from(t.hash);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

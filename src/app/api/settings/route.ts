import { NextResponse } from "next/server";
import { z } from "zod";
import { applicationProfileSchema } from "@/lib/application-profile";
import { DOT_MODELS, isDot, EMPTY_PROFILE, PROVIDERS, PROVIDER_LABEL, REASONING, allSettings, listExtensionTokens, getAI, getProfile, getScraper, getScraperHealth, keyStatus, saveAI, saveProfile, saveScraper } from "@/lib/settings";
import { BOARDS, EXTRA_SOURCES } from "@/lib/scraper-settings";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";

async function get() {
  const all = await allSettings();
  const [profile, ai, keys, tokens, scraper, scraperHealth] = await Promise.all([getProfile(all), getAI(all), keyStatus(all), listExtensionTokens(all), getScraper(all), getScraperHealth(all)]);
  return NextResponse.json({ profile, ai, keys, tokens, scraper, scraperHealth, providers: PROVIDERS.map((p) => ({ id: p, label: PROVIDER_LABEL[p] })), reasoning: REASONING });
}
const ProfileS = z.object(Object.fromEntries(Object.entries(EMPTY_PROFILE)
  .filter(([, v]) => typeof v === "string" || typeof v === "boolean")
  .map(([k, v]) => [k, typeof v === "boolean" ? z.boolean() : z.string().max(k === "resume_facts" ? 40000 : 2000)])))
  .extend(applicationProfileSchema.shape).partial();
const AIS = z.object({ provider: z.enum(PROVIDERS), model: z.string().min(1).max(120), reasoning: z.enum(REASONING) }).refine((a) => !isDot(a.provider) || DOT_MODELS[a.provider].includes(a.model));
const ScraperS = z.object({
  default_provider: z.enum(["treg", "brightdata"]),
  treg_account: z.enum(["company", "personal"]),
  boards: z.object(Object.fromEntries(BOARDS.map((b) => [b, z.object({ provider: z.enum(["default", "treg", "brightdata"]), enabled: z.boolean() })]))),
  sources: z.object(Object.fromEntries(EXTRA_SOURCES.map((x) => [x, z.boolean()]))),
});
async function put(req: Request) {
  const body = await req.json().catch(() => ({}));
  const p = z.object({ profile: ProfileS.optional(), ai: AIS.optional(), scraper: ScraperS.optional() }).safeParse(body);
  if (!p.success) return NextResponse.json({ error: "Invalid settings" }, { status: 400 });
  if (p.data.profile) await saveProfile(p.data.profile as never);
  if (p.data.ai) await saveAI(p.data.ai);
  if (p.data.scraper) await saveScraper(p.data.scraper as never);
  return NextResponse.json({ ok: true });
}

export const GET = withUser(get);
export const PUT = withUser(put);

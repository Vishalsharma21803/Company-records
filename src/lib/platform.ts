// Accounts, invites and tokens. The owner signs in with APP_USERNAME/APP_PASSWORD; everyone else signs up with an invite code.
// If the platform tables aren't there yet, the owner's login keeps working and everything else reports "not set up".
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { OWNER_SCHEMA, PLATFORM_SCHEMA, PRIVATE_PREFIX, platformSql } from "./db";
import { tenant, type Tenant } from "./tenant";

export class AccountError extends Error { constructor(message: string, public status = 400) { super(message); } }
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const missing = (e: unknown) => ["42P01", "3F000", "42501"].includes(String((e as { code?: string })?.code));
const NOT_SET_UP = "Accounts aren’t set up on this dashboard yet.";

export function ownerTenant(): Tenant {
  return { owner: true, userId: null, username: (process.env.APP_USERNAME ?? "owner").toLowerCase(), schema: OWNER_SCHEMA };
}

// ---- passwords ----
const COST = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const derive = (pass: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(pass.normalize("NFKC"), salt, 32, COST, (e, k) => (e ? no(e) : ok(k))));
export async function hashPassword(pass: string) { const salt = randomBytes(16); return `scrypt$${salt.toString("base64")}$${(await derive(pass, salt)).toString("base64")}`; }
export async function checkPassword(pass: string, stored: string) {
  const [kind, salt, key] = stored.split("$");
  if (kind !== "scrypt" || !salt || !key) return false;
  const want = Buffer.from(key, "base64"), got = await derive(pass, Buffer.from(salt, "base64"));
  return want.length === got.length && timingSafeEqual(want, got);
}

// ---- too many wrong tries ----
const WINDOW_MIN = 15;
/** Counted per person and address (10), per address (40) and per person (100). The last is high, so a stranger can't easily lock someone out. */
const LIMITS: Record<string, number> = { both: 10, ip: 40, name: 100 };
export function attemptKeys(req: Request, username: string): string[] {
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim(), name = username.trim().toLowerCase(); // Vercel sets this header itself
  return [`both:${name}|${ip}`, `ip:${ip}`, `name:${name}`];
}
/** True when this person (or address) has failed too often. Counts nothing when accounts aren't set up. */
export async function tooManyAttempts(keys: string[]): Promise<boolean> {
  try {
    const rows = await platformSql()`select key, count(*)::int as n from attempts where key = any(${keys.map(sha)}) and at > now() - make_interval(mins => ${WINDOW_MIN}) group by key`;
    return keys.some((k) => (rows.find((r) => r.key === sha(k))?.n ?? 0) >= LIMITS[k.split(":")[0]]);
  } catch (e) { if (missing(e)) return false; throw e; }
}
export async function recordAttempt(keys: string[]) {
  try {
    const p = platformSql();
    await p`insert into attempts ${p(keys.map((k) => ({ key: sha(k) })))}`;
    await p`delete from attempts where at < now() - interval '1 day'`;
  } catch (e) { if (!missing(e)) throw e; }
}

// ---- users ----
type UserRow = { id: string; username: string; schema_name: string; session_version: number; disabled_at: Date | null };
const asTenant = (u: UserRow): Tenant => ({ owner: false, userId: u.id, username: u.username, schema: u.schema_name });

/** What goes in the signed cookie for a non-owner: "u:<id>:<version>". Changing the password raises the version and signs every device out. */
export const sessionSubject = (id: string, version: number) => `u:${id}:${version}`;
export async function tenantForSession(subject: string | null): Promise<Tenant | null> {
  if (!subject) return null;
  if (!subject.startsWith("u:")) return ownerTenant();
  const [, id, version] = subject.split(":");
  if (!/^[0-9a-f-]{36}$/.test(id ?? "")) return null;
  try {
    const [u] = await platformSql()<UserRow[]>`select id, username, schema_name, session_version, disabled_at from users where id = ${id}`;
    return u && !u.disabled_at && String(u.session_version) === version ? asTenant(u) : null;
  } catch (e) { if (missing(e)) return null; throw e; }
}

let dummy: Promise<string> | null = null;
export async function loginUser(username: string, password: string): Promise<string | null> {
  try {
    const [u] = await platformSql()<(UserRow & { password_hash: string })[]>`select id, username, schema_name, session_version, disabled_at, password_hash from users where username = ${username.trim().toLowerCase()}`;
    // The same work for an unknown name, so the answer time doesn't tell which names exist.
    const ok = await checkPassword(password, u?.password_hash ?? (await (dummy ??= hashPassword(randomUUID()))));
    return u && ok && !u.disabled_at ? sessionSubject(u.id, u.session_version) : null;
  } catch (e) { if (missing(e)) return null; throw e; }
}

export async function signup(input: { code: string; username: string; name: string; password: string }): Promise<string> {
  const username = input.username.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) throw new AccountError("Username: 3–32 letters, numbers, dots, dashes or underscores.");
  if (input.password.length < 10) throw new AccountError("Use a password with at least 10 characters.");
  if (username === ownerTenant().username) throw new AccountError("That username is taken.", 409);
  const schema = PRIVATE_PREFIX + randomBytes(6).toString("hex");
  const hash = await hashPassword(input.password);
  try {
    return await platformSql().begin(async (tx) => {
      const [invite] = await tx`update invites set used_at = now() where code_hash = ${sha(input.code.trim().toUpperCase())} and used_at is null and expires_at > now() returning id`;
      if (!invite) throw new AccountError("That invite code isn’t valid, was already used, or has expired.", 403);
      const [u] = await tx`insert into users (username, display_name, password_hash, schema_name)
        values (${username}, ${input.name.trim().slice(0, 80) || username}, ${hash}, ${schema}) returning id, session_version`;
      await tx`select ${tx(PLATFORM_SCHEMA)}.create_workspace(${schema})`;
      await tx`update invites set used_by = ${u.id} where id = ${invite.id}`;
      return sessionSubject(u.id, u.session_version);
    }) as string;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new AccountError("That username is taken.", 409);
    if (missing(e)) throw new AccountError(NOT_SET_UP, 503);
    throw e;
  }
}

export async function changePassword(current: string, next: string): Promise<string> {
  const me = tenant();
  if (me.owner) throw new AccountError("The owner’s password is set on the server.");
  if (next.length < 10) throw new AccountError("Use a password with at least 10 characters.");
  const p = platformSql();
  const [u] = await p`select password_hash from users where id = ${me.userId}`;
  if (!u || !(await checkPassword(current, u.password_hash))) throw new AccountError("Your current password isn’t right.", 403);
  const [r] = await p`update users set password_hash = ${await hashPassword(next)}, session_version = session_version + 1 where id = ${me.userId} returning id, session_version`;
  return sessionSubject(r.id, r.session_version);
}

// ---- owner only: invites and people ----
function ownerOnly() { if (!tenant().owner) throw new AccountError("Only the owner can do this.", 403); }
const CODE = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export async function createInvite(note: string, days = 7) {
  ownerOnly();
  const code = Array.from({ length: 3 }, () => Array.from(randomBytes(4), (b) => CODE[b % CODE.length]).join("")).join("-");
  try {
    await platformSql()`insert into invites (code_hash, last4, note, expires_at) values (${sha(code)}, ${code.slice(-4)}, ${note.trim().slice(0, 80) || null}, now() + make_interval(days => ${days}))`;
  } catch (e) { if (missing(e)) throw new AccountError(NOT_SET_UP, 503); throw e; }
  return code;
}
export async function people() {
  ownerOnly();
  try {
    const p = platformSql();
    const users = await p`select id, username, display_name, disabled_at is not null as disabled, created_at from users order by created_at`;
    const invites = await p`select id, last4, note, expires_at from invites where used_at is null and expires_at > now() order by created_at desc`;
    return { ready: true, users, invites };
  } catch (e) { if (missing(e)) return { ready: false, users: [], invites: [] }; throw e; }
}
export async function setDisabled(id: string, disabled: boolean) {
  ownerOnly();
  const r = await platformSql()`update users set disabled_at = ${disabled ? new Date() : null}, session_version = session_version + 1 where id = ${id}`;
  return r.count > 0;
}
export async function revokeInvite(id: string) { ownerOnly(); return (await platformSql()`delete from invites where id = ${id} and used_at is null`).count > 0; }

// ---- tokens: the plugin (AI tools) and, for non-owners, the Chrome extension ----
export type TokenKind = "plugin" | "extension";
const PREFIX: Record<TokenKind, string> = { plugin: "crp_", extension: "cr_" };
export async function createToken(kind: TokenKind, name: string) {
  const token = PREFIX[kind] + randomBytes(24).toString("base64url");
  const p = platformSql();
  try {
    const [{ n }] = await p`select count(*)::int as n from tokens where kind = ${kind} and user_id is not distinct from ${tenant().userId}`;
    if (n >= 20) throw new AccountError("You already have 20 of these. Remove one first.");
    const [r] = await p`insert into tokens (token_hash, user_id, kind, name, last4) values (${sha(token)}, ${tenant().userId}, ${kind}, ${name.trim().slice(0, 60) || (kind === "plugin" ? "My computer" : "Chrome extension")}, ${token.slice(-4)}) returning id`;
    return { token, id: r.id as string };
  } catch (e) { if (missing(e)) throw new AccountError(NOT_SET_UP, 503); throw e; }
}
export async function listTokens(kind: TokenKind) {
  try {
    const rows = await platformSql()`select id, name, last4, created_at, last_used_at from tokens where kind = ${kind} and user_id is not distinct from ${tenant().userId} order by created_at`;
    return rows.map((r) => ({ id: r.id as string, name: r.name as string, last4: r.last4 as string, created_at: (r.created_at as Date).toISOString(), last_used_at: r.last_used_at ? (r.last_used_at as Date).toISOString() : null }));
  } catch (e) { if (missing(e)) return []; throw e; }
}
export async function revokeToken(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return false;
  return (await platformSql()`delete from tokens where id = ${id} and user_id is not distinct from ${tenant().userId}`).count > 0;
}
/** The person a token belongs to, or null. */
export async function tenantForToken(kind: TokenKind, header: string | null): Promise<Tenant | null> {
  const token = header?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!token.startsWith(PREFIX[kind]) || token.length > 100) return null;
  try {
    const p = platformSql();
    const [t] = await p`select t.id, t.user_id, t.last_used_at, u.id as uid, u.username, u.schema_name, u.session_version, u.disabled_at from tokens t left join users u on u.id = t.user_id where t.token_hash = ${sha(token)} and t.kind = ${kind}`;
    if (!t) return null;
    if (!t.last_used_at || Date.now() - (t.last_used_at as Date).getTime() > 60_000) await p`update tokens set last_used_at = now() where id = ${t.id}`;
    if (!t.user_id) return ownerTenant();
    return t.uid && !t.disabled_at ? asTenant({ ...(t as unknown as UserRow), id: t.uid }) : null;
  } catch (e) { if (missing(e)) return null; throw e; }
}

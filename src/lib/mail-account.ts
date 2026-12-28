// The Gmail account of the signed-in user. Only the owner may use the one configured on the server.
import { sql } from "./db";
import { decrypt, encrypt } from "./crypto-box";
import { tenant } from "./tenant";

export type MailAccount = { address: string; password: string; from: "server" | "dashboard" };
type Saved = { address: string; enc: string; saved_at: string };

export function resolveMailAccount(raw: unknown): MailAccount | null {
  const s = raw as Saved | undefined;
  if (s?.enc) { try { return { address: s.address, password: decrypt(s.enc), from: "dashboard" }; } catch { return null; } }
  const address = process.env.GMAIL_ADDRESS, password = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  return tenant().owner && address && password ? { address, password, from: "server" } : null;
}

export async function mailAccount(): Promise<MailAccount | null> {
  const [r] = await sql`select value from app_settings where key = 'gmail_account'`;
  return resolveMailAccount(r?.value);
}
export async function saveMailAccount(address: string, password: string) {
  const v: Saved = { address: address.trim().toLowerCase(), enc: encrypt(password.replace(/\s/g, "")), saved_at: new Date().toISOString() };
  await sql`insert into app_settings(key, value) values ('gmail_account', ${sql.json(v)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
}
export async function removeMailAccount() { await sql`delete from app_settings where key = 'gmail_account'`; }

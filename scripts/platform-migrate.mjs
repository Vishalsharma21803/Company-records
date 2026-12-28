#!/usr/bin/env node
// Creates or updates the shared platform tables, and brings every private workspace up to the current table set.
//   node scripts/platform-migrate.mjs            production: schema "platform", workspaces u_…  (run as the database owner)
//   node scripts/platform-migrate.mjs test_x     tests: test_x_platform, test_x_u_…
//   … --reset                                    tests only: drops those test schemas first
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(path.join(root, f), "utf8");
const base = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "public";
const reset = process.argv.includes("--reset");
if (!/^(public|test[a-z0-9_]{0,30})$/.test(base)) throw new Error("Use no name (production) or a test… name");
if (reset && base === "public") throw new Error("Reset is only for test schemas");
let url = process.env.DATABASE_URL;
if (!url && existsSync(path.join(root, ".env.local"))) url = read(".env.local").match(/^DATABASE_URL=["']?([^"'\n]+)/m)?.[1];
if (!url) throw new Error("DATABASE_URL is required");

const platform = base === "public" ? "platform" : `${base}_platform`;
const prefix = base === "public" ? "u_" : `${base}_u_`;
export const workspaceDdl = () => [
  read("db/schema.sql").replace("create extension if not exists pgcrypto;", ""),
  ...["010_discovery_v4", "011_outreach_messages", "012_outreach_emails", "013_platform_features", "014_outreach_threads"].map((f) => read(`db/migrations/${f}.sql`)),
  // A new user has one Treg key of their own, not the owner's two.
  "alter table treg_spend drop constraint if exists treg_spend_account_check;\nalter table treg_spend add constraint treg_spend_account_check check (account in ('company','personal','own'));",
].join("\n");

const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
try {
  if (reset) {
    const old = await sql`select nspname from pg_namespace where nspname = ${platform} or nspname ~ ${`^${prefix}[0-9a-f]{12}$`}`;
    for (const { nspname } of old) { if (!nspname.startsWith("test")) throw new Error("refusing"); await sql.unsafe(`drop schema "${nspname}" cascade`); }
  }
  await sql.begin(async (tx) => {
    await tx.unsafe(read("db/platform.sql").replaceAll("__PLATFORM__", platform).replaceAll("__PREFIX__", prefix));
    const ddl = workspaceDdl();
    await tx`insert into ${tx(platform)}.workspace_ddl(id, ddl) values (1, ${ddl}) on conflict (id) do update set ddl = excluded.ddl, updated_at = now()`;
    const users = await tx`select schema_name from ${tx(platform)}.users`;
    for (const { schema_name } of users) {
      await tx.unsafe(`set local search_path to "${schema_name}", pg_catalog`);
      await tx.unsafe(ddl);
      const app = await tx`select 1 from pg_roles where rolname = 'company_records_app'`;
      const tables = await tx`select tablename from pg_tables where schemaname = ${schema_name}`;
      for (const { tablename } of tables) {
        await tx.unsafe(`alter table "${schema_name}"."${tablename}" enable row level security`);
        if (!app.length) continue;
        await tx.unsafe(`grant select, insert, update, delete on "${schema_name}"."${tablename}" to company_records_app`);
        const has = await tx`select 1 from pg_policies where schemaname = ${schema_name} and tablename = ${tablename} and policyname = 'company_records_app_access'`;
        if (!has.length) await tx.unsafe(`create policy company_records_app_access on "${schema_name}"."${tablename}" to company_records_app using (true) with check (true)`);
      }
      if (app.length) await tx.unsafe(`grant usage on all sequences in schema "${schema_name}" to company_records_app`);
    }
    console.log(`${platform}: ready, ${users.length} private workspace(s) up to date`);
  });
} finally { await sql.end(); }

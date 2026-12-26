import postgres from "postgres";
import { databaseEnvironment } from "./database-env";
import { tenant } from "./tenant";

const { schema: SCHEMA, url: databaseUrl, previewBlocked } = databaseEnvironment(process.env);
if (!/^[a-z][a-z0-9_]{0,62}$/.test(SCHEMA)) throw new Error("Invalid database schema");
if (!databaseUrl && !previewBlocked) throw new Error("DATABASE_URL is required");

/** The owner's schema. Everybody else has a private one, named PRIVATE_PREFIX + 12 hex characters. */
export const OWNER_SCHEMA = SCHEMA;
export const PLATFORM_SCHEMA = SCHEMA === "public" ? "platform" : `${SCHEMA}_platform`;
export const PRIVATE_PREFIX = SCHEMA === "public" ? "u_" : `${SCHEMA}_u_`;
const PRIVATE = new RegExp(`^${PRIVATE_PREFIX}[0-9a-f]{12}$`);

const MAX_CLIENTS = 12; // private workspaces kept open per server; the database allows 60 connections in total
type Pool = Map<string, postgres.Sql>;
const g = globalThis as unknown as { __pools?: Pool };
const pools: Pool = (g.__pools ??= new Map());

/** One small client per schema. The schema is fixed when the connection opens, so a query can't drift into another user's data. */
export function clientFor(schema: string): postgres.Sql {
  if (schema !== OWNER_SCHEMA && schema !== PLATFORM_SCHEMA && !PRIVATE.test(schema)) throw new Error("Unknown workspace");
  const open = pools.get(schema);
  if (open) { pools.delete(schema); pools.set(schema, open); return open; }
  const own = schema === OWNER_SCHEMA;
  const client = postgres(databaseUrl ?? "postgresql://127.0.0.1:1/company_records_preview_unconfigured", {
    prepare: false,
    max: own ? 8 : 2, // more than 3 parallel queries were pipelined and could stall behind the Supabase pooler (6 Dec)
    idle_timeout: own ? 20 : 10,
    connect_timeout: 15,
    connection: { search_path: `${schema},pg_catalog` },
    types: { bigint: postgres.BigInt },
    onnotice: () => {}, // "already exists, skipping" while a new workspace is created
  });
  pools.set(schema, client);
  for (const [name, old] of pools) {
    if (pools.size <= MAX_CLIENTS) break;
    if (name === OWNER_SCHEMA || name === PLATFORM_SCHEMA || name === schema) continue;
    pools.delete(name);
    old.end({ timeout: 60 }).catch(() => {}); // lets running queries finish
  }
  return client;
}

/** The signed-in user's database. Throws when there is no signed-in user. */
export const sql = new Proxy(function () {} as unknown as postgres.Sql, {
  apply: (_t, _this, args) => Reflect.apply(clientFor(tenant().schema) as never, undefined, args),
  get: (_t, prop) => {
    const client = clientFor(tenant().schema) as unknown as Record<PropertyKey, unknown>;
    const value = client[prop];
    return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(client) : value;
  },
});
export const currentSchema = () => tenant().schema;

/** Shared account tables. Use only in lib/platform.ts. */
export const platformSql = () => clientFor(PLATFORM_SCHEMA);

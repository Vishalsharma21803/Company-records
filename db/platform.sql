-- Shared platform tables: accounts, invites, tokens (26 Dec 2026). Applied by scripts/platform-migrate.mjs, which fills in
--   __PLATFORM__  the platform schema        (platform, or test…_platform)
--   __PREFIX__    the private schema prefix  (u_, or test…_u_)
-- Every user's job data lives in their own schema, never here. The owner's data stays where it is.
create schema if not exists __PLATFORM__;
revoke all on schema __PLATFORM__ from public;

create table if not exists __PLATFORM__.users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (username = lower(username)),
  display_name text not null,
  password_hash text not null,
  schema_name text not null unique check (schema_name ~ '^__PREFIX__[0-9a-f]{12}$'),
  session_version int not null default 1,
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists __PLATFORM__.invites (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  last4 text not null,
  note text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references __PLATFORM__.users(id)
);
-- user_id null = the owner. Only a SHA-256 hash of the token is stored.
create table if not exists __PLATFORM__.tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid references __PLATFORM__.users(id),
  kind text not null check (kind in ('plugin','extension')),
  name text not null,
  last4 text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create table if not exists __PLATFORM__.attempts (key text not null, at timestamptz not null default now());
create index if not exists attempts_key_idx on __PLATFORM__.attempts(key, at desc);
-- The tables of a private workspace, as one script (db/schema.sql plus migrations). Only the database owner can change it.
create table if not exists __PLATFORM__.workspace_ddl (id int primary key default 1 check (id = 1), ddl text not null, updated_at timestamptz not null default now());

-- The dashboard's database role can't create schemas. This function can, but only one new, empty, correctly named workspace.
create or replace function __PLATFORM__.create_workspace(ws text) returns void
language plpgsql security definer set search_path = pg_catalog as $fn$
declare t record; script text;
begin
  if ws !~ '^__PREFIX__[0-9a-f]{12}$' then raise exception 'invalid workspace name'; end if;
  select ddl into strict script from __PLATFORM__.workspace_ddl where id = 1;
  execute format('create schema %I', ws);
  execute format('revoke all on schema %I from public', ws);
  perform set_config('search_path', ws || ',pg_catalog', true);
  execute script;
  perform set_config('search_path', 'pg_catalog', true);
  for t in select tablename from pg_tables where schemaname = ws loop
    execute format('alter table %I.%I enable row level security', ws, t.tablename);
    execute format('revoke all on %I.%I from public', ws, t.tablename);
    if exists (select from pg_roles where rolname = 'company_records_app') then
      execute format('grant select, insert, update, delete on %I.%I to company_records_app', ws, t.tablename);
      execute format('create policy company_records_app_access on %I.%I to company_records_app using (true) with check (true)', ws, t.tablename);
    end if;
  end loop;
  if exists (select from pg_roles where rolname = 'company_records_app') then
    execute format('grant usage on schema %I to company_records_app', ws);
    execute format('grant usage on all sequences in schema %I to company_records_app', ws);
  end if;
end $fn$;
revoke all on function __PLATFORM__.create_workspace(text) from public;

do $$
declare r name; t text;
begin
  for r in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('revoke all on all tables in schema __PLATFORM__ from %I', r);
    execute format('revoke all on function __PLATFORM__.create_workspace(text) from %I', r);
    execute format('revoke all on schema __PLATFORM__ from %I', r);
  end loop;
  foreach t in array array['users', 'invites', 'tokens', 'attempts', 'workspace_ddl'] loop
    execute format('alter table __PLATFORM__.%I enable row level security', t);
  end loop;
  if exists (select from pg_roles where rolname = 'company_records_app') then
    grant usage on schema __PLATFORM__ to company_records_app;
    grant execute on function __PLATFORM__.create_workspace(text) to company_records_app;
    foreach t in array array['users', 'invites', 'tokens', 'attempts'] loop
      execute format('grant select, insert, update, delete on __PLATFORM__.%I to company_records_app', t);
      if not exists (select from pg_policies where schemaname = '__PLATFORM__' and tablename = t and policyname = 'company_records_app_access') then
        execute format('create policy company_records_app_access on __PLATFORM__.%I to company_records_app using (true) with check (true)', t);
      end if;
    end loop;
  end if;
end $$;

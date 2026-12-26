-- Platform features every workspace has (26 Dec 2026). Additive only: two new tables. No existing rows change.
-- Runs in the current schema: the owner's (public), a test schema, or a new user's private schema.
create table if not exists agent_tasks (
  id uuid primary key default gen_random_uuid(),
  instruction text not null,
  status text not null default 'waiting' check (status in ('waiting','working','done','failed','cancelled')),
  result text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists agent_tasks_open_idx on agent_tasks(created_at) where status in ('waiting','working');

-- What changed in the search rules, by whom, so any change can be undone.
create table if not exists rule_changes (
  id bigserial primary key,
  actor text not null,
  reason text,
  before jsonb not null,
  after jsonb not null,
  created_at timestamptz not null default now()
);

alter table agent_tasks enable row level security;
alter table rule_changes enable row level security;
revoke all on agent_tasks, rule_changes from public;
revoke all on sequence rule_changes_id_seq from public;
do $$
declare api_role name; t text;
begin
  for api_role in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('revoke all on agent_tasks, rule_changes from %I', api_role);
    execute format('revoke all on sequence rule_changes_id_seq from %I', api_role);
  end loop;
  if exists (select from pg_roles where rolname = 'company_records_app') and current_schema() = 'public' then
    grant select, insert, update, delete on agent_tasks, rule_changes to company_records_app;
    grant usage on sequence rule_changes_id_seq to company_records_app;
    foreach t in array array['agent_tasks', 'rule_changes'] loop
      if not exists (select from pg_policies where schemaname = 'public' and tablename = t and policyname = 'company_records_app_access') then
        execute format('create policy company_records_app_access on %I to company_records_app using (true) with check (true)', t);
      end if;
    end loop;
  end if;
end $$;

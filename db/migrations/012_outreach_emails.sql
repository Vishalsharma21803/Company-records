-- Outreach emails sent from the dashboard (13 Dec 2026). Additive only: one new table.
-- mode 'live' = sent through Gmail; 'capture' = recorded only (every test schema, or live sending switched off). Captures never reach Gmail.
create table if not exists outreach_emails (
  id uuid primary key default gen_random_uuid(),
  referral_id uuid not null references referrals(id),
  job_id uuid references jobs(id),
  kind text not null default 'first' check (kind in ('first','followup')),
  mode text not null check (mode in ('live','capture')),
  status text not null default 'sending' check (status in ('sending','sent','failed')),
  to_addr text not null,
  subject text not null,
  body text not null,
  resume_id uuid references resumes(id),
  attachment_filename text,
  message_id text,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
-- One first email and one follow-up per contact: a double click or a retry can't send twice.
create unique index if not exists outreach_emails_once on outreach_emails(referral_id, kind) where status in ('sending','sent');
create index if not exists outreach_emails_day on outreach_emails(created_at);

-- Server-only, like the other tables: no Supabase API role, row security on, the dashboard role gets normal access.
alter table outreach_emails enable row level security;
revoke all on outreach_emails from public;
do $$
declare api_role name;
begin
  for api_role in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('revoke all on outreach_emails from %I', api_role);
  end loop;
  if exists (select from pg_roles where rolname = 'company_records_app') and current_schema() = 'public' then
    grant select, insert, update, delete on outreach_emails to company_records_app;
    if not exists (select from pg_policies where schemaname = 'public' and tablename = 'outreach_emails' and policyname = 'company_records_app_access') then
      create policy company_records_app_access on outreach_emails to company_records_app using (true) with check (true);
    end if;
  end if;
end $$;

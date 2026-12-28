-- Outreach conversation threads, private dot/AI coaching, and multi-turn email replies (28 Dec 2026).
-- Additive-only, backwards-compatible, and multi-schema idempotent across public, u_* workspaces, and test schemas.

create table if not exists outreach_messages (
  id uuid primary key default gen_random_uuid(),
  contact_key text not null,
  referral_id uuid references referrals(id) on delete set null,
  job_id uuid references jobs(id) on delete set null,
  scope text not null,
  channel text not null,
  direction text not null,
  subject text,
  body text not null,
  draft_json jsonb,
  source text not null,
  external_msg_id text,
  meta jsonb,
  created_at timestamptz not null default now(),
  constraint outreach_messages_scope_integrity check (
    (scope = 'coach'
      and channel = 'coach'
      and direction in ('user','assistant')
      and source = 'coach')
    or
    (scope = 'external'
      and channel in ('linkedin','email')
      and direction in ('inbound','outbound')
      and source in ('initial','manual_paste','gmail_sync','dashboard_send'))
  )
);

create index if not exists outreach_messages_thread_idx
  on outreach_messages(contact_key, scope, created_at, id);
create index if not exists outreach_messages_referral_idx
  on outreach_messages(referral_id, created_at);
create unique index if not exists outreach_messages_ext_uniq
  on outreach_messages(external_msg_id)
  where external_msg_id is not null;

-- Allow multi-turn email replies in outreach_emails while keeping first & followup strictly once-only.
do $$
declare def text;
begin
  select pg_get_constraintdef(oid) into def
  from pg_constraint
  where conrelid = 'outreach_emails'::regclass and conname = 'outreach_emails_kind_check';
  if def is null or position('''reply''' in def) = 0 then
    alter table outreach_emails drop constraint if exists outreach_emails_kind_check;
    alter table outreach_emails add constraint outreach_emails_kind_check
      check (kind in ('first','followup','reply'));
  end if;

  select pg_get_indexdef(c.oid) into def
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = current_schema() and c.relname = 'outreach_emails_once';
  if def is null or position('''followup''' in def) = 0 then
    drop index if exists outreach_emails_once;
    create unique index outreach_emails_once
      on outreach_emails(referral_id, kind)
      where status in ('sending','sent') and kind in ('first','followup');
  end if;
end $$;

alter table outreach_emails add column if not exists client_request_id text;
create unique index if not exists outreach_emails_req_uniq
  on outreach_emails(referral_id, client_request_id)
  where client_request_id is not null;
create index if not exists outreach_emails_msgid_idx
  on outreach_emails(message_id)
  where message_id is not null;

-- RFC threading headers and outreach contact link on synced Gmail emails.
alter table emails add column if not exists rfc_message_id text;
alter table emails add column if not exists in_reply_to text;
alter table emails add column if not exists references_ids text[];
alter table emails add column if not exists outreach_contact_key text;

create index if not exists emails_outreach_contact_idx
  on emails(outreach_contact_key, received_at desc)
  where outreach_contact_key is not null;
create index if not exists emails_rfc_msgid_idx
  on emails(rfc_message_id)
  where rfc_message_id is not null;

-- Server-only RLS matching 012_outreach_emails.sql.
alter table outreach_messages enable row level security;
revoke all on outreach_messages from public;
do $$
declare api_role name;
begin
  for api_role in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('revoke all on outreach_messages from %I', api_role);
  end loop;
  if exists (select from pg_roles where rolname = 'company_records_app') and current_schema() = 'public' then
    grant select, insert, update, delete on outreach_messages to company_records_app;
    if not exists (select from pg_policies where schemaname = 'public' and tablename = 'outreach_messages' and policyname = 'company_records_app_access') then
      create policy company_records_app_access on outreach_messages to company_records_app using (true) with check (true);
    end if;
  end if;
end $$;

import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { hasCloudTriageKey } from "@/lib/email-triage";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";

/** Inbox list (no bodies). Sections are worked out in the browser from category/done_at/job_id. */
async function get() {
  const [[inbox], cloudFallbackReady] = await Promise.all([
    sql`
    with visible as (
      select e.id,e.gmail_msgid,e.job_id,e.from_addr,e.from_name,e.subject,e.snippet,e.received_at,e.created_at,e.kind,e.needs_review,
        coalesce(e.category,'action') as category,e.triage_state,e.summary,e.due_text,e.action_link,e.done_at,
        jsonb_array_length(e.attachments) as attachment_count,c.name as company,j.title as job_title
      from emails e left join jobs j on j.id=e.job_id left join companies c on c.id=j.company_id
      where j.id is null or not j.archived
    ), recent as (
      select * from visible order by received_at desc nulls last,created_at desc limit 800
    )
    select coalesce((select json_agg(recent order by received_at desc nulls last,created_at desc) from recent),'[]') as messages,
      (select count(*)::int from visible where category='action' and done_at is null) as action_count,
      (select count(*)::int from visible where triage_state='pending') as pending,
      (select count(*)::int from visible v join emails e on e.id=v.id
        where v.triage_state='failed' and nullif(btrim(e.body_text),'') is not null) as retryable,
      (select value from meta where key='gmail_last_sync') as last_sync,
      exists(select 1 from meta where key='email_triage_heartbeat' and updated_at > now() - interval '70 seconds') as triage_online,
      exists(select 1 from meta where key='email_triage_heartbeat' and value='reviewing' and updated_at > now() - interval '70 seconds') as reviewing,
      exists(select 1 from meta where key='email_triage_cloud_at' and updated_at > now() - interval '2 minutes') as cloud_active`,
    hasCloudTriageKey().catch(() => false),
  ]);
  return NextResponse.json({
    messages: inbox.messages, actionCount: inbox.action_count, pending: inbox.pending,
    lastSync: inbox.last_sync, triageOnline: inbox.triage_online, retryable: inbox.retryable,
    reviewing: inbox.reviewing, cloudActive: inbox.cloud_active, cloudFallbackReady,
  });
}

export const GET = withUser(get);

-- Outreach messages (13 Dec 2026). Additive only: new nullable columns. No existing rows change.
-- referrals.message stays the email body for contacts with a work email (and the LinkedIn message on older rows).
alter table referrals add column if not exists linkedin_message text;   -- ready-to-send LinkedIn DM, under 100 words
alter table referrals add column if not exists connect_note text;       -- connection-request note, 300 characters max
alter table referrals add column if not exists hook text;               -- the profile detail the message is personalised on
-- Per-job outreach search result, so an empty Outreach tab says what was searched and why nothing qualified.
-- {"checked_at": "...", "hiring": "found|lead_only|none", "hiring_note": "...", "referrals": n, "referral_note": "..."}
alter table jobs add column if not exists outreach_status jsonb;

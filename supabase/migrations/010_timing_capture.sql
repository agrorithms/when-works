-- 010_timing_capture.sql — raw timing data for the future year in review.
--
-- ADDITIVE-ONLY. Run AFTER 009 and BEFORE deploying the code that writes these
-- columns, in BOTH Supabase projects (dev/staging first, then prod when the
-- code deploys there).
--
-- No backfill on purpose: earlier confirmations have no recorded time, and
-- responses.created_at is when the person STARTED responding.
--
-- @verify exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'responses' and column_name = 'first_confirmed_at') and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_followups' and column_name = 'host_participant_id') and coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.response_confirmations')), false) and coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.event_invites')), false)

-- 1. First confirmation: set once, never moved by later edits.
ALTER TABLE responses
  ADD COLUMN IF NOT EXISTS first_confirmed_at TIMESTAMP WITH TIME ZONE;

-- 2. Append-only: one row per confirmation, so edits don't erase history.
--    Deliberately no participant_id: a response can be repointed at another
--    participant later, so join through the response instead.
CREATE TABLE IF NOT EXISTS response_confirmations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  response_id UUID NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  response_type TEXT NOT NULL,
  dates TEXT[] NOT NULL,
  includes_so BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS response_confirmations_response_id_idx
  ON response_confirmations (response_id);

-- 3. One row per member per group poll whose invite email Resend accepted.
--    Members without an email have no row.
CREATE TABLE IF NOT EXISTS event_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES group_members(id) ON DELETE CASCADE,
  sent_at TIMESTAMP WITH TIME ZONE NOT NULL,
  resend_message_id TEXT,
  UNIQUE (event_id, member_id)
);
CREATE INDEX IF NOT EXISTS event_invites_member_id_idx
  ON event_invites (member_id);

-- 4. Planned host, on the "date decided" round. Null = not known.
ALTER TABLE event_followups
  ADD COLUMN IF NOT EXISTS host_participant_id UUID REFERENCES participants(id) ON DELETE SET NULL;

-- No policies: anon role is denied everything; service-role bypasses RLS.
ALTER TABLE response_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_invites ENABLE ROW LEVEL SECURITY;
GRANT ALL ON response_confirmations, event_invites TO service_role;

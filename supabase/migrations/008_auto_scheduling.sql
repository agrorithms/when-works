-- 008_auto_scheduling.sql — automatic Google Calendar scheduling for group polls.
--
-- ADDITIVE-ONLY. Run BEFORE deploying the auto-scheduling code, in BOTH
-- Supabase projects (dev/staging first, then prod when the code deploys there).
--
-- participants.google_refresh_token: the owner's offline Google credential,
--   captured at sign-in, exchanged by the daily cron for an access token to
--   create calendar events on the owner's behalf. Server-only, never returned
--   by any API payload. Unencrypted for now (see docs/decisions.md).
-- group_schedules.auto_*: opt-in config for automatic scheduling, editable in
--   the automatic-polls form on the group manage page.
-- events.auto_schedule_on: the generation date stamp — set (summary date + 1)
--   when the owner-summary marker is claimed for an opted-in auto poll.
--   Nulling it cancels the pending generation (the pause flow's choice).
-- events.auto_scheduled_at: the compare-and-set claim ticket; set right before
--   the cron talks to Google so a double-fired invocation can never create two
--   calendar events. Cleared to re-arm after a transient failure.

ALTER TABLE participants
  ADD COLUMN IF NOT EXISTS google_refresh_token TEXT,
  ADD COLUMN IF NOT EXISTS google_refresh_token_granted_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE group_schedules
  ADD COLUMN IF NOT EXISTS auto_schedule_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS auto_event_time TIME,
  ADD COLUMN IF NOT EXISTS auto_event_timezone TEXT,
  ADD COLUMN IF NOT EXISTS auto_invite_scope TEXT NOT NULL DEFAULT 'available'
    CHECK (auto_invite_scope IN ('all', 'responded', 'available'));

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS auto_schedule_on DATE,
  ADD COLUMN IF NOT EXISTS auto_scheduled_at TIMESTAMP WITH TIME ZONE;

-- The cron's generation query: pending stamps not yet claimed.
CREATE INDEX IF NOT EXISTS idx_events_auto_schedule_pending
  ON events (auto_schedule_on)
  WHERE auto_schedule_on IS NOT NULL AND auto_scheduled_at IS NULL;

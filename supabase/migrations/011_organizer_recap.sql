-- 011_organizer_recap.sql — organizer recaps, home ZIPs, logged hangouts.
--
-- ADDITIVE-ONLY. Run AFTER 010 and BEFORE deploying the recap code, in BOTH
-- Supabase projects (dev/staging first, then prod when the code deploys there).

-- 1. One recap per hangout. A row may exist while the outcome is still
--    'unknown': the daily cron creates it to claim the reminder emails.
CREATE TABLE IF NOT EXISTS hangout_recaps (
  event_id UUID PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL DEFAULT 'unknown'
    CHECK (outcome IN ('happened', 'cancelled', 'unknown')),
  -- What actually happened; the plan stays on event_followups.
  occurred_on DATE,
  start_time TIME,
  host_member_id UUID REFERENCES group_members(id) ON DELETE SET NULL,
  place_type TEXT CHECK (place_type IN ('home', 'restaurant', 'bar', 'park', 'other')),
  venue_name TEXT,
  venue_zip TEXT CHECK (venue_zip ~ '^[0-9]{5}$'),
  extra_guests INTEGER NOT NULL DEFAULT 0 CHECK (extra_guests >= 0),
  cuisines TEXT[] NOT NULL DEFAULT '{}',
  highlight TEXT,
  mvp_member_id UUID REFERENCES group_members(id) ON DELETE SET NULL,
  album_url TEXT,
  -- Email claim markers (compare-and-set), as cron dates.
  email_sent_on DATE,
  reminder_sent_on DATE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK (outcome <> 'happened' OR occurred_on IS NOT NULL)
);

-- 2. Home ZIPs: the current one on the membership, and the one that applied
--    at the time copied onto each hangout. Never a street address.
ALTER TABLE group_members
  ADD COLUMN IF NOT EXISTS home_zip TEXT CHECK (home_zip ~ '^[0-9]{5}$');
ALTER TABLE group_event_attendance
  ADD COLUMN IF NOT EXISTS home_zip TEXT CHECK (home_zip ~ '^[0-9]{5}$');

-- 3. Hangouts logged without a poll. Their public response page is off.
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS is_logged BOOLEAN NOT NULL DEFAULT FALSE;

-- The daily cron looks for recently passed dates.
CREATE INDEX IF NOT EXISTS event_followups_selected_date_idx
  ON event_followups (selected_date);

-- No policies: anon role is denied everything; service-role bypasses RLS.
ALTER TABLE hangout_recaps ENABLE ROW LEVEL SECURITY;
GRANT ALL ON hangout_recaps TO service_role;

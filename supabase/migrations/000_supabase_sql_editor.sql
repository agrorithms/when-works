CREATE TABLE responses (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  response_type TEXT NOT NULL CHECK (response_type IN ('available', 'unavailable')),
  dates TEXT[] NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
-- Enable RLS on the responses table
ALTER TABLE responses ENABLE ROW LEVEL SECURITY;

-- Policy 1: Anyone can READ responses (needed for admin dashboard)
CREATE POLICY "Allow public read access"
  ON responses
  FOR SELECT
  USING (true);

-- Policy 2: Anyone can INSERT responses (needed for friends to submit)
CREATE POLICY "Allow public insert access"
  ON responses
  FOR INSERT
  WITH CHECK (true);

-- Policy 3: Anyone can DELETE responses (needed so friends can resubmit)
CREATE POLICY "Allow public delete access"
  ON responses
  FOR DELETE
  USING (true);

  -- Add the confirmed column
ALTER TABLE responses ADD COLUMN confirmed BOOLEAN DEFAULT false;

-- Add UPDATE policy to RLS
CREATE POLICY "Allow public update access"
  ON responses
  FOR UPDATE
  USING (true)
  WITH CHECK (true);

-- Create the events table
CREATE TABLE events (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  date_range_start DATE NOT NULL,
  date_range_end DATE NOT NULL,
  blocked_dates DATE[] DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Enable RLS on events
ALTER TABLE events ENABLE ROW LEVEL SECURITY;

-- Anyone can read events (friends need to see the event to respond)
CREATE POLICY "Allow public read access on events"
  ON events
  FOR SELECT
  USING (true);

-- Only allow inserts (admin creates events — protected by password in the UI)
CREATE POLICY "Allow public insert access on events"
  ON events
  FOR INSERT
  WITH CHECK (true);

-- Allow updates (in case admin wants to edit an event)
CREATE POLICY "Allow public update access on events"
  ON events
  FOR UPDATE
  USING (true)
  WITH CHECK (true);

-- Add event_id to responses table
ALTER TABLE responses ADD COLUMN event_id UUID REFERENCES events(id);
-- add deadline
ALTER TABLE events ADD COLUMN response_deadline DATE;

-- Add show_availability_counts to events table
ALTER TABLE events ADD COLUMN show_availability_counts BOOLEAN DEFAULT false;

-- Add allow_plus_one to events table (was added by hand; recorded here later)
ALTER TABLE events ADD COLUMN IF NOT EXISTS allow_plus_one BOOLEAN DEFAULT false;

-- Add includes_so to responses table
ALTER TABLE responses ADD COLUMN includes_so BOOLEAN DEFAULT false;

-- ==========================================
-- Hosting follow-up rounds + tokenized links
-- ==========================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS event_followups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  selected_date DATE NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/New_York',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft', 'open', 'closed')),
  public_slug TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(12), 'hex'),
  question_yes_text TEXT NOT NULL DEFAULT 'Are you able to host on this date?',
  question_time_text TEXT NOT NULL DEFAULT 'What start time works for you if you are hosting?',
  calendar_sync_status TEXT NOT NULL DEFAULT 'not_started' CHECK (calendar_sync_status IN ('not_started', 'ready', 'synced', 'failed')),
  calendar_event_id TEXT,
  calendar_payload JSONB,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS event_followup_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  followup_id UUID NOT NULL REFERENCES event_followups(id) ON DELETE CASCADE,
  response_id UUID NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  invite_token TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(16), 'hex'),
  invited_display_name TEXT NOT NULL,
  invited_includes_so BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE (followup_id, response_id)
);

CREATE TABLE IF NOT EXISTS event_followup_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  followup_id UUID NOT NULL REFERENCES event_followups(id) ON DELETE CASCADE,
  invite_id UUID NOT NULL UNIQUE REFERENCES event_followup_invites(id) ON DELETE CASCADE,
  still_available BOOLEAN NOT NULL,
  preferred_start_time TIME,
  preferred_start_time_text TEXT,
  submitted_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  CHECK (
    still_available = true
    OR (still_available = false AND preferred_start_time IS NULL AND COALESCE(preferred_start_time_text, '') = '')
  )
);

CREATE INDEX IF NOT EXISTS idx_event_followups_event_id ON event_followups(event_id);
CREATE INDEX IF NOT EXISTS idx_event_followup_invites_followup_id ON event_followup_invites(followup_id);
CREATE INDEX IF NOT EXISTS idx_event_followup_answers_followup_id ON event_followup_answers(followup_id);

DROP TRIGGER IF EXISTS trg_event_followups_updated_at ON event_followups;
CREATE TRIGGER trg_event_followups_updated_at
BEFORE UPDATE ON event_followups
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_event_followup_answers_updated_at ON event_followup_answers;
CREATE TRIGGER trg_event_followup_answers_updated_at
BEFORE UPDATE ON event_followup_answers
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE event_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_followup_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_followup_answers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read access on followups" ON event_followups;
CREATE POLICY "Allow public read access on followups"
  ON event_followups
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow public insert access on followups" ON event_followups;
CREATE POLICY "Allow public insert access on followups"
  ON event_followups
  FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update access on followups" ON event_followups;
CREATE POLICY "Allow public update access on followups"
  ON event_followups
  FOR UPDATE
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access on followup invites" ON event_followup_invites;
CREATE POLICY "Allow public read access on followup invites"
  ON event_followup_invites
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow public insert access on followup invites" ON event_followup_invites;
CREATE POLICY "Allow public insert access on followup invites"
  ON event_followup_invites
  FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update access on followup invites" ON event_followup_invites;
CREATE POLICY "Allow public update access on followup invites"
  ON event_followup_invites
  FOR UPDATE
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access on followup answers" ON event_followup_answers;
CREATE POLICY "Allow public read access on followup answers"
  ON event_followup_answers
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow public insert access on followup answers" ON event_followup_answers;
CREATE POLICY "Allow public insert access on followup answers"
  ON event_followup_answers
  FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update access on followup answers" ON event_followup_answers;
CREATE POLICY "Allow public update access on followup answers"
  ON event_followup_answers
  FOR UPDATE
  USING (true)
  WITH CHECK (true);

-- Add timezone captured from the responder's hosting form
ALTER TABLE event_followup_answers
ADD COLUMN IF NOT EXISTS responder_timezone TEXT;

-- Add admin shortlist toggle per invite
ALTER TABLE event_followup_invites
ADD COLUMN IF NOT EXISTS is_shortlisted BOOLEAN NOT NULL DEFAULT false;

-- ==========================================
-- Creator ownership for dashboard access
-- ==========================================

CREATE TABLE IF NOT EXISTS event_ownerships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
  owner_user_id TEXT,
  owner_email TEXT,
  access_mode TEXT NOT NULL CHECK (access_mode IN ('google', 'email', 'link')),
  manage_token TEXT UNIQUE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_ownerships_owner_user_id ON event_ownerships(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_event_ownerships_owner_email ON event_ownerships(owner_email);
CREATE INDEX IF NOT EXISTS idx_event_ownerships_manage_token ON event_ownerships(manage_token);

DROP TRIGGER IF EXISTS trg_event_ownerships_updated_at ON event_ownerships;
CREATE TRIGGER trg_event_ownerships_updated_at
BEFORE UPDATE ON event_ownerships
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE event_ownerships ENABLE ROW LEVEL SECURITY;

ALTER TABLE responses ADD COLUMN IF NOT EXISTS google_email TEXT;

-- ==========================================
-- Per-user profile preferences
-- ==========================================

CREATE TABLE IF NOT EXISTS user_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  google_user_id TEXT UNIQUE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  default_timezone TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_email ON user_profiles(email);

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
BEFORE UPDATE ON user_profiles
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;

-- All access via service-role API routes; deny public access
CREATE POLICY "Deny public access on user_profiles"
  ON user_profiles
  FOR ALL
  USING (false)
  WITH CHECK (false);

-- Add display format preferences to user_profiles
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS date_format TEXT CHECK (date_format IN ('us', 'eu', 'iso'));
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS time_format TEXT CHECK (time_format IN ('auto', '12h', '24h'));

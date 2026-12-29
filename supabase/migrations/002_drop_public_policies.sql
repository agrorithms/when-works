-- Step 2 of the RLS lockdown. Run in the Supabase SQL editor ONLY AFTER the
-- API-route refactor is deployed to production. After this, the anon key has
-- no access to any table; all reads/writes go through service-role API routes.
-- RLS stays enabled on every table (service role bypasses it).
-- Escape hatch: 002_rollback.sql recreates these policies.

-- events
drop policy if exists "Allow public update access on events" on events;
drop policy if exists "Allow public insert access on events" on events;
drop policy if exists "Allow public read access on events" on events;

-- responses
drop policy if exists "Allow public update access" on responses;
drop policy if exists "Allow public delete access" on responses;
drop policy if exists "Allow public insert access" on responses;
drop policy if exists "Allow public read access" on responses;

-- event_followups
drop policy if exists "Allow public update access on followups" on event_followups;
drop policy if exists "Allow public insert access on followups" on event_followups;
drop policy if exists "Allow public read access on followups" on event_followups;

-- event_followup_invites
drop policy if exists "Allow public update access on followup invites" on event_followup_invites;
drop policy if exists "Allow public insert access on followup invites" on event_followup_invites;
drop policy if exists "Allow public read access on followup invites" on event_followup_invites;

-- event_followup_answers
drop policy if exists "Allow public update access on followup answers" on event_followup_answers;
drop policy if exists "Allow public insert access on followup answers" on event_followup_answers;
drop policy if exists "Allow public read access on followup answers" on event_followup_answers;

-- user_profiles: existing "Deny public access on user_profiles" policy is kept as-is.

-- 009_schedule_poll_options.sql — per-poll options for automatic polls.
--
-- ADDITIVE-ONLY. Run BEFORE deploying the code that writes these columns, in
-- BOTH Supabase projects (dev/staging first, then prod when the code deploys
-- there).
--
-- Both are copied onto each automatic poll when the daily cron creates it
-- (events.show_availability_counts / events.allow_plus_one). Changing them
-- never touches a poll that already exists.
--
-- @verify exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'group_schedules' and column_name = 'show_availability_counts') and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'group_schedules' and column_name = 'allow_plus_one')

ALTER TABLE group_schedules
  ADD COLUMN IF NOT EXISTS show_availability_counts BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS allow_plus_one BOOLEAN NOT NULL DEFAULT FALSE;

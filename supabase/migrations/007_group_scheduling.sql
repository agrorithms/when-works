-- 007_group_scheduling.sql — Hybrid cadence + automatic recurring polls.
-- ADDITIVE ONLY: safe to run while the current staging/production code is
-- live (new columns are nullable/unused by old code; new table is unused).
-- Run in the Supabase SQL editor BEFORE deploying this code. cadence_days
-- is retained (old code still reads it) and dropped by a later destructive
-- migration (008) once this code is deployed everywhere.

-- 1. Hybrid cadence on groups.
--    day   → every cadence_interval days (weekly 7 / biweekly 14)
--    month → every cadence_interval months on day cadence_anchor_day,
--            clamped to the month's length (31 → Feb 28/29, → 30 in
--            30-day months).
alter table groups
    add column if not exists cadence_unit text
        check (cadence_unit is null or cadence_unit in ('day','month')),
    add column if not exists cadence_interval integer
        check (cadence_interval is null or cadence_interval > 0),
    add column if not exists cadence_anchor_day integer
        check (cadence_anchor_day is null or cadence_anchor_day between 1 and 31);

-- Backfill from the legacy presets (staging-only data):
--   7/14 → day/7, day/14;  30/60/90 → month/1/2/3 anchored on the 1st.
update groups set cadence_unit = 'day',   cadence_interval = 7
    where cadence_days = 7  and cadence_unit is null;
update groups set cadence_unit = 'day',   cadence_interval = 14
    where cadence_days = 14 and cadence_unit is null;
update groups set cadence_unit = 'month', cadence_interval = 1, cadence_anchor_day = 1
    where cadence_days = 30 and cadence_unit is null;
update groups set cadence_unit = 'month', cadence_interval = 2, cadence_anchor_day = 1
    where cadence_days = 60 and cadence_unit is null;
update groups set cadence_unit = 'month', cadence_interval = 3, cadence_anchor_day = 1
    where cadence_days = 90 and cadence_unit is null;

-- 2. Automation schedule — at most one per group. Layout rule + send timing
--    are explicit config; the next_* cursor is the idempotency anchor for
--    the daily cron (advanced with compare-and-set updates, never inferred).
create table if not exists group_schedules (
    id                      uuid primary key default gen_random_uuid(),
    group_id                uuid not null unique references groups(id) on delete cascade,
    -- Layout rule: weekdays never offered as candidates (JS getUTCDay,
    -- 0=Sun..6=Sat). Generated events block every window date on these days.
    excluded_weekdays       integer[] not null default '{}',
    -- Send timing. Exactly one applies per cadence unit (month → day-of-month
    -- of the month BEFORE the window; day → days before window start). Both
    -- kept so switching cadence unit doesn't lose the other setting.
    send_day_of_month       integer check (send_day_of_month is null or send_day_of_month between 1 and 31),
    lead_days               integer check (lead_days is null or lead_days > 0),
    -- Generated poll deadline = send date + deadline_days, always clamped
    -- to end before the window starts.
    deadline_days           integer not null check (deadline_days >= 1),
    -- Owner notification address (required to enable automation; guest
    -- owners type one, Google owners prefill from their session).
    notify_email            text not null,
    -- Pause state + the one-click pause capability mailed in notices.
    paused_at               timestamptz,
    pause_token             text not null unique,
    -- Occurrence cursor. next_window_start anchors the sequence (month unit:
    -- always a month's day 1); next_send_on is derived + stored so the cron
    -- scans an index and can claim occurrences with compare-and-set.
    next_window_start       date not null,
    next_window_end         date not null,
    next_send_on            date not null,
    -- Send date the 3-day "previous poll unresolved" notice covered.
    presend_notice_sent_for date,
    last_sent_on            date,
    last_sent_event_id      uuid references events(id) on delete set null,
    last_error              text,
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now()
);
-- No policies: anon role denied everything; service-role bypasses RLS.
alter table group_schedules enable row level security;
create index if not exists group_schedules_next_send_on_idx
    on group_schedules (next_send_on) where paused_at is null;

-- 3. Event-side markers.
--    created_by_schedule_id → provenance of auto-created polls (stale-poll
--    check + duplicate-create guard). owner_summary_sent_at → the single
--    "owner summary" marker shared by the all-responded hook and the
--    deadline cron task (whichever fires first wins).
alter table events
    add column if not exists created_by_schedule_id uuid references group_schedules(id) on delete set null,
    add column if not exists owner_summary_sent_at timestamptz;

-- Backfill: group events whose deadline already passed must not suddenly
-- email owners when the deadline task first runs.
update events set owner_summary_sent_at = now()
    where group_id is not null
      and owner_summary_sent_at is null
      and response_deadline < current_date;

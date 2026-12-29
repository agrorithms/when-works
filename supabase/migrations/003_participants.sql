-- Phase (b) step 1: participants table + linkage columns. Additive only —
-- safe to run while the current production code is live. Run in the Supabase
-- SQL editor BEFORE deploying the participants refactor, then run
-- 004_backfill_participants.sql.

create table if not exists participants (
    id                uuid primary key default gen_random_uuid(),
    -- Capability token stored in the visitor's localStorage (global key,
    -- shared across events). Separate from the pk: pks appear in owner/admin
    -- payloads, tokens must not.
    participant_token uuid not null unique default gen_random_uuid(),
    email             text unique,          -- normalized (trim + lowercase); null for guests
    google_user_id    text,                 -- Google sub; informational, deliberately NOT unique
    display_name      text,                 -- signed-in default only; responses keep their own names
    default_timezone  text,
    date_format       text,
    time_format       text,
    created_at        timestamptz not null default now()
);

-- No policies: anon role is denied everything; service-role bypasses RLS.
alter table participants enable row level security;

alter table responses
    add column if not exists participant_id uuid references participants(id) on delete set null,
    add column if not exists deleted_at timestamptz;

alter table event_ownerships
    add column if not exists participant_id uuid references participants(id) on delete set null;

create index if not exists responses_participant_id_idx
    on responses (participant_id);
create index if not exists event_ownerships_participant_id_idx
    on event_ownerships (participant_id);

-- One ACTIVE response per participant per event. NULL participant_id rows
-- (guests not yet adopted, legacy data) are exempt.
create unique index if not exists responses_event_participant_active_idx
    on responses (event_id, participant_id) where deleted_at is null;

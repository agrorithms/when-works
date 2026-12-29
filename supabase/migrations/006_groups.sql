-- 006_groups.sql — Groups (phase c). ADDITIVE ONLY: safe to run while the
-- current production code is live (new tables are unused by old code and
-- events.group_id is nullable). Run in the Supabase SQL editor BEFORE
-- deploying the groups code. No destructive follow-up migration this phase.

create table if not exists groups (
    id                   uuid primary key default gen_random_uuid(),
    name                 text not null,
    -- Cadence in days (7/14/30/60/90 presets in the UI); null = no cadence.
    cadence_days         integer check (cadence_days is null or cadence_days > 0),
    -- Mirrors event ownership: 'google' → owner_participant_id set,
    -- 'link' → manage_token set (participant optionally attached from the
    -- creator's device token).
    access_mode          text not null default 'link' check (access_mode in ('google','link')),
    owner_participant_id uuid references participants(id) on delete set null,
    manage_token         text unique,
    created_at           timestamptz not null default now()
);
-- No policies: anon role denied everything; service-role bypasses RLS.
alter table groups enable row level security;
create index if not exists groups_owner_participant_id_idx
    on groups (owner_participant_id);

create table if not exists group_members (
    id             uuid primary key default gen_random_uuid(),
    group_id       uuid not null references groups(id) on delete cascade,
    -- Every member has a participant: email members resolve-or-create by
    -- normalized email; no-email members get a fresh guest participant.
    participant_id uuid not null references participants(id) on delete cascade,
    display_name   text not null,
    -- Snapshot of the email the HOST typed (normalized). Shown in the owner
    -- bundle instead of participants.email, which is never returned.
    invited_email  text,
    -- Capability carried by the per-member invite link (/respond/<slug>?m=…).
    member_token   uuid not null unique default gen_random_uuid(),
    -- Soft remove: attendance history survives; re-adding mints a new row.
    removed_at     timestamptz,
    created_at     timestamptz not null default now()
);
alter table group_members enable row level security;
create index if not exists group_members_group_id_idx
    on group_members (group_id);
create index if not exists group_members_participant_id_idx
    on group_members (participant_id);
-- One ACTIVE membership per person per group; removed rows exempt.
create unique index if not exists group_members_group_participant_active_idx
    on group_members (group_id, participant_id) where removed_at is null;

-- Group → event link. Nullable + set-null on group delete: additive-safe,
-- old code never touches it.
alter table events
    add column if not exists group_id uuid references groups(id) on delete set null;
create index if not exists events_group_id_idx on events (group_id);

-- Attendance layer: ONLY host overrides and host response-links are stored.
-- The auto attended value is always computed at read time.
create table if not exists group_event_attendance (
    id                 uuid primary key default gen_random_uuid(),
    group_id           uuid not null references groups(id) on delete cascade,
    event_id           uuid not null references events(id) on delete cascade,
    member_id          uuid not null references group_members(id) on delete cascade,
    attended_override  boolean,          -- null = no override (auto applies)
    linked_response_id uuid references responses(id) on delete set null,
    updated_at         timestamptz not null default now()
);
alter table group_event_attendance enable row level security;
create unique index if not exists group_event_attendance_event_member_idx
    on group_event_attendance (event_id, member_id);
create index if not exists group_event_attendance_group_id_idx
    on group_event_attendance (group_id);

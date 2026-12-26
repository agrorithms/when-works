-- Phase (b) step 2: backfill participants from existing email identities.
-- RE-RUNNABLE: run once right after 003, then AGAIN after the code deploy to
-- catch rows old prod code wrote during the deploy window.
--
-- Guest responses (no google_email) are intentionally NOT backfilled — a null
-- participant_id breaks nothing, and the legacy response_token path adopts
-- them into the visitor's real device participant on their next visit.

-- 1) user_profiles first: these rows carry preferences.
insert into participants (email, google_user_id, display_name, default_timezone, date_format, time_format)
select
    lower(trim(email)),
    google_user_id,
    display_name,
    default_timezone,
    date_format,
    time_format
from user_profiles
where email is not null and trim(email) <> ''
on conflict (email) do nothing;

-- 2) Distinct normalized emails from responses (signed-in respondents who
--    never visited /profile). Raw-cased google_email values collapse here.
insert into participants (email)
select distinct lower(trim(google_email))
from responses
where google_email is not null and trim(google_email) <> ''
on conflict (email) do nothing;

-- 3) Distinct normalized owner emails (link-mode events created with an
--    email, plus google-mode owners).
insert into participants (email)
select distinct lower(trim(owner_email))
from event_ownerships
where owner_email is not null and trim(owner_email) <> ''
on conflict (email) do nothing;

-- 4) Link responses. Oldest response per (event_id, email) wins so the
--    partial unique index responses_event_participant_active_idx can't be
--    violated; newer duplicates stay unlinked (visible in the admin
--    "unlinked identities" report).
with ranked as (
    select
        r.id,
        p.id as participant_id,
        row_number() over (
            partition by r.event_id, lower(trim(r.google_email))
            order by r.created_at asc, r.id asc
        ) as rn
    from responses r
    join participants p on p.email = lower(trim(r.google_email))
    where r.google_email is not null
      and trim(r.google_email) <> ''
      and r.participant_id is null
      and r.deleted_at is null
)
update responses r
set participant_id = ranked.participant_id
from ranked
where r.id = ranked.id
  and ranked.rn = 1
  and not exists (
      select 1 from responses existing
      where existing.event_id = r.event_id
        and existing.participant_id = ranked.participant_id
        and existing.deleted_at is null
        and existing.id <> r.id
  );

-- 5) Link ownerships by normalized owner_email (primary path).
update event_ownerships o
set participant_id = p.id
from participants p
where o.participant_id is null
  and o.owner_email is not null
  and trim(o.owner_email) <> ''
  and p.email = lower(trim(o.owner_email));

-- 6) Link remaining email-less ownerships via google_user_id where it maps
--    to exactly one participant. (Historic adapter-UUID owner_user_id values
--    won't match any Google sub and simply stay unlinked — they keep working
--    through manage_token and appear in the unlinked report.)
update event_ownerships o
set participant_id = p.id
from participants p
where o.participant_id is null
  and (o.owner_email is null or trim(o.owner_email) = '')
  and o.owner_user_id is not null
  and p.google_user_id = o.owner_user_id
  and (
      select count(*) from participants p2
      where p2.google_user_id = o.owner_user_id
  ) = 1;

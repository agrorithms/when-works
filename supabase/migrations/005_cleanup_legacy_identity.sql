-- Phase (b) step 3: DEFERRED destructive cleanup. Do NOT run at deploy time.
--
-- Preconditions (all must hold):
--   1. Participants code deployed to prod and soaked ~a week of real use.
--   2. 004_backfill_participants.sql re-run after the deploy.
--   3. Admin "unlinked identities" panel (/admin/events) checked — hand-fix
--      any ownership rows that matter. Adapter-UUID rows with no email are
--      permanently unlinkable but keep working via manage_token.
--   4. The cleanup code PR (removing dual-writes and legacy fallbacks) is
--      ready to deploy right after this runs.
--
-- Keeps responses.response_token: legacy per-slug localStorage tokens in the
-- wild resolve through it indefinitely.

alter table responses drop column if exists google_email;

alter table event_ownerships
    drop column if exists owner_user_id,
    drop column if exists owner_email;

drop table if exists user_profiles;

-- Orphan participants: no identity (guests whose token was never adopted
-- into any row) and nothing linked. Safe to remove.
delete from participants p
where p.email is null
  and not exists (select 1 from responses r where r.participant_id = p.id)
  and not exists (select 1 from event_ownerships o where o.participant_id = p.id);

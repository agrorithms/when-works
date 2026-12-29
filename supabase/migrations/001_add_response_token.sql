-- Step 1 of the RLS lockdown. Additive only — safe to run while the current
-- production code is live. Run in the Supabase SQL editor BEFORE deploying
-- the API-route refactor.

alter table responses
    add column if not exists response_token uuid not null default gen_random_uuid();

create unique index if not exists responses_response_token_idx
    on responses (response_token);

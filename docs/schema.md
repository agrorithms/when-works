### Database Schema (Supabase)

The app's main tables:

1. **participants** - First-class identity across events (see `supabase/migrations/003_participants.sql`)
   - `id` uuid pk; `participant_token` uuid unique — the device-wide guest capability, stored in the browser's global localStorage key `when_works_participant_token` and never shown in owner/admin payloads.
   - `email` unique nullable, always normalized (trim + lowercase); null for guests. Signed-in users resolve by email, guests by token.
   - `google_user_id` (Google sub) — informational only, deliberately NOT unique (a Google account's email can change) and never a lookup key.
   - Preference columns absorbed from the old `user_profiles` table: `display_name` (signed-in default only — responses keep their own names), `default_timezone`, `date_format` (`'us'`|`'eu'`|`'iso'`), `time_format` (`'auto'`|`'12h'`|`'24h'`).
   - Row is upserted on every Google sign-in via the next-auth `signIn` callback in `lib/auth.js` (fire-and-forget: participant-keyed routes tolerate a missing row via `ensureParticipantForSession`). Existing prefs are not overwritten on upsert.
   - `google_refresh_token` + `google_refresh_token_granted_at` (008) — the owner's offline Google credential, refreshed on every sign-in (`prompt=consent` mints a new one each time), exchanged by the daily cron to create calendar events for auto-scheduled group polls. Server-only, NEVER in any API payload. Unencrypted for now (see `docs/decisions.md`). While the OAuth app is in Testing status these expire after 7 days.
2. **events** - Event metadata (title, description, date ranges, blocked dates, deadline, availability visibility, allow_plus_one boolean)
   - `created_by_schedule_id` (nullable → group_schedules, set null) — provenance of auto-created group polls; used by the cron's duplicate-create guard and the pre-send "previous poll unresolved" check.
   - `owner_summary_sent_at` — the ONE owner-summary marker per group poll, shared by the all-responded hook (respond route) and the deadline cron task. Whichever fires first claims it with a compare-and-set update; the other then skips. Never send a summary without claiming it first.
   - `auto_schedule_on` (008) — the auto-scheduling generation date (summary date + 1), stamped atomically with the summary claim when the poll's schedule has auto-scheduling on. Nulling it cancels the pending generation (how every pause/disable path and terminal cron outcome expresses "don't/done"). `auto_scheduled_at` is the CAS claim ticket set right before the cron calls Google (cleared only for transient failures) — a double-fired cron can never create two calendar events.
3. **responses** - Respondent availability (name, display_name, response_type: available/unavailable, dates array, confirmed status, includes_so boolean)
   - `participant_id` → participants (on delete set null). Partial unique index `responses_event_participant_active_idx` enforces one ACTIVE response per participant per event (null participant_id exempt).
   - `deleted_at` — owner-side soft delete. Deleted rows are excluded from all counts, public payloads, hosting rounds, and respondent resolution; they are restorable from the owner page (restore conflicts with a newer active row → 409).
   - `response_token` uuid — the legacy per-event guest edit capability. Still accepted in request bodies indefinitely (old browsers hold per-slug localStorage keys) and adopted into the visitor's device participant on next visit; never returned in payloads or written client-side.
   - `first_confirmed_at` (010) — set once by the first confirmed save, never moved. Null for responses confirmed before 010.
   - `response_confirmations` (010) — append-only child table, one row per confirmation (type, dates, +1, `confirmed_at`). It has no `participant_id` because a response can be repointed at another participant; join through the response.
4. **event_ownerships** - Event access control (`participant_id` → participants is THE owner identity; `manage_token` for private links)
5. **event_followups** - Hosting rounds (selected_date, timezone, status: draft/open/closed, calendar sync fields)
   - A CLOSED round with a `selected_date` and no invites is the "date decided" record written by the manual Google-generate route and the cron's auto-scheduler (`lib/hostingRounds.js`); `calendar_event_id`/`calendar_payload` hold the created Google event. Everything downstream (attendance, group page, pre-send resolved-check) keys off "latest round with a selected_date" regardless of status.
   - `host_participant_id` (010) — the PLANNED host, set when the calendar event is created from a hosting answer; null otherwise.
6. **event_followup_invites** - Tokenized invites for follow-up coordination (links responses to followups with unique invite_tokens)
7. **event_followup_answers** - Hosting responses (still_available boolean, preferred_start_time)
8. **groups** - Named friend groups (see `supabase/migrations/006_groups.sql`, cadence reshaped by `007_group_scheduling.sql`)
   - Hybrid cadence: `cadence_unit 'day'|'month'` + `cadence_interval` (day: 7/14; month: 1/2/3) + `cadence_anchor_day` (1–31, month unit only, clamped to month length at use). Drives the read-time nudge AND the automation schedule. Presets/validation live in `lib/schedule.js` (`CADENCE_PRESETS`, `validateCadence`).
   - `cadence_days` is DEPRECATED (backfilled into the hybrid columns by 007, dropped by a later 008) — never reference it in new code.
   - Ownership is inline (no join table): `access_mode 'google'|'link'`, `owner_participant_id` → participants, `manage_token` (32-hex, link mode only). Resolved by `resolveGroupAccess` in `lib/groups.js` (admin header / session participant / manage_token — same order as events).
9. **group_members** - Group roster
   - `participant_id` NOT NULL → participants (email members resolve-or-create by normalized email; no-email members get a fresh guest participant — there are no participant-less members).
   - `member_token` uuid unique — the per-member invite-link capability (`/respond/[slug]?m=…`). Owner-visible in the group bundle (possession = respond-as-member; accepted threat model).
   - `invited_email` — normalized snapshot of what the host typed; shown to the owner instead of `participants.email`, which is never returned.
   - `home_zip` (011) — optional US ZIP entered by the organizer, returned only in the owner bundle and their own export. Never a street address. Change it through `updateHomeZip` (`lib/hangouts.js`), which protects past hangouts.
   - `removed_at` soft remove; partial unique index enforces one ACTIVE membership per (group_id, participant_id).
10. **group_event_attendance** - ONLY host overrides + host response-links, one row per (event_id, member_id)
   - `attended_override` boolean nullable (null = auto applies), `linked_response_id` → responses (counts an anonymous response as a member without repointing `responses.participant_id`).
   - `home_zip` (011) — the ZIP that applied at the time. A row may exist only to hold it, so don't delete a row that has one.
   - The auto attended value and the recency-weighted score (`0.5^(days/90)`, `lib/groupAttendance.js`) are computed at read time, never stored.
11. **group_schedules** - Automatic recurring polls, at most one per group (`unique(group_id)`, see `007_group_scheduling.sql`)
   - Config: `excluded_weekdays int[]` (0=Sun..6=Sat, blocked in every generated poll), `send_day_of_month` (month cadence, 1–27 enforced in app), `lead_days` (day cadence), `deadline_days` (poll deadline = send + N, always clamped before the window), `notify_email` (required — owner summaries/notices go here).
   - Poll options (009): `show_availability_counts` + `allow_plus_one` (both boolean, default false) — copied onto each automatic poll at creation, so edits only affect polls created afterwards; open polls keep the values they were created with. `/events/new` with "Repeat automatically" saves the poll's own two checkboxes here (pre-ticked from an existing schedule).
   - Cursor: `next_window_start/next_window_end/next_send_on` — THE idempotency anchor. The daily cron claims an occurrence by advancing the cursor with a compare-and-set on `next_send_on`; a double-fired cron can never create two polls. Month windows always start on a month's day 1.
   - `pause_token` (32-hex unique) — one-click pause capability mailed in pre-send notices (`/groups/pause/[token]`, POST-only mutation). `paused_at` set = cron skips; resume re-anchors to the next future period (never catch-up fires).
   - `presend_notice_sent_for` / `last_sent_on` / `last_sent_event_id` / `last_error` — cron bookkeeping.
   - Auto-scheduling opt-in (008): `auto_schedule_enabled` + `auto_event_time` (TIME) + `auto_event_timezone` (IANA) + `auto_invite_scope` (`'all'|'responded'|'available'`). Only enableable for Google-mode groups whose owner has a stored `google_refresh_token`; applies only to schedule-created polls (`created_by_schedule_id`). Validation in `lib/autoSchedule.js` (`validateAutoScheduleConfig`), pick/bucket logic there too (confirmed responses only).
12. **event_invites** (010) - One row per (event_id, member_id) whose poll invite email Resend accepted: `sent_at`, `resend_message_id`. See `docs/wrapped-data.md`.
13. **hangout_recaps** (011) - At most one per event: `outcome` (`happened`/`cancelled`/`unknown`), what actually happened (date, time, host, place, extra guests, cuisines, highlight, MVP, album link), and the cron's email claims `email_sent_on` / `reminder_sent_on`. An `unknown` row is only email bookkeeping: treat it as no recap. A `happened` recap's `occurred_on` replaces the planned date everywhere; `cancelled` removes the hangout from scores and the cadence nudge.

`events.is_logged` (011) marks a hangout recorded without a poll. It has no public response page and must be excluded wherever polls are listed or used as a schedule anchor.

`events.group_id` (nullable → groups, set null on delete) links group-planned events; `POST /api/events` with `groupRef` sets it and emails members their `?m=` links via Resend (`lib/email.js`, no-op without env).

All tables have RLS enabled with NO public policies (see `supabase/migrations/002_drop_public_policies.sql` and 003 for participants) — the anon role can read/write nothing. All access goes through service-role API routes.

Migration state: 001–005 have all run. 005 dropped the legacy identity surfaces (`responses.google_email`, `event_ownerships.owner_user_id`/`owner_email`, the `user_profiles` table) — code must never reference them. IMPORTANT: 005 and the cleanup code deploy must land together; code that writes the dropped columns errors against the post-005 schema. 006 (groups) is additive-only and must run BEFORE the groups code deploys. 007 (hybrid cadence + group_schedules + event markers) is additive-only and must run BEFORE the scheduling code deploys. 008 (auto-scheduling: participant refresh token, schedule auto config, event stamps) is additive-only and must run BEFORE the auto-scheduling code deploys, in BOTH Supabase projects (dev/staging and prod). 009 (schedule poll options) is additive-only and must run BEFORE the code that saves them deploys, in BOTH projects. 010 (timing capture) is additive-only and must run after 009 and BEFORE its code deploys, in BOTH projects. 011 (organizer recaps) is additive-only and must run after 010 and BEFORE its code deploys, in BOTH projects. The `cadence_days` drop is still deferred to a future migration once the code is deployed everywhere.

# Automatic emails

Every transactional email the app sends goes through `lib/email.js` via the
Resend REST API. Nothing sends email anywhere else — the browser never talks to
Resend, and all sends originate server-side (cron routes, API routes, or
`lib/eventCreation.js`).

Sending no-ops gracefully when `RESEND_API_KEY` / `RESEND_FROM_EMAIL` are unset
(`isEmailEnabled()` is false), so local dev and email-disabled deployments never
fail because of email.

## Rate limiting

Resend's free tier caps requests at **10/sec, account-wide**. Two guards keep us
under it:

- **The one fan-out is batched.** `sendGroupEventEmails` (the poll invite blast)
  builds one message per member and sends the whole roster in a single
  `POST /emails/batch` call (chunked at 100 messages/call). A batch counts as
  **one** request regardless of recipient count.
- **A min-interval throttle** (`throttle()` in `lib/email.js`) gates *every*
  Resend HTTP call — single and batch — spacing consecutive calls ~130ms apart
  (≤ ~8/sec). It's in-memory, so it guards a single process (one cron
  invocation); overlapping invocations are separately CAS-guarded from
  double-sending.

## The six email types

| # | Function (`lib/email.js`) | Recipients | Trigger | Sent from |
|---|---|---|---|---|
| 1 | `sendGroupEventEmails` | **All active group members with an email** (fan-out → batched) | A group poll is created — either auto-created by the daily cron (`runAutoCreate`) or created via the UI. Fires inside `createEventCore` (`lib/eventCreation.js`). | Cron task 1 / event creation |
| 2 | `sendPresendNoticeEmail` | 1 — the schedule's `notify_email` (owner) | 3 days before the next auto poll goes out, when the previous poll never had a date picked. Best-effort heads-up + one-click pause; the new poll goes out regardless. | Cron task 2 (`runPresendNotices`) |
| 3 | `sendOwnerSummaryEmail` | 1 — resolved owner notify email | A poll resolves: either **everyone responded** (`reason: 'all_responded'`, fired from the respond route's all-responded hook) or the **response deadline passed** (`reason: 'deadline'`, fired from cron task 3 `runDeadlineSummaries`). Shares the `events.owner_summary_sent_at` marker across both paths — claimed before sending. For opted-in auto polls, the email also carries the auto-schedule warning block. | Respond route / Cron task 3 |
| 4 | `sendAutoScheduledEmail` | 1 — schedule's `notify_email` (owner) | The daily cron created the Google Calendar event for an opted-in poll (cron task 4 `runAutoSchedules`, success path). Includes the full roster bucket accounting (invited / no email / didn't respond / not available / non-members). | Cron task 4 |
| 5 | `sendAutoScheduleFailedEmail` | 1 — schedule's `notify_email` (owner) | Auto-schedule day arrived but no event could be created — `no_availability` (no offered date has an available respondent) or `reconnect_google` (the stored Google credential is dead). The attempt is consumed; schedule manually. | Cron task 4 |
| 6 | `sendRecapEmail` | 1 — resolved owner notify email | The morning after a group hangout with no recap, then one reminder 3 days later. Claimed on `hangout_recaps.email_sent_on` / `reminder_sent_on`. Never for hangouts before 2027, cancelled ones, or logged ones. | Cron task 5 (`runPastHangouts`) |

Only type 1 is a fan-out (many recipients per trigger); types 2–6 are each a
single email to the owner and are `await`ed sequentially by the cron, so they
never burst.

## Where the triggers live

- Daily cron: `app/api/cron/daily/route.js` — tasks 1–5 in order (auto-create,
  pre-send notice, deadline summary, auto-schedule, past hangouts). See `CLAUDE.md` and
  `docs/decisions.md` for the CAS/marker semantics.
- All-responded hook: `app/api/respond/[slug]/route.js` (shares the
  `owner_summary_sent_at` marker with cron task 3).
- Event creation: `lib/eventCreation.js` → `createEventCore`.

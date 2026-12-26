# Year-in-review data

Raw data captured so a per-group year in review can be generated later. The review itself, and all stat calculations, are not built. Design decisions are in `docs/decisions.md`; terms are in `CONTEXT.md`.

## Captured now (migration 010)

| Field | Written by | Future stat |
|---|---|---|
| `event_invites.sent_at`, `resend_message_id` | `createEventCore` → `recordInvitesSent`, once Resend accepts the poll invite | Start of the response-speed clock |
| `responses.first_confirmed_at` | Respond route `save` with `confirmed: true` → `recordConfirmation` (set once) | Fastest responder: `first_confirmed_at − sent_at` |
| `response_confirmations` (type, dates, +1, `confirmed_at`) | Same call, one row per confirmation; autosaves are not recorded | Most changed answers, late changes |
| `event_followups.host_participant_id` | Calendar route, when the event is created from someone's hosting answer → `resolvePlannedHost` | Most frequent host (planned, not confirmed) |

All writes are best-effort (`lib/timingCapture.js`): a failure is logged and never blocks a guest or a poll.

## Reading it correctly

- **No invite row:** the member had no email, email was off, or the send failed. Measure from `events.created_at` and mark it approximate.
- **`first_confirmed_at` is null:** never confirmed, or last confirmed before this shipped. Not a slow response; leave it out of averages.
- **Use only polls created after this shipped for response speed.** Someone who confirmed earlier and confirms again gets the later time.
- **Deleted responses** keep their history. If someone was deleted and responded again, they have two response rows; use the earliest confirmation for that participant.
- **Planned host** is null for automatic scheduling and for calendar events not created from a hosting answer.

- **`outcome = 'unknown'` or no recap row:** nobody confirmed it. Exclude it, or label it as an estimate.
- **Attendance is confirmed only when the recap's outcome is `happened`.** Otherwise `attended_override` is just the taps the organizer made, and everyone else is an estimate.
- **"Said they were free but didn't come"** is the closest thing to a flake rate; there is no real RSVP.
- **Home ZIPs:** use the copy on `group_event_attendance`, never the member's current one, for past distances.
- **Where it was:** `venue_zip`, or for `place_type = 'home'` the host's copied ZIP when `venue_zip` is null.
- **Logged hangouts** (`events.is_logged`) have no responses or invites. Leave them out of response stats.

## Captured by the organizer (migration 011)

| Field | Written by | Future stat |
|---|---|---|
| `hangout_recaps.outcome`, `occurred_on`, `start_time` | Group page → `save_recap` / `log_hangout` | Hangouts held, cancellations, favourite day and time |
| `group_event_attendance.attended_override` (every active member) | Same, when it happened | Attendance, streaks, who comes together |
| `host_member_id`, `place_type`, `venue_name`, `venue_zip` | Same; host prefilled from the planned host | Most frequent host, favourite places |
| `extra_guests` | Same; prefilled from +1s and non-member responses | Total headcount |
| `cuisines`, `highlight`, `mvp_member_id`, `album_url` | Same | Top cuisine, highlights, MVP, photo link |
| `group_members.home_zip` | Group page → `update_member` | Current ZIP only |
| `group_event_attendance.home_zip` | Daily cron the morning after, saving a recap for a past date, or adding a first ZIP → `copyHomeZips` | Distance travelled |

`save_recap` and the ZIP rules live in `lib/hangouts.js`; options, validation and prefill in `lib/recap.js`.

## Derived later, so not stored

Day of week, month and season come from the final date. Weather and holidays can be looked up from date and place. Distance comes from the ZIPs.

## Decided against

Guest surveys, cost, and headlines. Photo uploads and Google Calendar RSVPs are deferred.

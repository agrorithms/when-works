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

## Derived later, so not stored

Day of week, month and season come from the final date. Weather and holidays can be looked up from date and place. Distance will come from the ZIPs in part 2.

## Not built yet (part 2)

Organizer recap (outcome, attendance confirmation, host, place, date and time, cuisine, highlight, MVP, album link, extra guests), member home ZIPs, recap emails, and "Log a hangout".

## Decided against

Guest surveys, cost, and headlines. Photo uploads and Google Calendar RSVPs are deferred.

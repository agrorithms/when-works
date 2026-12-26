// Server-only helpers for the "a date is decided" record. A CLOSED
// event_followups row with a selected_date and no invites is how a scheduled
// date enters the app without opening a hosting-coordination round:
// attendance counting, the group page's "Date: …", and the cron's
// "previous poll resolved" check all key off rounds with a selected_date.
// Written by both the manual Google-generate route and the daily cron's
// auto-scheduler.

// Call after picking a date. A cancelled hangout is back on, and one moved to a
// later date needs its own recap emails and home ZIPs. A recap saying it
// happened is left alone. Best-effort: the date itself is already saved.
export async function restartHangout(supabaseAdmin, eventId, selectedDate) {
    const isUpcoming = selectedDate >= new Date().toISOString().slice(0, 10)
    const results = await Promise.all([
        supabaseAdmin
            .from('hangout_recaps')
            .delete()
            .eq('event_id', eventId)
            .in('outcome', isUpcoming ? ['cancelled', 'unknown'] : ['cancelled']),
        ...(isUpcoming
            ? [supabaseAdmin.from('group_event_attendance').update({ home_zip: null }).eq('event_id', eventId)]
            : []),
    ])
    const error = results.find((result) => result.error)?.error
    if (error) console.error('[rounds] could not restart the hangout:', error.message)
}

export async function recordScheduledDate(supabaseAdmin, { eventId, selectedDate, timezone, calendarEventId = null, calendarPayload = null, hostParticipantId = null }) {
    const row = {
        event_id: eventId,
        selected_date: selectedDate,
        status: 'closed',
    }
    if (timezone) row.timezone = timezone
    if (hostParticipantId) row.host_participant_id = hostParticipantId
    if (calendarEventId) {
        row.calendar_sync_status = 'synced'
        row.calendar_event_id = calendarEventId
        row.calendar_payload = calendarPayload
    }

    const { data, error } = await supabaseAdmin
        .from('event_followups')
        .insert(row)
        .select('id, selected_date')
        .single()

    if (error || !data) {
        return { error: error?.message || 'Could not record the scheduled date.' }
    }
    await restartHangout(supabaseAdmin, eventId, selectedDate)
    return { round: data }
}

// Any round with a picked date = the poll is resolved (by any path: hosting
// round, manual generate, or a previous auto-schedule run). So is a recap
// saying the hangout happened or was cancelled.
export async function hasResolvedRound(supabaseAdmin, eventId) {
    const [rounds, recap] = await Promise.all([
        supabaseAdmin
            .from('event_followups')
            .select('id')
            .eq('event_id', eventId)
            .not('selected_date', 'is', null)
            .limit(1),
        hasRecap(supabaseAdmin, eventId),
    ])

    const error = rounds.error?.message || recap.error
    if (error) return { error }
    return { resolved: rounds.data.length > 0 || recap.answered }
}

// True when the organizer has said the hangout happened or was cancelled.
// Automation should skip these without using up its markers, because a
// cancellation can be undone.
export async function hasRecap(supabaseAdmin, eventId) {
    const { data, error } = await supabaseAdmin
        .from('hangout_recaps')
        .select('event_id')
        .eq('event_id', eventId)
        .neq('outcome', 'unknown')
        .limit(1)

    if (error) return { error: error.message }
    return { answered: data.length > 0 }
}

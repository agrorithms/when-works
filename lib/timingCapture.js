// Server-only writes of raw timing data for the future year in review (see
// docs/wrapped-data.md). Everything here is best-effort: a failed write is
// logged and never fails the guest's save or the poll's creation.

// Call after a save that confirmed a response. Appends to the history and
// stamps first_confirmed_at once — the `is null` filter keeps the first value.
export async function recordConfirmation(supabaseAdmin, response) {
    try {
        const confirmedAt = new Date().toISOString()
        const [stamp, history] = await Promise.all([
            supabaseAdmin
                .from('responses')
                .update({ first_confirmed_at: confirmedAt })
                .eq('id', response.id)
                .is('first_confirmed_at', null),
            supabaseAdmin
                .from('response_confirmations')
                .insert({
                    response_id: response.id,
                    response_type: response.response_type,
                    dates: response.dates || [],
                    includes_so: Boolean(response.includes_so),
                    confirmed_at: confirmedAt,
                }),
        ])
        const error = stamp.error || history.error
        if (error) console.error('[timing] could not record confirmation:', error.message)
    } catch (error) {
        console.error('[timing] could not record confirmation:', error)
    }
}

// `sent` is sendGroupEventEmails' list of accepted invites:
// [{ memberId, sentAt, messageId }].
export async function recordInvitesSent(supabaseAdmin, eventId, sent) {
    if (!sent || sent.length === 0) return

    try {
        const { error } = await supabaseAdmin
            .from('event_invites')
            .insert(sent.map(({ memberId, sentAt, messageId }) => ({
                event_id: eventId,
                member_id: memberId,
                sent_at: sentAt,
                resend_message_id: messageId,
            })))
        if (error) console.error('[timing] could not record invites:', error.message)
    } catch (error) {
        console.error('[timing] could not record invites:', error)
    }
}

// The person whose hosting answer a calendar event was created from. Null when
// the invite isn't part of this event or the respondent has no participant.
export async function resolvePlannedHost(supabaseAdmin, eventId, inviteId) {
    if (typeof inviteId !== 'string' || !inviteId) return null

    try {
        const { data: invite, error } = await supabaseAdmin
            .from('event_followup_invites')
            .select('response_id, followup_id')
            .eq('id', inviteId)
            .maybeSingle()
        if (error || !invite) return null

        const [roundResult, responseResult] = await Promise.all([
            supabaseAdmin
                .from('event_followups')
                .select('id')
                .eq('id', invite.followup_id)
                .eq('event_id', eventId)
                .maybeSingle(),
            // Deleted responses still name the right person, so no deleted_at filter.
            supabaseAdmin
                .from('responses')
                .select('participant_id')
                .eq('id', invite.response_id)
                .maybeSingle(),
        ])
        if (!roundResult.data) return null
        return responseResult.data?.participant_id || null
    } catch (error) {
        console.error('[timing] could not resolve the planned host:', error)
        return null
    }
}

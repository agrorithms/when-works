// Server-only reads and writes for hangouts after the fact: organizer recaps
// and the home ZIPs copied onto each past hangout.

import { createEventCore, generateUniqueSlug } from './eventCreation'
import { hangoutDate, validateRecap } from './recap'

export const RECAP_COLUMNS = 'event_id, outcome, occurred_on, start_time, host_member_id, place_type, venue_name, venue_zip, extra_guests, cuisines, highlight, mvp_member_id, album_url'

// Saves a recap and, when the hangout happened, confirms the attendance of
// every active member. Returns { recap } or { error, status }.
export async function saveRecap(supabaseAdmin, group, event, body, today) {
    // Someone who has since left can stay the recorded host or MVP.
    const { data: existing, error } = await supabaseAdmin
        .from('hangout_recaps')
        .select('host_member_id, mvp_member_id')
        .eq('event_id', event.id)
        .maybeSingle()
    if (error) return { error: 'Could not load the recap.', status: 500 }

    const checked = await checkRecap(supabaseAdmin, group, body, today, [existing?.host_member_id, existing?.mvp_member_id])
    if (checked.error) return checked
    return storeRecap(supabaseAdmin, group, event.id, checked, today)
}

// Records a hangout that never had a poll: an event with its public response
// page off, plus its recap. Returns { event, recap } or { error, status }.
export async function logHangout(supabaseAdmin, group, body, today) {
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : ''
    if (!title) return { error: 'Give the hangout a name.', status: 400 }

    // Checked before creating anything, so a bad form leaves nothing behind.
    const checked = await checkRecap(supabaseAdmin, group, { ...body, outcome: 'happened' }, today)
    if (checked.error) return checked

    const { slug, error: slugError } = await generateUniqueSlug(supabaseAdmin, title)
    if (slugError) return { error: 'Could not log the hangout.', status: 500 }

    const created = await createEventCore(supabaseAdmin, {
        title,
        slug,
        dateRangeStart: checked.recap.occurred_on,
        dateRangeEnd: checked.recap.occurred_on,
        responseDeadline: null,
        accessMode: group.access_mode,
        ownerParticipantId: group.owner_participant_id,
        group,
        isLogged: true,
    })
    if (created.error) return { error: 'Could not log the hangout.', status: 500 }

    const stored = await storeRecap(supabaseAdmin, group, created.event.id, checked, today)
    if (stored.error) {
        await supabaseAdmin.from('events').delete().eq('id', created.event.id)
        return stored
    }
    return { event: { id: created.event.id, title }, recap: stored.recap }
}

async function checkRecap(supabaseAdmin, group, body, today, keepIds = []) {
    const { data: members, error: membersError } = await supabaseAdmin
        .from('group_members')
        .select('id')
        .eq('group_id', group.id)
        .is('removed_at', null)
    if (membersError) return { error: 'Could not load the group.', status: 500 }

    const memberIds = members.map((member) => member.id)

    const validated = validateRecap(body, { memberIds, today, keepIds })
    if (validated.error) return { error: validated.error, status: 400 }
    return { ...validated, memberIds }
}

async function storeRecap(supabaseAdmin, group, eventId, { recap: fields, attendedMemberIds, memberIds }, today) {
    const now = new Date().toISOString()

    // Attendance first: a saved recap promises that the list is confirmed.
    if (attendedMemberIds && memberIds.length > 0) {
        const attended = new Set(attendedMemberIds)
        const { error } = await supabaseAdmin
            .from('group_event_attendance')
            .upsert(
                memberIds.map((memberId) => ({
                    group_id: group.id,
                    event_id: eventId,
                    member_id: memberId,
                    attended_override: attended.has(memberId),
                    updated_at: now,
                })),
                { onConflict: 'event_id,member_id' }
            )
        if (error) return { error: 'Could not save attendance.', status: 500 }
    }

    const { data: recap, error } = await supabaseAdmin
        .from('hangout_recaps')
        .upsert({ event_id: eventId, ...fields, updated_at: now }, { onConflict: 'event_id' })
        .select(RECAP_COLUMNS)
        .single()
    if (error || !recap) return { error: 'Could not save the recap.', status: 500 }

    if (recap.outcome !== 'unknown') await settlePoll(supabaseAdmin, eventId)

    // The daily job only looks back so far; a hangout recorded late needs its
    // ZIPs now. Only logged: the recap itself is saved.
    if (recap.outcome === 'happened' && recap.occurred_on < today) {
        try {
            await copyHomeZips(supabaseAdmin, [{ event: { id: eventId, group_id: group.id } }])
        } catch (zipError) {
            console.error('[recap] could not copy home ZIPs:', zipError)
        }
    }

    return { recap }
}

// A recapped or cancelled hangout needs no more scheduling: drop a pending
// calendar event and mark the organizer's summary email as handled. The cron
// also re-checks via hasResolvedRound, so a failure here is only logged.
async function settlePoll(supabaseAdmin, eventId) {
    const results = await Promise.all([
        supabaseAdmin
            .from('events')
            .update({ auto_schedule_on: null })
            .eq('id', eventId)
            .is('auto_scheduled_at', null),
        supabaseAdmin
            .from('events')
            .update({ owner_summary_sent_at: new Date().toISOString() })
            .eq('id', eventId)
            .is('owner_summary_sent_at', null),
    ])
    const error = results.find((result) => result.error)?.error
    if (error) console.error('[recap] could not settle the poll:', error.message)
}

// Group hangouts dated before today: [{ event, date, recap, round }]. Pass a
// groupId for one group, or `since` for recent hangouts in every group.
export async function loadPastHangouts(supabaseAdmin, { groupId = null, since = null, today }) {
    const must = ({ data, error }) => {
        if (error) throw new Error(error.message)
        return data || []
    }

    let query = supabaseAdmin.from('events').select('id, title, group_id').not('group_id', 'is', null)
    if (groupId) {
        query = query.eq('group_id', groupId)
    } else {
        const [rounds, recaps] = await Promise.all([
            supabaseAdmin.from('event_followups').select('event_id').gte('selected_date', since).lt('selected_date', today),
            supabaseAdmin.from('hangout_recaps').select('event_id').gte('occurred_on', since).lt('occurred_on', today),
        ])
        const recentIds = [...new Set([...must(rounds), ...must(recaps)].map((row) => row.event_id))]
        if (recentIds.length === 0) return []
        query = query.in('id', recentIds)
    }

    const events = must(await query)
    if (events.length === 0) return []
    const eventIds = events.map((event) => event.id)

    const [roundsResult, recapsResult] = await Promise.all([
        supabaseAdmin
            .from('event_followups')
            .select('event_id, selected_date')
            .in('event_id', eventIds)
            .not('selected_date', 'is', null)
            .order('created_at', { ascending: false }),
        supabaseAdmin
            .from('hangout_recaps')
            .select('event_id, outcome, occurred_on, email_sent_on, reminder_sent_on')
            .in('event_id', eventIds),
    ])
    const rounds = must(roundsResult)
    const recaps = must(recapsResult)

    return events
        .map((event) => {
            // Newest first, so find() is the latest round.
            const round = rounds.find((row) => row.event_id === event.id) || null
            const recap = recaps.find((row) => row.event_id === event.id) || null
            return { event, round, recap, date: hangoutDate(recap, round) }
        })
        .filter(({ date }) => date && date < today && (!since || date >= since))
}

// Copies each active member's current home ZIP onto hangouts that have none
// saved for them. Never replaces a saved ZIP, so past distances stay correct
// when someone moves. Throws on failure.
export async function copyHomeZips(supabaseAdmin, hangouts, { memberId = null } = {}) {
    if (hangouts.length === 0) return

    const groupIds = [...new Set(hangouts.map(({ event }) => event.group_id))]
    let memberQuery = supabaseAdmin
        .from('group_members')
        .select('id, group_id, home_zip')
        .in('group_id', groupIds)
        .is('removed_at', null)
        .not('home_zip', 'is', null)
    if (memberId) memberQuery = memberQuery.eq('id', memberId)

    const { data: members, error: membersError } = await memberQuery
    if (membersError) throw new Error(membersError.message)
    if (members.length === 0) return

    const { data: saved, error: savedError } = await supabaseAdmin
        .from('group_event_attendance')
        .select('event_id, member_id')
        .in('event_id', hangouts.map(({ event }) => event.id))
        .not('home_zip', 'is', null)
    if (savedError) throw new Error(savedError.message)

    const alreadySaved = new Set(saved.map((row) => `${row.event_id}:${row.member_id}`))
    const rows = hangouts.flatMap(({ event }) => members
        .filter((member) => member.group_id === event.group_id && !alreadySaved.has(`${event.id}:${member.id}`))
        .map((member) => ({
            group_id: event.group_id,
            event_id: event.id,
            member_id: member.id,
            home_zip: member.home_zip,
        })))
    if (rows.length === 0) return

    const { error } = await supabaseAdmin
        .from('group_event_attendance')
        .upsert(rows, { onConflict: 'event_id,member_id' })
    if (error) throw new Error(error.message)
}

// Sets, changes or clears a member's home ZIP. Clearing also erases it from
// past hangouts, so it's gone when someone asks for that. Throws on failure.
export async function updateHomeZip(supabaseAdmin, group, member, zip, today) {
    const past = await loadPastHangouts(supabaseAdmin, { groupId: group.id, today })

    // Past hangouts the daily job hasn't reached yet belong to the old ZIP.
    if (member.home_zip && zip) await copyHomeZips(supabaseAdmin, past, { memberId: member.id })

    const { error } = await supabaseAdmin.from('group_members').update({ home_zip: zip }).eq('id', member.id)
    if (error) throw new Error(error.message)

    if (zip) {
        await copyHomeZips(supabaseAdmin, past, { memberId: member.id })
    } else {
        const { error: clearError } = await supabaseAdmin
            .from('group_event_attendance')
            .update({ home_zip: null })
            .eq('member_id', member.id)
        if (clearError) throw new Error(clearError.message)
    }
}

// Compare-and-set claims for the two recap emails: true for exactly one caller,
// and only while the recap is still unanswered. Throws on failure.
export async function claimRecapEmail(supabaseAdmin, eventId, today) {
    // The row usually doesn't exist yet, so inserting it is the claim.
    const { data: inserted, error: insertError } = await supabaseAdmin
        .from('hangout_recaps')
        .upsert({ event_id: eventId, email_sent_on: today }, { onConflict: 'event_id', ignoreDuplicates: true })
        .select('event_id')
    if (insertError) throw new Error(insertError.message)
    if (inserted.length > 0) return true

    return claimMarker(supabaseAdmin, eventId, 'email_sent_on', today)
}

export function claimRecapReminder(supabaseAdmin, eventId, today) {
    return claimMarker(supabaseAdmin, eventId, 'reminder_sent_on', today)
}

async function claimMarker(supabaseAdmin, eventId, column, today) {
    const { data, error } = await supabaseAdmin
        .from('hangout_recaps')
        .update({ [column]: today })
        .eq('event_id', eventId)
        .eq('outcome', 'unknown')
        .is(column, null)
        .select('event_id')
    if (error) throw new Error(error.message)
    return data.length > 0
}

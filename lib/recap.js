// Pure organizer-recap logic: options, validation and prefill. Dependency-free
// besides sibling pure modules so client pages can import it; "today" is
// always a parameter.

import { getAttendeeWeight, isResponseAvailableOnDate } from './attendance'
import { normalizeEventTime } from './autoSchedule'

// Hangouts before this never ask for a recap (one can still be added).
export const RECAPS_START = '2027-01-01'

export const PLACE_TYPES = {
    home: "Someone's home",
    restaurant: 'Restaurant',
    bar: 'Bar',
    park: 'Park',
    other: 'Somewhere else',
}

export const CUISINES = {
    american: 'American',
    bbq: 'BBQ',
    chinese: 'Chinese',
    indian: 'Indian',
    italian: 'Italian',
    japanese: 'Japanese',
    korean: 'Korean',
    mediterranean: 'Mediterranean',
    mexican: 'Mexican',
    pizza: 'Pizza',
    thai: 'Thai',
    vietnamese: 'Vietnamese',
    homemade: 'Homemade',
    snacks: 'Snacks',
    other: 'Other',
}

const OUTCOMES = ['happened', 'cancelled', 'unknown']
const MAX_EXTRA_GUESTS = 500

export function isValidDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const date = new Date(value + 'T12:00:00Z')
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

// US 5-digit ZIPs only. '' and null clear. Returns { zip } or { error }.
export function parseZip(value) {
    if (value === null || value === undefined) return { zip: null }
    const zip = typeof value === 'string' ? value.trim() : null
    if (zip === '') return { zip: null }
    if (zip === null || !/^\d{5}$/.test(zip)) return { error: 'Enter a 5-digit ZIP code.' }
    return { zip }
}

function optionalText(value, maxLength) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) || null : null
}

function parseAlbumUrl(value) {
    const text = optionalText(value, 2000)
    if (!text) return { url: null }
    try {
        const url = new URL(text)
        if (['http:', 'https:'].includes(url.protocol)) return { url: text }
    } catch { /* falls through */ }
    return { error: 'The album link must be a web address starting with http:// or https://.' }
}

// Returns { recap, attendedMemberIds } or { error }. attendedMemberIds is null
// unless the hangout happened: only then is the attendance list confirmed.
// keepIds: the saved host and MVP, still allowed after they leave the group.
export function validateRecap(body, { memberIds, today, keepIds = [] }) {
    if (!OUTCOMES.includes(body.outcome)) return { error: 'Say whether the hangout happened.' }

    // Cancelled and unknown leave any earlier details alone.
    if (body.outcome !== 'happened') {
        return { recap: { outcome: body.outcome }, attendedMemberIds: null }
    }

    if (!isValidDate(body.occurred_on)) return { error: 'Enter the date it happened.' }
    if (body.occurred_on > today) return { error: "A hangout can't have happened in the future." }

    const isMember = (id) => memberIds.includes(id)
    if (!Array.isArray(body.attendedMemberIds) || !body.attendedMemberIds.every(isMember)) {
        return { error: 'The attendance list is out of date. Reload the page and try again.' }
    }

    const host = body.host_member_id || null
    const mvp = body.mvp_member_id || null
    const canBeNamed = (id) => isMember(id) || keepIds.includes(id)
    if ((host && !canBeNamed(host)) || (mvp && !canBeNamed(mvp))) {
        return { error: 'The host and MVP must be group members.' }
    }

    const startTime = body.start_time ? normalizeEventTime(body.start_time) : null
    if (body.start_time && !startTime) return { error: 'Enter a valid start time.' }

    const placeType = body.place_type || null
    if (placeType && !Object.hasOwn(PLACE_TYPES, placeType)) return { error: 'Pick a type of place from the list.' }

    const venueZip = parseZip(body.venue_zip)
    if (venueZip.error) return { error: venueZip.error }

    const extraGuests = body.extra_guests ?? 0
    if (!Number.isInteger(extraGuests) || extraGuests < 0 || extraGuests > MAX_EXTRA_GUESTS) {
        return { error: 'Extra guests must be a whole number, 0 or more.' }
    }

    const cuisines = body.cuisines ?? []
    if (!Array.isArray(cuisines) || !cuisines.every((c) => typeof c === 'string' && Object.hasOwn(CUISINES, c))) {
        return { error: 'Pick cuisines from the list.' }
    }

    const album = parseAlbumUrl(body.album_url)
    if (album.error) return { error: album.error }

    return {
        recap: {
            outcome: 'happened',
            occurred_on: body.occurred_on,
            start_time: startTime,
            host_member_id: host,
            place_type: placeType,
            // Only what the chosen place can have; the form hides the rest.
            venue_name: placeType && placeType !== 'home' ? optionalText(body.venue_name, 120) : null,
            venue_zip: placeType ? venueZip.zip : null,
            extra_guests: extraGuests,
            cuisines: [...new Set(cuisines)],
            highlight: optionalText(body.highlight, 500),
            mvp_member_id: mvp,
            album_url: album.url,
        },
        attendedMemberIds: body.attendedMemberIds,
    }
}

// The date a hangout counts under: the recap's when it happened, else the
// latest picked date. Null = no date known.
export function hangoutDate(recap, round) {
    if (recap?.outcome === 'happened') return recap.occurred_on
    return round?.selected_date || null
}

export function isRecapDue(recap, round, today) {
    if (recap && recap.outcome !== 'unknown') return false
    const date = round?.selected_date
    return Boolean(date && date >= RECAPS_START && date < today)
}

// Who probably came on a date: available members by id, plus a count of extra
// guests (members' +1s, and available respondents who aren't members).
// responses: [{ member_id, confirmed, response_type, dates, includes_so,
// still_available }] — still_available is their hosting answer, if any.
export function estimateAttendance(responses, date) {
    const attendedMemberIds = []
    let extraGuests = 0

    for (const response of date ? responses : []) {
        if (!response.confirmed || response.still_available === false) continue
        if (!isResponseAvailableOnDate(response, date)) continue
        if (response.member_id) attendedMemberIds.push(response.member_id)
        extraGuests += getAttendeeWeight(response) - (response.member_id ? 1 : 0)
    }

    return { attendedMemberIds: [...new Set(attendedMemberIds)], extraGuests }
}

// Starting values for a recap form: what was saved before a cancellation was
// undone, else best guesses from the plan.
export function prefillRecap({ stored, round, responses, members }) {
    if (stored?.occurred_on) return { ...stored, start_time: normalizeEventTime(stored.start_time) }

    const date = round?.selected_date || null
    return {
        occurred_on: date,
        start_time: normalizeEventTime(round?.calendar_payload?.startTime),
        host_member_id: members.find((member) => member.participant_id === round?.host_participant_id)?.id || null,
        extra_guests: estimateAttendance(responses, date).extraGuests,
    }
}

import { beforeEach, describe, expect, it } from 'vitest'
import { createWorld } from './support/world'

const world = await createWorld()

let group, ana, ben, poll

// Ana is free on Feb 5 and bringing a +1; Ben never answers. "Now" is Feb 6.
beforeEach(async () => {
    group = await world.createGroup({ cadence: { unit: 'day', interval: 7 } })
    ana = await world.addMember(group, 'Ana', 'ana@example.test')
    ben = await world.addMember(group, 'Ben')
    poll = await world.createPoll({ group })
    await world.respond(poll, { memberToken: ana.member_token }, { dates: ['2027-02-05'], plusOne: true })
    await world.pickDate(poll, '2027-02-05')
    world.setNow('2027-02-06T15:00:00Z')
})

const happened = (extra = {}) => ({
    outcome: 'happened', occurred_on: '2027-02-05', attendedMemberIds: [ana.id], ...extra,
})
const attendedCounts = async () => Object.fromEntries(
    (await world.loadGroup(group)).members.map((member) => [member.display_name, member.attendedCount])
)

describe('before a recap', () => {
    it('is unknown, needs a recap, and still uses the availability estimate', async () => {
        const hangout = await world.hangout(group, poll)
        expect(hangout.recap).toBeNull()
        expect(hangout.recap_due).toBe(true)
        expect(await attendedCounts()).toEqual({ Ana: 1, Ben: 0 })
    })

    it('is prefilled with the planned date and extra guests', async () => {
        const { recap_prefill: prefill } = await world.hangout(group, poll)
        expect(prefill).toMatchObject({ occurred_on: '2027-02-05', extra_guests: 1, host_member_id: null })
    })

    it('counts a non-member and their +1 as extra guests', async () => {
        world.setNow('2027-01-20T15:00:00Z')
        await world.respond(poll, {}, { name: 'Cal', dates: ['2027-02-05'], plusOne: true })
        world.setNow('2027-02-06T15:00:00Z')

        expect((await world.hangout(group, poll)).recap_prefill.extra_guests).toBe(3)
    })

    it('is not due on the day of the hangout itself', async () => {
        world.setNow('2027-02-05T15:00:00Z')
        expect((await world.hangout(group, poll)).recap_due).toBe(false)
    })
})

describe('a hangout that happened', () => {
    it('confirms the whole list, overriding the estimate both ways', async () => {
        const { status } = await world.saveRecap(group, poll, happened({ attendedMemberIds: [ben.id] }))
        expect(status).toBe(200)
        expect(await attendedCounts()).toEqual({ Ana: 0, Ben: 1 })
        expect((await world.hangout(group, poll)).recap_due).toBe(false)
    })

    it('keeps everything the organizer entered', async () => {
        const details = {
            start_time: '19:30',
            host_member_id: ben.id,
            place_type: 'restaurant',
            venue_name: 'Thai Palace',
            venue_zip: '11201',
            extra_guests: 2,
            cuisines: ['thai'],
            highlight: 'Ana won everything',
            mvp_member_id: ana.id,
            album_url: 'https://photos.example.test/album',
        }
        await world.saveRecap(group, poll, happened(details))
        expect((await world.hangout(group, poll)).recap).toMatchObject({
            outcome: 'happened', occurred_on: '2027-02-05', ...details,
        })
    })

    it('needs only the outcome, date and attendance', async () => {
        const { status } = await world.saveRecap(group, poll, happened())
        expect(status).toBe(200)
    })

    it('can be edited later', async () => {
        await world.saveRecap(group, poll, happened({ highlight: 'First' }))
        await world.saveRecap(group, poll, happened({ highlight: 'Second', attendedMemberIds: [ana.id, ben.id] }))
        expect((await world.hangout(group, poll)).recap.highlight).toBe('Second')
        expect(await attendedCounts()).toEqual({ Ana: 1, Ben: 1 })
    })

    it('uses the recap date for the cadence reminder when it moved', async () => {
        world.setNow('2027-02-14T15:00:00Z')
        expect((await world.loadGroup(group)).nudge.nudge).toBe(true)
        await world.saveRecap(group, poll, happened({ occurred_on: '2027-02-12' }))

        const { nudge } = await world.loadGroup(group)
        expect(nudge).toMatchObject({ nudge: false, lastDate: '2027-02-12' })
    })

    it('does not count people who join the group afterwards', async () => {
        await world.respond(poll, {}, { name: 'Cal', dates: ['2027-02-05'] })
        await world.saveRecap(group, poll, happened())
        const cal = await world.addMember(group, 'Cal', 'cal@example.test')
        await world.respond(poll, { memberToken: cal.member_token }, { dates: ['2027-02-05'] })

        expect((await attendedCounts()).Cal).toBe(0)
    })

    it('can be recorded for a poll whose date was never picked', async () => {
        const undated = await world.createPoll({ group, slug: 'undated' })
        await world.saveRecap(group, undated, happened({ occurred_on: '2027-02-04' }))
        expect(await world.hangout(group, undated)).toMatchObject({ selected_date: '2027-02-04', countable: true })
    })
})

describe('a cancelled hangout', () => {
    it('stops counting toward scores and the cadence reminder', async () => {
        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        expect(await attendedCounts()).toEqual({ Ana: 0, Ben: 0 })
        const { nudge } = await world.loadGroup(group)
        expect(nudge.lastDate).toBeNull()
        expect((await world.hangout(group, poll)).recap_due).toBe(false)
    })

    it('can be cancelled before its date', async () => {
        world.setNow('2027-02-01T15:00:00Z')
        const { status } = await world.saveRecap(group, poll, { outcome: 'cancelled' })
        expect(status).toBe(200)
    })

    it('can be set back to unknown', async () => {
        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        await world.saveRecap(group, poll, { outcome: 'unknown' })
        expect(await attendedCounts()).toEqual({ Ana: 1, Ben: 0 })
        expect((await world.hangout(group, poll)).recap_due).toBe(true)
    })
})

describe('rejected recaps', () => {
    it.each([
        ['an unknown outcome value', { outcome: 'maybe' }],
        ['a future date', { occurred_on: '2027-02-07' }],
        ['a missing date', { occurred_on: null }],
        ['an impossible date', { occurred_on: '2027-02-31' }],
        ['a missing attendance list', { attendedMemberIds: undefined }],
        ['someone outside the group', { attendedMemberIds: ['00000000-0000-4000-8000-000000000000'] }],
        ['a host outside the group', { host_member_id: '00000000-0000-4000-8000-000000000000' }],
        ['a street address as a ZIP', { venue_zip: '12 Main St' }],
        ['a link that is not a web address', { album_url: 'javascript:alert(1)' }],
        ['negative guests', { extra_guests: -1 }],
        ['an unlisted cuisine', { cuisines: ['gravel'] }],
    ])('%s', async (_label, change) => {
        const { status } = await world.saveRecap(group, poll, happened(change))
        expect(status).toBe(400)
        expect((await world.hangout(group, poll)).recap).toBeNull()
    })

    it('a poll from another group', async () => {
        const other = await world.createGroup({ name: 'Other' })
        const { status } = await world.saveRecap(other, poll, { outcome: 'cancelled' })
        expect(status).toBe(404)
    })
})

describe('attendance taps after a recap', () => {
    it('cannot silently drop a confirmed answer back to the estimate', async () => {
        await world.saveRecap(group, poll, happened({ attendedMemberIds: [] }))
        const { status } = await world.call('manageGroup', {
            params: { ref: group.ref },
            body: { action: 'set_attendance', eventId: poll.id, memberId: ana.id, attended: null },
        })
        expect(status).toBe(409)
        expect(await attendedCounts()).toEqual({ Ana: 0, Ben: 0 })
    })
})

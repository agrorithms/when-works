import { beforeEach, describe, expect, it } from 'vitest'
import { createWorld } from './support/world'

const world = await createWorld()
const ORGANIZER = 'organizer@example.test'

let group, ana, poll

beforeEach(async () => {
    world.signIn(ORGANIZER)
    group = await world.createGroup({ accessMode: 'google' })
    ana = await world.addMember(group, 'Ana', 'ana@example.test')
    poll = await world.createPoll({ group, accessMode: 'google' })
    await world.respond(poll, { memberToken: ana.member_token }, { dates: ['2027-02-05', '2027-02-19'], plusOne: true })
    world.emails.length = 0
})

const setZip = (home_zip) => world.group(group, { action: 'update_member', memberId: ana.id, home_zip })
const cronAt = async (date) => {
    world.setNow(`${date}T13:00:00Z`)
    await world.runCron()
}
const exported = async () => (await world.exportFor(ORGANIZER)).events_owned[0]
const savedZip = async () => (await exported()).attendance.find((row) => row.member_id === ana.id)?.home_zip ?? null

describe('a postponed hangout', () => {
    it('gets its own email and reminder for the new date', async () => {
        await world.pickDate(poll, '2027-02-05')
        await cronAt('2027-02-06')
        await world.pickDate(poll, '2027-02-19')
        await cronAt('2027-02-10')
        expect(world.emails).toHaveLength(1)

        await cronAt('2027-02-20')
        expect(world.emails).toHaveLength(2)
        expect(world.emails[1].subject).not.toMatch(/^Reminder/)
        await cronAt('2027-02-23')
        expect(world.emails[2].subject).toMatch(/^Reminder/)
    })

    it('uses the ZIP that applied on the new date', async () => {
        await setZip('11201')
        await world.pickDate(poll, '2027-02-05')
        await cronAt('2027-02-06')
        await world.pickDate(poll, '2027-02-19')
        await setZip('07030')
        await cronAt('2027-02-20')
        expect(await savedZip()).toBe('07030')
    })

    it('counts again when a new date is picked after a cancellation', async () => {
        await world.pickDate(poll, '2027-02-05')
        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        await world.pickDate(poll, '2027-02-19')
        world.setNow('2027-02-20T15:00:00Z')
        expect(await world.hangout(group, poll)).toMatchObject({ recap: null, recap_due: true, countable: true })
    })
})

describe('undoing a cancellation', () => {
    it('brings back the summary email', async () => {
        await world.addMember(group, 'Ben') // someone who hasn't answered
        poll = await world.createPoll({ group, slug: 'open-poll', accessMode: 'google' })
        world.emails.length = 0
        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        await cronAt('2027-02-01')
        const summaries = () => world.emails.filter((email) => email.text.includes('0 of 2 members'))
        expect(summaries()).toHaveLength(0)
        await world.saveRecap(group, poll, { outcome: 'unknown' })
        await cronAt('2027-02-02')
        expect(summaries()).toHaveLength(1)
    })

    it('brings back a pending automatic calendar event, even a day later', async () => {
        await world.db.pg.query(`update participants set google_refresh_token = 'test' where email = $1`, [ORGANIZER])
        const weekly = await world.createGroup({ accessMode: 'google', cadence: { unit: 'day', interval: 7 } })
        const ben = await world.addMember(weekly, 'Ben', 'ben@example.test')
        await world.group(weekly, {
            action: 'update_schedule', excluded_weekdays: [], lead_days: 7, deadline_days: 3, notify_email: ORGANIZER,
            auto_schedule_enabled: true, auto_event_time: '18:00', auto_event_timezone: 'America/New_York', auto_invite_scope: 'available',
        })
        await world.runCron()
        const auto = (await world.loadGroup(weekly)).events[0]
        await world.respond(auto, { memberToken: ben.member_token }, { dates: [auto.date_range_end] })

        await world.saveRecap(weekly, auto, { outcome: 'cancelled' })
        await cronAt('2027-01-11')
        expect(world.calendarEvents).toHaveLength(0)
        await world.saveRecap(weekly, auto, { outcome: 'unknown' })
        await cronAt('2027-01-12')
        expect(world.calendarEvents).toHaveLength(1)
    })

    it('brings back details entered before it was cancelled', async () => {
        world.setNow('2027-02-06T15:00:00Z')
        await world.saveRecap(group, poll, { outcome: 'happened', occurred_on: '2027-02-05', attendedMemberIds: [], highlight: 'Fun' })
        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        await world.saveRecap(group, poll, { outcome: 'unknown' })
        expect((await world.hangout(group, poll)).recap_prefill).toMatchObject({ occurred_on: '2027-02-05', highlight: 'Fun' })
    })
})

describe('erasing ZIPs', () => {
    it('can erase a member’s ZIP from past hangouts while removing them', async () => {
        await setZip('11201')
        await world.pickDate(poll, '2027-02-05')
        await cronAt('2027-02-06')
        await world.group(group, { action: 'remove_member', memberId: ana.id, eraseHomeZip: true })
        expect(await savedZip()).toBeNull()
        expect(JSON.stringify(await world.exportFor(ORGANIZER))).not.toContain('11201')
    })

    it('keeps the history when a member is simply removed', async () => {
        await setZip('11201')
        await world.pickDate(poll, '2027-02-05')
        await cronAt('2027-02-06')
        await world.group(group, { action: 'remove_member', memberId: ana.id })
        expect(await savedZip()).toBe('11201')
    })

    it('also clears a home location typed for hangouts they hosted', async () => {
        world.setNow('2027-02-06T15:00:00Z')
        await world.saveRecap(group, poll, {
            outcome: 'happened', occurred_on: '2027-02-05', attendedMemberIds: [ana.id],
            host_member_id: ana.id, place_type: 'home', venue_zip: '11201',
        })
        await setZip('07030')
        await setZip('')
        expect((await exported()).recap.venue_zip).toBeNull()
    })
})

describe('places', () => {
    it.each([
        ['home', { venue_name: null, venue_zip: '11201' }],
        [null, { venue_name: null, venue_zip: null }],
    ])('drops details that do not apply when the place is %s', async (place_type, expected) => {
        world.setNow('2027-02-06T15:00:00Z')
        await world.saveRecap(group, poll, {
            outcome: 'happened', occurred_on: '2027-02-05', attendedMemberIds: [],
            place_type, venue_name: 'Thai Palace', venue_zip: '11201',
        })
        expect((await world.hangout(group, poll)).recap).toMatchObject(expected)
    })
})

it('deleting the organizer’s account erases recaps of link-only polls in their group', async () => {
    const linkPoll = await world.createPoll({ group, slug: 'link-poll', accessMode: 'link' })
    world.setNow('2027-02-06T15:00:00Z')
    await world.saveRecap(group, linkPoll, { outcome: 'happened', occurred_on: '2027-02-05', attendedMemberIds: [], highlight: 'Secret' })
    await world.ok('deleteData', { body: { scope: 'all', confirmEmail: ORGANIZER } })
    const { rows } = await world.db.pg.query('select count(*)::int as n from hangout_recaps')
    expect(rows[0].n).toBe(0)
})

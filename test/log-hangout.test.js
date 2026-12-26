import { beforeEach, describe, expect, it } from 'vitest'
import { createWorld } from './support/world'

const world = await createWorld()
const ORGANIZER = 'organizer@example.test'

let group, ana, ben

beforeEach(async () => {
    world.signIn(ORGANIZER)
    group = await world.createGroup({ accessMode: 'google', cadence: { unit: 'day', interval: 7 } })
    ana = await world.addMember(group, 'Ana', 'ana@example.test')
    ben = await world.addMember(group, 'Ben')
    world.setNow('2027-02-06T15:00:00Z')
})

const log = (extra = {}) => world.call('manageGroup', {
    params: { ref: group.ref },
    body: {
        action: 'log_hangout', title: 'Surprise dinner', occurred_on: '2027-02-05',
        attendedMemberIds: [ben.id], host_member_id: ben.id, ...extra,
    },
})

const logged = async () => expect((await log()).status).toBe(200)

describe('logging a hangout that had no poll', () => {
    it('counts toward attendance and the cadence reminder', async () => {
        await logged()
        const { members, events, nudge } = await world.loadGroup(group)
        expect(events[0]).toMatchObject({
            title: 'Surprise dinner', is_logged: true, selected_date: '2027-02-05', recap_due: false,
            recap: { outcome: 'happened', host_member_id: ben.id },
        })
        expect(Object.fromEntries(members.map((member) => [member.display_name, member.attendedCount]))).toEqual({ Ana: 0, Ben: 1 })
        expect(nudge.nudge).toBe(false)
    })

    it('emails nobody', async () => {
        await logged()
        await world.runCron('2027-02-07')
        await world.runCron('2027-02-10')
        expect(world.emails).toEqual([])
    })

    it('saves home ZIPs straight away', async () => {
        await world.group(group, { action: 'update_member', memberId: ben.id, home_zip: '11201' })
        await logged()
        const { events_owned: [event] } = await world.exportFor(ORGANIZER)
        expect(event.attendance.find((row) => row.member_id === ben.id).home_zip).toBe('11201')
    })

    it('has no public response page', async () => {
        await logged()
        const [{ slug }] = (await world.loadGroup(group)).events
        world.signOut()
        const params = { slug }
        expect((await world.call('respond', { method: 'GET', params })).status).toBe(404)
        expect((await world.call('respond', {
            params, body: { action: 'start', memberToken: ana.member_token },
        })).status).toBe(404)
    })

    it('is not listed among the organizer’s polls or as awaiting a response', async () => {
        await logged()
        expect((await world.ok('events', { method: 'GET' })).events).toEqual([])
        world.signIn('ana@example.test')
        expect((await world.ok('pending', {})).pending).toEqual([])
    })

    it('does not shift when automatic polls start', async () => {
        const poll = await world.createPoll({ group, start: '2027-02-08', end: '2027-02-14', deadline: '2027-02-07', accessMode: 'google' })
        const schedule = {
            action: 'update_schedule', excluded_weekdays: [], lead_days: 7, deadline_days: 3, notify_email: ORGANIZER,
        }
        world.setNow('2027-02-07T15:00:00Z')
        await logged()
        await world.group(group, schedule)
        expect(poll.date_range_end).toBe('2027-02-14')
        expect((await world.loadGroup(group)).schedule.next_window_start).toBe('2027-02-15')
    })

    it('can be edited like any other recap', async () => {
        await logged()
        const [event] = (await world.loadGroup(group)).events
        await world.saveRecap(group, event, { outcome: 'happened', occurred_on: '2027-02-04', attendedMemberIds: [ana.id] })
        expect((await world.hangout(group, event)).selected_date).toBe('2027-02-04')
    })

    it.each([
        ['no title', { title: ' ' }],
        ['a future date', { occurred_on: '2027-03-01' }],
        ['no date', { occurred_on: null }],
        ['a bad ZIP', { venue_zip: 'abc' }],
    ])('is rejected with %s, leaving nothing behind', async (_label, change) => {
        expect((await log(change)).status).toBe(400)
        expect((await world.loadGroup(group)).events).toEqual([])
    })
})

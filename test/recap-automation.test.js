import { beforeEach, describe, expect, it } from 'vitest'
import { createWorld } from './support/world'

const world = await createWorld()
const ORGANIZER = 'organizer@example.test'

let group, ana, poll

// A weekly group whose automatic poll is open, with auto-scheduling on.
beforeEach(async () => {
    world.signIn(ORGANIZER)
    group = await world.createGroup({ accessMode: 'google', cadence: { unit: 'day', interval: 7 } })
    ana = await world.addMember(group, 'Ana', 'ana@example.test')
    await world.db.pg.query(
        `update participants set google_refresh_token = 'test', google_refresh_token_granted_at = now() where email = $1`,
        [ORGANIZER]
    )
    await world.group(group, {
        action: 'update_schedule', excluded_weekdays: [], lead_days: 7, deadline_days: 3, notify_email: ORGANIZER,
        auto_schedule_enabled: true, auto_event_time: '18:00', auto_event_timezone: 'America/New_York', auto_invite_scope: 'available',
    })
    await world.runCron()
    poll = (await world.loadGroup(group)).events[0]
    await world.respond(poll, { memberToken: ana.member_token }, {
        dates: [poll.date_range_start, poll.date_range_end], confirmed: false,
    })
    world.emails.length = 0
})

const summaries = () => world.emails.filter((email) => /deadline passed|everyone responded/.test(email.subject))
const dayAfter = (date, days = 1) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

describe('automation, for comparison', () => {
    it('emails a summary after the deadline, then creates the calendar event', async () => {
        await world.respond(poll, { memberToken: ana.member_token }, { dates: [poll.date_range_end] })
        expect(summaries()).toHaveLength(1)
        await world.runCron(dayAfter('2027-01-10'))
        expect(world.calendarEvents).toHaveLength(1)
    })
})

describe('cancelling an open poll', () => {
    it('stops the "pick a date" email', async () => {
        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        await world.runCron(dayAfter(poll.response_deadline))
        expect(summaries()).toHaveLength(0)
    })

    it('stops a calendar event that was about to be created', async () => {
        await world.respond(poll, { memberToken: ana.member_token }, { dates: [poll.date_range_end] })
        expect((await world.loadGroup(group)).pendingAutoSchedule).not.toBeNull()

        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        expect((await world.loadGroup(group)).pendingAutoSchedule).toBeNull()
        await world.runCron(dayAfter('2027-01-10'))
        expect(world.calendarEvents).toHaveLength(0)
    })

    it('stops the "previous poll was never finalized" notice', async () => {
        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        const { schedule } = await world.loadGroup(group)
        await world.runCron(dayAfter(schedule.next_send_on, -2))
        expect(world.emails.filter((email) => /never finalized/.test(email.subject))).toHaveLength(0)
    })
})

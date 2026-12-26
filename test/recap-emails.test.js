import { beforeEach, describe, expect, it } from 'vitest'
import { createWorld } from './support/world'

const world = await createWorld()
const ORGANIZER = 'organizer@example.test'

let group, ana

beforeEach(async () => {
    world.signIn(ORGANIZER)
    group = await world.createGroup({ accessMode: 'google' })
    ana = await world.addMember(group, 'Ana', 'ana@example.test')
})

async function hangoutOn(date, { inGroup = group, ...range } = {}) {
    const accessMode = inGroup?.access_mode ?? 'google'
    const poll = await world.createPoll({ group: inGroup, accessMode, ...range })
    await world.respond(poll, inGroup === group ? { memberToken: ana.member_token } : {}, { name: 'Ana', dates: [date] })
    await world.pickDate(poll, date)
    world.emails.length = 0
    return poll
}
const subjects = () => world.emails.map((email) => email.subject)

describe('recap emails', () => {
    it('go to the organizer only, the morning after, with a link to the recap', async () => {
        const poll = await hangoutOn('2027-02-05')
        await world.runCron('2027-02-05')
        expect(world.emails).toEqual([])

        await world.runCron('2027-02-06')
        expect(world.emails).toHaveLength(1)
        expect(world.emails[0].to).toEqual([ORGANIZER])
        expect(world.emails[0].text).toContain(`/groups/manage/${group.id}#recap-${poll.id}`)
    })

    it('are sent once even if the daily job runs twice', async () => {
        await hangoutOn('2027-02-05')
        await world.runCron('2027-02-06')
        await world.runCron('2027-02-06')
        expect(world.emails).toHaveLength(1)
    })

    it('are sent once even if two daily jobs overlap', async () => {
        await hangoutOn('2027-02-05')
        await Promise.all([world.runCron('2027-02-06'), world.runCron('2027-02-06')])
        expect(world.emails).toHaveLength(1)
    })

    it('remind once after 3 days, then stop', async () => {
        await hangoutOn('2027-02-05')
        await world.runCron('2027-02-06')
        await world.runCron('2027-02-08')
        expect(world.emails).toHaveLength(1)
        await world.runCron('2027-02-09')
        expect(subjects()[1]).toMatch(/^Reminder/)
        await world.runCron('2027-02-10')
        await world.runCron('2027-02-20')
        expect(world.emails).toHaveLength(2)
    })

    it('leave the hangout waiting for a recap', async () => {
        const poll = await hangoutOn('2027-02-05')
        world.setNow('2027-02-06T15:00:00Z')
        await world.runCron()
        expect(await world.hangout(group, poll)).toMatchObject({ recap: null, recap_due: true })
    })

    it('stop once the recap is saved', async () => {
        const poll = await hangoutOn('2027-02-05')
        world.setNow('2027-02-06T15:00:00Z')
        await world.runCron()
        await world.saveRecap(group, poll, { outcome: 'happened', occurred_on: '2027-02-05', attendedMemberIds: [] })
        await world.runCron('2027-02-09')
        expect(world.emails).toHaveLength(1)
    })

    it('are skipped for a hangout cancelled ahead of time', async () => {
        const poll = await hangoutOn('2027-02-05')
        await world.saveRecap(group, poll, { outcome: 'cancelled' })
        await world.runCron('2027-02-06')
        expect(world.emails).toEqual([])
    })

    it('catch up when the daily job misses a day', async () => {
        await hangoutOn('2027-02-05')
        await world.runCron('2027-02-08')
        expect(world.emails).toHaveLength(1)
    })

    it('ignore hangouts from before 2027', async () => {
        world.setNow('2026-12-20T12:00:00Z')
        const poll = await hangoutOn('2026-12-30', { start: '2026-12-28', end: '2026-12-31', deadline: '2026-12-27' })
        world.setNow('2027-01-02T15:00:00Z')
        await world.runCron()
        expect(world.emails.filter((email) => /recap/i.test(email.text))).toEqual([])
        expect((await world.hangout(group, poll)).recap_due).toBe(false)
    })

    it('ignore polls outside a group', async () => {
        await hangoutOn('2027-02-05', { inGroup: null })
        await world.runCron('2027-02-06')
        expect(world.emails).toEqual([])
    })

    it('are skipped when a link-only group has no email, and the group page still asks', async () => {
        world.signOut()
        const linkGroup = await world.createGroup({ name: 'Link only' })
        const poll = await hangoutOn('2027-02-05', { inGroup: linkGroup })
        const { errors } = await world.runCron('2027-02-06')
        expect(errors).toEqual([])
        expect(world.emails).toEqual([])
        world.setNow('2027-02-06T15:00:00Z')
        expect((await world.hangout(linkGroup, poll)).recap_due).toBe(true)
    })
})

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

const setZip = (home_zip) => world.call('manageGroup', {
    params: { ref: group.ref }, body: { action: 'update_member', memberId: ana.id, home_zip },
})
async function hangoutOn(date, slug) {
    const poll = await world.createPoll({ group, slug, accessMode: 'google' })
    await world.respond(poll, { memberToken: ana.member_token }, { dates: [date] })
    await world.pickDate({ ref: poll.id }, date)
    return poll
}
// The ZIP saved for Ana on each hangout, by slug.
async function savedZips() {
    const { events_owned: events } = await world.exportFor(ORGANIZER)
    return Object.fromEntries(events.map((event) => [
        event.slug, event.attendance.find((row) => row.member_id === ana.id)?.home_zip ?? null,
    ]))
}

describe('home ZIP', () => {
    it('can be set, changed and cleared by the organizer', async () => {
        await setZip(' 11201 ')
        expect((await world.loadGroup(group)).members[0].home_zip).toBe('11201')
        await setZip('07030')
        expect((await world.loadGroup(group)).members[0].home_zip).toBe('07030')
        await setZip('')
        expect((await world.loadGroup(group)).members[0].home_zip).toBeNull()
    })

    it('rejects anything but a 5-digit ZIP', async () => {
        expect((await setZip('12 Main St')).status).toBe(400)
        expect((await setZip(11201)).status).toBe(400)
    })

    it('is never shown to the member', async () => {
        await setZip('11201')
        const poll = await hangoutOn('2027-02-05', 'first')
        world.setNow('2027-02-06T15:00:00Z')
        await world.runCron()

        const own = JSON.stringify(await world.exportFor('ana@example.test'))
        world.signOut()
        const probe = JSON.stringify(await world.ok('respond', {
            params: { slug: poll.slug }, body: { action: 'start', resolveOnly: true, memberToken: ana.member_token },
        }))
        expect(own + probe).not.toContain('11201')
    })

    it('is copied onto a hangout the next morning, so moving only affects later ones', async () => {
        await setZip('11201')
        await hangoutOn('2027-02-05', 'first')
        await hangoutOn('2027-02-12', 'second')
        world.setNow('2027-02-06T15:00:00Z')
        await world.runCron()
        expect(await savedZips()).toEqual({ first: '11201', second: null })

        await setZip('07030')
        world.setNow('2027-02-13T15:00:00Z')
        await world.runCron()
        expect(await savedZips()).toEqual({ first: '11201', second: '07030' })
    })

    it('fills gaps in past hangouts when it is first added', async () => {
        await hangoutOn('2027-02-05', 'first')
        world.setNow('2027-03-20T15:00:00Z')
        await setZip('11201')
        expect(await savedZips()).toEqual({ first: '11201' })
    })

    it('uses the old ZIP for a past hangout the daily job has not reached yet', async () => {
        await setZip('11201')
        await hangoutOn('2027-02-05', 'first')
        world.setNow('2027-02-06T15:00:00Z')
        await setZip('07030')
        expect(await savedZips()).toEqual({ first: '11201' })
    })

    it('is removed from past hangouts when cleared', async () => {
        await setZip('11201')
        await hangoutOn('2027-02-05', 'first')
        world.setNow('2027-02-06T15:00:00Z')
        await world.runCron()
        await setZip('')
        expect(await savedZips()).toEqual({ first: null })
    })

    it('survives attendance being tapped and cleared', async () => {
        await setZip('11201')
        const poll = await hangoutOn('2027-02-05', 'first')
        world.setNow('2027-02-06T15:00:00Z')
        await world.runCron()
        const tap = (attended) => world.group(group, { action: 'set_attendance', eventId: poll.id, memberId: ana.id, attended })
        await tap(false)
        await tap(null)
        expect(await savedZips()).toEqual({ first: '11201' })
    })

    it('does not change attendance estimates', async () => {
        await setZip('11201')
        await hangoutOn('2027-02-05', 'first')
        world.setNow('2027-02-06T15:00:00Z')
        await world.runCron()
        expect((await world.loadGroup(group)).members[0].attendedCount).toBe(1)
    })
})

import { describe, expect, it } from 'vitest'
import { createWorld } from './support/world'

const world = await createWorld()
const ORGANIZER = 'organizer@example.test'

async function groupPoll() {
    world.signIn(ORGANIZER)
    const group = await world.createGroup({ accessMode: 'google' })
    const ana = await world.addMember(group, 'Ana', 'ana@example.test')
    const ben = await world.addMember(group, 'Ben')
    const poll = await world.createPoll({ group, accessMode: 'google' })
    return { group, ana, ben, poll }
}

async function exportedPoll() {
    const { events_owned: [event] } = await world.exportFor(ORGANIZER)
    return event
}

describe('response timing', () => {
    it('keeps the first confirmation time when someone edits and confirms again', async () => {
        const { ana, poll } = await groupPoll()
        const identity = { memberToken: ana.member_token }

        world.setNow('2027-01-11T09:00:00Z')
        await world.respond(poll, identity, { dates: ['2027-02-05'] })
        world.setNow('2027-01-12T09:00:00Z')
        await world.respond(poll, identity, { dates: ['2027-02-05', '2027-02-06'] })

        const { responses: [response] } = await exportedPoll()
        expect(new Date(response.first_confirmed_at).toISOString()).toBe('2027-01-11T09:00:00.000Z')
        expect(response.response_confirmations.map((row) => row.dates)).toEqual([
            ['2027-02-05'],
            ['2027-02-05', '2027-02-06'],
        ])
    })

    it('records nothing for autosaves that were never confirmed', async () => {
        const { ana, poll } = await groupPoll()
        await world.respond(poll, { memberToken: ana.member_token }, { dates: ['2027-02-05'], confirmed: false })

        const { responses: [response] } = await exportedPoll()
        expect(response.first_confirmed_at).toBeNull()
        expect(response.response_confirmations).toEqual([])
    })

    it('never sends timing fields to the guest', async () => {
        const { ana, poll } = await groupPoll()
        const identity = { memberToken: ana.member_token }
        await world.respond(poll, identity, { dates: ['2027-02-05'] })

        world.signOut()
        const { response } = await world.ok('respond', {
            params: { slug: poll.slug },
            body: { action: 'start', ...identity },
        })
        expect(response).not.toHaveProperty('first_confirmed_at')
    })

    it('still accepts a confirmation when the timing tables are unavailable', async () => {
        const { ana, poll } = await groupPoll()
        await world.db.pg.exec('alter table response_confirmations rename to response_confirmations_gone')
        try {
            await world.respond(poll, { memberToken: ana.member_token }, { dates: ['2027-02-05'] })
        } finally {
            await world.db.pg.exec('alter table response_confirmations_gone rename to response_confirmations')
        }

        const { responses: [response] } = await exportedPoll()
        expect(response.confirmed).toBe(true)
    })
})

describe('invite timing', () => {
    it('records a sent time only for members who were emailed', async () => {
        const { ana } = await groupPoll()

        const { poll_invites_sent: sent } = await exportedPoll()
        expect(sent).toHaveLength(1)
        expect(sent[0].member_id).toBe(ana.id)
        expect(new Date(sent[0].sent_at).toISOString()).toBe('2027-01-10T12:00:00.000Z')
    })

    it('records nothing when the email provider rejects the invites', async () => {
        world.resendDown = true
        await groupPoll()

        const { poll_invites_sent: sent } = await exportedPoll()
        expect(sent).toEqual([])
    })

    it('shows a member their own invites in their export', async () => {
        const { poll } = await groupPoll()

        const { poll_invites_received: received } = await world.exportFor('ana@example.test')
        expect(received.map((row) => row.event_id)).toEqual([poll.id])
    })
})

describe('planned host', () => {
    async function pollWithHostingAnswer() {
        const { ana, poll } = await groupPoll()
        await world.respond(poll, { memberToken: ana.member_token }, { dates: ['2027-02-05'] })
        world.signIn(ORGANIZER)
        await world.ok('manageEvent', {
            params: { token: poll.id },
            body: { action: 'create_hosting_round', selectedDate: '2027-02-05' },
        })
        const bundle = await world.ok('manageEvent', { method: 'GET', params: { token: poll.id } })
        return { poll, invite: bundle.followupInvites[0], response: bundle.responses[0] }
    }

    const createCalendarEvent = (poll, extra) => world.ok('calendar', {
        params: { token: poll.id },
        body: { selectedDate: '2027-02-05', startTime: '18:00', timezone: 'America/New_York', ...extra },
    })
    const scheduledRound = async () => (await exportedPoll()).followups.find((round) => round.status === 'closed')

    it('is the person whose hosting answer the calendar event came from', async () => {
        const { poll, invite, response } = await pollWithHostingAnswer()
        await createCalendarEvent(poll, { inviteId: invite.id })

        expect((await scheduledRound()).host_participant_id).toBe(response.participant_id)
    })

    it('is unknown for a general calendar event', async () => {
        const { poll } = await pollWithHostingAnswer()
        await createCalendarEvent(poll)

        expect((await scheduledRound()).host_participant_id).toBeNull()
    })

    it('ignores a hosting answer from a different poll', async () => {
        const { invite } = await pollWithHostingAnswer()
        const other = await world.createPoll({ slug: 'other', accessMode: 'google' })
        await createCalendarEvent(other, { inviteId: invite.id })

        const { events_owned: events } = await world.exportFor(ORGANIZER)
        const round = events.find((event) => event.id === other.id).followups[0]
        expect(round.host_participant_id).toBeNull()
    })
})

describe('account deletion', () => {
    it('erases a member’s confirmations and invites', async () => {
        const { ana, poll } = await groupPoll()
        await world.respond(poll, { memberToken: ana.member_token }, { dates: ['2027-02-05'] })

        world.signIn('ana@example.test')
        await world.ok('deleteData', { body: { scope: 'all', confirmEmail: 'ana@example.test' } })

        const event = await exportedPoll()
        expect(event.responses).toEqual([])
        expect(event.poll_invites_sent).toEqual([])
    })
})

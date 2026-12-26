import { expect, it } from 'vitest'
import { createWorld } from './support/world'

const world = await createWorld()
const ORGANIZER = 'organizer@example.test'

const deleteAccount = async (email) => {
    world.signIn(email)
    await world.ok('deleteData', { body: { scope: 'all', confirmEmail: email } })
}
// Everything stored, as text: deletion means it is gone from every table.
async function everythingStored() {
    const { rows } = await world.db.pg.query(`
        select (select json_agg(t) from hangout_recaps t)::text as recaps,
               (select json_agg(t) from group_members t)::text as members,
               (select json_agg(t) from group_event_attendance t)::text as attendance`)
    return JSON.stringify(rows)
}

async function recappedHangout() {
    world.signIn(ORGANIZER)
    const group = await world.createGroup({ accessMode: 'google' })
    const ana = await world.addMember(group, 'Ana', 'ana@example.test')
    await world.group(group, { action: 'update_member', memberId: ana.id, home_zip: '11201' })
    world.setNow('2027-02-06T15:00:00Z')
    await world.group(group, {
        action: 'log_hangout', title: 'Dinner', occurred_on: '2027-02-05', attendedMemberIds: [ana.id],
        host_member_id: ana.id, mvp_member_id: ana.id, highlight: 'Great night',
    })
    return { group, ana }
}

it('a member deleting their account erases their attendance, ZIPs, host and MVP credit', async () => {
    const { group, ana } = await recappedHangout()
    await deleteAccount('ana@example.test')

    const stored = await everythingStored()
    expect(stored).not.toContain('11201')
    expect(stored).not.toContain(ana.id)
    world.signIn(ORGANIZER)
    expect((await world.loadGroup(group)).events[0].recap.highlight).toBe('Great night')
})

it('an organizer deleting their account erases recaps and every ZIP they entered', async () => {
    await recappedHangout()
    await deleteAccount(ORGANIZER)

    const stored = await everythingStored()
    expect(stored).not.toContain('11201')
    expect(stored).not.toContain('Great night')
})

it('the organizer’s export includes recaps and the ZIPs they entered', async () => {
    const { group, ana } = await recappedHangout()
    const data = await world.exportFor(ORGANIZER)
    expect(data.events_owned[0].recap.highlight).toBe('Great night')
    expect(data.home_zips_entered).toEqual([{ group_id: group.id, display_name: ana.display_name, home_zip: '11201' }])
})

// One app instance for a test file: call routes the way the browser and cron
// do, and see what left the building (emails, calendar events).

import { beforeEach, afterEach, vi } from 'vitest'
import { createDatabase, handleRest } from './postgrest'

const ROUTES = {
    events: () => import('../../app/api/events/route'),
    manageEvent: () => import('../../app/api/events/manage/[token]/route'),
    calendar: () => import('../../app/api/events/manage/[token]/calendar/route'),
    followup: () => import('../../app/api/followup/[inviteToken]/route'),
    respond: () => import('../../app/api/respond/[slug]/route'),
    groups: () => import('../../app/api/groups/route'),
    manageGroup: () => import('../../app/api/groups/manage/[ref]/route'),
    pending: () => import('../../app/api/me/pending/route'),
    exportData: () => import('../../app/api/settings/export/route'),
    deleteData: () => import('../../app/api/settings/delete/route'),
    cron: () => import('../../app/api/cron/daily/route'),
}

export async function createWorld() {
    const db = await createDatabase()

    const world = {
        db,
        emails: [],
        calendarEvents: [],
        resendDown: false,

        signIn(email) {
            globalThis.__testSession = { user: { id: `google-${email}`, email }, accessToken: 'test-access' }
        },
        signOut() {
            globalThis.__testSession = null
        },
        setNow(iso) {
            vi.setSystemTime(new Date(iso))
        },

        async call(route, { method = 'POST', params = {}, body, headers = {}, query = '' } = {}) {
            const handlers = await ROUTES[route]()
            const response = await handlers[method](
                new Request(`http://localhost:3000/test${query}`, {
                    method,
                    headers: { 'Content-Type': 'application/json', ...headers },
                    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
                }),
                { params: Promise.resolve(params) }
            )
            return { status: response.status, body: await response.json() }
        },
        async ok(route, options) {
            const result = await world.call(route, options)
            if (result.status !== 200) {
                throw new Error(`${route} → ${result.status}: ${JSON.stringify(result.body)}`)
            }
            return result.body
        },

        // --- shorthand for common steps ---
        async createGroup({ name = 'Board Gamers', accessMode = 'link', cadence = null } = {}) {
            const { group } = await world.ok('groups', { body: { name, access_mode: accessMode, cadence } })
            return { ...group, ref: group.manageLink.split('/').pop() }
        },
        group: (group, body) => world.ok('manageGroup', { params: { ref: group.ref }, body }),
        loadGroup: (group) => world.ok('manageGroup', { method: 'GET', params: { ref: group.ref } }),
        async addMember(group, displayName, email) {
            const { member } = await world.group(group, { action: 'add_member', displayName, email })
            return member
        },
        async createPoll({ group = null, slug = 'game-night', start = '2027-02-01', end = '2027-02-28', deadline = '2027-01-31', accessMode = 'link' } = {}) {
            const { event } = await world.ok('events', {
                body: {
                    title: 'Game Night',
                    slug,
                    date_range_start: start,
                    date_range_end: end,
                    response_deadline: deadline,
                    access_mode: accessMode,
                    allow_plus_one: true,
                    ...(group ? { groupRef: group.ref } : {}),
                },
            })
            return { ...event, ref: event.manageLink.split('/').pop() }
        },
        // Always as a signed-out guest. identity: { memberToken }, { participantToken } or {}
        async respond(poll, identity, { dates, confirmed = true, plusOne = false, name }) {
            const session = globalThis.__testSession
            world.signOut()
            const params = { slug: poll.slug }
            const { response } = await world.ok('respond', { params, body: { action: 'start', name, ...identity } })
            const token = { participantToken: response.participant_token, ...identity }
            await world.ok('respond', {
                params,
                body: { action: 'save', ...token, response_type: 'available', dates, confirmed, includes_so: plusOne },
            })
            globalThis.__testSession = session
            return token
        },
        // Decides the date the way the organizer does: a hosting round.
        async pickDate(poll, selectedDate) {
            await world.ok('manageEvent', {
                params: { token: poll.ref },
                body: { action: 'create_hosting_round', selectedDate },
            })
        },
        saveRecap: (group, poll, recap) => world.call('manageGroup', {
            params: { ref: group.ref },
            body: { action: 'save_recap', eventId: poll.id, ...recap },
        }),
        async hangout(group, poll) {
            const { events } = await world.loadGroup(group)
            return events.find((event) => event.id === poll.id)
        },
        runCron: (date) => world.ok('cron', {
            method: 'GET',
            headers: { 'x-admin-password': 'test-admin' },
            query: date ? `?date=${date}` : '',
        }),
        exportFor(email) {
            world.signIn(email)
            return world.ok('exportData', { method: 'GET' })
        },
    }

    async function fakeFetch(input, init) {
        const request = new Request(input, init)
        const { hostname, pathname } = new URL(request.url)

        if (hostname === 'supabase.test') return handleRest(db, request)
        if (hostname === 'api.resend.com') {
            if (world.resendDown) return new Response('down', { status: 500 })
            const body = await request.json()
            const messages = Array.isArray(body) ? body : [body]
            const data = messages.map((message) => {
                world.emails.push(message)
                return { id: `msg-${world.emails.length}` }
            })
            return Response.json(pathname.endsWith('/batch') ? { data } : data[0])
        }
        if (hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'test-access' })
        if (hostname === 'www.googleapis.com') {
            world.calendarEvents.push(await request.json())
            return Response.json({ id: `cal-${world.calendarEvents.length}`, htmlLink: 'http://calendar.test/1' })
        }
        throw new Error(`Unexpected request to ${request.url}`)
    }

    beforeEach(async () => {
        // Fresh modules per test: lib/email.js keeps its rate limiter's clock in
        // memory, which would stall when a test moves time backwards.
        vi.resetModules()
        vi.stubGlobal('fetch', fakeFetch)
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T12:00:00Z') })
        vi.spyOn(console, 'error').mockImplementation(() => {})
        world.emails.length = 0
        world.calendarEvents.length = 0
        world.resendDown = false
        world.signOut()
        await db.reset()
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    return world
}

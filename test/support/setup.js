import { vi } from 'vitest'

// Sign-in is an outside service: tests choose the session with signIn().
vi.mock('next-auth/next', () => ({
    getServerSession: async () => globalThis.__testSession ?? null,
}))

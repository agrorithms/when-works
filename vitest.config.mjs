import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        include: ['test/**/*.test.js'],
        setupFiles: ['test/support/setup.js'],
        env: {
            TZ: 'America/New_York',
            NEXT_PUBLIC_SUPABASE_URL: 'http://supabase.test',
            SUPABASE_SERVICE_ROLE_KEY: 'test-service-role',
            RESEND_API_KEY: 'test-resend',
            RESEND_FROM_EMAIL: 'When Works <notify@example.test>',
            CRON_SECRET: 'test-cron-secret',
            ADMIN_PASSWORD: 'test-admin',
            GOOGLE_CLIENT_ID: 'test-google',
            GOOGLE_CLIENT_SECRET: 'test-google-secret',
            NEXTAUTH_URL: 'http://localhost:3000',
            NEXTAUTH_SECRET: 'test-nextauth',
        },
    },
})

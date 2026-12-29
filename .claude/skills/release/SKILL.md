---
name: release
description: Take a finished When Works branch to staging and then production, including migrations, live checks and cleanup. Use when the owner asks to release, ship, deploy or migrate, or to finish the remaining steps in a handoff.
---

# Release

Work through the stages in order. Do everything yourself except the steps marked **Owner**.

**Approval gates.** Stop and ask before each of these, naming the exact action and target. Approval for one doesn't cover the next.

- Merging into `staging`
- Any production migration
- Merging into `main` (this deploys production)
- Running the daily cron against a real database. It acts on every group and sends real emails.
- Sending any real email. Ask which address to use.

If a check fails, stop and report it. Don't continue to the next stage.

## 1. Plan

Read the handoff or PR, `git log origin/staging..HEAD`, and the headers of any new files in `supabase/migrations/`. Tell the owner the migrations, the live checks and the owner-only steps.

Prefer a test in `test/` to a live check. Only check live what tests can't show: real Supabase queries (the tests use a small stand-in), real email, real Google.

## 2. Check the branch

Use the `check` skill. Open a PR into `staging` if there isn't one, and wait for CI and Vercel to pass.

## 3. Migrate staging

Local dev and staging share this database.

```bash
npm run db -- staging status
npm run db -- staging migrate <file>
```

`npm run db` is `db.mjs` in this folder. It confirms which database it is on, checks the result, and won't run a migration on production before staging. Never use `supabase db push` or a bare `--linked`: earlier migrations were run by hand, so `push` could replay them, and the repo's own link points at production.

Additive migrations run **before** the code deploys. Destructive ones run **after** the code that used the column is gone.

## 4. Check it live

Run the branch locally against staging:

```bash
NEXTAUTH_SECRET=<temporary> NEXTAUTH_URL=http://localhost:3100 RESEND_API_KEY= npx next dev -p 3100
```

- **Emails are off** with the blank `RESEND_API_KEY`. Leave it out only for an approved email check.
- **Before writing anything,** confirm the server uses staging: get a slug and ID with `npm run db -- staging query`, then check that `/api/respond/<slug>` returns that ID.
- **To act as a signed-in user,** sign a cookie with `encode` from `next-auth/jwt` and the temporary secret, using an `@example.test` email. This only works on your local server.
- **In group polls, add a second member who never answers.** When everyone has confirmed, the app emails the organizer.
- **To check screens,** use the `browse` skill or a short Playwright script outside the repo. Playwright isn't a dependency of this project.
- **Don't read `.env` files,** and don't assume the owner's connected Gmail receives test emails.

Record the IDs of everything you create.

## 5. Merge to staging (gate)

```bash
gh pr merge <n> --merge --match-head-commit <tested sha>
```

Wait for the Vercel deployment to succeed. Staging is https://ww4u-stage.vercel.app, behind the owner's Vercel login.

**Owner:** anything that needs a real Google sign-in, such as creating a calendar event. Set up the data first, then give them the link and the exact button to click. Verify the result in the database.

## 6. Clean up staging

Delete only what you created, by ID, in a transaction: `npm run db -- staging exec <file.sql>`. Delete responses before their event. Check that a participant isn't used elsewhere before deleting them. Then stop your server and query to confirm the records are gone.

## 7. Production (gates)

1. `npm run db -- prod status`, then ask for approval to migrate.
2. `npm run db -- prod migrate <file> --confirm-prod`
3. Open a PR from `staging` into `main`. Ask for approval, then merge it the same way as stage 5.
4. Wait for the deployment. Check that https://whenworksforyou.vercel.app loads and that the Vercel runtime logs have no new errors.

Don't create test data in production. Say what the first real use will prove, and offer to check it with `npm run db -- prod query`.

## 8. Report

Say what passed, what was skipped, what was cleaned up, and what the owner still has to do.

# Release section for handoffs

End each handoff with this instead of step-by-step instructions:

```markdown
## Release
- **PR:** link, and any PR that must merge first
- **Migrations:** files, and whether each runs before or after the deploy
- **Live checks:** what to do → what should happen (only what tests can't cover)
- **Owner only:** steps needing their sign-in or a decision
- **Deadline:** if any
```

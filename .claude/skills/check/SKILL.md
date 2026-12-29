---
name: check
description: Verify changes before declaring work done. Run lint, tests and build, fix any errors, report results. Use after any code change that touches when-works source files.
---

# Pre-completion check

After making code changes, before saying you're done:

1. Run `npm run lint`, `npm test` and `npm run build`. They don't depend on each other, so run them at the same time.
2. Fix any errors your changes caused, then rerun what failed.
3. Report: number of files changed, and lint, test and build status.

Do NOT skip these. Do NOT mark work complete with a failing test or build.
If something was already failing before your changes, note it but don't fix it.

To take the change to staging or production, use the `release` skill.

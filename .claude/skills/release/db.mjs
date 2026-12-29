#!/usr/bin/env node
// Run SQL against staging or production by NAME, never by "whatever the
// Supabase CLI is linked to". Uses your existing `supabase login`.
//
//   npm run db -- staging status
//   npm run db -- prod query "select count(*) from events"
//   npm run db -- staging migrate 011_organizer_recap.sql
//   npm run db -- prod migrate 011_organizer_recap.sql --confirm-prod
//   npm run db -- staging exec path/to/cleanup.sql
//
// Every command first proves it is on the right database (see checkTarget).
// CLI calls run one at a time: parallel ones hang.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const MIGRATIONS = path.join(ROOT, 'supabase/migrations')
const PROD_SITE = 'https://whenworksforyou.vercel.app'
const PROJECTS = { staging: 'hangout-planner-STAGING', prod: 'hangout-planner' }

const fail = (message) => {
    console.error(`✗ ${message}`)
    process.exit(1)
}

function supabase(args, { timeout = 30_000 } = {}) {
    const result = spawnSync('supabase', args, {
        encoding: 'utf8',
        timeout,
        stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (result.error?.code === 'ETIMEDOUT') {
        fail('Supabase CLI timed out. If this was a write, run `status` before retrying: it may have gone through.')
    }
    if (result.error) fail(`Could not run the Supabase CLI: ${result.error.message}`)
    if (result.status !== 0) fail((result.stderr || result.stdout).trim())
    return result.stdout
}

// A private link per target, so the repo's own CLI link is never used or changed.
function linkTarget(target) {
    const projects = JSON.parse(supabase(['projects', 'list', '-o', 'json']))
    if (!Array.isArray(projects)) fail('Unexpected project list from the Supabase CLI. Has its output format changed?')
    const matches = projects.filter((project) => project.name === PROJECTS[target])
    if (matches.length !== 1) fail(`Expected one Supabase project named "${PROJECTS[target]}", found ${matches.length}.`)

    const workdir = path.join(ROOT, 'node_modules/.cache/when-works-db', target)
    const refFile = path.join(workdir, 'supabase/.temp/project-ref')
    const linkedRef = () => (fs.existsSync(refFile) ? fs.readFileSync(refFile, 'utf8').trim() : null)

    if (linkedRef() !== matches[0].ref) {
        fs.mkdirSync(workdir, { recursive: true })
        supabase(['link', '--project-ref', matches[0].ref, '--workdir', workdir])
    }
    if (linkedRef() !== matches[0].ref) fail(`Could not link to ${PROJECTS[target]}.`)
    return workdir
}

const rows = (output) => JSON.parse(output).rows ?? []

// The database itself rejects writes inside a read-only transaction.
function read(workdir, sql) {
    const statement = sql.trim().replace(/;$/, '')
    if (statement.includes(';')) fail('query takes a single statement with no semicolons inside it.')
    return rows(supabase([
        'db', 'query', '--linked', '--workdir', workdir, '-o', 'json',
        `begin read only; ${statement}\n; commit`,
    ]))
}

const runFile = (workdir, file) => supabase(
    ['db', 'query', '--linked', '--workdir', workdir, '-o', 'json', '-f', file],
    { timeout: 100_000 }
)

// The live site must know prod's newest poll, and must NOT know staging's.
// Staging's own site is behind Vercel login, so this proves "not production"
// for staging rather than "the database staging uses".
async function checkTarget(target, workdir) {
    const [event] = read(workdir, 'select id, slug from events order by created_at desc limit 1')
    if (!event) {
        if (target === 'prod') fail('No events here, so this cannot be the production database.')
        return
    }
    let response
    try {
        response = await fetch(`${PROD_SITE}/api/respond/${encodeURIComponent(event.slug)}`, {
            signal: AbortSignal.timeout(20_000),
        })
    } catch (error) {
        fail(`Could not reach ${PROD_SITE} to check the database: ${error.message}`)
    }
    if (response.status !== 200 && response.status !== 404) {
        fail(`${PROD_SITE} answered ${response.status}, so the database could not be checked.`)
    }
    const onLiveSite = response.status === 200 && (await response.json()).event?.id === event.id
    if (target === 'prod' && !onLiveSite) fail('The live site does not use this database. Stopping.')
    if (target === 'staging' && onLiveSite) fail('This is the PRODUCTION database, not staging. Stopping.')
    console.error(`✓ ${target}: ${PROJECTS[target]}${target === 'prod' ? ' (used by the live site)' : ' (not used by the live site)'}`)
}

// A migration's check is one line: `-- @verify <boolean SQL expression>`.
const verifyExpression = (file) =>
    fs.readFileSync(path.join(MIGRATIONS, file), 'utf8').match(/^-- @verify (.+)$/m)?.[1].trim()

function migrationStatus(workdir) {
    const checks = fs.readdirSync(MIGRATIONS)
        .filter((file) => file.endsWith('.sql'))
        .sort()
        .map((file) => ({ file, expression: verifyExpression(file) }))
        .filter(({ expression }) => expression)
    if (checks.length === 0) return []
    const [result] = read(workdir, `select ${checks.map(({ expression }, i) => `(${expression}) as c${i}`).join(', ')}`)
    return checks.map(({ file }, i) => ({ file, applied: result[`c${i}`] === true }))
}

function printStatus(status) {
    for (const { file, applied } of status) console.log(`${applied ? '✓ applied' : '✗ missing'}  ${file}`)
}

async function migrate(target, workdir, name, flags) {
    const file = path.basename(name)
    const fullPath = path.join(MIGRATIONS, file)
    if (!fs.existsSync(fullPath)) fail(`No such migration: supabase/migrations/${file}`)
    if (/rollback/i.test(file)) fail('Rollback files are never run from here.')
    if (!verifyExpression(file)) fail(`Add a "-- @verify <boolean SQL expression>" line to ${file} first.`)

    const statements = fs.readFileSync(fullPath, 'utf8').replace(/--.*$/gm, '')
    if (/\b(drop|truncate|delete\s+from)\b/i.test(statements) && !flags.has('--destructive')) {
        fail(`${file} removes something. Deploy the code that stops using it first, then add --destructive.`)
    }
    if (target === 'prod' && !flags.has('--confirm-prod')) {
        fail('Production needs --confirm-prod, and the owner\'s approval for this migration.')
    }

    const before = migrationStatus(workdir)
    if (before.find((entry) => entry.file === file).applied) {
        console.log(`✓ ${file} is already applied to ${target}. Nothing to do.`)
        return
    }
    const earlier = before.filter((entry) => entry.file < file && !entry.applied)
    if (earlier.length > 0) fail(`Run these first: ${earlier.map((entry) => entry.file).join(', ')}`)

    if (target === 'prod') {
        const staging = linkTarget('staging')
        await checkTarget('staging', staging)
        if (!migrationStatus(staging).find((entry) => entry.file === file).applied) {
            fail(`${file} has not been run on staging yet.`)
        }
    }

    runFile(workdir, fullPath)
    const after = migrationStatus(workdir)
    if (!after.find((entry) => entry.file === file).applied) fail(`${file} ran, but its check did not pass.`)
    console.log(`✓ ${file} applied to ${target} and verified.`)
}

const args = process.argv.slice(2)
const flags = new Set(args.filter((arg) => arg.startsWith('--')))
const [target, command, value] = args.filter((arg) => !arg.startsWith('--'))

if (!Object.hasOwn(PROJECTS, target ?? '')) fail('Name the database first: staging or prod.')
if (!['status', 'query', 'migrate', 'exec'].includes(command)) fail('Then a command: status, query, migrate or exec.')
if (command !== 'status' && !value) fail(`${command} needs an argument.`)
if (command === 'exec' && target !== 'staging') fail('exec is for staging test data only.')
if (command === 'exec' && !fs.existsSync(value)) fail(`No such file: ${value}`)

const workdir = linkTarget(target)
await checkTarget(target, workdir)

if (command === 'status') printStatus(migrationStatus(workdir))
if (command === 'query') console.log(JSON.stringify(read(workdir, value), null, 2))
if (command === 'migrate') await migrate(target, workdir, value, flags)
if (command === 'exec') {
    runFile(workdir, path.resolve(value))
    console.log(`✓ Ran ${value} on staging.`)
}

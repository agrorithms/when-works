// A small stand-in for Supabase's REST layer over PGlite (in-memory Postgres),
// so tests run the real supabase-js client against the real migrations. It
// covers only what the app uses and throws on anything else.

import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

const MIGRATIONS_DIR = path.join(process.cwd(), 'supabase/migrations')

const ident = (name) => {
    if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error(`Bad identifier: ${name}`)
    return `"${name}"`
}
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`

export async function createDatabase() {
    const pg = new PGlite({ extensions: { pgcrypto } })
    await pg.exec('create role anon; create role authenticated; create role service_role;')

    const files = fs.readdirSync(MIGRATIONS_DIR)
        .filter((file) => file.endsWith('.sql') && !file.includes('rollback'))
        .sort()
    for (const file of files) {
        try {
            await pg.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'))
        } catch (error) {
            throw new Error(`Migration ${file} failed: ${error.message}`)
        }
    }

    const { rows: foreignKeys } = await pg.query(`
        select c.conrelid::regclass::text as "from", a.attname as "fromCol",
               c.confrelid::regclass::text as "to", b.attname as "toCol",
               exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indisunique
                       and i.indpred is null and i.indkey::text = a.attnum::text) as "isUnique"
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        join pg_attribute b on b.attrelid = c.confrelid and b.attnum = c.confkey[1]
        where c.contype = 'f'`)
    const { rows: tables } = await pg.query(
        `select tablename from pg_tables where schemaname = 'public'`
    )

    return {
        pg,
        foreignKeys,
        async reset() {
            await pg.exec(`truncate ${tables.map((t) => ident(t.tablename)).join(', ')} cascade`)
        },
    }
}

function splitTopLevel(text) {
    const parts = []
    let depth = 0
    let current = ''
    for (const char of text) {
        if (char === '(') depth += 1
        if (char === ')') depth -= 1
        if (char === ',' && depth === 0) {
            parts.push(current)
            current = ''
        } else {
            current += char
        }
    }
    if (current) parts.push(current)
    return parts.map((part) => part.trim())
}

function condition(alias, column, expression) {
    const col = `${alias}.${ident(column)}`
    const negated = expression.startsWith('not.')
    const [, op, value] = (negated ? expression.slice(4) : expression).match(/^([a-z]+)\.(.*)$/s)
    const operators = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=', like: 'like' }

    let sql
    if (op === 'is') {
        if (!['null', 'true', 'false'].includes(value)) throw new Error(`Bad is.${value}`)
        sql = `${col} is ${value}`
    } else if (op === 'in') {
        const items = [...value.slice(1, -1).matchAll(/"((?:[^"\\]|\\.)*)"|([^,]+)/g)].map((m) => m[1] ?? m[2])
        sql = items.length ? `${col} in (${items.map(literal).join(', ')})` : 'false'
    } else if (operators[op]) {
        sql = `${col} ${operators[op]} ${literal(op === 'like' ? value.replace(/\*/g, '%') : value)}`
    } else {
        throw new Error(`Unsupported filter: ${op}`)
    }
    return negated ? `not (${sql})` : sql
}

let aliasCounter = 0

// Returns { columns, joins } where joins are extra conditions from !inner.
function buildSelect(db, table, alias, select, embedFilters) {
    const columns = []
    const joins = []

    for (const item of splitTopLevel(select)) {
        const embed = item.match(/^([a-z_]+)(!inner)?\((.*)\)$/s)
        if (!embed) {
            columns.push(item === '*' ? `${alias}.*` : `${alias}.${ident(item)}`)
            continue
        }

        const [, target, inner, childSelect] = embed
        const matches = db.foreignKeys.filter((fk) => (
            (fk.from === table && fk.to === target) || (fk.from === target && fk.to === table)
        ))
        if (matches.length !== 1) {
            throw Object.assign(
                new Error(`${matches.length} relationships between ${table} and ${target}`),
                { code: matches.length ? 'PGRST201' : 'PGRST200' }
            )
        }

        const fk = matches[0]
        const toOne = fk.from === table
        const child = `e${aliasCounter += 1}`
        const nested = buildSelect(db, target, child, childSelect, {})
        const where = [
            toOne
                ? `${child}.${ident(fk.toCol)} = ${alias}.${ident(fk.fromCol)}`
                : `${child}.${ident(fk.fromCol)} = ${alias}.${ident(fk.toCol)}`,
            ...(embedFilters[target] || []).map(([column, value]) => condition(child, column, value)),
            ...nested.joins,
        ].join(' and ')
        const source = `(select ${nested.columns.join(', ')} from ${ident(target)} ${child} where ${where}) r`

        columns.push(toOne || fk.isUnique
            ? `(select row_to_json(r) from ${source}) as ${ident(target)}`
            : `(select coalesce(json_agg(row_to_json(r)), '[]') from ${source}) as ${ident(target)}`)
        if (inner) joins.push(`exists (select 1 from ${ident(target)} ${child} where ${where})`)
    }

    return { columns, joins }
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'])

async function run(db, request) {
    const url = new URL(request.url)
    const table = url.pathname.replace('/rest/v1/', '')
    const prefer = request.headers.get('prefer') || ''
    const params = url.searchParams

    const filters = []
    const embedFilters = {}
    for (const [key, value] of params) {
        if (RESERVED.has(key)) continue
        const [first, second] = key.split('.')
        if (second) (embedFilters[first] ||= []).push([second, value])
        else filters.push(condition('t', first, value))
    }

    const { columns, joins } = buildSelect(db, table, 't', params.get('select') || '*', embedFilters)
    const where = (conditions) => (conditions.length ? ` where ${conditions.join(' and ')}` : '')

    let tail = ''
    if (params.get('order')) {
        tail += ` order by ${params.get('order').split(',').map((part) => {
            const [column, direction = 'asc'] = part.split('.')
            return `t.${ident(column)} ${direction === 'desc' ? 'desc' : 'asc'}`
        }).join(', ')}`
    }
    if (params.get('limit')) tail += ` limit ${Number(params.get('limit'))}`

    if (request.method === 'GET') {
        const { rows } = await db.pg.query(
            `select row_to_json(q) as row from (select ${columns.join(', ')} from ${ident(table)} t${where([...filters, ...joins])}${tail}) q`
        )
        return rows.map((r) => r.row)
    }

    let write
    if (request.method === 'POST') {
        const body = await request.json()
        const records = Array.isArray(body) ? body : [body]
        const cols = [...new Set(records.flatMap(Object.keys))]
        const list = cols.map(ident).join(', ')
        write = cols.length
            ? `insert into ${ident(table)} as t (${list}) select ${list} from json_populate_recordset(null::${ident(table)}, ${literal(JSON.stringify(records))}::json)`
            : `insert into ${ident(table)} as t default values`
        if (prefer.includes('resolution=')) {
            const target = params.get('on_conflict').split(',').map(ident).join(', ')
            write += prefer.includes('merge-duplicates')
                ? ` on conflict (${target}) do update set ${cols.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(', ')}`
                : ` on conflict (${target}) do nothing`
        }
    } else if (request.method === 'PATCH') {
        const body = await request.json()
        const cols = Object.keys(body)
        write = `update ${ident(table)} t set ${cols.map((c) => `${ident(c)} = p.${ident(c)}`).join(', ')} from json_populate_record(null::${ident(table)}, ${literal(JSON.stringify(body))}::json) p${where(filters)}`
    } else if (request.method === 'DELETE') {
        write = `delete from ${ident(table)} t${where(filters)}`
    } else {
        throw new Error(`Unsupported method ${request.method}`)
    }

    // Embeds read the pre-write snapshot of other tables, as PostgREST does.
    const { rows } = await db.pg.query(
        `with w as (${write} returning t.*) select row_to_json(q) as row from (select ${columns.join(', ')} from w t) q`
    )
    return prefer.includes('return=representation') ? rows.map((r) => r.row) : null
}

export async function handleRest(db, request) {
    try {
        const rows = await run(db, request)
        if (rows === null) return new Response(null, { status: request.method === 'POST' ? 201 : 204 })

        if ((request.headers.get('accept') || '').includes('pgrst.object')) {
            if (rows.length !== 1) {
                return Response.json(
                    { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object', details: `The result contains ${rows.length} rows` },
                    { status: 406 }
                )
            }
            return Response.json(rows[0])
        }
        return Response.json(rows)
    } catch (error) {
        return Response.json(
            { code: error.code || 'TEST', message: error.message },
            { status: error.code === '23505' ? 409 : 400 }
        )
    }
}

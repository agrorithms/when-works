'use client'

import { useState } from 'react'
import { CUISINES, PLACE_TYPES, estimateAttendance } from '../lib/recap'

const labelStyle = { display: 'block', color: '#94a3b8', fontSize: '0.85rem', marginBottom: '0.3rem' }
const fieldStyle = { marginBottom: 0 }

function chipStyle(on) {
    return {
        background: on ? '#1e3a2f' : '#1e293b',
        border: on ? '2px solid #10b981' : '2px solid #475569',
        color: on ? '#a7f3d0' : '#94a3b8',
        borderRadius: '999px',
        padding: '0.35rem 0.75rem',
        fontSize: '0.85rem',
        cursor: 'pointer',
    }
}

function formatDate(dateStr) {
    return new Date(dateStr + 'T12:00:00').toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    })
}

// The details of a hangout that happened. Used for recaps and for logging a
// hangout with no poll (`needsTitle`). onSave gets the API fields and resolves
// to true when saved; `error` is the page's message when it didn't.
// `estimateFor(date)` re-guesses who came when the date changes, until the
// organizer edits the list themselves.
export function RecapForm({ members, initial, initialAttendedIds, today, estimateFor, needsTitle = false, error, onSave, onCancel }) {
    const [title, setTitle] = useState('')
    const [attendedIds, setAttendedIds] = useState(initialAttendedIds)
    const [guessing, setGuessing] = useState(Boolean(estimateFor))
    const [saving, setSaving] = useState(false)
    const [failed, setFailed] = useState(false)
    const [draft, setDraft] = useState({
        occurred_on: initial?.occurred_on && initial.occurred_on <= today ? initial.occurred_on : '',
        start_time: initial?.start_time || '',
        host_member_id: initial?.host_member_id || '',
        place_type: initial?.place_type || '',
        venue_name: initial?.venue_name || '',
        venue_zip: initial?.venue_zip || '',
        extra_guests: String(initial?.extra_guests ?? 0),
        cuisines: initial?.cuisines || [],
        highlight: initial?.highlight || '',
        mvp_member_id: initial?.mvp_member_id || '',
        album_url: initial?.album_url || '',
    })

    const set = (field) => (e) => setDraft((prev) => ({ ...prev, [field]: e.target.value }))
    const changeDate = (e) => {
        const date = e.target.value
        const estimate = guessing ? estimateFor(date) : null
        if (estimate) setAttendedIds(estimate.attendedMemberIds)
        setDraft((prev) => ({
            ...prev,
            occurred_on: date,
            ...(estimate ? { extra_guests: String(estimate.extraGuests) } : {}),
        }))
    }
    const toggle = (list, value) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value])

    const host = members.find((member) => member.id === draft.host_member_id)
    const usesHostZip = draft.place_type === 'home' && Boolean(host?.home_zip)

    // A saved host or MVP who has since left the group is still a valid choice.
    const memberOptions = (selectedId) => (
        <>
            {members.map((member) => <option key={member.id} value={member.id}>{member.display_name}</option>)}
            {selectedId && !members.some((member) => member.id === selectedId) && (
                <option value={selectedId}>Former member</option>
            )}
        </>
    )

    const save = async () => {
        setSaving(true)
        setFailed(false)
        const saved = await onSave({
            ...(needsTitle ? { title } : { outcome: 'happened' }),
            ...draft,
            venue_zip: usesHostZip ? '' : draft.venue_zip,
            extra_guests: Number(draft.extra_guests || 0),
            attendedMemberIds: attendedIds,
        })
        // On success the parent unmounts this form.
        if (!saved) {
            setSaving(false)
            setFailed(true)
        }
    }

    return (
        <div style={{ display: 'grid', gap: '0.9rem', marginTop: '0.75rem' }}>
            {needsTitle && (
                <label>
                    <span style={labelStyle}>What was it? *</span>
                    <input type="text" className="input-field" style={fieldStyle} value={title} maxLength={120}
                        placeholder="Dinner at Sam's" onChange={(e) => setTitle(e.target.value)} />
                </label>
            )}

            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <label style={{ flex: '1 1 160px' }}>
                    <span style={labelStyle}>Date *</span>
                    <input type="date" className="input-field" style={fieldStyle} max={today}
                        value={draft.occurred_on} onChange={changeDate} />
                </label>
                <label style={{ flex: '1 1 160px' }}>
                    <span style={labelStyle}>Start time</span>
                    <input type="time" className="input-field" style={fieldStyle}
                        value={draft.start_time} onChange={set('start_time')} />
                </label>
            </div>

            <div>
                <span style={labelStyle}>Who came? Tap to change.</span>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    {members.map((member) => {
                        const came = attendedIds.includes(member.id)
                        return (
                            <button key={member.id} type="button" aria-pressed={came} style={chipStyle(came)}
                                onClick={() => {
                                    setGuessing(false)
                                    setAttendedIds((prev) => toggle(prev, member.id))
                                }}>
                                {came ? '✓' : '✗'} {member.display_name}
                            </button>
                        )
                    })}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.6rem' }}>
                    <span style={{ color: '#94a3b8', fontSize: '0.85rem' }}>Extra guests</span>
                    <input type="number" min="0" className="input-field" style={{ ...fieldStyle, maxWidth: '90px' }}
                        value={draft.extra_guests}
                        onChange={(e) => {
                            setGuessing(false)
                            set('extra_guests')(e)
                        }} />
                </label>
            </div>

            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <label style={{ flex: '1 1 160px' }}>
                    <span style={labelStyle}>Host</span>
                    <select className="input-field" style={fieldStyle} value={draft.host_member_id} onChange={set('host_member_id')}>
                        <option value="">No one / not sure</option>
                        {memberOptions(draft.host_member_id)}
                    </select>
                </label>
                <label style={{ flex: '1 1 160px' }}>
                    <span style={labelStyle}>Where?</span>
                    <select className="input-field" style={fieldStyle} value={draft.place_type} onChange={set('place_type')}>
                        <option value="">Skip</option>
                        {Object.entries(PLACE_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                </label>
            </div>

            {usesHostZip ? (
                <p style={{ color: '#64748b', fontSize: '0.82rem' }}>Location comes from {host.display_name}&apos;s ZIP.</p>
            ) : draft.place_type && (
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    {draft.place_type !== 'home' && (
                        <label style={{ flex: '2 1 200px' }}>
                            <span style={labelStyle}>Place name</span>
                            <input type="text" className="input-field" style={fieldStyle} maxLength={120}
                                value={draft.venue_name} onChange={set('venue_name')} />
                        </label>
                    )}
                    <label style={{ flex: '1 1 110px' }}>
                        <span style={labelStyle}>ZIP</span>
                        <input type="text" inputMode="numeric" className="input-field" style={fieldStyle} maxLength={5}
                            value={draft.venue_zip} onChange={set('venue_zip')} />
                    </label>
                </div>
            )}

            <details>
                <summary style={{ color: '#c7d2fe', fontSize: '0.88rem', cursor: 'pointer' }}>
                    Food, highlight, MVP and photos (optional)
                </summary>
                <div style={{ display: 'grid', gap: '0.9rem', marginTop: '0.75rem' }}>
                    <div>
                        <span style={labelStyle}>What did you eat?</span>
                        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                            {Object.entries(CUISINES).map(([value, label]) => {
                                const on = draft.cuisines.includes(value)
                                return (
                                    <button key={value} type="button" aria-pressed={on} style={chipStyle(on)}
                                        onClick={() => setDraft((prev) => ({ ...prev, cuisines: toggle(prev.cuisines, value) }))}>
                                        {label}
                                    </button>
                                )
                            })}
                        </div>
                    </div>
                    <label>
                        <span style={labelStyle}>Highlight</span>
                        <input type="text" className="input-field" style={fieldStyle} maxLength={500}
                            placeholder="Best moment, or what you argued about" value={draft.highlight} onChange={set('highlight')} />
                    </label>
                    <label>
                        <span style={labelStyle}>MVP</span>
                        <select className="input-field" style={fieldStyle} value={draft.mvp_member_id} onChange={set('mvp_member_id')}>
                            <option value="">Skip</option>
                            {memberOptions(draft.mvp_member_id)}
                        </select>
                    </label>
                    <label>
                        <span style={labelStyle}>Shared photo album link</span>
                        <input type="url" className="input-field" style={fieldStyle} placeholder="https://"
                            value={draft.album_url} onChange={set('album_url')} />
                    </label>
                </div>
            </details>

            <div>
                <p style={{ color: '#64748b', fontSize: '0.82rem', marginBottom: '0.5rem' }}>
                    Saving confirms who came and who didn&apos;t, exactly as shown above.
                </p>
                {failed && error && (
                    <p role="alert" style={{ color: '#fca5a5', fontSize: '0.88rem', marginBottom: '0.5rem' }}>{error}</p>
                )}
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button type="button" className="button-primary" onClick={save}
                        disabled={saving || !draft.occurred_on || (needsTitle && !title.trim())}>
                        {saving ? 'Saving...' : needsTitle ? 'Log hangout' : 'Save recap'}
                    </button>
                    <button type="button" className="button-secondary" onClick={onCancel}>Close</button>
                </div>
            </div>
        </div>
    )
}

function RecapSummary({ recap, members, attendance }) {
    const nameOf = (id) => members.find((member) => member.id === id)?.display_name || 'a former member'
    const came = members.filter((member) => attendance?.[member.id]?.attended).map((member) => member.display_name)
    const place = [recap.venue_name, recap.place_type && PLACE_TYPES[recap.place_type]].filter(Boolean).join(' · ')
    const lines = [
        `Came: ${came.length > 0 ? came.join(', ') : 'no members'}${recap.extra_guests > 0 ? ` + ${recap.extra_guests} extra` : ''}`,
        recap.host_member_id && `Host: ${nameOf(recap.host_member_id)}`,
        place && `Where: ${place}`,
        recap.cuisines.length > 0 && `Food: ${recap.cuisines.map((c) => CUISINES[c] || c).join(', ')}`,
        recap.mvp_member_id && `MVP: ${nameOf(recap.mvp_member_id)}`,
        recap.highlight && `“${recap.highlight}”`,
    ].filter(Boolean)

    return (
        <>
            {lines.map((line) => <p key={line} style={{ color: '#cbd5e1', fontSize: '0.88rem' }}>{line}</p>)}
            {recap.album_url && (
                <a href={recap.album_url} target="_blank" rel="noreferrer" style={{ color: '#818cf8', fontSize: '0.88rem' }}>Photos →</a>
            )}
        </>
    )
}

// The recap section of one hangout on the group page. post(action, payload)
// resolves to true when saved and refreshes the page data. `children` is the
// quick attendance section, shown only while there's no recap or open form.
export default function HangoutRecap({ event, members, today, post, error, children }) {
    const [open, setOpen] = useState(false)
    const { recap } = event
    const save = (fields) => post('save_recap', { eventId: event.id, ...fields })
    const upcoming = Boolean(event.selected_date && event.selected_date > today)

    if (open) {
        return (
            <RecapForm
                members={members}
                initial={recap?.outcome === 'happened' ? recap : event.recap_prefill}
                initialAttendedIds={members.filter((member) => event.attendance?.[member.id]?.attended).map((member) => member.id)}
                today={today}
                estimateFor={recap ? null : (date) => estimateAttendance(
                    // Hosting answers were only about the planned date.
                    event.responses.map((r) => (date === event.selected_date ? r : { ...r, still_available: null })),
                    date
                )}
                error={error}
                onSave={async (fields) => {
                    const saved = await save(fields)
                    if (saved) setOpen(false)
                    return saved
                }}
                onCancel={() => setOpen(false)}
            />
        )
    }

    if (recap?.outcome === 'cancelled') {
        return (
            <div style={{ marginTop: '0.75rem', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ color: '#94a3b8', fontSize: '0.88rem' }}>Cancelled. It doesn&apos;t count toward scores.</span>
                <button type="button" className="button-secondary" onClick={() => save({ outcome: 'unknown' })}>Undo</button>
            </div>
        )
    }

    if (recap) {
        return (
            <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.25rem', justifyItems: 'start' }}>
                <RecapSummary recap={recap} members={members} attendance={event.attendance} />
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
                    <button type="button" className="button-secondary" onClick={() => setOpen(true)}>Edit recap</button>
                    <button type="button" className="button-secondary" onClick={() => save({ outcome: 'cancelled' })}>
                        It was cancelled
                    </button>
                </div>
            </div>
        )
    }

    return (
        <>
        <div style={{
            marginTop: '0.75rem',
            ...(event.recap_due ? { background: '#312e81', borderRadius: '10px', padding: '0.75rem 0.9rem' } : {}),
        }}>
            {!upcoming && (
                <p style={{ color: event.recap_due ? '#c7d2fe' : '#94a3b8', fontSize: '0.88rem', marginBottom: '0.5rem' }}>
                    Did this happen{event.selected_date ? ` on ${formatDate(event.selected_date)}` : ''}?
                </p>
            )}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                {!upcoming && (
                    <button type="button" className={event.recap_due ? 'button-primary' : 'button-secondary'} onClick={() => setOpen(true)}>
                        Yes, add a recap
                    </button>
                )}
                <button type="button" className="button-secondary" onClick={() => save({ outcome: 'cancelled' })}>
                    {upcoming ? 'Cancel this hangout' : 'No, it was cancelled'}
                </button>
                {upcoming && (
                    <span style={{ color: '#64748b', fontSize: '0.8rem' }}>
                        This won&apos;t remove a Google Calendar event or tell anyone.
                    </span>
                )}
            </div>
        </div>
        {children}
        </>
    )
}

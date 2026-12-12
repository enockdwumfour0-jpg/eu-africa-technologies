import { useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus, Video } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, clock, dateTime, label } from '../../lib/format'
import { dtLocal } from '../../lib/invoke'
import { useStaff } from '../../lib/hooks'

type Ev = { id: string; title: string; description: string | null; location: string | null; start_at: string; end_at: string; all_day: boolean; event_type: string; status: string; visibility: string; organizer_id: string }
type Att = { event_id: string; user_id: string; response: string }

const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export default function CalendarPage() {
  const { session } = useAuth(); const uid = session!.user.id
  const [sp, setSp] = useSearchParams()
  const [month, setMonth] = useState(() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d })
  const [day, setDay] = useState<Date | null>(null); const [mk, setMk] = useState(false)
  const from = useMemo(() => { const d = new Date(month); const dow = (d.getDay() + 6) % 7; d.setDate(1 - dow); return d }, [month])
  const to = useMemo(() => { const d = new Date(from); d.setDate(d.getDate() + 42); return d }, [from])
  const q = useQuery(async () => ok(await supabase.from('calendar_events').select('id, title, description, location, start_at, end_at, all_day, event_type, status, visibility, organizer_id').neq('status', 'cancelled').lt('start_at', to.toISOString()).gt('end_at', from.toISOString()).order('start_at')) as Ev[], [from.getTime()])
  const evId = sp.get('event')
  const direct = useQuery(async () => evId ? ok(await supabase.from('calendar_events').select('*').eq('id', evId).maybeSingle()) as Ev | null : null, [evId])
  const byDay = useMemo(() => { const m = new Map<string, Ev[]>(); for (const e of q.data ?? []) { const s = new Date(e.start_at), en = new Date(e.end_at); const c = new Date(s.getFullYear(), s.getMonth(), s.getDate()); for (let i = 0; i < 42 && c <= en; i++) { const k = key(c); m.set(k, [...(m.get(k) ?? []), e]); c.setDate(c.getDate() + 1) } } return m }, [q.data])
  const cells = Array.from({ length: 42 }, (_, i) => { const d = new Date(from); d.setDate(d.getDate() + i); return d })
  const shift = (n: number) => { const d = new Date(month); d.setMonth(d.getMonth() + n); setMonth(d) }
  const [open, setOpen] = useState<Ev | null>(null)
  const shown = open ?? direct.data ?? null
  const close = () => { setOpen(null); if (evId) { sp.delete('event'); setSp(sp, { replace: true }) } }
  const list = day ? byDay.get(key(day)) ?? [] : []
  return (
    <>
      <PageHeader title="Calendar" sub="Meetings, field visits and reminders." actions={<button className="btn-primary" onClick={() => setMk(true)}><Plus size={16} />New event</button>} />
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h2>
        <div className="flex gap-1"><button className="btn-ghost" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft size={16} /></button>
          <button className="btn-ghost" onClick={() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); setMonth(d); setDay(new Date()) }}>Today</button>
          <button className="btn-ghost" aria-label="Next month" onClick={() => shift(1)}><ChevronRight size={16} /></button></div>
      </div>
      <Async q={q}>{() => (
        <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
          <div className="card !p-2"><div className="grid grid-cols-7 text-center text-xs font-semibold text-gray-500">{DAYS.map((d) => <div key={d} className="py-1">{d}</div>)}</div>
            <div className="grid grid-cols-7 gap-px rounded-lg bg-gray-200">{cells.map((d) => { const es = byDay.get(key(d)) ?? []; const isToday = key(d) === key(new Date()); const sel = day && key(day) === key(d)
              return <button key={d.getTime()} onClick={() => setDay(d)} className={`min-h-16 bg-white p-1 text-left align-top sm:min-h-24 ${d.getMonth() !== month.getMonth() ? 'bg-gray-50 text-gray-400' : ''} ${sel ? 'ring-2 ring-inset ring-brand-green' : ''}`}>
                <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs ${isToday ? 'bg-brand-green font-bold text-white' : ''}`}>{d.getDate()}</span>
                <span className="mt-0.5 hidden space-y-0.5 sm:block">{es.slice(0, 2).map((e) => <span key={e.id} className="block truncate rounded bg-brand-green/10 px-1 text-[11px] text-brand-green">{e.title}</span>)}{es.length > 2 && <span className="block text-[11px] text-gray-500">+{es.length - 2} more</span>}</span>
                {es.length > 0 && <span className="mt-1 flex gap-0.5 sm:hidden">{es.slice(0, 3).map((e) => <i key={e.id} className="h-1.5 w-1.5 rounded-full bg-brand-green" />)}</span>}</button> })}</div></div>
          <aside className="card"><h3 className="mb-2 font-semibold">{day ? day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Pick a day'}</h3>
            {day && list.length === 0 && <p className="text-sm text-gray-500">Nothing scheduled.</p>}
            <ul className="space-y-2">{list.map((e) => <li key={e.id}><button className="w-full rounded-lg border p-2 text-left hover:bg-gray-50" onClick={() => setOpen(e)}><p className="text-sm font-semibold">{e.title}</p><p className="text-xs text-gray-500">{e.all_day ? 'All day' : `${clock(e.start_at)} – ${clock(e.end_at)}`}{e.location ? ` · ${e.location}` : ''}</p></button></li>)}</ul>
            {!day && <EmptyState title="Select a date" text="Its events are listed here." />}</aside>
        </div>)}</Async>
      {mk && <NewEvent day={day} onClose={() => setMk(false)} onDone={() => { setMk(false); q.reload() }} />}
      {shown && <EventView e={shown} uid={uid} onClose={close} onChanged={() => { close(); q.reload() }} />}
    </>
  )
}

function NewEvent({ day, onClose, onDone }: { day: Date | null; onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction(); const staff = useStaff(); const { toast } = useFeedback()
  const base = day ? new Date(day) : new Date(); base.setHours(base.getHours() + 1, 0, 0, 0)
  const [f, setF] = useState({ title: '', description: '', location: '', start: dtLocal(base), end: dtLocal(new Date(base.getTime() + 3600000)), all_day: false, event_type: 'meeting', visibility: 'attendees', video: 'none' })
  const [who, setWho] = useState<string[]>([])
  const people = (staff.data ?? []).filter((s) => s.id !== session!.user.id && s.status === 'active')
  const go = (e: FormEvent) => { e.preventDefault(); const title = clean(f.title); if (!title) return toast('Give the event a title', 'err')
    const s = new Date(f.start), en = new Date(f.end); if (!(en >= s)) return toast('The end must be after the start', 'err')
    run(async () => {
      const ev = ok(await supabase.from('calendar_events').insert({ title, description: clean(f.description) || null, location: clean(f.location) || null, start_at: s.toISOString(), end_at: en.toISOString(), all_day: f.all_day, event_type: f.event_type, visibility: f.visibility, organizer_id: session!.user.id }).select('id').single()) as { id: string }
      if (who.length) ok(await supabase.from('calendar_event_attendees').upsert(who.map((u) => ({ event_id: ev.id, user_id: u })), { onConflict: 'event_id,user_id', ignoreDuplicates: true }))
      if (f.video !== 'none') {
        const m = ok(await supabase.from('meetings').insert({ title, meeting_type: f.video, event_id: ev.id, host_id: session!.user.id, provider: 'jitsi', scheduled_start: s.toISOString(), scheduled_end: en.toISOString() }).select('id').single()) as { id: string }
        if (who.length) ok(await supabase.from('meeting_participants').upsert(who.map((u) => ({ meeting_id: m.id, user_id: u })), { onConflict: 'meeting_id,user_id', ignoreDuplicates: true }))
      }
      onDone()
    }, 'Event created') }
  return (
    <Modal title="New event" onClose={onClose} wide>
      <form onSubmit={go} className="space-y-3">
        <Field label="Title"><input className="input" required maxLength={150} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Starts"><input className="input" type="datetime-local" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
          <Field label="Ends"><input className="input" type="datetime-local" required min={f.start} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field></div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Type"><select className="input" value={f.event_type} onChange={(e) => setF({ ...f, event_type: e.target.value })}>{['meeting', 'task', 'reminder', 'other'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
          <Field label="Who can see it"><select className="input" value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value })}><option value="private">Only me</option><option value="attendees">Invited people</option><option value="staff">All staff</option></select></Field>
          <Field label="Online meeting"><select className="input" value={f.video} onChange={(e) => setF({ ...f, video: e.target.value })}><option value="none">None</option><option value="video">Video call</option><option value="audio">Audio call</option></select></Field></div>
        <Field label="Location"><input className="input" maxLength={200} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
        <Field label="Details"><textarea className="input min-h-16" maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.all_day} onChange={(e) => setF({ ...f, all_day: e.target.checked })} />All-day event</label>
        <Field label="Invite staff"><div className="grid max-h-40 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">{people.map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={who.includes(p.id)} onChange={(e) => setWho(e.target.checked ? [...who, p.id] : who.filter((x) => x !== p.id))} />{p.full_name}</label>)}{people.length === 0 && <span className="text-sm text-gray-500">No other staff yet.</span>}</div></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Create</button></div>
      </form>
    </Modal>
  )
}

function EventView({ e, uid, onClose, onChanged }: { e: Ev; uid: string; onClose: () => void; onChanged: () => void }) {
  const { run } = useAction(); const { confirm } = useFeedback(); const staff = useStaff()
  const names = useMemo(() => Object.fromEntries((staff.data ?? []).map((s) => [s.id, s.full_name])), [staff.data])
  const att = useQuery(async () => ok(await supabase.from('calendar_event_attendees').select('event_id, user_id, response').eq('event_id', e.id)) as Att[], [e.id])
  const mt = useQuery(async () => ok(await supabase.from('meetings').select('id, meeting_type, status').eq('event_id', e.id).neq('status', 'cancelled').limit(1)) as { id: string; meeting_type: string; status: string }[], [e.id])
  const mine = (att.data ?? []).find((a) => a.user_id === uid); const owner = e.organizer_id === uid
  const respond = (response: string) => run(async () => { ok(await supabase.from('calendar_event_attendees').update({ response, responded_at: new Date().toISOString() }).eq('event_id', e.id).eq('user_id', uid)); att.reload() }, 'Response sent')
  const del = async () => { if (!(await confirm({ title: 'Delete this event?', action: 'Delete', danger: true }))) return; run(async () => { ok(await supabase.from('calendar_events').delete().eq('id', e.id)); onChanged() }, 'Event deleted') }
  return (
    <Modal title={e.title} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-gray-600">{e.all_day ? 'All day · ' : ''}{dateTime(e.start_at)} → {dateTime(e.end_at)}</p>
        <p className="flex gap-2"><Badge s={e.status} /><span className="text-gray-500">{label(e.event_type)} · {names[e.organizer_id] ?? 'Organizer'}</span></p>
        {e.location && <p><b>Where:</b> {e.location}</p>}{e.description && <p className="whitespace-pre-wrap">{e.description}</p>}
        {mt.data?.[0] && <a className="btn-gold inline-flex" href={`/admin/meetings?meeting=${mt.data[0].id}`}><Video size={16} />Open {mt.data[0].meeting_type} meeting</a>}
        {(att.data ?? []).length > 0 && <div><h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">Invited</h4><ul className="space-y-0.5">{att.data!.map((a) => <li key={a.user_id} className="flex justify-between"><span>{names[a.user_id] ?? 'Staff member'}</span><Badge s={a.response} /></li>)}</ul></div>}
        {mine && <div className="flex flex-wrap gap-2"><button className="btn-primary" onClick={() => respond('accepted')}>Accept</button><button className="btn-ghost" onClick={() => respond('tentative')}>Maybe</button><button className="btn-ghost" onClick={() => respond('declined')}>Decline</button></div>}
        {owner && <div className="flex justify-end"><button className="btn-danger" onClick={del}>Delete event</button></div>}
      </div>
    </Modal>
  )
}

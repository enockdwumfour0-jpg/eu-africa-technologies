import { useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Mic, Plus, Video } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, dateTime, label } from '../../lib/format'
import { dtLocal } from '../../lib/invoke'
import { useStaff } from '../../lib/hooks'

type Meet = { id: string; title: string; description: string | null; meeting_type: 'audio' | 'video'; host_id: string; room_name: string; status: string; scheduled_start: string | null; scheduled_end: string | null; started_at: string | null; ended_at: string | null }
type Part = { id: string; meeting_id: string; user_id: string | null; joined_at: string | null; left_at: string | null }

const joinUrl = (m: Meet, name: string) => {
  const cfg = m.meeting_type === 'audio' ? '&config.startWithVideoMuted=true&config.startAudioOnly=true' : ''
  return `https://meet.jit.si/${encodeURIComponent(m.room_name)}#userInfo.displayName=${encodeURIComponent(`"${name.replace(/"/g, '')}"`)}${cfg}`
}

export default function Meetings() {
  const { session } = useAuth(); const uid = session!.user.id
  const [sp, setSp] = useSearchParams(); const [tab, setTab] = useState('upcoming'); const [mk, setMk] = useState(false); const [open, setOpen] = useState<Meet | null>(null)
  const q = useQuery(async () => ok(await supabase.from('meetings').select('*').order('scheduled_start', { ascending: false, nullsFirst: true }).limit(200)) as Meet[], [])
  const id = sp.get('meeting'); const linked = useMemo(() => (q.data ?? []).find((m) => m.id === id) ?? null, [q.data, id])
  const shown = open ?? linked
  const close = () => { setOpen(null); if (id) { sp.delete('meeting'); setSp(sp, { replace: true }) } }
  const rows = (q.data ?? []).filter((m) => tab === 'upcoming' ? ['scheduled', 'live'].includes(m.status) : ['ended', 'cancelled'].includes(m.status))
  const sorted = tab === 'upcoming' ? [...rows].sort((a, b) => (a.scheduled_start ?? '').localeCompare(b.scheduled_start ?? '')) : rows
  return (
    <>
      <PageHeader title="Meetings" sub="Audio and video calls with your team. Calls open in a new tab." actions={<button className="btn-primary" onClick={() => setMk(true)}><Plus size={16} />Schedule meeting</button>} />
      <Tabs tabs={[{ id: 'upcoming', label: 'Upcoming & live' }, { id: 'past', label: 'Past' }]} value={tab} onChange={setTab} />
      <Async q={q}>{() => sorted.length === 0 ? <EmptyState title={tab === 'upcoming' ? 'No meetings scheduled' : 'No past meetings'} /> :
        <Table rows={sorted} onRow={setOpen} cols={[
          { header: 'Meeting', cell: (m) => <span className="flex items-center gap-2">{m.meeting_type === 'audio' ? <Mic size={15} /> : <Video size={15} />}<span className="font-semibold">{m.title}</span></span> },
          { header: 'When', cell: (m) => (m.scheduled_start ? dateTime(m.scheduled_start) : 'Instant') }, { header: 'Type', cell: (m) => label(m.meeting_type) },
          { header: 'Status', cell: (m) => <Badge s={m.status} /> }, { header: '', cell: (m) => m.host_id === uid ? <span className="text-xs text-gray-500">You host</span> : null }]} />}</Async>
      {mk && <Schedule onClose={() => setMk(false)} onDone={() => { setMk(false); q.reload() }} />}
      {shown && <Room m={shown} uid={uid} onClose={close} onChanged={q.reload} />}
    </>
  )
}

function Schedule({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction(); const staff = useStaff()
  const start = new Date(); start.setMinutes(Math.ceil(start.getMinutes() / 15) * 15, 0, 0)
  const [f, setF] = useState({ title: '', description: '', type: 'video', now: false, start: dtLocal(start), end: dtLocal(new Date(start.getTime() + 3600000)) })
  const [who, setWho] = useState<string[]>([])
  const people = (staff.data ?? []).filter((s) => s.id !== session!.user.id && s.status === 'active')
  const go = (e: FormEvent) => { e.preventDefault(); run(async () => {
    const s = f.now ? new Date() : new Date(f.start), en = f.now ? new Date(s.getTime() + 3600000) : new Date(f.end)
    if (!(en >= s)) throw new Error('The end must be after the start')
    const row = ok(await supabase.from('meetings').insert({ title: clean(f.title) || 'Team call', description: clean(f.description) || null, meeting_type: f.type, host_id: session!.user.id, provider: 'jitsi', scheduled_start: s.toISOString(), scheduled_end: en.toISOString() }).select('id').single()) as { id: string }
    if (who.length) ok(await supabase.from('meeting_participants').upsert(who.map((u) => ({ meeting_id: row.id, user_id: u })), { onConflict: 'meeting_id,user_id', ignoreDuplicates: true }))
    onDone()
  }, 'Meeting scheduled; invitees have been notified') }
  return (
    <Modal title="Schedule a meeting" onClose={onClose}>
      <form onSubmit={go} className="space-y-3">
        <Field label="Title"><input className="input" maxLength={150} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Weekly site review" /></Field>
        <Field label="Type"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="video">Video call</option><option value="audio">Audio call</option></select></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.now} onChange={(e) => setF({ ...f, now: e.target.checked })} />Starting now</label>
        {!f.now && <div className="grid grid-cols-2 gap-3"><Field label="Starts"><input className="input" type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field><Field label="Ends"><input className="input" type="datetime-local" min={f.start} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field></div>}
        <Field label="Agenda (optional)"><textarea className="input min-h-16" maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Invite staff"><div className="grid max-h-40 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">{people.map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={who.includes(p.id)} onChange={(e) => setWho(e.target.checked ? [...who, p.id] : who.filter((x) => x !== p.id))} />{p.full_name}</label>)}</div></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Schedule</button></div>
      </form>
    </Modal>
  )
}

function Room({ m, uid, onClose, onChanged }: { m: Meet; uid: string; onClose: () => void; onChanged: () => void }) {
  const { run } = useAction(); const { confirm } = useFeedback(); const staff = useStaff(); const { profile } = useAuth() as { profile?: { full_name?: string } | null }
  const names = useMemo(() => Object.fromEntries((staff.data ?? []).map((s) => [s.id, s.full_name])), [staff.data])
  const parts = useQuery(async () => ok(await supabase.from('meeting_participants').select('id, meeting_id, user_id, joined_at, left_at').eq('meeting_id', m.id)) as Part[], [m.id])
  const host = m.host_id === uid; const mine = (parts.data ?? []).find((p) => p.user_id === uid)
  const active = ['scheduled', 'live'].includes(m.status)
  const join = () => run(async () => {
    const now = new Date().toISOString()
    if (mine) ok(await supabase.from('meeting_participants').update({ joined_at: now, left_at: null }).eq('id', mine.id))
    else ok(await supabase.from('meeting_participants').insert({ meeting_id: m.id, user_id: uid, joined_at: now }))
    if (m.status === 'scheduled' && host) ok(await supabase.from('meetings').update({ status: 'live', started_at: now }).eq('id', m.id))
    window.open(joinUrl(m, profile?.full_name ?? names[uid] ?? 'Staff'), '_blank', 'noopener,noreferrer')
    parts.reload(); onChanged()
  })
  const left = () => run(async () => { if (mine) ok(await supabase.from('meeting_participants').update({ left_at: new Date().toISOString() }).eq('id', mine.id)); parts.reload() }, 'Marked as left')
  const end = async () => { if (!(await confirm({ title: 'End this meeting for everyone?', action: 'End meeting', danger: true }))) return; run(async () => { ok(await supabase.from('meetings').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('id', m.id)); onChanged(); onClose() }, 'Meeting ended') }
  const cancel = async () => { if (!(await confirm({ title: 'Cancel this meeting?', action: 'Cancel meeting', danger: true }))) return; run(async () => { ok(await supabase.from('meetings').update({ status: 'cancelled' }).eq('id', m.id)); onChanged(); onClose() }, 'Meeting cancelled') }
  return (
    <Modal title={m.title} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="flex items-center gap-2"><Badge s={m.status} /><span className="text-gray-500">{label(m.meeting_type)} call · host {names[m.host_id] ?? 'staff member'}</span></p>
        {m.scheduled_start && <p className="text-gray-600">{dateTime(m.scheduled_start)}{m.scheduled_end ? ` → ${dateTime(m.scheduled_end)}` : ''}</p>}
        {m.description && <p className="whitespace-pre-wrap">{m.description}</p>}
        {active && <div className="flex flex-wrap gap-2"><button className="btn-primary" onClick={join}>{m.meeting_type === 'audio' ? <Mic size={16} /> : <Video size={16} />}Join {m.meeting_type} call</button>{mine?.joined_at && !mine.left_at && <button className="btn-ghost" onClick={left}>I have left</button>}</div>}
        {active && <p className="text-xs text-gray-500">The call opens in a new tab on a private room. Allow microphone{m.meeting_type === 'video' ? ' and camera' : ''} when your browser asks. Only people with this meeting's link can find the room.</p>}
        <Async q={parts}>{(d) => d.length ? <div><h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">Invited</h4><ul className="space-y-0.5">{d.map((p) => <li key={p.id} className="flex justify-between"><span>{p.user_id ? names[p.user_id] ?? 'Staff member' : 'Guest'}</span><span className="text-xs text-gray-500">{p.joined_at ? (p.left_at ? 'Attended' : 'Joined') : 'Not joined'}</span></li>)}</ul></div> : null}</Async>
        {host && active && <div className="flex justify-between border-t pt-3"><button className="btn-ghost" onClick={cancel}>Cancel meeting</button><button className="btn-danger" onClick={end}>End meeting</button></div>}
      </div>
    </Modal>
  )
}

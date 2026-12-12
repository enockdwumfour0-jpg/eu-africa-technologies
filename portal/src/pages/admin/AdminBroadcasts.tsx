import { useState, type FormEvent } from 'react'
import { Megaphone, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, Table, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, dateTime } from '../../lib/format'
import { ROLE_LABEL, type Role } from '../../lib/roles'
import { TONES, type Broadcast } from '../../components/Broadcasts'

type Row = Broadcast & { audience: Role[]; active: boolean; created_at: string }
const ROLES = Object.keys(ROLE_LABEL) as Role[]
const GROUPS: [string, Role[]][] = [['Everyone', ROLES], ['All staff', ['super_admin', 'admin', 'project_manager', 'accountant', 'support_officer']], ['Agents', ['agent']], ['Clients', ['client']]]
const status = (r: Row) => !r.active ? 'stopped' : new Date(r.starts_at) > new Date() ? 'scheduled' : r.ends_at && new Date(r.ends_at) <= new Date() ? 'ended' : 'live'
const iso = (v: string) => (v ? new Date(v).toISOString() : null)

export default function AdminBroadcasts() {
  const q = useQuery(async () => ok(await supabase.from('broadcasts').select('*').order('created_at', { ascending: false }).limit(100)) as Row[], [])
  const [mk, setMk] = useState(false); const { run } = useAction(); const { confirm } = useFeedback()
  return (<>
    <PageHeader title="Broadcasts" sub="Send a message that pops up for staff, agents and clients and scrolls across the top of their screen until they close it."
      actions={<button className="btn-primary" onClick={() => setMk(true)}><Plus size={16} />New broadcast</button>} />
    <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No broadcasts yet" text="Write one to reach everyone at once." />}>{(d) =>
      <Table rows={d} cols={[
        { header: 'Message', cell: (r) => <div><p className="font-semibold">{r.title}</p><p className="line-clamp-2 text-xs text-gray-500">{r.body}</p></div> },
        { header: 'To', cell: (r) => <span className="text-xs">{r.audience.length === ROLES.length ? 'Everyone' : r.audience.map((x) => ROLE_LABEL[x]).join(', ')}</span> },
        { header: 'Shows as', cell: (r) => <span className="text-xs">{r.display === 'both' ? 'Pop-up and banner' : r.display === 'popup' ? 'Pop-up' : 'Banner'}</span> },
        { header: 'When', cell: (r) => <span className="text-xs">{dateTime(r.starts_at)}{r.ends_at ? ` to ${dateTime(r.ends_at)}` : ' until stopped'}</span> },
        { header: 'Status', cell: (r) => <Badge s={status(r)} /> },
        { header: '', cell: (r) => <div className="flex gap-1">
          {r.active && <button className="btn-ghost !px-2 !py-1 text-xs" onClick={async () => { if (await confirm({ title: 'Stop this broadcast?', text: 'It disappears from everyone’s screen.', action: 'Stop', danger: true })) { await run(async () => { ok(await supabase.from('broadcasts').update({ active: false }).eq('id', r.id)) }, 'Stopped'); q.reload() } }}>Stop</button>}
          <button className="btn-ghost !px-2 !py-1 text-xs text-red-600" onClick={async () => { if (await confirm({ title: 'Delete this broadcast?', action: 'Delete', danger: true })) { await run(async () => { ok(await supabase.from('broadcasts').delete().eq('id', r.id)) }, 'Deleted'); q.reload() } }}>Delete</button></div> }]} />}</Async>
    {mk && <Compose onClose={() => setMk(false)} onDone={() => { setMk(false); q.reload() }} />}
  </>)
}

function Compose({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const { toast } = useFeedback()
  const [f, setF] = useState({ title: '', body: '', tone: 'info' as Broadcast['tone'], display: 'both' as Broadcast['display'], start: '', end: '' })
  const [aud, setAud] = useState<Set<Role>>(new Set(ROLES))
  const toggle = (r: Role) => { const n = new Set(aud); if (n.has(r)) n.delete(r); else n.add(r); setAud(n) }
  const T = TONES[f.tone]
  const go = (e: FormEvent) => { e.preventDefault()
    if (!aud.size) return toast('Choose who should get it', 'err')
    if (f.end && new Date(f.end) <= new Date(f.start || Date.now())) return toast('The end time must be after the start', 'err')
    run(async () => { ok(await supabase.from('broadcasts').insert({ title: clean(f.title), body: f.body.trim(), tone: f.tone, display: f.display, audience: [...aud], starts_at: iso(f.start) ?? new Date().toISOString(), ends_at: iso(f.end) })); onDone() }, 'Broadcast sent') }
  return (
    <Modal title="New broadcast" onClose={onClose} wide><form onSubmit={go} className="space-y-3">
      <Field label="Headline"><input className="input" required maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Office closed on Monday" /></Field>
      <Field label="Message"><textarea className="input min-h-24" required maxLength={600} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
      <div><p className="mb-1 text-sm font-semibold text-gray-700">Send to</p>
        <div className="mb-2 flex flex-wrap gap-2">{GROUPS.map(([n, rs]) => <button type="button" key={n} className="btn-ghost !px-2.5 !py-1 text-xs" onClick={() => setAud(new Set(rs))}>{n}</button>)}</div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{ROLES.map((r) => <label key={r} className="flex items-center gap-1.5"><input type="checkbox" checked={aud.has(r)} onChange={() => toggle(r)} />{ROLE_LABEL[r]}</label>)}</div></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Style"><select className="input" value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value as Broadcast['tone'] })}><option value="info">Notice (black)</option><option value="success">Good news (green)</option><option value="warning">Heads up (yellow)</option><option value="urgent">Urgent (red)</option></select></Field>
        <Field label="Shows as"><select className="input" value={f.display} onChange={(e) => setF({ ...f, display: e.target.value as Broadcast['display'] })}><option value="both">Pop-up and scrolling banner</option><option value="popup">Pop-up only</option><option value="ticker">Scrolling banner only</option></select></Field>
        <Field label="Start" hint="Leave empty to send now"><input className="input" type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
        <Field label="Stop showing" hint="Leave empty to keep it until you stop it"><input className="input" type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field></div>
      {(f.title || f.body) && <div className={`overflow-hidden rounded-lg ${T.bar}`}><p className="flex items-center gap-2 px-3 py-2 text-sm font-semibold"><Megaphone size={16} className="shrink-0" /><span className="truncate">{f.title}{f.title && f.body ? ': ' : ''}{f.body}</span></p></div>}
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Send broadcast</button></div></form></Modal>
  )
}

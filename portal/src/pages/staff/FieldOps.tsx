import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ExternalLink, LogIn, LogOut, MapPin, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, date, dateTime } from '../../lib/format'
import { useStaff } from '../../lib/hooks'
import { getPosition, mapLink, metres, tryPosition } from '../../lib/geo'
import { dtLocal } from '../../lib/invoke'

type Task = {
  id: string; title: string; description: string | null; project_id: string | null; assigned_to: string; assigned_by: string | null
  priority: string; status: string; site_name: string | null; address: string | null; latitude: number | null; longitude: number | null
  geofence_radius_m: number; due_at: string | null; started_at: string | null; completed_at: string | null; created_at: string
}
type Checkin = {
  id: string; task_id: string; employee_id: string; checked_in_at: string; in_lat: number | null; in_lng: number | null; in_distance_m: number | null
  within_geofence: boolean | null; checked_out_at: string | null; out_lat: number | null; out_lng: number | null; notes: string | null
}
type Report = {
  id: string; task_id: string; employee_id: string; title: string; summary: string | null; findings: string | null; status: string
  submitted_at: string | null; reviewed_at: string | null; review_note: string | null; created_at: string; field_tasks?: { title: string } | null
}

export default function FieldOps() {
  const { role, session } = useAuth(); const uid = session!.user.id
  const supervise = role === 'super_admin' || role === 'admin' || role === 'project_manager'
  const [sp, setSp] = useSearchParams()
  const [tab, setTab] = useState(sp.get('report') ? 'reports' : 'my')
  const [creating, setCreating] = useState(false)
  const staff = useStaff()
  const names = useMemo(() => Object.fromEntries((staff.data ?? []).map((s) => [s.id, s.full_name])), [staff.data])
  const tasks = useQuery(async () => ok(await supabase.from('field_tasks').select('*').order('created_at', { ascending: false }).limit(500)) as Task[], [])
  const open = useQuery(async () => ok(await supabase.from('field_checkins').select('*').eq('employee_id', uid).is('checked_out_at', null).maybeSingle()) as Checkin | null, [uid])
  const [detail, setDetail] = useState<Task | null>(null)
  const [report, setReport] = useState<Task | null>(null)
  const [out, setOut] = useState<Checkin | null>(null)
  const { run, busy } = useAction(); const { toast } = useFeedback()
  const reload = () => { tasks.reload(); open.reload() }

  useEffect(() => { const id = sp.get('task'); if (id && tasks.data) { const t = tasks.data.find((x) => x.id === id); if (t) setDetail(t) } }, [sp, tasks.data])

  const setStatus = (t: Task, status: string, msg: string) => run(async () => { ok(await supabase.from('field_tasks').update({ status }).eq('id', t.id)); reload() }, msg)
  const checkIn = (t: Task) => run(async () => {
    if (open.data && open.data.task_id !== t.id) throw new Error('Check out of your current task first.')
    const fix = await getPosition()
    const r = ok(await supabase.from('field_checkins').insert({ task_id: t.id, employee_id: uid, in_lat: fix.lat, in_lng: fix.lng, in_accuracy_m: fix.accuracy, device_info: { ua: navigator.userAgent.slice(0, 200) } }).select('in_distance_m, within_geofence').single()) as { in_distance_m: number | null; within_geofence: boolean | null }
    reload()
    if (r.within_geofence === false) toast(`Checked in, but you are ${metres(r.in_distance_m)} from the site (outside the ${t.geofence_radius_m} m zone). Your supervisor will see this.`, 'err')
    else toast(r.within_geofence ? 'Checked in at the site.' : 'Checked in (this task has no site location to compare).')
  })

  const mine = (tasks.data ?? []).filter((t) => t.assigned_to === uid)
  const active = mine.filter((t) => !['completed', 'cancelled'].includes(t.status))
  const tabs = [{ id: 'my', label: 'My tasks', count: active.length }, ...(supervise ? [{ id: 'all', label: 'All tasks' }] : []), { id: 'reports', label: 'Reports' }]

  return (
    <>
      <PageHeader title="Field operations" sub="Assigned site work, GPS check-in and check-out, and field reports."
        actions={supervise ? <button className="btn-primary" onClick={() => setCreating(true)}><Plus size={16} />Assign task</button> : undefined} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === 'my' && <Async q={tasks} empty={() => active.length === 0 && <EmptyState title="No open field tasks" text="Tasks assigned to you will appear here." icon={<MapPin size={32} />} />}>{() =>
        <div className="grid gap-3 lg:grid-cols-2">
          {active.map((t) => {
            const here = open.data?.task_id === t.id
            return (
              <div key={t.id} className="card space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <button className="text-left font-semibold text-brand-black hover:underline" onClick={() => setDetail(t)}>{t.title}</button>
                  <div className="flex gap-1.5"><Badge s={t.priority} /><Badge s={t.status} /></div>
                </div>
                <p className="text-sm text-gray-600">{[t.site_name, t.address].filter(Boolean).join(' · ') || 'No site given'}</p>
                <p className="text-xs text-gray-500">{t.due_at ? `Due ${dateTime(t.due_at)}` : 'No due date'}{t.latitude != null && <> · <a className="font-semibold text-brand-green hover:underline" target="_blank" rel="noopener noreferrer" href={mapLink(t.latitude, t.longitude)!}>Open map</a></>}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {t.status === 'assigned' && <button className="btn-ghost" disabled={busy} onClick={() => setStatus(t, 'accepted', 'Task accepted')}>Accept</button>}
                  {!here && <button className="btn-primary" disabled={busy} onClick={() => checkIn(t)}><LogIn size={16} />Check in</button>}
                  {here && <button className="btn-gold" disabled={busy} onClick={() => setOut(open.data)}><LogOut size={16} />Check out</button>}
                  <button className="btn-ghost" onClick={() => setReport(t)}>Report</button>
                  {t.status === 'in_progress' && !here && <button className="btn-ghost" disabled={busy} onClick={() => setStatus(t, 'completed', 'Task completed')}>Mark complete</button>}
                </div>
                {here && <p className="text-xs font-semibold text-green-700">You are checked in since {dateTime(open.data!.checked_in_at)}.</p>}
              </div>
            )
          })}
        </div>}</Async>}

      {tab === 'all' && supervise && <Async q={tasks} empty={(d) => d.length === 0 && <EmptyState title="No field tasks yet" text="Use “Assign task” to send someone to a site." />}>{(rows) =>
        <Table rows={rows} onRow={setDetail} cols={[
          { header: 'Task', cell: (t) => <div><p className="font-semibold">{t.title}</p><p className="text-xs text-gray-500">{t.site_name ?? '—'}</p></div> },
          { header: 'Assigned to', cell: (t) => names[t.assigned_to] ?? 'Staff member' },
          { header: 'Due', cell: (t) => (t.due_at ? dateTime(t.due_at) : '—') },
          { header: 'Priority', cell: (t) => <Badge s={t.priority} /> }, { header: 'Status', cell: (t) => <Badge s={t.status} /> }]} />}</Async>}

      {tab === 'reports' && <Reports names={names} supervise={supervise} focus={sp.get('report')} onFocus={() => { sp.delete('report'); setSp(sp, { replace: true }) }} />}

      {creating && <NewTask onClose={() => setCreating(false)} onDone={() => { setCreating(false); tasks.reload() }} />}
      {detail && <TaskDetail t={detail} names={names} supervise={supervise} onClose={() => { setDetail(null); if (sp.get('task')) { sp.delete('task'); setSp(sp, { replace: true }) } }} />}
      {report && <ReportForm t={report} onClose={() => setReport(null)} onDone={() => { setReport(null); toast('Report saved') }} />}
      {out && <CheckOut c={out} onClose={() => setOut(null)} onDone={() => { setOut(null); reload() }} />}
    </>
  )
}

function NewTask({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction(); const staff = useStaff()
  const projects = useQuery(async () => ok(await supabase.from('projects').select('id, title').eq('archived', false).order('title')) as { id: string; title: string }[], [])
  const [f, setF] = useState({ title: '', description: '', assigned_to: '', site_name: '', address: '', lat: '', lng: '', radius: '200', due: dtLocal(new Date(Date.now() + 86400000)), priority: 'normal', project_id: '' })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const here = () => getPosition().then((p) => setF((x) => ({ ...x, lat: String(p.lat), lng: String(p.lng) }))).catch((e) => run(async () => { throw e }))
  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => {
    const lat = f.lat.trim() === '' ? null : Number(f.lat), lng = f.lng.trim() === '' ? null : Number(f.lng)
    if ((lat === null) !== (lng === null)) throw new Error('Enter both latitude and longitude, or leave both empty.')
    if (lat !== null && (Number.isNaN(lat) || Number.isNaN(lng!) || Math.abs(lat) > 90 || Math.abs(lng!) > 180)) throw new Error('Latitude or longitude is not valid.')
    ok(await supabase.from('field_tasks').insert({ title: clean(f.title), description: clean(f.description) || null, assigned_to: f.assigned_to, assigned_by: session!.user.id,
      site_name: clean(f.site_name) || null, address: clean(f.address) || null, latitude: lat, longitude: lng, geofence_radius_m: Math.max(10, Number(f.radius) || 200),
      due_at: f.due ? new Date(f.due).toISOString() : null, priority: f.priority, project_id: f.project_id || null }))
    onDone()
  }, 'Task assigned') }
  return (
    <Modal title="Assign a field task" onClose={onClose} wide>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Task"><input className="input" required maxLength={200} value={f.title} onChange={set('title')} /></Field></div>
        <Field label="Assign to"><select className="input" required value={f.assigned_to} onChange={set('assigned_to')}><option value="">Choose staff…</option>{(staff.data ?? []).filter((s) => s.status === 'active').map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></Field>
        <Field label="Priority"><select className="input" value={f.priority} onChange={set('priority')}>{['low', 'normal', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}</select></Field>
        <Field label="Site name"><input className="input" maxLength={200} value={f.site_name} onChange={set('site_name')} /></Field>
        <Field label="Address / directions"><input className="input" maxLength={300} value={f.address} onChange={set('address')} /></Field>
        <Field label="Latitude" hint="Used to check the person is really at the site"><input className="input" inputMode="decimal" value={f.lat} onChange={set('lat')} placeholder="5.6037" /></Field>
        <Field label="Longitude"><input className="input" inputMode="decimal" value={f.lng} onChange={set('lng')} placeholder="-0.1870" /></Field>
        <div><button type="button" className="btn-ghost" onClick={here}><MapPin size={16} />Use my current location</button></div>
        <Field label="Allowed distance (metres)"><input className="input" inputMode="numeric" value={f.radius} onChange={set('radius')} /></Field>
        <Field label="Due"><input className="input" type="datetime-local" value={f.due} onChange={set('due')} /></Field>
        <Field label="Project (optional)"><select className="input" value={f.project_id} onChange={set('project_id')}><option value="">None</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></Field>
        <div className="sm:col-span-2"><Field label="Instructions"><textarea className="input min-h-24" maxLength={2000} value={f.description} onChange={set('description')} /></Field></div>
        <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Assign task</button></div>
      </form>
    </Modal>
  )
}

function CheckOut({ c, onClose, onDone }: { c: Checkin; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const [notes, setNotes] = useState('')
  const go = () => run(async () => {
    const fix = await tryPosition()
    ok(await supabase.from('field_checkins').update({ checked_out_at: new Date().toISOString(), out_lat: fix?.lat ?? null, out_lng: fix?.lng ?? null, out_accuracy_m: fix?.accuracy ?? null, notes: clean(notes) || null }).eq('id', c.id))
    onDone()
  }, 'Checked out')
  return (
    <Modal title="Check out" onClose={onClose} small>
      <Field label="Notes (optional)"><textarea className="input min-h-20" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was done on site?" /></Field>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-gold" disabled={busy} onClick={go}>Check out now</button></div>
    </Modal>
  )
}

function ReportForm({ t, onClose, onDone }: { t: Task; onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction()
  const [f, setF] = useState({ title: `Report: ${t.title}`.slice(0, 200), summary: '', findings: '' })
  const save = (status: 'draft' | 'submitted') => run(async () => {
    const ci = ok(await supabase.from('field_checkins').select('id').eq('task_id', t.id).eq('employee_id', session!.user.id).order('checked_in_at', { ascending: false }).limit(1).maybeSingle()) as { id: string } | null
    ok(await supabase.from('field_reports').insert({ task_id: t.id, employee_id: session!.user.id, checkin_id: ci?.id ?? null, title: clean(f.title), summary: clean(f.summary) || null, findings: clean(f.findings) || null, status }))
    onDone()
  })
  return (
    <Modal title={`Field report: ${t.title}`} onClose={onClose} wide>
      <div className="space-y-3">
        <Field label="Title"><input className="input" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Summary"><textarea className="input min-h-20" maxLength={3000} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
        <Field label="Findings, issues and next steps"><textarea className="input min-h-28" maxLength={6000} value={f.findings} onChange={(e) => setF({ ...f, findings: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><button className="btn-ghost" disabled={busy || !f.title.trim()} onClick={() => save('draft')}>Save draft</button><button className="btn-primary" disabled={busy || !f.title.trim()} onClick={() => save('submitted')}>Submit report</button></div>
      </div>
    </Modal>
  )
}

function TaskDetail({ t, names, supervise, onClose }: { t: Task; names: Record<string, string>; supervise: boolean; onClose: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('field_checkins').select('*').eq('task_id', t.id).order('checked_in_at', { ascending: false })) as Checkin[], [t.id])
  const { run, busy } = useAction(); const [status, setStatus] = useState(t.status)
  const cancel = () => run(async () => { ok(await supabase.from('field_tasks').update({ status: 'cancelled' }).eq('id', t.id)); setStatus('cancelled') }, 'Task cancelled')
  return (
    <Modal title={t.title} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap gap-2"><Badge s={status} /><Badge s={t.priority} /></div>
        <dl className="grid gap-3 sm:grid-cols-2">{([['Assigned to', names[t.assigned_to] ?? 'Staff member'], ['Assigned by', t.assigned_by ? names[t.assigned_by] ?? 'Staff member' : '—'], ['Site', [t.site_name, t.address].filter(Boolean).join(' · ') || '—'], ['Due', t.due_at ? dateTime(t.due_at) : '—'], ['Allowed distance', `${t.geofence_radius_m} m`], ['Created', date(t.created_at)]] as [string, string][]).map(([k, v]) => <div key={k}><dt className="text-xs font-semibold uppercase text-gray-500">{k}</dt><dd>{v}</dd></div>)}</dl>
        {t.latitude != null && <a className="inline-flex items-center gap-1 font-semibold text-brand-green hover:underline" target="_blank" rel="noopener noreferrer" href={mapLink(t.latitude, t.longitude)!}><ExternalLink size={14} />Site on map</a>}
        {t.description && <p className="whitespace-pre-wrap rounded-lg bg-brand-grey p-3">{t.description}</p>}
        <section><h3 className="mb-2 font-semibold">Check-ins</h3>
          <Async q={q} empty={(d) => d.length === 0 && <p className="text-gray-500">No check-ins yet.</p>}>{(rows) => <ul className="space-y-2">{rows.map((c) => (
            <li key={c.id} className="rounded-lg border p-2.5">
              <p className="font-semibold">{names[c.employee_id] ?? 'Staff member'} <Badge s={c.within_geofence == null ? 'pending' : c.within_geofence ? 'inside' : 'outside'} text={c.within_geofence == null ? 'No site fix' : c.within_geofence ? 'At site' : `Away: ${metres(c.in_distance_m)}`} /></p>
              <p className="text-xs text-gray-600">In {dateTime(c.checked_in_at)}{c.in_lat != null && <> · <a className="font-semibold text-brand-green hover:underline" target="_blank" rel="noopener noreferrer" href={mapLink(c.in_lat, c.in_lng)!}>map</a></>} · Out {c.checked_out_at ? dateTime(c.checked_out_at) : 'still on site'}</p>
              {c.notes && <p className="mt-1 text-xs">{c.notes}</p>}
            </li>))}</ul>}</Async></section>
        {supervise && !['completed', 'cancelled'].includes(status) && <div className="flex justify-end"><button className="btn-danger" disabled={busy} onClick={cancel}>Cancel task</button></div>}
      </div>
    </Modal>
  )
}

function Reports({ names, supervise, focus, onFocus }: { names: Record<string, string>; supervise: boolean; focus: string | null; onFocus: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('field_reports').select('*, field_tasks(title)').order('created_at', { ascending: false }).limit(300)) as unknown as Report[], [])
  const [open, setOpen] = useState<Report | null>(null)
  useEffect(() => { if (focus && q.data) { const r = q.data.find((x) => x.id === focus); if (r) { setOpen(r); onFocus() } } }, [focus, q.data])
  return (
    <>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No field reports yet" />}>{(rows) =>
        <Table rows={rows} onRow={setOpen} cols={[
          { header: 'Report', cell: (r) => <div><p className="font-semibold">{r.title}</p><p className="text-xs text-gray-500">{r.field_tasks?.title}</p></div> },
          { header: 'By', cell: (r) => names[r.employee_id] ?? 'Staff member' }, { header: 'Date', cell: (r) => date(r.submitted_at ?? r.created_at) }, { header: 'Status', cell: (r) => <Badge s={r.status} /> }]} />}</Async>
      {open && <ReportView r={open} names={names} supervise={supervise} onClose={() => setOpen(null)} onDone={() => { setOpen(null); q.reload() }} />}
    </>
  )
}

function ReportView({ r, names, supervise, onClose, onDone }: { r: Report; names: Record<string, string>; supervise: boolean; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const [note, setNote] = useState(r.review_note ?? '')
  const decide = (status: 'reviewed' | 'rejected') => run(async () => { ok(await supabase.from('field_reports').update({ status, review_note: clean(note) || null }).eq('id', r.id)); onDone() }, status === 'reviewed' ? 'Report reviewed' : 'Sent back for changes')
  return (
    <Modal title={r.title} onClose={onClose} wide>
      <div className="space-y-3 text-sm">
        <p className="flex flex-wrap items-center gap-2"><Badge s={r.status} /><span className="text-gray-600">{names[r.employee_id] ?? 'Staff member'} · {r.field_tasks?.title}</span></p>
        {r.summary && <div><p className="text-xs font-semibold uppercase text-gray-500">Summary</p><p className="whitespace-pre-wrap">{r.summary}</p></div>}
        {r.findings && <div><p className="text-xs font-semibold uppercase text-gray-500">Findings</p><p className="whitespace-pre-wrap">{r.findings}</p></div>}
        {r.review_note && r.status !== 'submitted' && <p className="rounded-lg bg-yellow-50 p-2.5"><b>Reviewer note:</b> {r.review_note}</p>}
        {supervise && r.status === 'submitted' && <div className="space-y-2 border-t pt-3">
          <Field label="Review note (shown to the author)"><input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><button className="btn-danger" disabled={busy} onClick={() => decide('rejected')}>Send back</button><button className="btn-primary" disabled={busy} onClick={() => decide('reviewed')}>Mark reviewed</button></div></div>}
      </div>
    </Modal>
  )
}

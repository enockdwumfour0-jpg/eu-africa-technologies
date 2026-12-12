import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Clock, LogIn, LogOut, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, StatCard, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, date, dateTime, label } from '../../lib/format'
import { tryPosition } from '../../lib/geo'
import { useStaff } from '../../lib/hooks'
import { MyLoans, MyPay, MyPerformance, MyRecords, MyTimesheets } from './MyWorkHr'

type Att = { id: string; work_date: string; clock_in: string | null; clock_out: string | null; status: string; worked_minutes: number | null; source: string }
type LType = { id: string; code: string; name: string; days_per_year: number; paid: boolean }
type Bal = { leave_type_id: string; year: number; entitled: number; used: number }
type LReq = { id: string; start_date: string; end_date: string; days: number; reason: string | null; status: string; review_note: string | null; leave_types: { name: string } | null }
type Emp = { id: string; employee_no: string | null; department: string | null; position: string | null; manager_id: string | null; hire_date: string | null; employment_type: string; status: string; address: string | null; emergency_contact_name: string | null; emergency_contact_phone: string | null }
type ERq = { id: string; request_type: string; subject: string; details: string | null; status: string; review_note: string | null; created_at: string }

const accraToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' })
const hm = (m: number | null) => (m == null ? '—' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`)
const time = (d: string | null) => (d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' }) : '—')

export default function MyWork() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') ?? 'attendance'
  const set = (t: string) => { sp.set('tab', t); setSp(sp, { replace: true }) }
  return (
    <>
      <PageHeader title="My workspace" sub="Your attendance, leave, requests and employee details." />
      <Tabs tabs={[{ id: 'attendance', label: 'Attendance' }, { id: 'leave', label: 'Leave' }, { id: 'requests', label: 'My requests' }, { id: 'pay', label: 'Payslips' }, { id: 'loans', label: 'Loans' }, { id: 'time', label: 'Timesheets' }, { id: 'perf', label: 'Performance' }, { id: 'records', label: 'My records' }, { id: 'profile', label: 'My details' }]} value={tab} onChange={set} />
      {tab === 'attendance' && <Attendance />}
      {tab === 'leave' && <Leave />}
      {tab === 'requests' && <Requests />}
      {tab === 'pay' && <MyPay />}
      {tab === 'loans' && <MyLoans />}
      {tab === 'time' && <MyTimesheets />}
      {tab === 'perf' && <MyPerformance />}
      {tab === 'records' && <MyRecords />}
      {tab === 'profile' && <Details />}
    </>
  )
}

function Attendance() {
  const { session } = useAuth(); const uid = session!.user.id
  const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10)
  const q = useQuery(async () => ok(await supabase.from('attendance_records').select('*').eq('employee_id', uid).gte('work_date', since).order('work_date', { ascending: false })) as Att[], [uid])
  const { run, busy } = useAction(); const { toast } = useFeedback()
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t) }, [])
  const rows = q.data ?? []; const t = rows.find((r) => r.work_date === accraToday())
  const month = rows.filter((r) => r.work_date.slice(0, 7) === accraToday().slice(0, 7))
  const clock = () => run(async () => {
    const fix = await tryPosition()
    const r = ok(await supabase.rpc('attendance_clock', { p_lat: fix?.lat ?? null, p_lng: fix?.lng ?? null, p_source: 'web' })) as Att
    q.reload(); toast(r.clock_out ? 'Clocked out. Have a good evening.' : r.status === 'late' ? 'Clocked in (late).' : 'Clocked in.')
  })
  const live = t?.clock_in && !t.clock_out ? Math.round((now - new Date(t.clock_in).getTime()) / 60000) : null
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase text-gray-500">Today</p>
          <p className="text-lg font-semibold">{!t ? 'Not clocked in yet' : t.clock_out ? `Done · worked ${hm(t.worked_minutes)}` : `Clocked in at ${time(t.clock_in)} · ${hm(live)} so far`}</p>
          <p className="text-xs text-gray-500">Times are set by the server. Your location is saved with the clock if you allow it.</p></div>
        <button className={t && !t.clock_out ? 'btn-gold' : 'btn-primary'} disabled={busy || !!t?.clock_out} onClick={clock}>
          {t && !t.clock_out ? <><LogOut size={16} />Clock out</> : t?.clock_out ? <><Clock size={16} />Finished for today</> : <><LogIn size={16} />Clock in</>}</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Days this month" value={month.length} icon={<Clock size={20} />} />
        <StatCard label="Late days" value={month.filter((r) => r.status === 'late').length} tone="gold" icon={<Clock size={20} />} />
        <StatCard label="Hours this month" value={Math.round(month.reduce((s, r) => s + (r.worked_minutes ?? 0), 0) / 6) / 10} tone="grey" icon={<Clock size={20} />} />
      </div>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No attendance yet" text="Press Clock in to start your first day." />}>{(d) =>
        <Table rows={d} cols={[{ header: 'Date', cell: (r) => date(r.work_date) }, { header: 'In', cell: (r) => time(r.clock_in) }, { header: 'Out', cell: (r) => time(r.clock_out) },
          { header: 'Worked', cell: (r) => hm(r.worked_minutes) }, { header: 'Status', cell: (r) => <Badge s={r.status} /> }]} />}</Async>
    </div>
  )
}

function Leave() {
  const { session } = useAuth(); const uid = session!.user.id; const year = new Date().getFullYear()
  const q = useQuery(async () => {
    const [t, b, r] = await Promise.all([
      supabase.from('leave_types').select('id, code, name, days_per_year, paid').eq('active', true).order('name'),
      supabase.from('leave_balances').select('leave_type_id, year, entitled, used').eq('employee_id', uid).eq('year', year),
      supabase.from('leave_requests').select('*, leave_types(name)').eq('employee_id', uid).order('created_at', { ascending: false }).limit(100)])
    return { types: ok(t) as LType[], bal: ok(b) as Bal[], reqs: ok(r) as unknown as LReq[] }
  }, [uid])
  const [open, setOpen] = useState(false); const { run, busy } = useAction()
  const cancel = (r: LReq) => run(async () => { ok(await supabase.from('leave_requests').update({ status: 'cancelled' }).eq('id', r.id)); q.reload() }, 'Request cancelled')
  return (
    <Async q={q}>{({ types, bal, reqs }) => (
      <div className="space-y-4">
        <div className="flex justify-between"><h2 className="font-semibold">Leave balance for {year}</h2><button className="btn-primary" onClick={() => setOpen(true)}><Plus size={16} />Request leave</button></div>
        <Table rows={types.map((t) => { const b = bal.find((x) => x.leave_type_id === t.id); const e = b ? Number(b.entitled) : Number(t.days_per_year); const u = b ? Number(b.used) : 0; return { id: t.id, name: t.name, e, u, left: e - u } })}
          cols={[{ header: 'Type', cell: (r) => r.name }, { header: 'Entitled', cell: (r) => r.e }, { header: 'Used', cell: (r) => r.u }, { header: 'Remaining', cell: (r) => <b>{r.left}</b> }]} />
        <h2 className="font-semibold">My requests</h2>
        {reqs.length === 0 ? <EmptyState title="No leave requests yet" /> :
          <Table rows={reqs} cols={[{ header: 'Type', cell: (r) => r.leave_types?.name }, { header: 'From', cell: (r) => date(r.start_date) }, { header: 'To', cell: (r) => date(r.end_date) }, { header: 'Days', cell: (r) => r.days },
            { header: 'Status', cell: (r) => <div><Badge s={r.status} />{r.review_note && <p className="mt-0.5 text-xs text-gray-500">{r.review_note}</p>}</div> },
            { header: '', cell: (r) => r.status === 'pending' ? <button className="btn-ghost !py-1" disabled={busy} onClick={() => cancel(r)}>Cancel</button> : null }]} />}
        {open && <LeaveForm types={types} onClose={() => setOpen(false)} onDone={() => { setOpen(false); q.reload() }} />}
      </div>)}</Async>
  )
}

function LeaveForm({ types, onClose, onDone }: { types: LType[]; onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction()
  const [f, setF] = useState({ type: types[0]?.id ?? '', start: accraToday(), end: accraToday(), reason: '' })
  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => {
    if (f.end < f.start) throw new Error('The end date is before the start date.')
    ok(await supabase.from('leave_requests').insert({ employee_id: session!.user.id, leave_type_id: f.type, start_date: f.start, end_date: f.end, reason: clean(f.reason) || null }))
    onDone() }, 'Leave request sent for approval') }
  return (
    <Modal title="Request leave" onClose={onClose} small>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Type"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="From"><input className="input" type="date" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
          <Field label="To"><input className="input" type="date" required min={f.start} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field></div>
        <Field label="Reason (optional)" hint="Working days (Monday to Friday) are counted for you."><textarea className="input min-h-20" maxLength={500} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Send request</button></div>
      </form>
    </Modal>
  )
}

const REQ_TYPES = ['profile_update', 'document', 'payslip', 'equipment', 'access', 'other']
function Requests() {
  const { session } = useAuth(); const uid = session!.user.id
  const q = useQuery(async () => ok(await supabase.from('employee_requests').select('*').eq('employee_id', uid).order('created_at', { ascending: false })) as ERq[], [uid])
  const [open, setOpen] = useState(false); const { run, busy } = useAction()
  const [f, setF] = useState({ request_type: 'other', subject: '', details: '' })
  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => {
    ok(await supabase.from('employee_requests').insert({ employee_id: uid, request_type: f.request_type, subject: clean(f.subject), details: clean(f.details) || null }))
    setOpen(false); setF({ request_type: 'other', subject: '', details: '' }); q.reload() }, 'Request sent') }
  return (
    <div className="space-y-4">
      <div className="flex justify-between"><h2 className="font-semibold">Requests to HR / administration</h2><button className="btn-primary" onClick={() => setOpen(true)}><Plus size={16} />New request</button></div>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No requests yet" text="Ask for a document, equipment, access or a change to your details." />}>{(d) =>
        <Table rows={d} cols={[{ header: 'Request', cell: (r) => <div><p className="font-semibold">{r.subject}</p><p className="text-xs text-gray-500">{label(r.request_type)} · {dateTime(r.created_at)}</p></div> },
          { header: 'Status', cell: (r) => <div><Badge s={r.status} />{r.review_note && <p className="mt-0.5 text-xs text-gray-500">{r.review_note}</p>}</div> }]} />}</Async>
      {open && <Modal title="New request" onClose={() => setOpen(false)} small>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Type"><select className="input" value={f.request_type} onChange={(e) => setF({ ...f, request_type: e.target.value })}>{REQ_TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
          <Field label="Subject"><input className="input" required maxLength={200} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
          <Field label="Details"><textarea className="input min-h-24" maxLength={2000} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy}>Send</button></div>
        </form></Modal>}
    </div>
  )
}

function Details() {
  const { session } = useAuth(); const uid = session!.user.id
  const staff = useStaff(); const names = useMemo(() => Object.fromEntries((staff.data ?? []).map((s) => [s.id, s.full_name])), [staff.data])
  const q = useQuery(async () => {
    ok(await supabase.rpc('ensure_my_employee'))
    const [e, p] = await Promise.all([supabase.from('employees').select('*').eq('profile_id', uid).maybeSingle(), supabase.from('profiles').select('full_name, email, phone, job_title').eq('id', uid).maybeSingle()])
    return { e: ok(e) as Emp, p: ok(p) as { full_name: string; email: string; phone: string | null; job_title: string | null } }
  }, [uid])
  return <Async q={q}>{({ e, p }) => <DetailsForm e={e} p={p} names={names} reload={q.reload} />}</Async>
}

function DetailsForm({ e, p, names, reload }: { e: Emp; p: { full_name: string; email: string; phone: string | null; job_title: string | null }; names: Record<string, string>; reload: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction()
  const [f, setF] = useState({ phone: p.phone ?? '', address: e.address ?? '', ecn: e.emergency_contact_name ?? '', ecp: e.emergency_contact_phone ?? '' })
  const save = (ev: FormEvent) => { ev.preventDefault(); run(async () => {
    ok(await supabase.from('employees').update({ address: clean(f.address) || null, emergency_contact_name: clean(f.ecn) || null, emergency_contact_phone: clean(f.ecp) || null }).eq('id', e.id))
    ok(await supabase.from('profiles').update({ phone: clean(f.phone) || null }).eq('id', session!.user.id))
    reload() }, 'Details saved') }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="card"><h2 className="mb-3 font-semibold">Employment</h2>
        <dl className="grid grid-cols-2 gap-3 text-sm">{([['Name', p.full_name], ['Email', p.email], ['Employee no.', e.employee_no ?? '—'], ['Job title', p.job_title ?? e.position ?? '—'], ['Department', e.department ?? '—'], ['Manager', e.manager_id ? names[e.manager_id] ?? '—' : '—'],
          ['Hired', e.hire_date ? date(e.hire_date) : '—'], ['Type', label(e.employment_type)], ['Status', label(e.status)]] as [string, string][]).map(([k, v]) => <div key={k}><dt className="text-xs font-semibold uppercase text-gray-500">{k}</dt><dd className="break-words">{v}</dd></div>)}</dl>
        <p className="mt-3 text-xs text-gray-500">To change job title, department or manager, send a request to HR from “My requests”.</p></div>
      <form onSubmit={save} className="card space-y-3"><h2 className="font-semibold">Contact details you can edit</h2>
        <Field label="Phone"><input className="input" maxLength={30} value={f.phone} onChange={(x) => setF({ ...f, phone: x.target.value })} /></Field>
        <Field label="Home address"><textarea className="input min-h-20" maxLength={300} value={f.address} onChange={(x) => setF({ ...f, address: x.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Emergency contact name"><input className="input" maxLength={100} value={f.ecn} onChange={(x) => setF({ ...f, ecn: x.target.value })} /></Field>
          <Field label="Emergency contact phone"><input className="input" maxLength={30} value={f.ecp} onChange={(x) => setF({ ...f, ecp: x.target.value })} /></Field></div>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy}>Save</button></div></form>
    </div>
  )
}

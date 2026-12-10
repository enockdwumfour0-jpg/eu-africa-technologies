import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, SearchBox, Select, StatCard, Table, Tabs, matches, ok, useAction, useQuery } from '../../components/ui'
import { clean, date, dateTime, label } from '../../lib/format'
import { useStaff } from '../../lib/hooks'
import { exportCsv } from '../../lib/export'

type LReq = { id: string; employee_id: string; start_date: string; end_date: string; days: number; reason: string | null; status: string; review_note: string | null; created_at: string; leave_types: { name: string } | null }
type Att = { id: string; employee_id: string; work_date: string; clock_in: string | null; clock_out: string | null; status: string; worked_minutes: number | null; source: string }
type Emp = { id: string; profile_id: string; employee_no: string | null; department: string | null; position: string | null; manager_id: string | null; hire_date: string | null; employment_type: string; status: string }
type ERq = { id: string; employee_id: string; request_type: string; subject: string; details: string | null; status: string; review_note: string | null; created_at: string }
const hm = (m: number | null) => (m == null ? '—' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`)
const time = (d: string | null) => (d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' }) : '—')

export default function HrAdmin() {
  const [sp, setSp] = useSearchParams(); const tab = sp.get('tab') ?? 'leave'
  const staff = useStaff(); const names = useMemo(() => Object.fromEntries((staff.data ?? []).map((s) => [s.id, s.full_name])), [staff.data])
  const set = (t: string) => { sp.set('tab', t); setSp(sp, { replace: true }) }
  return (
    <>
      <PageHeader title="HR and attendance" sub="Approve leave, check attendance, manage employee records and requests." />
      <Tabs tabs={[{ id: 'leave', label: 'Leave' }, { id: 'attendance', label: 'Attendance' }, { id: 'employees', label: 'Employees' }, { id: 'requests', label: 'Requests' }]} value={tab} onChange={set} />
      {tab === 'leave' && <LeaveTab names={names} />}
      {tab === 'attendance' && <AttendanceTab names={names} />}
      {tab === 'employees' && <EmployeesTab names={names} />}
      {tab === 'requests' && <RequestsTab names={names} />}
    </>
  )
}

function LeaveTab({ names }: { names: Record<string, string> }) {
  const [st, setSt] = useState('pending'); const [open, setOpen] = useState<LReq | null>(null)
  const q = useQuery(async () => ok(await supabase.from('leave_requests').select('*, leave_types(name)').order('created_at', { ascending: false }).limit(500)) as unknown as LReq[], [])
  return (
    <>
      <div className="mb-3"><Select value={st} onChange={setSt} options={['pending', 'approved', 'rejected', 'cancelled']} all="All requests" /></div>
      <Async q={q} empty={(d) => d.filter((r) => st === 'all' || r.status === st).length === 0 && <EmptyState title="Nothing here" text={st === 'pending' ? 'No leave requests are waiting for a decision.' : undefined} />}>{(d) =>
        <Table rows={d.filter((r) => st === 'all' || r.status === st)} onRow={setOpen} cols={[
          { header: 'Employee', cell: (r) => names[r.employee_id] ?? 'Staff member' }, { header: 'Type', cell: (r) => r.leave_types?.name },
          { header: 'Dates', cell: (r) => `${date(r.start_date)} → ${date(r.end_date)}` }, { header: 'Days', cell: (r) => r.days }, { header: 'Status', cell: (r) => <Badge s={r.status} /> }]} />}</Async>
      {open && <Decide title="Leave request" status={open.status} name={names[open.employee_id]} body={`${open.leave_types?.name}: ${date(open.start_date)} to ${date(open.end_date)} (${open.days} working days)${open.reason ? '\n\n' + open.reason : ''}`}
        options={[['approved', 'Approve'], ['rejected', 'Reject']]} note={open.review_note ?? ''} canDecide={open.status === 'pending'}
        onClose={() => setOpen(null)} onSave={async (status, note) => { ok(await supabase.from('leave_requests').update({ status, review_note: clean(note) || null }).eq('id', open.id)); setOpen(null); q.reload() }} />}
    </>
  )
}

function Decide({ title, status, name, body, options, note, canDecide, onClose, onSave }: { title: string; status: string; name?: string; body: string; options: [string, string][]; note: string; canDecide: boolean; onClose: () => void; onSave: (status: string, note: string) => Promise<void> }) {
  const { run, busy } = useAction(); const [n, setN] = useState(note)
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="flex items-center gap-2"><Badge s={status} /><b>{name ?? 'Staff member'}</b></p>
        <p className="whitespace-pre-wrap rounded-lg bg-brand-grey p-3">{body}</p>
        {canDecide ? <>
          <Field label="Note to the employee (optional)"><input className="input" maxLength={500} value={n} onChange={(e) => setN(e.target.value)} /></Field>
          <div className="flex justify-end gap-2">{options.map(([v, l], i) => <button key={v} className={i === 0 ? 'btn-primary' : v === 'rejected' ? 'btn-danger' : 'btn-ghost'} disabled={busy} onClick={() => run(() => onSave(v, n), `Marked ${v.replace('_', ' ')}`)}>{l}</button>)}</div>
        </> : note && <p className="rounded-lg bg-yellow-50 p-2.5"><b>Note:</b> {note}</p>}
      </div>
    </Modal>
  )
}

function AttendanceTab({ names }: { names: Record<string, string> }) {
  const monthStart = new Date().toISOString().slice(0, 8) + '01'
  const [from, setFrom] = useState(monthStart); const [to, setTo] = useState(new Date().toISOString().slice(0, 10)); const [s, setS] = useState('')
  const q = useQuery(async () => ok(await supabase.from('attendance_records').select('*').gte('work_date', from).lte('work_date', to).order('work_date', { ascending: false }).limit(3000)) as Att[], [from, to])
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Field label="From"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        <SearchBox value={s} onChange={setS} placeholder="Search employee" />
        <button className="btn-ghost" disabled={!q.data?.length} onClick={() => exportCsv(`attendance-${from}-to-${to}`, [
          { header: 'Employee', get: (r: Att) => names[r.employee_id] ?? '' }, { header: 'Date', get: (r) => r.work_date }, { header: 'In', get: (r) => time(r.clock_in) }, { header: 'Out', get: (r) => time(r.clock_out) },
          { header: 'Minutes', get: (r) => r.worked_minutes ?? '' }, { header: 'Status', get: (r) => r.status }], q.data ?? [])}><Download size={16} />Export CSV</button>
      </div>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No attendance in this period" />}>{(d) => {
        const rows = d.filter((r) => matches(s, names[r.employee_id]))
        return <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3"><StatCard label="Records" value={rows.length} /><StatCard label="Late" value={rows.filter((r) => r.status === 'late').length} tone="gold" /><StatCard label="Avg hours / day" value={rows.length ? Math.round(rows.reduce((a, r) => a + (r.worked_minutes ?? 0), 0) / rows.length / 6) / 10 : 0} tone="grey" /></div>
          <Table rows={rows} cols={[{ header: 'Employee', cell: (r) => names[r.employee_id] ?? 'Staff member' }, { header: 'Date', cell: (r) => date(r.work_date) }, { header: 'In', cell: (r) => time(r.clock_in) }, { header: 'Out', cell: (r) => time(r.clock_out) }, { header: 'Worked', cell: (r) => hm(r.worked_minutes) }, { header: 'Status', cell: (r) => <Badge s={r.status} /> }]} /></div>
      }}</Async>
    </>
  )
}

function EmployeesTab({ names }: { names: Record<string, string> }) {
  const { role } = useAuth(); const admin = role === 'super_admin' || role === 'admin'
  const q = useQuery(async () => ok(await supabase.from('employees').select('*').order('employee_no')) as Emp[], [])
  const [open, setOpen] = useState<Emp | null>(null)
  return (
    <>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No employee records" />}>{(d) =>
        <Table rows={d} onRow={admin ? setOpen : undefined} cols={[{ header: 'No.', cell: (r) => r.employee_no }, { header: 'Name', cell: (r) => <b>{names[r.profile_id] ?? 'Staff member'}</b> }, { header: 'Position', cell: (r) => r.position ?? '—' },
          { header: 'Department', cell: (r) => r.department ?? '—' }, { header: 'Manager', cell: (r) => (r.manager_id ? names[r.manager_id] ?? '—' : '—') }, { header: 'Status', cell: (r) => <Badge s={r.status} /> }]} />}</Async>
      {!admin && <p className="mt-2 text-xs text-gray-500">Only administrators can edit employee records.</p>}
      {open && <EmpEdit e={open} names={names} onClose={() => setOpen(null)} onDone={() => { setOpen(null); q.reload() }} />}
    </>
  )
}

function EmpEdit({ e, names, onClose, onDone }: { e: Emp; names: Record<string, string>; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const staff = useStaff()
  const [f, setF] = useState({ position: e.position ?? '', department: e.department ?? '', manager_id: e.manager_id ?? '', hire_date: e.hire_date ?? '', employment_type: e.employment_type, status: e.status })
  const save = () => run(async () => { ok(await supabase.from('employees').update({ position: clean(f.position) || null, department: clean(f.department) || null, manager_id: f.manager_id || null, hire_date: f.hire_date || null, employment_type: f.employment_type, status: f.status }).eq('id', e.id)); onDone() }, 'Employee updated')
  return (
    <Modal title={names[e.profile_id] ?? 'Employee'} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Position"><input className="input" maxLength={100} value={f.position} onChange={(x) => setF({ ...f, position: x.target.value })} /></Field>
        <Field label="Department"><input className="input" maxLength={100} value={f.department} onChange={(x) => setF({ ...f, department: x.target.value })} /></Field>
        <Field label="Manager"><select className="input" value={f.manager_id} onChange={(x) => setF({ ...f, manager_id: x.target.value })}><option value="">None</option>{(staff.data ?? []).filter((s) => s.id !== e.profile_id).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></Field>
        <Field label="Hire date"><input className="input" type="date" value={f.hire_date} onChange={(x) => setF({ ...f, hire_date: x.target.value })} /></Field>
        <Field label="Employment type"><select className="input" value={f.employment_type} onChange={(x) => setF({ ...f, employment_type: x.target.value })}>{['full_time', 'part_time', 'contract', 'intern', 'field_agent'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
        <Field label="Status"><select className="input" value={f.status} onChange={(x) => setF({ ...f, status: x.target.value })}>{['active', 'on_leave', 'suspended', 'terminated'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Save</button></div>
    </Modal>
  )
}

function RequestsTab({ names }: { names: Record<string, string> }) {
  const [st, setSt] = useState('pending'); const [open, setOpen] = useState<ERq | null>(null)
  const q = useQuery(async () => ok(await supabase.from('employee_requests').select('*').order('created_at', { ascending: false }).limit(500)) as ERq[], [])
  const shown = (d: ERq[]) => d.filter((r) => st === 'all' || r.status === st)
  return (
    <>
      <div className="mb-3"><Select value={st} onChange={setSt} options={['pending', 'in_review', 'approved', 'rejected', 'completed', 'cancelled']} all="All requests" /></div>
      <Async q={q} empty={(d) => shown(d).length === 0 && <EmptyState title="Nothing here" />}>{(d) =>
        <Table rows={shown(d)} onRow={setOpen} cols={[{ header: 'Request', cell: (r) => <div><p className="font-semibold">{r.subject}</p><p className="text-xs text-gray-500">{label(r.request_type)}</p></div> },
          { header: 'From', cell: (r) => names[r.employee_id] ?? 'Staff member' }, { header: 'Sent', cell: (r) => dateTime(r.created_at) }, { header: 'Status', cell: (r) => <Badge s={r.status} /> }]} />}</Async>
      {open && <Decide title={open.subject} status={open.status} name={names[open.employee_id]} body={`${label(open.request_type)}${open.details ? '\n\n' + open.details : ''}`}
        options={[['approved', 'Approve'], ['in_review', 'Start review'], ['completed', 'Mark completed'], ['rejected', 'Reject']]} note={open.review_note ?? ''} canDecide={['pending', 'in_review'].includes(open.status)}
        onClose={() => setOpen(null)} onSave={async (status, note) => { ok(await supabase.from('employee_requests').update({ status, review_note: clean(note) || null, reviewed_by: (await supabase.auth.getUser()).data.user?.id, reviewed_at: new Date().toISOString() }).eq('id', open.id)); setOpen(null); q.reload() }} />}
    </>
  )
}

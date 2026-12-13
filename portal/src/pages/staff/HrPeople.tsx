import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Async, Badge, Field, Modal, PageHeader, StatCard, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, date, dateTime, ghs, label, num } from '../../lib/format'
import { ACCEPT, checkFile, openFile, upload } from '../../lib/files'
import { useEmployees } from '../../lib/people'

type Emps = ReturnType<typeof useEmployees>
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' })
const mondayOf = (d = new Date()) => { const x = new Date(d.toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' }) + 'T00:00:00'); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toLocaleDateString('en-CA') }
const EmpSelect = ({ emps, value, onChange, all }: { emps: Emps; value: string; onChange: (v: string) => void; all?: string }) => (
  <select className="input" value={value} onChange={(e) => onChange(e.target.value)}><option value="">{all ?? 'Select employee'}</option>{emps.list.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
)
const Bar2 = ({ children }: { children: React.ReactNode }) => <div className="mb-3 flex flex-wrap items-center justify-end gap-2">{children}</div>

export default function HrPeople() {
  const [sp, setSp] = useSearchParams(); const tab = sp.get('tab') ?? 'analytics'
  const set = (t: string) => { sp.set('tab', t); setSp(sp, { replace: true }) }
  const emps = useEmployees()
  return (<>
    <PageHeader title="People & HR" sub="Recruitment, onboarding, contracts, personnel files, shifts, timesheets, performance, training and cases. Attendance, leave and employee records are under HR." />
    <Tabs tabs={[{ id: 'analytics', label: 'Analytics' }, { id: 'recruit', label: 'Recruitment' }, { id: 'onboard', label: 'On/offboarding' }, { id: 'contracts', label: 'Contracts & history' }, { id: 'files', label: 'Personnel files' },
      { id: 'shifts', label: 'Shifts' }, { id: 'timesheets', label: 'Timesheets' }, { id: 'perf', label: 'Performance' }, { id: 'training', label: 'Training' }, { id: 'cases', label: 'Cases' }]} value={tab} onChange={set} />
    {tab === 'analytics' && <Analytics />}
    {tab === 'recruit' && <Recruit />}
    {tab === 'onboard' && <Onboard emps={emps} />}
    {tab === 'contracts' && <Contracts emps={emps} />}
    {tab === 'files' && <Files emps={emps} />}
    {tab === 'shifts' && <Shifts emps={emps} />}
    {tab === 'timesheets' && <Timesheets emps={emps} />}
    {tab === 'perf' && <Perf emps={emps} />}
    {tab === 'training' && <Training emps={emps} />}
    {tab === 'cases' && <Cases emps={emps} />}
  </>)
}

/* ---------- analytics ---------- */
type KV = { label: string; n: number }
type An = { headcount: number; active: number; by_department: KV[]; by_type: KV[]; avg_tenure_years: number; leave_days_ytd: number; absent_days_ytd: number; late_days_ytd: number; open_vacancies: number; applicants: KV[]; training_done_pct: number; avg_appraisal: number; open_cases: number; payroll_trend: { label: string; gross: number; employer_cost: number }[]; contracts_expiring: { employee_id: string; end_on: string; kind: string }[] }
function Analytics() {
  const q = useQuery(async () => ok(await supabase.rpc('hr_analytics')) as unknown as An, [])
  const emps = useEmployees()
  return (<Async q={q}>{(a) => (<>
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Active staff" value={a.active} hint={`${a.headcount} on record`} /><StatCard label="Average tenure" value={`${a.avg_tenure_years ?? 0} yrs`} tone="grey" /><StatCard label="Open vacancies" value={a.open_vacancies} tone="gold" /><StatCard label="Open cases" value={a.open_cases} tone={a.open_cases ? 'red' : 'grey'} />
      <StatCard label="Leave days (YTD)" value={a.leave_days_ytd} tone="grey" /><StatCard label="Absent days (YTD)" value={a.absent_days_ytd} tone="red" /><StatCard label="Late arrivals (YTD)" value={a.late_days_ytd} tone="gold" /><StatCard label="Training completed" value={`${a.training_done_pct ?? 0}%`} hint={`Avg appraisal ${a.avg_appraisal ?? '—'}`} />
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <Chart title="Headcount by department" data={a.by_department} /><Chart title="Applicants by stage" data={a.applicants} />
      <div className="card lg:col-span-2"><h3 className="mb-2 font-semibold">Payroll cost trend</h3>
        <div className="h-56"><ResponsiveContainer><BarChart data={a.payroll_trend}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" /><YAxis /><Tooltip formatter={(v) => ghs(Number(v))} /><Bar dataKey="gross" name="Gross" fill="#168447" /><Bar dataKey="employer_cost" name="Employer cost" fill="#e5b80b" /></BarChart></ResponsiveContainer></div></div>
    </div>
    {!!a.contracts_expiring?.length && <div className="card mt-4"><h3 className="mb-2 font-semibold">Contracts ending within 60 days</h3><ul className="text-sm">{a.contracts_expiring.map((c, i) => <li key={i}>{emps.nameOf(c.employee_id)} · {label(c.kind)} · ends {date(c.end_on)}</li>)}</ul></div>}
  </>)}</Async>)
}
const Chart = ({ title, data }: { title: string; data: KV[] }) => (
  <div className="card"><h3 className="mb-2 font-semibold">{title}</h3><div className="h-56"><ResponsiveContainer><BarChart data={data ?? []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="n" name="Count" fill="#168447" /></BarChart></ResponsiveContainer></div></div>
)

/* ---------- recruitment ---------- */
type Opening = { id: string; title: string; department: string | null; location: string | null; employment_type: string; openings: number; status: string; closes_on: string | null; description: string | null }
type Applicant = { id: string; opening_id: string; full_name: string; email: string | null; phone: string | null; stage: string; rating: number | null; source: string | null; expected_salary: number | null; interview_at: string | null; notes: string | null }
const STAGES = ['applied', 'screening', 'interview', 'offer', 'hired', 'rejected']
function Recruit() {
  const q = useQuery(async () => ok(await supabase.from('job_openings').select('*').order('created_at', { ascending: false })) as Opening[], [])
  const [add, setAdd] = useState(false); const [open, setOpen] = useState<Opening | null>(null)
  return (<>
    <Bar2><button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> New vacancy</button></Bar2>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[{ header: 'Vacancy', cell: (o) => <span className="font-medium">{o.title}</span> }, { header: 'Department', cell: (o) => o.department ?? '—' }, { header: 'Type', cell: (o) => label(o.employment_type) }, { header: 'Posts', cell: (o) => o.openings }, { header: 'Closes', cell: (o) => date(o.closes_on) }, { header: 'Status', cell: (o) => <Badge s={o.status === 'open' ? 'open' : 'closed'} text={label(o.status)} /> }]} rows={rows} onRow={setOpen} />}</Async>
    {add && <OpeningModal onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
    {open && <ApplicantsModal o={open} onClose={() => { setOpen(null); q.reload() }} />}
  </>)
}
function OpeningModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ title: '', dept: '', loc: '', type: 'full_time', n: '1', closes: '', desc: '', status: 'open' })
  return (
    <Modal title="New vacancy" onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Job title"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
        <Field label="Department"><input className="input" value={f.dept} onChange={(e) => setF({ ...f, dept: e.target.value })} /></Field><Field label="Location"><input className="input" value={f.loc} onChange={(e) => setF({ ...f, loc: e.target.value })} /></Field>
        <Field label="Type"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{['full_time', 'part_time', 'contract', 'intern', 'field_agent'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
        <Field label="Posts"><input className="input" inputMode="numeric" value={f.n} onChange={(e) => setF({ ...f, n: e.target.value })} /></Field>
        <Field label="Closing date"><input type="date" className="input" value={f.closes} onChange={(e) => setF({ ...f, closes: e.target.value })} /></Field>
        <Field label="Status"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="open">Open</option><option value="draft">Draft</option></select></Field>
        <div className="sm:col-span-2"><Field label="Description"><textarea className="input" rows={3} value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} /></Field></div>
      </div>
      <div className="mt-3 flex justify-end"><button className="btn-primary" disabled={busy || !clean(f.title)} onClick={() => run(async () => { ok(await supabase.from('job_openings').insert({ title: clean(f.title), department: clean(f.dept) || null, location: clean(f.loc) || null, employment_type: f.type, openings: Math.max(1, Math.round(num(f.n))), closes_on: f.closes || null, description: clean(f.desc) || null, status: f.status })); done() }, 'Vacancy saved')}>Save</button></div>
    </Modal>
  )
}
function ApplicantsModal({ o, onClose }: { o: Opening; onClose: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('applicants').select('*').eq('opening_id', o.id).order('created_at', { ascending: false })) as Applicant[], [o.id])
  const { run, busy } = useAction(); const [f, setF] = useState({ name: '', email: '', phone: '', source: '' })
  const upd = (id: string, patch: Partial<Applicant>) => run(async () => { ok(await supabase.from('applicants').update(patch).eq('id', id)); q.reload() })
  return (
    <Modal title={`${o.title} · applicants`} onClose={onClose} wide>
      <div className="mb-3 flex gap-2"><select className="input !w-auto" value={o.status} onChange={(e) => run(async () => { ok(await supabase.from('job_openings').update({ status: e.target.value }).eq('id', o.id)); o.status = e.target.value })}>{['draft', 'open', 'closed'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></div>
      <Async q={q} empty={() => false}>{(rows) => rows.length ? <Table cols={[
        { header: 'Name', cell: (a) => <div><b>{a.full_name}</b><div className="text-xs text-gray-500">{[a.email, a.phone].filter(Boolean).join(' · ')}</div></div> },
        { header: 'Stage', cell: (a) => <select className="input !w-auto" value={a.stage} onChange={(e) => upd(a.id, { stage: e.target.value })}>{STAGES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select> },
        { header: 'Rating', cell: (a) => <select className="input !w-auto" value={a.rating ?? ''} onChange={(e) => upd(a.id, { rating: e.target.value ? Number(e.target.value) : null })}><option value="">—</option>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select> },
        { header: 'Interview', cell: (a) => <input type="datetime-local" className="input" defaultValue={a.interview_at?.slice(0, 16) ?? ''} onBlur={(e) => e.target.value && upd(a.id, { interview_at: new Date(e.target.value).toISOString() })} /> },
      ]} rows={rows} /> : <p className="text-sm text-gray-500">No applicants yet.</p>}</Async>
      <div className="mt-4 grid items-end gap-2 sm:grid-cols-5"><Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Email"><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field><Field label="Phone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field><Field label="Source"><input className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
        <button className="btn-primary" disabled={busy || !clean(f.name)} onClick={() => run(async () => { ok(await supabase.from('applicants').insert({ opening_id: o.id, full_name: clean(f.name), email: clean(f.email) || null, phone: clean(f.phone) || null, source: clean(f.source) || null })); setF({ name: '', email: '', phone: '', source: '' }); q.reload() }, 'Applicant added')}>Add</button></div>
      <p className="mt-2 text-xs text-gray-500">When someone is hired, create their staff account in Settings, then start their onboarding checklist.</p>
    </Modal>
  )
}

/* ---------- onboarding / offboarding ---------- */
type CItem = { id: string; employee_id: string; kind: string; item: string; due_on: string | null; done: boolean }
function Onboard({ emps }: { emps: Emps }) {
  const [emp, setEmp] = useState(''); const { run, busy } = useAction(); const { confirm } = useFeedback(); const [off, setOff] = useState(false)
  const q = useQuery(async () => (emp ? (ok(await supabase.from('hr_checklists').select('*').eq('employee_id', emp).order('created_at')) as CItem[]) : []), [emp])
  const start = (k: string) => run(async () => { ok(await supabase.rpc('start_checklist', { p_emp: emp, p_kind: k })); q.reload() }, 'Checklist created')
  const items = q.data ?? []
  return (<>
    <div className="mb-3 flex flex-wrap items-center gap-2"><div className="w-64"><EmpSelect emps={emps} value={emp} onChange={setEmp} /></div>
      {emp && <><button className="btn-ghost" disabled={busy} onClick={() => start('onboarding')}>Start onboarding</button><button className="btn-ghost" disabled={busy} onClick={() => start('offboarding')}>Start offboarding</button><button className="btn-ghost text-red-700" onClick={() => setOff(true)}>Record exit</button></>}</div>
    {!emp ? <p className="text-sm text-gray-500">Choose an employee.</p> : (<Async q={q} empty={() => false}>{() => items.length ? (['onboarding', 'offboarding'] as const).map((k) => items.some((i) => i.kind === k) && (
      <div key={k} className="card mb-3"><h3 className="mb-2 font-semibold">{label(k)}</h3><ul className="divide-y text-sm">{items.filter((i) => i.kind === k).map((i) => (
        <li key={i.id} className="flex items-center gap-3 py-2"><input type="checkbox" checked={i.done} onChange={(e) => run(async () => { ok(await supabase.from('hr_checklists').update({ done: e.target.checked, done_at: e.target.checked ? new Date().toISOString() : null }).eq('id', i.id)); q.reload() })} /><span className={i.done ? 'text-gray-400 line-through' : ''}>{i.item}</span><span className="ml-auto text-xs text-gray-500">{i.due_on ? `Due ${date(i.due_on)}` : ''}</span></li>))}</ul></div>)) : <p className="text-sm text-gray-500">No checklist yet for this employee.</p>}</Async>)}
    {off && <OffboardModal emp={emp} name={emps.nameOf(emp)} onClose={() => setOff(false)} confirm={confirm} />}
  </>)
}
function OffboardModal({ emp, name, onClose, confirm }: { emp: string; name: string; onClose: () => void; confirm: ReturnType<typeof useFeedback>['confirm'] }) {
  const { run, busy } = useAction(); const [d, setD] = useState(todayStr()); const [r, setR] = useState('')
  return (
    <Modal title={`Record exit · ${name}`} onClose={onClose} small>
      <div className="space-y-3"><Field label="Last working day"><input type="date" className="input" value={d} onChange={(e) => setD(e.target.value)} /></Field><Field label="Reason"><input className="input" value={r} onChange={(e) => setR(e.target.value)} /></Field>
        <p className="text-xs text-gray-500">This ends the employee's contract, stops their payroll after the last day and logs the exit in their history. Settle any outstanding loan first.</p>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !clean(r)} onClick={async () => { if (await confirm({ title: 'Record this exit?', text: name, action: 'Record exit', danger: true })) run(async () => { ok(await supabase.rpc('offboard_employee', { p_emp: emp, p_last_day: d, p_reason: clean(r) })); onClose() }, 'Exit recorded') }}>Record exit</button></div></div>
    </Modal>
  )
}

/* ---------- contracts & history ---------- */
type Contract = { id: string; employee_id: string; kind: string; start_on: string; end_on: string | null; probation_end: string | null; position: string | null; status: string }
type Hist = { id: string; employee_id: string; event: string; effective_on: string; details: string | null }
function Contracts({ emps }: { emps: Emps }) {
  const q = useQuery(async () => ok(await supabase.from('employment_contracts').select('*').order('start_on', { ascending: false })) as Contract[], [])
  const h = useQuery(async () => ok(await supabase.from('employment_history').select('*').order('effective_on', { ascending: false }).limit(200)) as Hist[], [])
  const [add, setAdd] = useState(false); const [ev, setEv] = useState(false)
  return (<>
    <Bar2><button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> New contract</button><button className="btn-ghost" onClick={() => setEv(true)}>Log history event</button></Bar2>
    <Async q={q} empty={() => false}>{(rows) => <Table cols={[{ header: 'Employee', cell: (c) => emps.nameOf(c.employee_id) }, { header: 'Type', cell: (c) => label(c.kind) }, { header: 'Position', cell: (c) => c.position ?? '—' }, { header: 'Start', cell: (c) => date(c.start_on) }, { header: 'End', cell: (c) => date(c.end_on) }, { header: 'Probation ends', cell: (c) => date(c.probation_end) }, { header: 'Status', cell: (c) => <Badge s={c.status === 'active' ? 'active' : 'closed'} text={label(c.status)} /> }]} rows={rows} />}</Async>
    <h3 className="mb-2 mt-6 font-semibold">Employment history</h3>
    <Async q={h} empty={() => false}>{(rows) => <Table cols={[{ header: 'Date', cell: (x) => date(x.effective_on) }, { header: 'Employee', cell: (x) => emps.nameOf(x.employee_id) }, { header: 'Event', cell: (x) => label(x.event) }, { header: 'Details', cell: (x) => x.details ?? '' }]} rows={rows} />}</Async>
    {add && <ContractModal emps={emps} onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
    {ev && <HistModal emps={emps} onClose={() => setEv(false)} done={() => { setEv(false); h.reload() }} />}
  </>)
}
function ContractModal({ emps, onClose, done }: { emps: Emps; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ emp: '', kind: 'permanent', start: todayStr(), end: '', prob: '', pos: '' })
  return (
    <Modal title="New contract" onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2"><div className="sm:col-span-2"><Field label="Employee"><EmpSelect emps={emps} value={f.emp} onChange={(v) => setF({ ...f, emp: v })} /></Field></div>
        <Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{['permanent', 'fixed_term', 'probation', 'internship', 'casual'].map((k) => <option key={k} value={k}>{label(k)}</option>)}</select></Field><Field label="Position"><input className="input" value={f.pos} onChange={(e) => setF({ ...f, pos: e.target.value })} /></Field>
        <Field label="Start"><input type="date" className="input" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field><Field label="End (if fixed)"><input type="date" className="input" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field>
        <Field label="Probation ends"><input type="date" className="input" value={f.prob} onChange={(e) => setF({ ...f, prob: e.target.value })} /></Field></div>
      <div className="mt-3 flex justify-end"><button className="btn-primary" disabled={busy || !f.emp} onClick={() => run(async () => { ok(await supabase.from('employment_contracts').insert({ employee_id: f.emp, kind: f.kind, start_on: f.start, end_on: f.end || null, probation_end: f.prob || null, position: clean(f.pos) || null })); done() }, 'Contract saved')}>Save</button></div>
    </Modal>
  )
}
function HistModal({ emps, onClose, done }: { emps: Emps; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ emp: '', ev: 'promotion', d: todayStr(), det: '' })
  return (
    <Modal title="Log employment event" onClose={onClose} small>
      <div className="space-y-3"><Field label="Employee"><EmpSelect emps={emps} value={f.emp} onChange={(v) => setF({ ...f, emp: v })} /></Field><Field label="Event"><select className="input" value={f.ev} onChange={(e) => setF({ ...f, ev: e.target.value })}>{['hired', 'confirmed', 'promotion', 'transfer', 'salary_change', 'contract_change', 'disciplinary', 'exit', 'other'].map((k) => <option key={k} value={k}>{label(k)}</option>)}</select></Field>
        <Field label="Effective"><input type="date" className="input" value={f.d} onChange={(e) => setF({ ...f, d: e.target.value })} /></Field><Field label="Details"><input className="input" value={f.det} onChange={(e) => setF({ ...f, det: e.target.value })} /></Field>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !f.emp} onClick={() => run(async () => { ok(await supabase.from('employment_history').insert({ employee_id: f.emp, event: f.ev, effective_on: f.d, details: clean(f.det) || null })); done() }, 'Logged')}>Save</button></div></div>
    </Modal>
  )
}

/* ---------- personnel files ---------- */
type EFile = { id: string; employee_id: string; category: string; title: string; storage_path: string; file_name: string; expires_on: string | null; confidential: boolean }
function Files({ emps }: { emps: Emps }) {
  const [emp, setEmp] = useState(''); const { run, busy } = useAction(); const [add, setAdd] = useState(false)
  const q = useQuery(async () => (emp ? (ok(await supabase.from('employee_files').select('*').eq('employee_id', emp).order('created_at', { ascending: false })) as EFile[]) : []), [emp])
  return (<>
    <div className="mb-3 flex flex-wrap items-center gap-2"><div className="w-64"><EmpSelect emps={emps} value={emp} onChange={setEmp} /></div>{emp && <button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> Add file</button>}</div>
    {!emp ? <p className="text-sm text-gray-500">Choose an employee to see their personnel file. Files are private to administrators; non-confidential ones are visible to the employee.</p> : (
      <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[{ header: 'Title', cell: (f) => <button className="font-medium text-brand-green underline" onClick={() => run(() => openFile('hr-files', f.storage_path))}>{f.title}</button> }, { header: 'Category', cell: (f) => label(f.category) }, { header: 'Expires', cell: (f) => date(f.expires_on) }, { header: 'Visible to employee', cell: (f) => (f.confidential ? 'No' : 'Yes') },
        { header: '', cell: (f) => <button className="text-red-700" disabled={busy} onClick={() => run(async () => { await supabase.storage.from('hr-files').remove([f.storage_path]); ok(await supabase.from('employee_files').delete().eq('id', f.id)); q.reload() }, 'Removed')}>Remove</button> }]} rows={rows} />}</Async>)}
    {add && <FileModal emp={emp} onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
  </>)
}
function FileModal({ emp, onClose, done }: { emp: string; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ title: '', cat: 'other', exp: '', conf: true }); const [file, setFile] = useState<File | null>(null); const [err, setErr] = useState('')
  return (
    <Modal title="Add to personnel file" onClose={onClose} small>
      <div className="space-y-3"><Field label="Title"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field><Field label="Category"><select className="input" value={f.cat} onChange={(e) => setF({ ...f, cat: e.target.value })}>{['id', 'certificate', 'contract', 'tax', 'medical', 'reference', 'other'].map((k) => <option key={k} value={k}>{label(k)}</option>)}</select></Field>
        <Field label="Expires (optional)"><input type="date" className="input" value={f.exp} onChange={(e) => setF({ ...f, exp: e.target.value })} /></Field>
        <Field label="File" hint="PDF, DOCX, JPG or PNG up to 15 MB" error={err}><input type="file" accept={ACCEPT} onChange={(e) => { const x = e.target.files?.[0] ?? null; setErr(x ? checkFile(x, { maxMB: 15 }) ?? '' : ''); setFile(x) }} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.conf} onChange={(e) => setF({ ...f, conf: e.target.checked })} /> Confidential (hide from the employee)</label>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !file || !!err || !clean(f.title)} onClick={() => run(async () => { const path = await upload('hr-files', emp, file!); ok(await supabase.from('employee_files').insert({ employee_id: emp, category: f.cat, title: clean(f.title), storage_path: path, file_name: file!.name.slice(0, 200), expires_on: f.exp || null, confidential: f.conf })); done() }, 'File added')}>Upload</button></div></div>
    </Modal>
  )
}

/* ---------- shifts ---------- */
type Shift = { id: string; name: string; start_time: string; end_time: string; active: boolean }
type Assign = { id: string; employee_id: string; work_date: string; shift_id: string }
function Shifts({ emps }: { emps: Emps }) {
  const [wk, setWk] = useState(mondayOf()); const { run } = useAction()
  const shifts = useQuery(async () => ok(await supabase.from('shifts').select('*').eq('active', true).order('start_time')) as Shift[], [])
  const end = new Date(wk + 'T00:00:00'); end.setDate(end.getDate() + 6); const endS = end.toLocaleDateString('en-CA')
  const as = useQuery(async () => ok(await supabase.from('shift_assignments').select('*').gte('work_date', wk).lte('work_date', endS)) as Assign[], [wk])
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(wk + 'T00:00:00'); d.setDate(d.getDate() + i); return d.toLocaleDateString('en-CA') })
  const set = (e: string, d: string, sid: string) => run(async () => { const ex = (as.data ?? []).find((a) => a.employee_id === e && a.work_date === d); if (!sid) { if (ex) ok(await supabase.from('shift_assignments').delete().eq('id', ex.id)) } else ok(await supabase.from('shift_assignments').upsert({ employee_id: e, work_date: d, shift_id: sid }, { onConflict: 'employee_id,work_date' })); as.reload() })
  return (<>
    <div className="mb-3 flex items-center gap-2"><input type="date" className="input !w-auto" value={wk} onChange={(e) => e.target.value && setWk(mondayOf(new Date(e.target.value)))} /><span className="text-sm text-gray-500">Week starting Monday</span></div>
    <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full min-w-[48rem] text-sm"><thead className="bg-brand-grey text-xs uppercase text-gray-500"><tr><th className="px-3 py-2 text-left">Employee</th>{days.map((d) => <th key={d} className="px-1 py-2">{new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</th>)}</tr></thead>
      <tbody className="divide-y">{emps.list.filter((e) => e.status === 'active').map((e) => (<tr key={e.id}><td className="px-3 py-1.5 font-medium">{e.name}</td>{days.map((d) => { const a = (as.data ?? []).find((x) => x.employee_id === e.id && x.work_date === d); return (
        <td key={d} className="px-1 py-1"><select className="input !px-1 !py-1 text-xs" value={a?.shift_id ?? ''} onChange={(ev) => set(e.id, d, ev.target.value)}><option value="">Off</option>{(shifts.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></td>) })}</tr>))}</tbody></table></div>
  </>)
}

/* ---------- timesheets ---------- */
type TS = { id: string; employee_id: string; week_start: string; regular_hours: number; overtime_hours: number; note: string | null; status: string }
function Timesheets({ emps }: { emps: Emps }) {
  const [st, setSt] = useState('submitted'); const { run } = useAction()
  const q = useQuery(async () => { let r = supabase.from('timesheets').select('*').order('week_start', { ascending: false }).limit(300); if (st !== 'all') r = r.eq('status', st); return ok(await r) as TS[] }, [st])
  return (<>
    <div className="mb-3"><select className="input !w-auto" value={st} onChange={(e) => setSt(e.target.value)}>{['submitted', 'approved', 'rejected', 'all'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></div>
    <p className="mb-2 text-xs text-gray-500">Approving a timesheet with overtime also creates an approved overtime input for payroll. Employees submit timesheets from My workspace.</p>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[{ header: 'Employee', cell: (t) => emps.nameOf(t.employee_id) }, { header: 'Week of', cell: (t) => date(t.week_start) }, { header: 'Regular', cell: (t) => `${t.regular_hours}h` }, { header: 'Overtime', cell: (t) => `${t.overtime_hours}h` }, { header: 'Note', cell: (t) => t.note ?? '' }, { header: 'Status', cell: (t) => <Badge s={t.status} /> },
      { header: '', cell: (t) => t.status === 'submitted' ? <span className="flex gap-3"><button className="font-semibold text-brand-green" onClick={() => run(async () => { ok(await supabase.rpc('decide_timesheet', { p_id: t.id, p_approve: true })); q.reload() }, 'Approved')}>Approve</button><button className="text-red-700" onClick={() => run(async () => { ok(await supabase.rpc('decide_timesheet', { p_id: t.id, p_approve: false })); q.reload() }, 'Rejected')}>Reject</button></span> : null }]} rows={rows} />}</Async>
  </>)
}

/* ---------- performance ---------- */
type Cycle = { id: string; name: string; period_start: string; period_end: string; status: string }
type Appr = { id: string; employee_id: string; reviewer_id: string | null; self_score: number | null; self_comment: string | null; manager_score: number | null; manager_comment: string | null; status: string }
type Kpi = { id: string; employee_id: string; title: string; target: number; actual: number; unit: string | null; weight: number }
function Perf({ emps }: { emps: Emps }) {
  const cs = useQuery(async () => ok(await supabase.from('appraisal_cycles').select('*').order('period_start', { ascending: false })) as Cycle[], [])
  const [cid, setCid] = useState(''); const [add, setAdd] = useState(false); const [kpi, setKpi] = useState(false); const { run } = useAction()
  const cur = cid || cs.data?.[0]?.id || ''
  const ap = useQuery(async () => (cur ? (ok(await supabase.from('appraisals').select('*').eq('cycle_id', cur)) as Appr[]) : []), [cur])
  const kp = useQuery(async () => (cur ? (ok(await supabase.from('kpis').select('*').eq('cycle_id', cur)) as Kpi[]) : []), [cur])
  const [rev, setRev] = useState<Appr | null>(null)
  return (<>
    <div className="mb-3 flex flex-wrap items-center gap-2"><select className="input !w-auto" value={cur} onChange={(e) => setCid(e.target.value)}>{(cs.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <span className="ml-auto flex gap-2">{cur && <button className="btn-ghost" onClick={() => setKpi(true)}>Add KPI</button>}<button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> Open appraisal cycle</button></span></div>
    {!cur ? <p className="text-sm text-gray-500">No appraisal cycle yet. Opening one creates an appraisal for every active employee.</p> : (<>
      <Async q={ap} empty={() => false}>{(rows) => <Table cols={[{ header: 'Employee', cell: (a) => emps.nameOf(a.employee_id) }, { header: 'Self', cell: (a) => a.self_score ?? '—' }, { header: 'Manager', cell: (a) => a.manager_score ?? '—' }, { header: 'Status', cell: (a) => <Badge s={a.status === 'draft' ? 'pending' : a.status === 'self_done' ? 'in_review' : 'approved'} text={label(a.status)} /> }, { header: '', cell: (a) => a.status === 'self_done' || a.status === 'draft' ? <button className="font-semibold text-brand-green" onClick={() => setRev(a)}>Review</button> : null }]} rows={rows} />}</Async>
      <h3 className="mb-2 mt-5 font-semibold">KPIs</h3>
      <Async q={kp} empty={() => false}>{(rows) => rows.length ? <Table cols={[{ header: 'Employee', cell: (k) => emps.nameOf(k.employee_id) }, { header: 'KPI', cell: (k) => k.title }, { header: 'Target', cell: (k) => `${k.target} ${k.unit ?? ''}` }, { header: 'Actual', cell: (k) => <input className="input !w-24" inputMode="decimal" defaultValue={k.actual} onBlur={(e) => num(e.target.value) !== num(k.actual) && run(async () => { ok(await supabase.from('kpis').update({ actual: num(e.target.value) }).eq('id', k.id)); kp.reload() }, 'Updated')} /> }, { header: '%', cell: (k) => `${Math.round((num(k.actual) / num(k.target)) * 100)}%` }]} rows={rows} /> : <p className="text-sm text-gray-500">No KPIs set.</p>}</Async></>)}
    {add && <CycleModal onClose={() => setAdd(false)} done={() => { setAdd(false); cs.reload() }} />}
    {kpi && <KpiModal emps={emps} cycle={cur} onClose={() => setKpi(false)} done={() => { setKpi(false); kp.reload() }} />}
    {rev && <ReviewModal a={rev} name={emps.nameOf(rev.employee_id)} onClose={() => setRev(null)} done={() => { setRev(null); ap.reload() }} />}
  </>)
}
function CycleModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const y = todayStr().slice(0, 4); const [f, setF] = useState({ name: `${y} appraisal`, s: `${y}-01-01`, e: `${y}-12-31` })
  return (<Modal title="Open appraisal cycle" onClose={onClose} small><div className="space-y-3"><Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="From"><input type="date" className="input" value={f.s} onChange={(e) => setF({ ...f, s: e.target.value })} /></Field><Field label="To"><input type="date" className="input" value={f.e} onChange={(e) => setF({ ...f, e: e.target.value })} /></Field>
    <p className="text-xs text-gray-500">Every active employee is notified to complete a self-review.</p>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy || !clean(f.name)} onClick={() => run(async () => { ok(await supabase.rpc('open_appraisal_cycle', { p_name: clean(f.name), p_start: f.s, p_end: f.e })); done() }, 'Cycle opened')}>Open</button></div></div></Modal>)
}
function KpiModal({ emps, cycle, onClose, done }: { emps: Emps; cycle: string; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ emp: '', title: '', target: '', unit: '', weight: '1' })
  return (<Modal title="Add KPI" onClose={onClose} small><div className="space-y-3"><Field label="Employee"><EmpSelect emps={emps} value={f.emp} onChange={(v) => setF({ ...f, emp: v })} /></Field><Field label="KPI"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
    <div className="grid grid-cols-3 gap-2"><Field label="Target"><input className="input" inputMode="decimal" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} /></Field><Field label="Unit"><input className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field><Field label="Weight"><input className="input" inputMode="decimal" value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} /></Field></div>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy || !f.emp || !clean(f.title) || !num(f.target)} onClick={() => run(async () => { ok(await supabase.from('kpis').insert({ employee_id: f.emp, cycle_id: cycle, title: clean(f.title), target: num(f.target), unit: clean(f.unit) || null, weight: num(f.weight) || 1 })); done() }, 'KPI added')}>Add</button></div></div></Modal>)
}
function ReviewModal({ a, name, onClose, done }: { a: Appr; name: string; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [s, setS] = useState(String(a.manager_score ?? '')); const [c, setC] = useState(a.manager_comment ?? '')
  return (<Modal title={`Review · ${name}`} onClose={onClose} small><div className="space-y-3">{a.self_score && <p className="text-sm">Self-score {a.self_score}/5{a.self_comment ? `: ${a.self_comment}` : ''}</p>}
    <Field label="Manager score (1-5)"><select className="input" value={s} onChange={(e) => setS(e.target.value)}><option value="">Select</option>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></Field><Field label="Comment"><textarea className="input" rows={3} value={c} onChange={(e) => setC(e.target.value)} /></Field>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy || !s} onClick={() => run(async () => { ok(await supabase.rpc('appraisal_review', { p_id: a.id, p_score: Number(s), p_comment: clean(c) || null })); done() }, 'Review saved')}>Save review</button></div></div></Modal>)
}

/* ---------- training ---------- */
type Course = { id: string; title: string; provider: string | null; hours: number | null; cost: number | null; mandatory: boolean; active: boolean }
type TRec = { id: string; employee_id: string; course_id: string; scheduled_on: string | null; completed_on: string | null; status: string; expires_on: string | null }
function Training({ emps }: { emps: Emps }) {
  const cs = useQuery(async () => ok(await supabase.from('training_courses').select('*').order('title')) as Course[], [])
  const rs = useQuery(async () => ok(await supabase.from('training_records').select('*').order('created_at', { ascending: false }).limit(300)) as TRec[], [])
  const [addC, setAddC] = useState(false); const [addR, setAddR] = useState(false); const { run } = useAction()
  const cn = (id: string) => (cs.data ?? []).find((c) => c.id === id)?.title ?? '—'
  return (<>
    <Bar2><button className="btn-ghost" onClick={() => setAddC(true)}>New course</button><button className="btn-primary" onClick={() => setAddR(true)}><Plus size={16} /> Assign training</button></Bar2>
    <Async q={rs} empty={(d) => !d.length}>{(rows) => <Table cols={[{ header: 'Employee', cell: (r) => emps.nameOf(r.employee_id) }, { header: 'Course', cell: (r) => cn(r.course_id) }, { header: 'Scheduled', cell: (r) => date(r.scheduled_on) }, { header: 'Completed', cell: (r) => date(r.completed_on) }, { header: 'Status', cell: (r) => <Badge s={r.status === 'planned' ? 'scheduled' : r.status} /> },
      { header: '', cell: (r) => r.status === 'planned' ? <button className="font-semibold text-brand-green" onClick={() => run(async () => { ok(await supabase.from('training_records').update({ status: 'completed', completed_on: todayStr() }).eq('id', r.id)); rs.reload() }, 'Marked complete')}>Mark complete</button> : null }]} rows={rows} />}</Async>
    {addC && <CourseModal onClose={() => setAddC(false)} done={() => { setAddC(false); cs.reload() }} />}
    {addR && <AssignModal emps={emps} courses={(cs.data ?? []).filter((c) => c.active)} onClose={() => setAddR(false)} done={() => { setAddR(false); rs.reload() }} />}
  </>)
}
function CourseModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ title: '', prov: '', hours: '', cost: '', mand: false })
  return (<Modal title="New course" onClose={onClose} small><div className="space-y-3"><Field label="Title"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field><Field label="Provider"><input className="input" value={f.prov} onChange={(e) => setF({ ...f, prov: e.target.value })} /></Field>
    <div className="grid grid-cols-2 gap-2"><Field label="Hours"><input className="input" inputMode="decimal" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field><Field label="Cost (GHS)"><input className="input" inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field></div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.mand} onChange={(e) => setF({ ...f, mand: e.target.checked })} /> Mandatory</label>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy || !clean(f.title)} onClick={() => run(async () => { ok(await supabase.from('training_courses').insert({ title: clean(f.title), provider: clean(f.prov) || null, hours: f.hours ? num(f.hours) : null, cost: f.cost ? num(f.cost) : null, mandatory: f.mand })); done() }, 'Course added')}>Add</button></div></div></Modal>)
}
function AssignModal({ emps, courses, onClose, done }: { emps: Emps; courses: Course[]; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ emp: '', course: '', on: todayStr() })
  return (<Modal title="Assign training" onClose={onClose} small><div className="space-y-3"><Field label="Employee"><EmpSelect emps={emps} value={f.emp} onChange={(v) => setF({ ...f, emp: v })} /></Field><Field label="Course"><select className="input" value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })}><option value="">Select</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></Field><Field label="Scheduled for"><input type="date" className="input" value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} /></Field>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy || !f.emp || !f.course} onClick={() => run(async () => { ok(await supabase.from('training_records').insert({ employee_id: f.emp, course_id: f.course, scheduled_on: f.on })); done() }, 'Assigned')}>Assign</button></div></div></Modal>)
}

/* ---------- cases ---------- */
type HCase = { id: string; kind: string; employee_id: string; summary: string; details: string | null; severity: string; status: string; outcome: string | null; action: string | null; opened_on: string }
function Cases({ emps }: { emps: Emps }) {
  const q = useQuery(async () => ok(await supabase.from('hr_cases').select('*').order('opened_on', { ascending: false })) as HCase[], [])
  const [add, setAdd] = useState(false); const [open, setOpen] = useState<HCase | null>(null)
  return (<>
    <Bar2><button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> Open case</button></Bar2>
    <p className="mb-2 text-xs text-gray-500">Disciplinary and grievance records are confidential and visible to administrators only. Employees raise grievances from My workspace.</p>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[{ header: 'Opened', cell: (c) => date(c.opened_on) }, { header: 'Type', cell: (c) => label(c.kind) }, { header: 'Employee', cell: (c) => emps.nameOf(c.employee_id) }, { header: 'Summary', cell: (c) => c.summary }, { header: 'Severity', cell: (c) => <Badge s={c.severity} /> }, { header: 'Status', cell: (c) => <Badge s={['resolved', 'closed'].includes(c.status) ? 'resolved' : 'open'} text={label(c.status)} /> }]} rows={rows} onRow={setOpen} />}</Async>
    {add && <CaseModal emps={emps} onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
    {open && <CaseEdit c={open} name={emps.nameOf(open.employee_id)} onClose={() => setOpen(null)} done={() => { setOpen(null); q.reload() }} />}
  </>)
}
function CaseModal({ emps, onClose, done }: { emps: Emps; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ emp: '', kind: 'disciplinary', sum: '', det: '', sev: 'low' })
  return (<Modal title="Open case" onClose={onClose}><div className="space-y-3"><Field label="Employee"><EmpSelect emps={emps} value={f.emp} onChange={(v) => setF({ ...f, emp: v })} /></Field>
    <div className="grid grid-cols-2 gap-2"><Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="disciplinary">Disciplinary</option><option value="grievance">Grievance</option></select></Field><Field label="Severity"><select className="input" value={f.sev} onChange={(e) => setF({ ...f, sev: e.target.value })}>{['low', 'medium', 'high'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></Field></div>
    <Field label="Summary"><input className="input" value={f.sum} onChange={(e) => setF({ ...f, sum: e.target.value })} /></Field><Field label="Details"><textarea className="input" rows={3} value={f.det} onChange={(e) => setF({ ...f, det: e.target.value })} /></Field>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy || !f.emp || !clean(f.sum)} onClick={() => run(async () => { ok(await supabase.from('hr_cases').insert({ employee_id: f.emp, kind: f.kind, summary: clean(f.sum), details: clean(f.det) || null, severity: f.sev })); done() }, 'Case opened')}>Open</button></div></div></Modal>)
}
function CaseEdit({ c, name, onClose, done }: { c: HCase; name: string; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [st, setSt] = useState(c.status); const [out, setOut] = useState(c.outcome ?? ''); const [act, setAct] = useState(c.action ?? '')
  return (<Modal title={`${label(c.kind)} · ${name}`} onClose={onClose}><div className="space-y-3"><p className="text-sm font-medium">{c.summary}</p>{c.details && <p className="whitespace-pre-wrap text-sm text-gray-600">{c.details}</p>}
    <Field label="Status"><select className="input" value={st} onChange={(e) => setSt(e.target.value)}>{['open', 'investigating', 'resolved', 'closed', 'appealed'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></Field><Field label="Outcome"><textarea className="input" rows={2} value={out} onChange={(e) => setOut(e.target.value)} /></Field><Field label="Action taken"><input className="input" value={act} onChange={(e) => setAct(e.target.value)} /></Field>
    <p className="text-xs text-gray-400">Opened {dateTime(c.opened_on)}</p>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy} onClick={() => run(async () => { ok(await supabase.from('hr_cases').update({ status: st, outcome: clean(out) || null, action: clean(act) || null, closed_on: ['resolved', 'closed'].includes(st) ? todayStr() : null }).eq('id', c.id)); done() }, 'Saved')}>Save</button></div></div></Modal>)
}

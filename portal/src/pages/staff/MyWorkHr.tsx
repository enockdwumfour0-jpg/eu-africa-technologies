import { useState } from 'react'
import jsPDF from 'jspdf'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, Table, ok, useAction, useQuery } from '../../components/ui'
import { clean, date, ghs, label, num } from '../../lib/format'
import { openFile } from '../../lib/files'

const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' })
const mondayOf = (d = new Date()) => { const x = new Date(d.toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' }) + 'T00:00:00'); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toLocaleDateString('en-CA') }
const monthName = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

function useMyEmployee() {
  const { session } = useAuth()
  return useQuery(async () => ok(await supabase.from('employees').select('id, employee_no, position, department').eq('profile_id', session!.user.id).maybeSingle()) as { id: string; employee_no: string | null; position: string | null; department: string | null } | null, [session?.user.id])
}

/* ---------- payslips ---------- */
type Slip = { line_id: string; period_month: string; run_status: string; paid_on: string | null; basic: number; allowances: number; overtime: number; bonus: number; commission: number; other_earnings: number; gross: number; ssnit_employee: number; provident: number; paye: number; loan: number; other_deductions: number; net: number }
function slipPdf(s: Slip, name: string, emp: string | null) {
  const d = new jsPDF({ unit: 'pt', format: 'a4' }); let y = 48
  d.setFontSize(16); d.text('EU-AFRIC Technologies Ltd', 40, y); y += 20; d.setFontSize(12); d.text(`Payslip · ${monthName(s.period_month)}`, 40, y); y += 18
  d.setFontSize(10); d.setTextColor(100); d.text(`${name}${emp ? ' · ' + emp : ''}`, 40, y); d.setTextColor(0); y += 26
  const row = (l: string, v: number, bold = false) => { d.setFont('helvetica', bold ? 'bold' : 'normal'); d.text(l, 40, y); d.text(ghs(v), 540, y, { align: 'right' }); y += 16 }
  d.setFont('helvetica', 'bold'); d.text('Earnings', 40, y); y += 16
  row('Basic salary', s.basic); if (num(s.allowances)) row('Allowances', s.allowances); if (num(s.overtime)) row('Overtime', s.overtime); if (num(s.bonus)) row('Bonus', s.bonus); if (num(s.commission)) row('Commission', s.commission); if (num(s.other_earnings)) row('Other earnings', s.other_earnings)
  row('Gross pay', s.gross, true); y += 8
  d.setFont('helvetica', 'bold'); d.text('Deductions', 40, y); y += 16
  row('SSNIT (employee 5.5%)', s.ssnit_employee); if (num(s.provident)) row('Provident fund', s.provident); row('PAYE income tax', s.paye); if (num(s.loan)) row('Loan / advance repayment', s.loan); if (num(s.other_deductions)) row('Other deductions', s.other_deductions)
  y += 8; d.setFontSize(12); row('Net pay', s.net, true)
  d.setFontSize(8); d.setFont('helvetica', 'normal'); d.setTextColor(120); d.text('Computer-generated payslip.', 40, y + 24)
  d.save(`payslip-${s.period_month.slice(0, 7)}.pdf`)
}
export function MyPay() {
  const { session } = useAuth()
  const emp = useMyEmployee()
  const me = useQuery(async () => ok(await supabase.from('profiles').select('full_name').eq('id', session!.user.id).maybeSingle()) as { full_name: string } | null, [session?.user.id])
  const q = useQuery(async () => ok(await supabase.rpc('my_payslips')) as unknown as Slip[], [])
  return (
    <Async q={q} empty={(d) => !d.length}>{(rows) => rows.length ? (
      <Table cols={[{ header: 'Month', cell: (s) => <span className="font-medium">{monthName(s.period_month)}</span> }, { header: 'Gross', cell: (s) => ghs(s.gross) }, { header: 'Deductions', cell: (s) => ghs(num(s.gross) - num(s.net)) }, { header: 'Net pay', cell: (s) => <b>{ghs(s.net)}</b> }, { header: 'Status', cell: (s) => <Badge s={s.run_status} /> },
        { header: '', cell: (s) => <button className="font-semibold text-brand-green" onClick={() => slipPdf(s, me.data?.full_name ?? 'Employee', emp.data?.employee_no ?? null)}>Download</button> }]} rows={rows.map((s) => ({ ...s, id: s.line_id }))} />
    ) : <EmptyState title="No payslips yet" text="Payslips appear here once a month's payroll is approved." />}</Async>
  )
}

/* ---------- loans ---------- */
type Loan = { id: string; number: string; kind: string; principal: number; installments: number; installment: number; balance: number; status: string; decision_note: string | null }
export function MyLoans() {
  const q = useQuery(async () => ok(await supabase.from('staff_loans').select('*').order('created_at', { ascending: false })) as Loan[], [])
  const [add, setAdd] = useState(false)
  return (<>
    <div className="mb-3 flex justify-end"><button className="btn-primary" onClick={() => setAdd(true)}>Request a loan or advance</button></div>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[{ header: 'No.', cell: (l) => l.number }, { header: 'Type', cell: (l) => label(l.kind) }, { header: 'Amount', cell: (l) => ghs(l.principal) }, { header: 'Instalment', cell: (l) => `${ghs(l.installment)} × ${l.installments}` }, { header: 'Balance', cell: (l) => ghs(l.balance) }, { header: 'Status', cell: (l) => <Badge s={l.status} /> }, { header: 'Note', cell: (l) => l.decision_note ?? '' }]} rows={rows} empty={<EmptyState title="No loans or advances" />} />}</Async>
    {add && <LoanModal onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
  </>)
}
function LoanModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ kind: 'advance', amt: '', n: '1', reason: '' })
  return (
    <Modal title="Request a loan or advance" onClose={onClose} small>
      <div className="space-y-3"><Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="advance">Salary advance</option><option value="loan">Staff loan</option></select></Field>
        <Field label="Amount (GHS)"><input className="input" inputMode="decimal" value={f.amt} onChange={(e) => setF({ ...f, amt: e.target.value })} /></Field>
        <Field label="Repay over (months)" hint="Deducted from your salary each month."><input className="input" inputMode="numeric" value={f.n} onChange={(e) => setF({ ...f, n: e.target.value })} /></Field>
        <Field label="Reason"><textarea className="input" rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !num(f.amt)} onClick={() => run(async () => { ok(await supabase.rpc('request_loan', { p_kind: f.kind, p_amount: num(f.amt), p_installments: Math.max(1, Math.round(num(f.n))), p_reason: clean(f.reason) || null })); done() }, 'Request sent')}>Send request</button></div></div>
    </Modal>
  )
}

/* ---------- timesheets ---------- */
type TS = { id: string; week_start: string; regular_hours: number; overtime_hours: number; status: string; note: string | null }
export function MyTimesheets() {
  const q = useQuery(async () => ok(await supabase.from('timesheets').select('*').order('week_start', { ascending: false }).limit(52)) as TS[], [])
  const [add, setAdd] = useState(false)
  return (<>
    <div className="mb-3 flex justify-end"><button className="btn-primary" onClick={() => setAdd(true)}>Submit a timesheet</button></div>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[{ header: 'Week of', cell: (t) => date(t.week_start) }, { header: 'Regular', cell: (t) => `${t.regular_hours}h` }, { header: 'Overtime', cell: (t) => `${t.overtime_hours}h` }, { header: 'Status', cell: (t) => <Badge s={t.status} /> }, { header: 'Note', cell: (t) => t.note ?? '' }]} rows={rows} empty={<EmptyState title="No timesheets" />} />}</Async>
    {add && <TsModal onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
  </>)
}
function TsModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [wk, setWk] = useState(mondayOf()); const [reg, setReg] = useState(''); const [ot, setOt] = useState(''); const [note, setNote] = useState('')
  const prefill = (w: string) => run(async () => { const r = ok(await supabase.rpc('timesheet_prefill', { p_week: w })) as unknown as { regular: number; overtime: number }[]; setReg(String(r?.[0]?.regular ?? 0)); setOt(String(r?.[0]?.overtime ?? 0)) })
  return (
    <Modal title="Submit timesheet" onClose={onClose} small>
      <div className="space-y-3"><Field label="Week starting (Monday)"><input type="date" className="input" value={wk} onChange={(e) => { const m = mondayOf(new Date(e.target.value || todayStr())); setWk(m) }} /></Field>
        <button className="text-sm underline" disabled={busy} onClick={() => prefill(wk)}>Fill from my attendance</button>
        <div className="grid grid-cols-2 gap-2"><Field label="Regular hours"><input className="input" inputMode="decimal" value={reg} onChange={(e) => setReg(e.target.value)} /></Field><Field label="Overtime hours"><input className="input" inputMode="decimal" value={ot} onChange={(e) => setOt(e.target.value)} /></Field></div>
        <Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || (!num(reg) && !num(ot))} onClick={() => run(async () => { ok(await supabase.rpc('submit_timesheet', { p_week: wk, p_regular: num(reg), p_overtime: num(ot), p_note: clean(note) || null })); done() }, 'Timesheet submitted')}>Submit</button></div></div>
    </Modal>
  )
}

/* ---------- performance ---------- */
type Appr = { id: string; cycle_id: string; self_score: number | null; self_comment: string | null; manager_score: number | null; manager_comment: string | null; status: string; appraisal_cycles: { name: string } | null }
type Kpi = { id: string; title: string; target: number; actual: number; unit: string | null; cycle_id: string }
export function MyPerformance() {
  const q = useQuery(async () => ok(await supabase.from('appraisals').select('*, appraisal_cycles(name)').order('created_at', { ascending: false })) as unknown as Appr[], [])
  const k = useQuery(async () => ok(await supabase.from('kpis').select('*')) as Kpi[], [])
  const emp = useMyEmployee(); const { run, busy } = useAction(); const [self, setSelf] = useState<Appr | null>(null)
  return (<>
    <Async q={q} empty={(d) => !d.length}>{(rows) => rows.length ? <div className="space-y-3">{rows.map((a) => (
      <div key={a.id} className="card"><div className="flex items-center justify-between"><h3 className="font-semibold">{a.appraisal_cycles?.name}</h3><Badge s={a.status === 'draft' ? 'pending' : a.status === 'self_done' ? 'in_review' : 'approved'} text={label(a.status)} /></div>
        <p className="mt-1 text-sm text-gray-600">Self-score: {a.self_score ?? '—'} · Manager score: {a.manager_score ?? '—'}</p>{a.manager_comment && <p className="mt-1 text-sm">Manager: {a.manager_comment}</p>}
        <ul className="mt-2 text-sm">{(k.data ?? []).filter((x) => x.cycle_id === a.cycle_id).map((x) => <li key={x.id}>{x.title}: {x.actual}/{x.target} {x.unit ?? ''} ({Math.round((num(x.actual) / num(x.target)) * 100)}%)</li>)}</ul>
        <div className="mt-2 flex gap-3">{a.status === 'draft' && <button className="font-semibold text-brand-green" onClick={() => setSelf(a)}>Complete self-review</button>}
          {a.status === 'reviewed' && <button className="font-semibold text-brand-green" disabled={busy} onClick={() => run(async () => { ok(await supabase.rpc('appraisal_ack', { p_id: a.id })); q.reload() }, 'Acknowledged')}>Acknowledge result</button>}</div></div>))}</div>
      : <EmptyState title="No appraisals yet" text={emp.data ? 'You will be notified when a cycle opens.' : ''} />}</Async>
    {self && <SelfModal a={self} onClose={() => setSelf(null)} done={() => { setSelf(null); q.reload() }} />}
  </>)
}
function SelfModal({ a, onClose, done }: { a: Appr; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [s, setS] = useState(''); const [c, setC] = useState('')
  return (<Modal title={`Self-review · ${a.appraisal_cycles?.name ?? ''}`} onClose={onClose} small><div className="space-y-3"><Field label="Score yourself (1-5)"><select className="input" value={s} onChange={(e) => setS(e.target.value)}><option value="">Select</option>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></Field>
    <Field label="Achievements and comments"><textarea className="input" rows={4} value={c} onChange={(e) => setC(e.target.value)} /></Field>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy || !s} onClick={() => run(async () => { ok(await supabase.rpc('appraisal_self', { p_id: a.id, p_score: Number(s), p_comment: clean(c) || null })); done() }, 'Self-review sent')}>Submit</button></div></div></Modal>)
}

/* ---------- records: contracts, training, files, grievance ---------- */
type Contract = { id: string; kind: string; start_on: string; end_on: string | null; position: string | null; status: string }
type Course = { id: string; title: string }
type TRec = { id: string; course_id: string; status: string; completed_on: string | null; scheduled_on: string | null }
type EFile = { id: string; title: string; category: string; storage_path: string; expires_on: string | null }
export function MyRecords() {
  const cs = useQuery(async () => ok(await supabase.from('employment_contracts').select('*').order('start_on', { ascending: false })) as Contract[], [])
  const tr = useQuery(async () => ok(await supabase.from('training_records').select('*').order('created_at', { ascending: false })) as TRec[], [])
  const co = useQuery(async () => ok(await supabase.from('training_courses').select('id, title')) as Course[], [])
  const fs = useQuery(async () => ok(await supabase.from('employee_files').select('*').order('created_at', { ascending: false })) as EFile[], [])
  const [gr, setGr] = useState(false); const { run } = useAction()
  return (<div className="space-y-5">
    <section><h3 className="mb-2 font-semibold">My contracts</h3><Async q={cs} empty={() => false}>{(r) => <Table cols={[{ header: 'Type', cell: (c) => label(c.kind) }, { header: 'Position', cell: (c) => c.position ?? '—' }, { header: 'Start', cell: (c) => date(c.start_on) }, { header: 'End', cell: (c) => date(c.end_on) }, { header: 'Status', cell: (c) => <Badge s={c.status === 'active' ? 'active' : 'closed'} text={label(c.status)} /> }]} rows={r} empty={<p className="text-sm text-gray-500">No contract on record.</p>} />}</Async></section>
    <section><h3 className="mb-2 font-semibold">My training</h3><Async q={tr} empty={() => false}>{(r) => <Table cols={[{ header: 'Course', cell: (t) => (co.data ?? []).find((c) => c.id === t.course_id)?.title ?? '—' }, { header: 'Scheduled', cell: (t) => date(t.scheduled_on) }, { header: 'Completed', cell: (t) => date(t.completed_on) }, { header: 'Status', cell: (t) => <Badge s={t.status === 'planned' ? 'scheduled' : t.status} /> }]} rows={r} empty={<p className="text-sm text-gray-500">No training assigned.</p>} />}</Async></section>
    <section><h3 className="mb-2 font-semibold">Documents shared with me</h3><Async q={fs} empty={() => false}>{(r) => <Table cols={[{ header: 'Title', cell: (f) => <button className="font-medium text-brand-green underline" onClick={() => run(() => openFile('hr-files', f.storage_path))}>{f.title}</button> }, { header: 'Category', cell: (f) => label(f.category) }, { header: 'Expires', cell: (f) => date(f.expires_on) }]} rows={r} empty={<p className="text-sm text-gray-500">Nothing shared yet.</p>} />}</Async></section>
    <section><h3 className="mb-1 font-semibold">Raise a concern</h3><p className="mb-2 text-sm text-gray-600">Your grievance goes to HR administrators only and is kept confidential.</p><button className="btn-ghost" onClick={() => setGr(true)}>Raise a grievance</button></section>
    {gr && <GrievanceModal onClose={() => setGr(false)} />}
  </div>)
}
function GrievanceModal({ onClose }: { onClose: () => void }) {
  const { run, busy } = useAction(); const [s, setS] = useState(''); const [d, setD] = useState('')
  return (<Modal title="Raise a grievance" onClose={onClose} small><div className="space-y-3"><Field label="Summary"><input className="input" value={s} onChange={(e) => setS(e.target.value)} /></Field><Field label="Details"><textarea className="input" rows={4} value={d} onChange={(e) => setD(e.target.value)} /></Field>
    <div className="flex justify-end"><button className="btn-primary" disabled={busy || !clean(s)} onClick={() => run(async () => { ok(await supabase.rpc('raise_grievance', { p_summary: clean(s), p_details: clean(d) || null })); onClose() }, 'Sent to HR')}>Send</button></div></div></Modal>)
}

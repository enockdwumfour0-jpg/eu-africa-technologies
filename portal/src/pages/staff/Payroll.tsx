import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Calculator, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, StatCard, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, date, ghs, label, num } from '../../lib/format'
import { exportCsv } from '../../lib/export'
import { useEmployees } from '../../lib/people'

const month = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
const thisMonth = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' }).slice(0, 7) + '-01'
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' })

type Run = { id: string; period_month: string; status: string; headcount: number; gross: number; net: number; paye: number; ssnit_employee: number; ssnit_employer: number; loans: number; other_deductions: number; employer_cost: number; note: string | null; submitted_by: string | null; decision_note: string | null; paid_on: string | null }
type Line = { id: string; employee_id: string; basic: number; allowances: number; overtime: number; bonus: number; commission: number; other_earnings: number; gross: number; ssnit_employee: number; ssnit_employer: number; tier1: number; tier2: number; provident: number; paye: number; loan: number; other_deductions: number; net: number; employer_cost: number; detail: { warnings?: string[] } | null }
type Bank = { id: string; name: string }

export default function Payroll() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') ?? 'runs'
  const set = (t: string) => { sp.set('tab', t); setSp(sp, { replace: true }) }
  const emps = useEmployees()
  return (
    <>
      <PageHeader title="Payroll" sub="Monthly payroll runs, pay setup, overtime and bonus inputs, staff loans and Ghana statutory rates." />
      <Tabs tabs={[{ id: 'runs', label: 'Payroll runs' }, { id: 'setup', label: 'Pay setup' }, { id: 'inputs', label: 'Inputs' }, { id: 'loans', label: 'Loans & advances' }, { id: 'rules', label: 'Statutory rates' }]} value={tab} onChange={set} />
      {tab === 'runs' && <Runs emps={emps} />}
      {tab === 'setup' && <Setup emps={emps} />}
      {tab === 'inputs' && <Inputs emps={emps} />}
      {tab === 'loans' && <Loans emps={emps} />}
      {tab === 'rules' && <Rules />}
    </>
  )
}
type Emps = ReturnType<typeof useEmployees>

/* ---------------- runs ---------------- */
function Runs({ emps }: { emps: Emps }) {
  const q = useQuery(async () => ok(await supabase.from('payroll_runs').select('*').order('period_month', { ascending: false })) as Run[], [])
  const [open, setOpen] = useState<Run | null>(null); const [mk, setMk] = useState(false)
  return (
    <>
      <div className="mb-3 flex justify-end"><button className="btn-primary" onClick={() => setMk(true)}><Calculator size={16} /> Calculate a month</button></div>
      <Async q={q} empty={(d) => !d.length}>
        {(rows) => rows.length ? (
          <Table cols={[
            { header: 'Month', cell: (r) => <span className="font-medium">{month(r.period_month)}</span> },
            { header: 'Status', cell: (r) => <Badge s={r.status === 'pending_approval' ? 'pending' : r.status} text={label(r.status)} /> },
            { header: 'Staff', cell: (r) => r.headcount },
            { header: 'Gross', cell: (r) => ghs(r.gross) },
            { header: 'PAYE', cell: (r) => ghs(r.paye) },
            { header: 'Net pay', cell: (r) => ghs(r.net) },
            { header: 'Employer cost', cell: (r) => ghs(r.employer_cost) },
          ]} rows={rows} onRow={setOpen} />
        ) : <EmptyState title="No payroll runs yet" text="Set up pay profiles, then calculate a month." />}
      </Async>
      {mk && <CalcModal onClose={() => setMk(false)} done={() => { setMk(false); q.reload() }} />}
      {open && <RunModal run={open} emps={emps} onClose={() => setOpen(null)} done={() => { setOpen(null); q.reload() }} />}
    </>
  )
}
function CalcModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const [m, setM] = useState(thisMonth().slice(0, 7)); const { run, busy } = useAction()
  return (
    <Modal title="Calculate payroll" onClose={onClose} small>
      <Field label="Pay month" hint="Recalculating a month that is not yet approved replaces its draft."><input type="month" className="input" value={m} onChange={(e) => setM(e.target.value)} /></Field>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || !m} onClick={() => run(async () => { ok(await supabase.rpc('payroll_calculate', { p_period: m + '-01' })); done() }, 'Payroll calculated')}>Calculate</button></div>
    </Modal>
  )
}
function RunModal({ run: r, emps, onClose, done }: { run: Run; emps: Emps; onClose: () => void; done: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction(); const { confirm } = useFeedback()
  const lines = useQuery(async () => ok(await supabase.from('payroll_lines').select('*').eq('run_id', r.id)) as unknown as Line[], [r.id])
  const banks = useQuery(async () => ok(await supabase.from('bank_accounts').select('id, name').eq('active', true)) as Bank[], [])
  const [bank, setBank] = useState(''); const [paid, setPaid] = useState(todayStr()); const [note, setNote] = useState('')
  const act = (fn: () => PromiseLike<unknown>, msg: string) => run(async () => { await fn(); done() }, msg)
  const warns = (lines.data ?? []).flatMap((l) => (l.detail?.warnings ?? []).map((w) => `${emps.nameOf(l.employee_id)}: ${w}`))
  const cols = [
    { header: 'Employee', get: (l: Line) => emps.nameOf(l.employee_id) }, { header: 'Basic', get: (l: Line) => l.basic }, { header: 'Allowances', get: (l: Line) => l.allowances },
    { header: 'Overtime', get: (l: Line) => l.overtime }, { header: 'Bonus', get: (l: Line) => l.bonus }, { header: 'Commission', get: (l: Line) => l.commission }, { header: 'Gross', get: (l: Line) => l.gross },
    { header: 'SSNIT 5.5%', get: (l: Line) => l.ssnit_employee }, { header: 'Provident', get: (l: Line) => l.provident }, { header: 'PAYE', get: (l: Line) => l.paye },
    { header: 'Loan', get: (l: Line) => l.loan }, { header: 'Other ded.', get: (l: Line) => l.other_deductions }, { header: 'Net', get: (l: Line) => l.net },
    { header: 'Employer SSNIT', get: (l: Line) => l.ssnit_employer }, { header: 'Tier 2 (5%)', get: (l: Line) => l.tier2 },
  ]
  return (
    <Modal title={`Payroll · ${month(r.period_month)}`} onClose={onClose} wide>
      <div className="mb-3 flex flex-wrap items-center gap-2"><Badge s={r.status === 'pending_approval' ? 'pending' : r.status} text={label(r.status)} />
        {r.decision_note && <span className="text-sm text-gray-500">Note: {r.decision_note}</span>}</div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Gross pay" value={ghs(r.gross)} /><StatCard label="PAYE" value={ghs(r.paye)} tone="gold" /><StatCard label="Net pay" value={ghs(r.net)} /><StatCard label="Employer cost" value={ghs(r.employer_cost)} tone="grey" />
      </div>
      {!!warns.length && <div className="mb-3 rounded-lg bg-yellow-50 p-3 text-sm text-yellow-900"><p className="font-semibold">Check before submitting</p><ul className="list-disc pl-5">{warns.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
      <Async q={lines} empty={(d) => !d.length}>
        {(ls) => (<>
          <div className="mb-2 flex justify-end"><button className="btn-ghost" onClick={() => exportCsv(`payroll-${r.period_month.slice(0, 7)}`, cols, ls)}>Export CSV</button></div>
          <Table cols={[
            { header: 'Employee', cell: (l) => <span className="font-medium">{emps.nameOf(l.employee_id)}</span> },
            { header: 'Gross', cell: (l) => ghs(l.gross) }, { header: 'SSNIT', cell: (l) => ghs(l.ssnit_employee) }, { header: 'PAYE', cell: (l) => ghs(l.paye) },
            { header: 'Loan/other', cell: (l) => ghs(num(l.loan) + num(l.other_deductions) + num(l.provident)) }, { header: 'Net', cell: (l) => <b>{ghs(l.net)}</b> },
          ]} rows={ls} />
        </>)}
      </Async>
      <div className="mt-4 space-y-3 border-t pt-3">
        {r.status === 'calculated' && <button className="btn-primary" disabled={busy} onClick={() => act(async () => ok(await supabase.rpc('payroll_submit', { p_run: r.id })), 'Submitted for approval')}>Submit for approval</button>}
        {r.status === 'pending_approval' && (
          <div className="space-y-2">
            <p className="text-xs text-gray-500">Approval needs an administrator other than the person who submitted it. Approving posts the payroll journal and creates the PAYE, SSNIT and Tier 2 filings.{r.submitted_by === session?.user.id ? ' You submitted this run.' : ''}</p>
            <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex gap-2">
              <button className="btn-primary" disabled={busy} onClick={async () => { if (await confirm({ title: 'Approve payroll?', text: 'This posts the journal to the ledger and cannot be undone.', action: 'Approve' })) act(async () => ok(await supabase.rpc('payroll_decide', { p_run: r.id, p_approve: true, p_note: clean(note) || null })), 'Payroll approved') }}>Approve</button>
              <button className="btn-ghost text-red-700" disabled={busy} onClick={() => act(async () => ok(await supabase.rpc('payroll_decide', { p_run: r.id, p_approve: false, p_note: clean(note) || null })), 'Payroll rejected')}>Reject</button>
            </div>
          </div>)}
        {r.status === 'approved' && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Pay from"><select className="input" value={bank} onChange={(e) => setBank(e.target.value)}><option value="">Select account</option>{(banks.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
            <Field label="Paid on"><input type="date" className="input" value={paid} onChange={(e) => setPaid(e.target.value)} /></Field>
            <button className="btn-primary" disabled={busy || !bank} onClick={() => act(async () => ok(await supabase.rpc('payroll_mark_paid', { p_run: r.id, p_bank: bank, p_date: paid })), 'Marked as paid')}>Mark as paid</button>
          </div>)}
        {['draft', 'calculated', 'pending_approval'].includes(r.status) && <button className="text-sm text-red-700 underline" disabled={busy} onClick={() => act(async () => ok(await supabase.rpc('payroll_cancel', { p_run: r.id })), 'Run cancelled')}>Cancel this run</button>}
      </div>
    </Modal>
  )
}

/* ---------------- pay setup ---------------- */
type Prof = { employee_id: string; basic_salary: number; pay_grade: string | null; resident: boolean; provident_pct: number; tin: string | null; ssnit_number: string | null; bank_name: string | null; bank_account: string | null; status: string }
type AType = { id: string; code: string; name: string; kind: string; taxable: boolean; calc_mode: string; active: boolean }
type PItem = { id: string; employee_id: string; type_id: string; amount: number; effective_from: string; effective_to: string | null }
function Setup({ emps }: { emps: Emps }) {
  const q = useQuery(async () => ok(await supabase.from('pay_profiles').select('*')) as Prof[], [])
  const [edit, setEdit] = useState<string | null>(null); const [types, setTypes] = useState(false)
  const profs = useMemo(() => Object.fromEntries((q.data ?? []).map((p) => [p.employee_id, p])) as Record<string, Prof>, [q.data])
  const rows = emps.list.filter((e) => e.status !== 'terminated')
  return (
    <>
      <div className="mb-3 flex justify-end"><button className="btn-ghost" onClick={() => setTypes(true)}>Allowance & deduction types</button></div>
      <Async q={q}>{() => (
        <Table cols={[
          { header: 'Employee', cell: (e) => <span className="font-medium">{e.name}</span> },
          { header: 'No.', cell: (e) => e.employee_no ?? '—' },
          { header: 'Basic salary', cell: (e) => profs[e.id] ? ghs(profs[e.id].basic_salary) : <span className="text-gray-400">Not set up</span> },
          { header: 'Tax status', cell: (e) => profs[e.id] ? (profs[e.id].resident ? 'Resident' : 'Non-resident') : '—' },
          { header: 'Status', cell: (e) => profs[e.id] ? <Badge s={profs[e.id].status} /> : '—' },
        ]} rows={rows} onRow={(e) => setEdit(e.id)} />
      )}</Async>
      {edit && <ProfileModal empId={edit} emps={emps} prof={profs[edit]} onClose={() => setEdit(null)} done={() => { q.reload() }} />}
      {types && <TypesModal onClose={() => setTypes(false)} />}
    </>
  )
}
function ProfileModal({ empId, emps, prof, onClose, done }: { empId: string; emps: Emps; prof?: Prof; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction()
  const [f, setF] = useState({ basic: String(prof?.basic_salary ?? ''), grade: prof?.pay_grade ?? '', resident: prof?.resident ?? true, prov: String(prof?.provident_pct ?? 0), tin: prof?.tin ?? '', ssnit: prof?.ssnit_number ?? '', bank: prof?.bank_name ?? '', acct: prof?.bank_account ?? '', status: prof?.status ?? 'active' })
  const items = useQuery(async () => ok(await supabase.from('employee_pay_items').select('*').eq('employee_id', empId).order('effective_from', { ascending: false })) as PItem[], [empId])
  const types = useQuery(async () => ok(await supabase.from('allowance_types').select('*').eq('active', true).order('name')) as AType[], [])
  const [ni, setNi] = useState({ type: '', amount: '', from: todayStr() })
  const save = () => run(async () => {
    ok(await supabase.from('pay_profiles').upsert({ employee_id: empId, basic_salary: num(f.basic), pay_grade: clean(f.grade) || null, resident: f.resident, provident_pct: num(f.prov), tin: clean(f.tin) || null, ssnit_number: clean(f.ssnit) || null, bank_name: clean(f.bank) || null, bank_account: clean(f.acct) || null, status: f.status }))
    done()
  }, 'Pay profile saved')
  const tn = (id: string) => (types.data ?? []).find((t) => t.id === id)
  return (
    <Modal title={`Pay profile · ${emps.nameOf(empId)}`} onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Monthly basic salary (GHS)"><input className="input" inputMode="decimal" value={f.basic} onChange={(e) => setF({ ...f, basic: e.target.value })} /></Field>
        <Field label="Pay grade"><input className="input" value={f.grade} onChange={(e) => setF({ ...f, grade: e.target.value })} /></Field>
        <Field label="Tax residency"><select className="input" value={f.resident ? 'y' : 'n'} onChange={(e) => setF({ ...f, resident: e.target.value === 'y' })}><option value="y">Resident</option><option value="n">Non-resident</option></select></Field>
        <Field label="Provident fund (Tier 3) % of basic" hint="Deductible up to 16.5% of basic."><input className="input" inputMode="decimal" value={f.prov} onChange={(e) => setF({ ...f, prov: e.target.value })} /></Field>
        <Field label="TIN"><input className="input" value={f.tin} onChange={(e) => setF({ ...f, tin: e.target.value })} /></Field>
        <Field label="SSNIT number"><input className="input" value={f.ssnit} onChange={(e) => setF({ ...f, ssnit: e.target.value })} /></Field>
        <Field label="Bank"><input className="input" value={f.bank} onChange={(e) => setF({ ...f, bank: e.target.value })} /></Field>
        <Field label="Account number"><input className="input" value={f.acct} onChange={(e) => setF({ ...f, acct: e.target.value })} /></Field>
        <Field label="Payroll status"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="active">Active</option><option value="stopped">Stopped</option></select></Field>
      </div>
      <div className="mt-3 flex justify-end"><button className="btn-primary" disabled={busy || !f.basic} onClick={save}>Save profile</button></div>
      {prof && (
        <div className="mt-5 border-t pt-3">
          <h3 className="mb-2 font-semibold">Recurring allowances & deductions</h3>
          <Async q={items} empty={() => false}>{(its) => its.length ? (
            <ul className="mb-3 divide-y rounded-lg border text-sm">{its.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span>{tn(i.type_id)?.name ?? 'Item'} · {tn(i.type_id)?.calc_mode === 'pct_basic' ? `${i.amount}% of basic` : ghs(i.amount)} <span className="text-gray-500">from {date(i.effective_from)}{i.effective_to ? ` to ${date(i.effective_to)}` : ''}</span></span>
                {!i.effective_to && <button className="text-xs text-red-700 underline" onClick={() => run(async () => { ok(await supabase.from('employee_pay_items').update({ effective_to: todayStr() }).eq('id', i.id)); items.reload() }, 'Ended')}>End today</button>}
              </li>))}</ul>) : <p className="mb-3 text-sm text-gray-500">None.</p>}</Async>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Type"><select className="input" value={ni.type} onChange={(e) => setNi({ ...ni, type: e.target.value })}><option value="">Select</option>{(types.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.kind})</option>)}</select></Field>
            <Field label="Amount / %"><input className="input w-28" inputMode="decimal" value={ni.amount} onChange={(e) => setNi({ ...ni, amount: e.target.value })} /></Field>
            <Field label="From"><input type="date" className="input" value={ni.from} onChange={(e) => setNi({ ...ni, from: e.target.value })} /></Field>
            <button className="btn-primary" disabled={busy || !ni.type || !ni.amount} onClick={() => run(async () => { ok(await supabase.from('employee_pay_items').insert({ employee_id: empId, type_id: ni.type, amount: num(ni.amount), effective_from: ni.from })); setNi({ ...ni, amount: '' }); items.reload() }, 'Added')}><Plus size={16} /> Add</button>
          </div>
        </div>)}
    </Modal>
  )
}
function TypesModal({ onClose }: { onClose: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('allowance_types').select('*').order('name')) as AType[], [])
  const { run, busy } = useAction()
  const [f, setF] = useState({ code: '', name: '', kind: 'allowance', taxable: true, mode: 'fixed' })
  return (
    <Modal title="Allowance & deduction types" onClose={onClose} wide>
      <Async q={q}>{(ts) => <Table cols={[
        { header: 'Name', cell: (t) => t.name }, { header: 'Kind', cell: (t) => label(t.kind) }, { header: 'Taxable', cell: (t) => (t.kind === 'deduction' ? '—' : t.taxable ? 'Yes' : 'No') }, { header: 'Amount is', cell: (t) => (t.calc_mode === 'pct_basic' ? '% of basic' : 'Fixed GHS') },
        { header: 'Active', cell: (t) => <button className="underline" onClick={() => run(async () => { ok(await supabase.from('allowance_types').update({ active: !t.active }).eq('id', t.id)); q.reload() })}>{t.active ? 'Yes' : 'No'}</button> },
      ]} rows={ts} />}</Async>
      <div className="mt-4 grid items-end gap-2 sm:grid-cols-6">
        <Field label="Code"><input className="input" placeholder="e.g. airtime" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} /></Field>
        <div className="sm:col-span-2"><Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div>
        <Field label="Kind"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="allowance">Allowance</option><option value="deduction">Deduction</option></select></Field>
        <Field label="Amount is"><select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="fixed">Fixed GHS</option><option value="pct_basic">% of basic</option></select></Field>
        <button className="btn-primary" disabled={busy || f.code.length < 2 || !clean(f.name)} onClick={() => run(async () => { ok(await supabase.from('allowance_types').insert({ code: f.code, name: clean(f.name), kind: f.kind, taxable: f.taxable, calc_mode: f.mode })); setF({ ...f, code: '', name: '' }); q.reload() }, 'Type added')}>Add</button>
      </div>
      <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.taxable} onChange={(e) => setF({ ...f, taxable: e.target.checked })} /> New allowance is taxable</label>
    </Modal>
  )
}

/* ---------------- inputs ---------------- */
type PIn = { id: string; employee_id: string; period_month: string; kind: string; description: string; hours: number | null; multiplier: number | null; amount: number | null; taxable: boolean; status: string }
function Inputs({ emps }: { emps: Emps }) {
  const [st, setSt] = useState('pending'); const [add, setAdd] = useState(false); const { run } = useAction()
  const q = useQuery(async () => { let r = supabase.from('payroll_inputs').select('*').order('period_month', { ascending: false }).limit(300); if (st !== 'all') r = r.eq('status', st); return ok(await r) as PIn[] }, [st])
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <select className="input !w-auto" value={st} onChange={(e) => setSt(e.target.value)}>{['pending', 'approved', 'processed', 'rejected', 'all'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> Add input</button>
      </div>
      <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
        { header: 'Employee', cell: (r) => emps.nameOf(r.employee_id) }, { header: 'Month', cell: (r) => month(r.period_month) }, { header: 'Type', cell: (r) => label(r.kind) }, { header: 'Details', cell: (r) => r.description },
        { header: 'Value', cell: (r) => (r.kind === 'overtime' ? `${r.hours ?? 0}h × ${r.multiplier ?? 1.5}` : ghs(r.amount)) }, { header: 'Status', cell: (r) => <Badge s={r.status} /> },
        { header: '', cell: (r) => r.status === 'pending' ? (<span className="flex gap-2 whitespace-nowrap">
          <button className="font-semibold text-brand-green" onClick={() => run(async () => { ok(await supabase.rpc('decide_payroll_input', { p_id: r.id, p_approve: true })); q.reload() }, 'Approved')}>Approve</button>
          <button className="text-red-700" onClick={() => run(async () => { ok(await supabase.rpc('decide_payroll_input', { p_id: r.id, p_approve: false })); q.reload() }, 'Rejected')}>Reject</button></span>) : null },
      ]} rows={rows} />}</Async>
      {add && <InputModal emps={emps} onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
    </>
  )
}
function InputModal({ emps, onClose, done }: { emps: Emps; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction()
  const [f, setF] = useState({ emp: '', month: thisMonth().slice(0, 7), kind: 'overtime', desc: '', hours: '', mult: '1.5', amount: '', taxable: true })
  const ot = f.kind === 'overtime'
  return (
    <Modal title="Add payroll input" onClose={onClose}>
      <div className="space-y-3">
        <Field label="Employee"><select className="input" value={f.emp} onChange={(e) => setF({ ...f, emp: e.target.value })}><option value="">Select</option>{emps.list.filter((e) => e.status !== 'terminated').map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Pay month"><input type="month" className="input" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} /></Field>
          <Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{['overtime', 'bonus', 'commission', 'arrears', 'other_earning', 'other_deduction'].map((k) => <option key={k} value={k}>{label(k)}</option>)}</select></Field>
        </div>
        <Field label="Description"><input className="input" value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} /></Field>
        {ot ? <div className="grid gap-3 sm:grid-cols-2"><Field label="Hours"><input className="input" inputMode="decimal" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field><Field label="Rate multiplier" hint="1.5 weekday, 2 weekend/holiday"><input className="input" inputMode="decimal" value={f.mult} onChange={(e) => setF({ ...f, mult: e.target.value })} /></Field></div>
          : <Field label="Amount (GHS)"><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>}
        {!ot && f.kind !== 'other_deduction' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.taxable} onChange={(e) => setF({ ...f, taxable: e.target.checked })} /> Taxable</label>}
        <p className="text-xs text-gray-500">Inputs wait for approval by a different administrator before payroll uses them.</p>
        <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !f.emp || !clean(f.desc) || (ot ? !num(f.hours) : !num(f.amount))} onClick={() => run(async () => {
            ok(await supabase.from('payroll_inputs').insert({ employee_id: f.emp, period_month: f.month + '-01', kind: f.kind, description: clean(f.desc), hours: ot ? num(f.hours) : null, multiplier: ot ? num(f.mult) : null, amount: ot ? null : num(f.amount), taxable: f.taxable })); done()
          }, 'Input added')}>Save</button></div>
      </div>
    </Modal>
  )
}

/* ---------------- loans ---------------- */
type Loan = { id: string; number: string; employee_id: string; kind: string; principal: number; installments: number; installment: number; balance: number; status: string; reason: string | null; start_period: string | null; disbursed_on: string | null }
function Loans({ emps }: { emps: Emps }) {
  const q = useQuery(async () => ok(await supabase.from('staff_loans').select('*').order('created_at', { ascending: false })) as Loan[], [])
  const [open, setOpen] = useState<Loan | null>(null)
  return (
    <Async q={q} empty={(d) => !d.length}>{(rows) => (<>
      <Table cols={[
        { header: 'No.', cell: (l) => l.number }, { header: 'Employee', cell: (l) => emps.nameOf(l.employee_id) }, { header: 'Type', cell: (l) => label(l.kind) },
        { header: 'Amount', cell: (l) => ghs(l.principal) }, { header: 'Instalment', cell: (l) => `${ghs(l.installment)} × ${l.installments}` }, { header: 'Balance', cell: (l) => ghs(l.balance) }, { header: 'Status', cell: (l) => <Badge s={l.status} /> },
      ]} rows={rows} onRow={setOpen} />
      {open && <LoanModal loan={open} emps={emps} onClose={() => setOpen(null)} done={() => { setOpen(null); q.reload() }} />}
    </>)}</Async>
  )
}
function LoanModal({ loan: l, emps, onClose, done }: { loan: Loan; emps: Emps; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction()
  const banks = useQuery(async () => ok(await supabase.from('bank_accounts').select('id, name').eq('active', true)) as Bank[], [])
  const [inst, setInst] = useState(String(l.installments)); const [start, setStart] = useState(l.start_period?.slice(0, 7) ?? thisMonth().slice(0, 7)); const [note, setNote] = useState(''); const [bank, setBank] = useState(''); const [paid, setPaid] = useState(todayStr())
  const fin = (fn: () => PromiseLike<unknown>, m: string) => run(async () => { await fn(); done() }, m)
  return (
    <Modal title={`${l.number} · ${emps.nameOf(l.employee_id)}`} onClose={onClose} small>
      <p className="text-sm">{label(l.kind)} of <b>{ghs(l.principal)}</b>. Balance {ghs(l.balance)}.</p>
      {l.reason && <p className="mt-1 text-sm text-gray-600">Reason: {l.reason}</p>}
      {l.status === 'requested' && (
        <div className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2"><Field label="Instalments"><input className="input" inputMode="numeric" value={inst} onChange={(e) => setInst(e.target.value)} /></Field><Field label="First deduction"><input type="month" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></Field></div>
          <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2"><button className="btn-primary" disabled={busy} onClick={() => fin(async () => ok(await supabase.rpc('decide_loan', { p_id: l.id, p_approve: true, p_installments: Math.round(num(inst)) || 1, p_start: start + '-01', p_note: clean(note) || null })), 'Approved')}>Approve</button>
            <button className="btn-ghost text-red-700" disabled={busy} onClick={() => fin(async () => ok(await supabase.rpc('decide_loan', { p_id: l.id, p_approve: false, p_installments: 1, p_start: null, p_note: clean(note) || null })), 'Rejected')}>Reject</button></div>
        </div>)}
      {l.status === 'approved' && (
        <div className="mt-3 space-y-3">
          <Field label="Pay out from"><select className="input" value={bank} onChange={(e) => setBank(e.target.value)}><option value="">Select account</option>{(banks.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Date paid"><input type="date" className="input" value={paid} onChange={(e) => setPaid(e.target.value)} /></Field>
          <button className="btn-primary" disabled={busy || !bank} onClick={() => fin(async () => ok(await supabase.rpc('disburse_loan', { p_id: l.id, p_bank: bank, p_date: paid })), 'Disbursed')}>Record disbursement</button>
        </div>)}
      {['active', 'repaid'].includes(l.status) && <p className="mt-3 text-sm text-gray-500">Disbursed {date(l.disbursed_on)}. Repayments are deducted automatically in each payroll run.</p>}
    </Modal>
  )
}

/* ---------------- statutory rates ---------------- */
type Rule = { id: string; code: string; effective_from: string; config: unknown; source: string | null; verified_on: string | null }
function Rules() {
  const q = useQuery(async () => ok(await supabase.from('payroll_rules').select('*').order('code').order('effective_from', { ascending: false })) as Rule[], [])
  const [open, setOpen] = useState<Rule | null>(null); const [add, setAdd] = useState<Rule | 'new' | null>(null)
  return (
    <>
      <div className="mb-3 rounded-lg bg-brand-grey p-3 text-sm text-gray-700">Rates are effective-dated. To change a rate, <b>add a new version</b> with its start date and the official source; earlier months keep using the version in force at that time. Check each rate against the Ghana Revenue Authority and SSNIT before relying on it.</div>
      <div className="mb-3 flex justify-end"><button className="btn-primary" onClick={() => setAdd('new')}><Plus size={16} /> New rate version</button></div>
      <Async q={q}>{(rows) => <Table cols={[
        { header: 'Rule', cell: (r) => <span className="font-medium">{label(r.code)}</span> }, { header: 'Effective from', cell: (r) => date(r.effective_from) },
        { header: 'Verified', cell: (r) => (r.verified_on ? date(r.verified_on) : <Badge s="pending" text="Not verified" />) }, { header: 'Source', cell: (r) => <span className="text-xs text-gray-600">{r.source ?? '—'}</span> },
      ]} rows={rows} onRow={setOpen} />}</Async>
      {open && <Modal title={`${label(open.code)} · from ${date(open.effective_from)}`} onClose={() => setOpen(null)} wide>
        <pre className="max-h-96 overflow-auto rounded-lg bg-gray-50 p-3 text-xs">{JSON.stringify(open.config, null, 2)}</pre>
        <div className="mt-3 flex justify-end"><button className="btn-ghost" onClick={() => { setAdd(open); setOpen(null) }}>Copy as new version</button></div></Modal>}
      {add && <RuleModal base={add === 'new' ? null : add} onClose={() => setAdd(null)} done={() => { setAdd(null); q.reload() }} />}
    </>
  )
}
const CODES = ['paye_resident', 'ssnit', 'overtime_tax', 'bonus_tax', 'nonresident', 'provident', 'payroll_general', 'statutory_due', 'loan_policy']
function RuleModal({ base, onClose, done }: { base: Rule | null; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction()
  const [f, setF] = useState({ code: base?.code ?? 'paye_resident', from: todayStr(), cfg: base ? JSON.stringify(base.config, null, 2) : '{}', source: '', verified: todayStr() })
  let valid = true; try { JSON.parse(f.cfg) } catch { valid = false }
  return (
    <Modal title="New rate version" onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Rule"><select className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })}>{CODES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></Field>
        <Field label="Effective from"><input type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
      </div>
      <div className="mt-3"><Field label="Configuration (JSON)" error={valid ? undefined : 'Not valid JSON'}><textarea className="input min-h-[14rem] font-mono text-xs" value={f.cfg} onChange={(e) => setF({ ...f, cfg: e.target.value })} /></Field></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Official source" hint="e.g. GRA notice, Act number, date"><input className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
        <Field label="Verified on"><input type="date" className="input" value={f.verified} onChange={(e) => setF({ ...f, verified: e.target.value })} /></Field>
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || !valid || !clean(f.source)} onClick={() => run(async () => { ok(await supabase.from('payroll_rules').insert({ code: f.code, effective_from: f.from, config: JSON.parse(f.cfg), source: clean(f.source), verified_on: f.verified || null })); done() }, 'Rate version added')}>Save</button></div>
    </Modal>
  )
}

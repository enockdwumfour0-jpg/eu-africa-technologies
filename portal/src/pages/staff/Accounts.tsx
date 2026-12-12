import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, StatCard, Table, Tabs, ok, useAction, useQuery } from '../../components/ui'
import { clean, date, ghs, label, num } from '../../lib/format'
import { exportCsv, exportPdf } from '../../lib/export'

const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' })
const yr = () => Number(todayStr().slice(0, 4))
type Acc = { id: string; code: string; name: string; type: string; active: boolean; description: string | null; is_cash: boolean; is_system: boolean }
type Bank = { id: string; name: string; kind: string; ledger_account_id: string; active: boolean; institution: string | null; account_number: string | null }
type Sup = { id: string; name: string }
type Proj = { id: string; code: string; title: string }
type Cli = { id: string; company_name: string | null; profiles: { full_name: string } | null }

const useAccounts = () => useQuery(async () => ok(await supabase.from('ledger_accounts').select('*').order('code')) as Acc[], [])
const useBanks = () => useQuery(async () => ok(await supabase.from('bank_accounts').select('*').order('name')) as Bank[], [])
const useSuppliers = () => useQuery(async () => ok(await supabase.from('suppliers').select('id, name').order('name')) as Sup[], [])
const useProjects = () => useQuery(async () => ok(await supabase.from('projects').select('id, code, title').order('code', { ascending: false })) as Proj[], [])
const useClients = () => useQuery(async () => ok(await supabase.from('clients').select('id, company_name, profiles(full_name)')) as unknown as Cli[], [])
const cname = (c: Cli) => c.company_name || c.profiles?.full_name || 'Client'

export default function Accounts() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') ?? 'dashboard'
  const set = (t: string) => { sp.set('tab', t); setSp(sp, { replace: true }) }
  return (
    <>
      <PageHeader title="Accounts" sub="General ledger, income and expenses, bills, banking, budgets, assets, tax and financial reports." />
      <Tabs tabs={[
        { id: 'dashboard', label: 'Dashboard' }, { id: 'journals', label: 'Journals' }, { id: 'cash', label: 'Income & expenses' }, { id: 'payables', label: 'Payables' }, { id: 'banking', label: 'Banking' },
        { id: 'budgets', label: 'Budgets' }, { id: 'quotes', label: 'Quotations' }, { id: 'assets', label: 'Fixed assets' }, { id: 'tax', label: 'Tax' }, { id: 'reports', label: 'Reports' }, { id: 'coa', label: 'Chart of accounts' },
      ]} value={tab} onChange={set} />
      {tab === 'dashboard' && <Dashboard />}
      {tab === 'journals' && <Journals />}
      {tab === 'cash' && <Cash />}
      {tab === 'payables' && <Payables />}
      {tab === 'banking' && <Banking />}
      {tab === 'budgets' && <Budgets />}
      {tab === 'quotes' && <Quotes />}
      {tab === 'assets' && <Assets />}
      {tab === 'tax' && <Tax />}
      {tab === 'reports' && <Reports />}
      {tab === 'coa' && <Coa />}
    </>
  )
}

/* small shared bits */
const Actions = ({ children }: { children: ReactNode }) => <div className="mb-3 flex flex-wrap items-center justify-end gap-2">{children}</div>
function Decide({ id, fn, onDone }: { id: string; fn: string; onDone: () => void }) {
  const { run, busy } = useAction()
  const go = (approve: boolean) => run(async () => { ok(await supabase.rpc(fn, { p_id: id, p_approve: approve, p_note: null })); onDone() }, approve ? 'Approved' : 'Rejected')
  return <span className="flex gap-3 whitespace-nowrap"><button disabled={busy} className="font-semibold text-brand-green" onClick={(e) => { e.stopPropagation(); go(true) }}>Approve</button><button disabled={busy} className="text-red-700" onClick={(e) => { e.stopPropagation(); go(false) }}>Reject</button></span>
}
const BankSelect = ({ banks, value, onChange }: { banks: Bank[]; value: string; onChange: (v: string) => void }) => (
  <select className="input" value={value} onChange={(e) => onChange(e.target.value)}><option value="">Select account</option>{banks.filter((b) => b.active).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
)

/* ---------------- dashboard ---------------- */
type Dash = { cash: number; receivable: number; overdue_invoices: number; payable: number; bills_due_week: number; month_revenue: number; month_expenses: number; pending_approvals: number; taxes_due: number; months: { m: string; revenue: number; expenses: number }[] }
function Dashboard() {
  const q = useQuery(async () => ok(await supabase.rpc('fin_dashboard')) as unknown as Dash, [])
  return (
    <Async q={q}>{(d) => (<>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Cash & bank" value={ghs(d.cash)} /><StatCard label="Owed to us" value={ghs(d.receivable)} tone="gold" hint={`${d.overdue_invoices} overdue invoice(s)`} />
        <StatCard label="We owe suppliers" value={ghs(d.payable)} tone="red" hint={`${d.bills_due_week} due this week`} /><StatCard label="Awaiting approval" value={d.pending_approvals} tone="grey" hint={`${d.taxes_due} tax filing(s) due soon`} />
        <StatCard label="Revenue this month" value={ghs(d.month_revenue)} /><StatCard label="Expenses this month" value={ghs(d.month_expenses)} tone="gold" />
        <StatCard label="Net this month" value={ghs(num(d.month_revenue) - num(d.month_expenses))} tone={num(d.month_revenue) >= num(d.month_expenses) ? 'green' : 'red'} />
      </div>
      <div className="card"><h3 className="mb-2 font-semibold">Revenue and expenses, last 6 months</h3>
        <div className="h-64"><ResponsiveContainer><BarChart data={d.months.map((x) => ({ ...x, m: new Date(x.m).toLocaleDateString('en-GB', { month: 'short' }) }))}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="m" /><YAxis /><Tooltip formatter={(v) => ghs(Number(v))} /><Legend />
          <Bar dataKey="revenue" name="Revenue" fill="#168447" /><Bar dataKey="expenses" name="Expenses" fill="#e5b80b" /></BarChart></ResponsiveContainer></div></div>
    </>)}</Async>
  )
}

/* ---------------- journals ---------------- */
type JLine = { code: string; debit?: number; credit?: number; memo?: string }
type Journal = { id: string; number: string; entry_date: string; description: string; lines: JLine[]; status: string; decision_note: string | null }
function Journals() {
  const q = useQuery(async () => ok(await supabase.from('journals').select('*').order('created_at', { ascending: false }).limit(200)) as Journal[], [])
  const [add, setAdd] = useState(false); const [open, setOpen] = useState<Journal | null>(null)
  return (<>
    <Actions><button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> New journal</button></Actions>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
      { header: 'No.', cell: (j) => j.number }, { header: 'Date', cell: (j) => date(j.entry_date) }, { header: 'Description', cell: (j) => j.description },
      { header: 'Amount', cell: (j) => ghs(j.lines.reduce((s, l) => s + num(l.debit ?? 0), 0)) }, { header: 'Status', cell: (j) => <Badge s={j.status === 'posted' ? 'approved' : j.status} text={label(j.status)} /> },
      { header: '', cell: (j) => j.status === 'pending' ? <Decide id={j.id} fn="decide_journal" onDone={q.reload} /> : null },
    ]} rows={rows} onRow={setOpen} />}</Async>
    {add && <JournalModal onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
    {open && <Modal title={open.number} onClose={() => setOpen(null)}><p className="mb-2 text-sm">{open.description}</p><Table cols={[{ header: 'Account', cell: (l) => l.code }, { header: 'Debit', cell: (l) => (l.debit ? ghs(l.debit) : '') }, { header: 'Credit', cell: (l) => (l.credit ? ghs(l.credit) : '') }, { header: 'Memo', cell: (l) => l.memo ?? '' }]} rows={open.lines.map((l, i) => ({ ...l, id: i }))} />{open.decision_note && <p className="mt-2 text-sm text-gray-500">Note: {open.decision_note}</p>}</Modal>}
  </>)
}
function JournalModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const accs = useAccounts(); const { run, busy } = useAction()
  const [d, setD] = useState(todayStr()); const [desc, setDesc] = useState('')
  const [ls, setLs] = useState([{ code: '', debit: '', credit: '' }, { code: '', debit: '', credit: '' }])
  const dr = ls.reduce((s, l) => s + num(l.debit), 0); const cr = ls.reduce((s, l) => s + num(l.credit), 0); const bal = Math.abs(dr - cr) < 0.005 && dr > 0
  const up = (i: number, k: string, v: string) => setLs(ls.map((l, x) => (x === i ? { ...l, [k]: v } : l)))
  return (
    <Modal title="New journal entry" onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-3"><Field label="Date"><input type="date" className="input" value={d} onChange={(e) => setD(e.target.value)} /></Field><div className="sm:col-span-2"><Field label="Description"><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} /></Field></div></div>
      <div className="mt-3 space-y-2">{ls.map((l, i) => (
        <div key={i} className="grid grid-cols-[1fr_6rem_6rem_2rem] gap-2">
          <select className="input" value={l.code} onChange={(e) => up(i, 'code', e.target.value)}><option value="">Account</option>{(accs.data ?? []).filter((a) => a.active).map((a) => <option key={a.id} value={a.code}>{a.code} {a.name}</option>)}</select>
          <input className="input" placeholder="Debit" inputMode="decimal" value={l.debit} onChange={(e) => up(i, 'debit', e.target.value)} /><input className="input" placeholder="Credit" inputMode="decimal" value={l.credit} onChange={(e) => up(i, 'credit', e.target.value)} />
          <button aria-label="Remove line" disabled={ls.length <= 2} onClick={() => setLs(ls.filter((_, x) => x !== i))}><Trash2 size={16} /></button>
        </div>))}</div>
      <button className="mt-2 text-sm underline" onClick={() => setLs([...ls, { code: '', debit: '', credit: '' }])}>Add line</button>
      <p className={`mt-3 text-sm ${bal ? 'text-brand-green' : 'text-red-700'}`}>Debits {ghs(dr)} · Credits {ghs(cr)} {bal ? '· balanced' : '· must balance'}</p>
      <p className="text-xs text-gray-500">An administrator other than you must approve before this posts to the ledger.</p>
      <div className="mt-3 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || !bal || !clean(desc) || ls.some((l) => !l.code)} onClick={() => run(async () => {
          ok(await supabase.rpc('submit_journal', { p_date: d, p_desc: clean(desc), p_lines: ls.map((l) => ({ code: l.code, debit: num(l.debit), credit: num(l.credit) })) })); done()
        }, 'Submitted for approval')}>Submit</button></div>
    </Modal>
  )
}

/* ---------------- income & expenses ---------------- */
type Txn = { id: string; number: string; kind: string; txn_date: string; account_code: string; description: string; amount: number; party: string | null; status: string }
function Cash() {
  const q = useQuery(async () => ok(await supabase.from('cash_txns').select('*').order('txn_date', { ascending: false }).limit(300)) as Txn[], [])
  const [kind, setKind] = useState<'income' | 'expense' | null>(null)
  return (<>
    <Actions><button className="btn-primary" onClick={() => setKind('expense')}><Plus size={16} /> Expense</button><button className="btn-ghost" onClick={() => setKind('income')}><Plus size={16} /> Income</button></Actions>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
      { header: 'No.', cell: (t) => t.number }, { header: 'Date', cell: (t) => date(t.txn_date) }, { header: 'Type', cell: (t) => label(t.kind) }, { header: 'Details', cell: (t) => <>{t.description}{t.party && <span className="text-gray-500"> · {t.party}</span>}</> },
      { header: 'Amount', cell: (t) => ghs(t.amount) }, { header: 'Status', cell: (t) => <Badge s={t.status} /> }, { header: '', cell: (t) => t.status === 'pending' ? <Decide id={t.id} fn="decide_cash_txn" onDone={q.reload} /> : null },
    ]} rows={rows} />}</Async>
    {kind && <CashModal kind={kind} onClose={() => setKind(null)} done={() => { setKind(null); q.reload() }} />}
  </>)
}
function CashModal({ kind, onClose, done }: { kind: 'income' | 'expense'; onClose: () => void; done: () => void }) {
  const accs = useAccounts(); const banks = useBanks(); const sups = useSuppliers(); const projs = useProjects(); const { run, busy } = useAction()
  const [f, setF] = useState({ date: todayStr(), code: '', desc: '', amt: '', party: '', bank: '', proj: '', sup: '' })
  const list = (accs.data ?? []).filter((a) => a.active && a.type === (kind === 'income' ? 'revenue' : 'expense'))
  return (
    <Modal title={kind === 'income' ? 'Record income' : 'Record expense'} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Amount (GHS)"><input className="input" inputMode="decimal" value={f.amt} onChange={(e) => setF({ ...f, amt: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Field label="Category"><select className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })}><option value="">Select</option>{list.map((a) => <option key={a.id} value={a.code}>{a.code} {a.name}</option>)}</select></Field></div>
        <div className="sm:col-span-2"><Field label="Description"><input className="input" value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} /></Field></div>
        <Field label={kind === 'income' ? 'Received from' : 'Paid to'}><input className="input" value={f.party} onChange={(e) => setF({ ...f, party: e.target.value })} /></Field>
        <Field label={kind === 'income' ? 'Paid into' : 'Paid from'}><BankSelect banks={banks.data ?? []} value={f.bank} onChange={(v) => setF({ ...f, bank: v })} /></Field>
        <Field label="Project (optional)"><select className="input" value={f.proj} onChange={(e) => setF({ ...f, proj: e.target.value })}><option value="">None</option>{(projs.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.code} {p.title}</option>)}</select></Field>
        {kind === 'expense' && <Field label="Supplier (optional)"><select className="input" value={f.sup} onChange={(e) => setF({ ...f, sup: e.target.value })}><option value="">None</option>{(sups.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || !f.code || !f.bank || !num(f.amt) || !clean(f.desc)} onClick={() => run(async () => {
          ok(await supabase.rpc('submit_cash_txn', { p_kind: kind, p_date: f.date, p_code: f.code, p_desc: clean(f.desc), p_amount: num(f.amt), p_party: clean(f.party) || null, p_project: f.proj || null, p_supplier: f.sup || null, p_client: null, p_bank: f.bank, p_receipt: null })); done()
        }, 'Submitted for approval')}>Submit</button></div>
    </Modal>
  )
}

/* ---------------- payables ---------------- */
type Bill = { id: string; number: string; supplier_id: string; supplier_ref: string | null; bill_date: string; due_date: string; subtotal: number; vat: number; wht: number; total: number; amount_paid: number; status: string }
function Payables() {
  const q = useQuery(async () => ok(await supabase.from('bills').select('*').order('due_date')) as Bill[], [])
  const sups = useSuppliers(); const [add, setAdd] = useState(false); const [pay, setPay] = useState<Bill | null>(null)
  const sn = (id: string) => (sups.data ?? []).find((s) => s.id === id)?.name ?? '—'
  return (<>
    <Actions><button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> Enter bill</button></Actions>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
      { header: 'No.', cell: (b) => b.number }, { header: 'Supplier', cell: (b) => sn(b.supplier_id) }, { header: 'Due', cell: (b) => date(b.due_date) }, { header: 'Total', cell: (b) => ghs(b.total) },
      { header: 'To pay', cell: (b) => ghs(num(b.total) - num(b.wht) - num(b.amount_paid)) }, { header: 'Status', cell: (b) => <Badge s={b.status} /> },
      { header: '', cell: (b) => b.status === 'pending' ? <Decide id={b.id} fn="decide_bill" onDone={q.reload} /> : ['approved', 'partially_paid'].includes(b.status) ? <button className="font-semibold text-brand-green" onClick={() => setPay(b)}>Pay</button> : null },
    ]} rows={rows} />}</Async>
    {add && <BillModal onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
    {pay && <PayBillModal bill={pay} onClose={() => setPay(null)} done={() => { setPay(null); q.reload() }} />}
  </>)
}
function BillModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const accs = useAccounts(); const sups = useSuppliers(); const projs = useProjects(); const { run, busy } = useAction()
  const [f, setF] = useState({ sup: '', ref: '', date: todayStr(), due: todayStr(), proj: '', vat: '', wht: '' })
  const [ls, setLs] = useState([{ code: '', amount: '', memo: '' }])
  const sub = ls.reduce((s, l) => s + num(l.amount), 0)
  const up = (i: number, k: string, v: string) => setLs(ls.map((l, x) => (x === i ? { ...l, [k]: v } : l)))
  return (
    <Modal title="Enter supplier bill" onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Supplier"><select className="input" value={f.sup} onChange={(e) => setF({ ...f, sup: e.target.value })}><option value="">Select</option>{(sups.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Supplier invoice no."><input className="input" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></Field>
        <Field label="Project (optional)"><select className="input" value={f.proj} onChange={(e) => setF({ ...f, proj: e.target.value })}><option value="">None</option>{(projs.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.code} {p.title}</option>)}</select></Field>
        <Field label="Bill date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Due date"><input type="date" className="input" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
      </div>
      <div className="mt-3 space-y-2">{ls.map((l, i) => (
        <div key={i} className="grid grid-cols-[1fr_7rem_2rem] gap-2">
          <select className="input" value={l.code} onChange={(e) => up(i, 'code', e.target.value)}><option value="">Expense / asset account</option>{(accs.data ?? []).filter((a) => a.active && ['expense', 'asset'].includes(a.type)).map((a) => <option key={a.id} value={a.code}>{a.code} {a.name}</option>)}</select>
          <input className="input" placeholder="Amount" inputMode="decimal" value={l.amount} onChange={(e) => up(i, 'amount', e.target.value)} />
          <button aria-label="Remove" disabled={ls.length < 2} onClick={() => setLs(ls.filter((_, x) => x !== i))}><Trash2 size={16} /></button>
        </div>))}</div>
      <button className="mt-2 text-sm underline" onClick={() => setLs([...ls, { code: '', amount: '', memo: '' }])}>Add line</button>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label="VAT / levies on bill" hint="Input VAT, NHIL, GETFund"><input className="input" inputMode="decimal" value={f.vat} onChange={(e) => setF({ ...f, vat: e.target.value })} /></Field>
        <Field label="Withholding tax" hint="Goods 3%, works 5%, services 7.5%"><input className="input" inputMode="decimal" value={f.wht} onChange={(e) => setF({ ...f, wht: e.target.value })} /></Field>
        <div className="self-end text-sm">Total {ghs(sub + num(f.vat))} · pay supplier {ghs(sub + num(f.vat) - num(f.wht))}</div>
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || !f.sup || !sub || ls.some((l) => !l.code)} onClick={() => run(async () => {
          ok(await supabase.rpc('submit_bill', { p_supplier: f.sup, p_ref: clean(f.ref) || null, p_date: f.date, p_due: f.due, p_project: f.proj || null, p_lines: ls.map((l) => ({ code: l.code, amount: num(l.amount) })), p_vat: num(f.vat), p_wht: num(f.wht) })); done()
        }, 'Bill submitted for approval')}>Submit</button></div>
    </Modal>
  )
}
function PayBillModal({ bill, onClose, done }: { bill: Bill; onClose: () => void; done: () => void }) {
  const banks = useBanks(); const { run, busy } = useAction(); const due = num(bill.total) - num(bill.wht) - num(bill.amount_paid)
  const [f, setF] = useState({ bank: '', amt: String(due), date: todayStr(), ref: '' })
  return (
    <Modal title={`Pay ${bill.number}`} onClose={onClose} small>
      <div className="space-y-3"><Field label="Pay from"><BankSelect banks={banks.data ?? []} value={f.bank} onChange={(v) => setF({ ...f, bank: v })} /></Field>
        <Field label="Amount" hint={`Balance ${ghs(due)}`}><input className="input" inputMode="decimal" value={f.amt} onChange={(e) => setF({ ...f, amt: e.target.value })} /></Field>
        <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Reference"><input className="input" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></Field>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !f.bank || !num(f.amt)} onClick={() => run(async () => { ok(await supabase.rpc('pay_bill', { p_bill: bill.id, p_bank: f.bank, p_amount: num(f.amt), p_date: f.date, p_ref: clean(f.ref) || null })); done() }, 'Payment recorded')}>Record payment</button></div></div>
    </Modal>
  )
}

/* ---------------- banking ---------------- */
type LE = { id: string; entry_date: string | null; created_at: string; description: string; debit: number; credit: number }
function Banking() {
  const q = useBanks(); const [add, setAdd] = useState(false); const [rec, setRec] = useState<Bank | null>(null)
  const bal = useQuery(async () => {
    const accs = ok(await supabase.from('ledger_entries').select('account_id, debit, credit').limit(50000)) as { account_id: string; debit: number; credit: number }[]
    const m: Record<string, number> = {}; for (const e of accs) m[e.account_id] = (m[e.account_id] ?? 0) + num(e.debit) - num(e.credit); return m
  }, [])
  return (<>
    <Actions><button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> Add account</button></Actions>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
      { header: 'Account', cell: (b) => <span className="font-medium">{b.name}</span> }, { header: 'Type', cell: (b) => label(b.kind) }, { header: 'Institution', cell: (b) => b.institution ?? '—' }, { header: 'Ledger balance', cell: (b) => ghs(bal.data?.[b.ledger_account_id] ?? 0) },
      { header: '', cell: (b) => <button className="font-semibold text-brand-green" onClick={() => setRec(b)}>Reconcile</button> },
    ]} rows={rows} />}</Async>
    {add && <BankModal onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
    {rec && <RecModal bank={rec} onClose={() => setRec(null)} done={() => { setRec(null); bal.reload() }} />}
  </>)
}
function BankModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ name: '', kind: 'bank', inst: '', no: '' })
  return (
    <Modal title="Add bank / cash / mobile money account" onClose={onClose} small>
      <div className="space-y-3"><Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="bank">Bank</option><option value="cash">Cash</option><option value="momo">Mobile money</option></select></Field>
        <Field label="Institution"><input className="input" value={f.inst} onChange={(e) => setF({ ...f, inst: e.target.value })} /></Field><Field label="Account number"><input className="input" value={f.no} onChange={(e) => setF({ ...f, no: e.target.value })} /></Field>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !clean(f.name)} onClick={() => run(async () => { ok(await supabase.rpc('create_bank_account', { p_name: clean(f.name), p_kind: f.kind, p_institution: clean(f.inst) || null, p_number: clean(f.no) || null })); done() }, 'Account added')}>Add</button></div></div>
    </Modal>
  )
}
function RecModal({ bank, onClose, done }: { bank: Bank; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [d, setD] = useState(todayStr()); const [sb, setSb] = useState(''); const [sel, setSel] = useState<Set<string>>(new Set())
  const q = useQuery(async () => {
    const es = ok(await supabase.from('ledger_entries').select('id, entry_date, created_at, description, debit, credit').eq('account_id', bank.ledger_account_id).order('created_at').limit(2000)) as LE[]
    const cl = new Set((ok(await supabase.from('ledger_clearing').select('entry_id')) as { entry_id: string }[]).map((c) => c.entry_id))
    return es.filter((e) => !cl.has(e.id))
  }, [bank.id])
  const cleared = (q.data ?? []).filter((e) => sel.has(e.id)).reduce((s, e) => s + num(e.debit) - num(e.credit), 0)
  const toggle = (id: string) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n) }
  return (
    <Modal title={`Reconcile · ${bank.name}`} onClose={onClose} wide>
      <div className="mb-3 grid gap-3 sm:grid-cols-2"><Field label="Statement date"><input type="date" className="input" value={d} onChange={(e) => setD(e.target.value)} /></Field><Field label="Statement closing balance"><input className="input" inputMode="decimal" value={sb} onChange={(e) => setSb(e.target.value)} /></Field></div>
      <p className="mb-2 text-sm text-gray-600">Tick the ledger items that appear on the bank statement. Reconciliation completes only when ticked items match the statement balance.</p>
      <Async q={q} empty={(d2) => !d2.length}>{(rows) => <div className="max-h-72 overflow-auto rounded-lg border"><table className="w-full text-sm"><tbody className="divide-y">{rows.map((e) => (
        <tr key={e.id} className="cursor-pointer hover:bg-brand-grey/60" onClick={() => toggle(e.id)}><td className="px-3 py-2"><input type="checkbox" readOnly checked={sel.has(e.id)} /></td><td className="px-2">{date(e.entry_date ?? e.created_at)}</td><td className="px-2">{e.description}</td><td className="px-2 text-right">{num(e.debit) ? ghs(e.debit) : `(${ghs(e.credit)})`}</td></tr>))}</tbody></table></div>}</Async>
      <p className="mt-2 text-sm">Ticked total {ghs(cleared)} · Statement {ghs(num(sb))} · Difference <b className={Math.abs(cleared - num(sb)) < 0.005 ? 'text-brand-green' : 'text-red-700'}>{ghs(cleared - num(sb))}</b></p>
      <div className="mt-3 flex justify-end"><button className="btn-primary" disabled={busy || !sb || !sel.size} onClick={() => run(async () => { ok(await supabase.rpc('complete_reconciliation', { p_bank: bank.id, p_date: d, p_balance: num(sb), p_entries: [...sel], p_note: null })); done() }, 'Reconciliation completed')}>Complete reconciliation</button></div>
    </Modal>
  )
}

/* ---------------- budgets ---------------- */
type BRow = { code: string; name: string; type: string; budget: number; actual: number }
function Budgets() {
  const [year, setYear] = useState(yr()); const [upto, setUpto] = useState(new Date().getMonth() + 1); const [proj, setProj] = useState('')
  const projs = useProjects(); const [add, setAdd] = useState(false)
  const q = useQuery(async () => ok(await supabase.rpc('fin_budget_report', { p_year: year, p_upto: upto, p_project: proj || null })) as unknown as BRow[], [year, upto, proj])
  return (<>
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <input type="number" className="input !w-24" value={year} onChange={(e) => setYear(num(e.target.value))} />
      <select className="input !w-auto" value={upto} onChange={(e) => setUpto(num(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>To {new Date(2000, i).toLocaleString('en-GB', { month: 'long' })}</option>)}</select>
      <select className="input !w-auto" value={proj} onChange={(e) => setProj(e.target.value)}><option value="">Company-wide</option>{(projs.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}</select>
      <button className="btn-primary ml-auto" onClick={() => setAdd(true)}><Plus size={16} /> Set budget</button>
    </div>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
      { header: 'Account', cell: (r) => `${r.code} ${r.name}` }, { header: 'Budget', cell: (r) => ghs(r.budget) }, { header: 'Actual', cell: (r) => ghs(r.actual) },
      { header: 'Variance', cell: (r) => { const v = r.type === 'revenue' ? num(r.actual) - num(r.budget) : num(r.budget) - num(r.actual); return <span className={v >= 0 ? 'text-brand-green' : 'text-red-700'}>{ghs(v)}</span> } },
    ]} rows={rows.map((r) => ({ ...r, id: r.code }))} empty={<EmptyState title="No budget set" text="Use Set budget to add monthly budget amounts." />} />}</Async>
    {add && <BudgetModal year={year} proj={proj} onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
  </>)
}
function BudgetModal({ year, proj, onClose, done }: { year: number; proj: string; onClose: () => void; done: () => void }) {
  const accs = useAccounts(); const { run, busy } = useAction(); const [acc, setAcc] = useState(''); const [amt, setAmt] = useState('')
  return (
    <Modal title={`Set ${year} budget`} onClose={onClose} small>
      <div className="space-y-3"><Field label="Account"><select className="input" value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">Select</option>{(accs.data ?? []).filter((a) => ['revenue', 'expense'].includes(a.type) && a.active).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></Field>
        <Field label="Monthly amount (GHS)" hint="Applied to all 12 months; replaces existing amounts for this account."><input className="input" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !acc || !amt} onClick={() => run(async () => {
          ok(await supabase.from('budget_lines').upsert(Array.from({ length: 12 }, (_, i) => ({ fiscal_year: year, account_id: acc, project_id: proj || null, month: i + 1, amount: num(amt) })), { onConflict: 'fiscal_year,account_id,project_id,month' })); done()
        }, 'Budget saved')}>Save</button></div></div>
    </Modal>
  )
}

/* ---------------- quotations ---------------- */
type QLine = { description: string; quantity: number; unit_price: number }
type Quote = { id: string; number: string; client_id: string; status: string; issue_date: string; valid_until: string | null; line_items: QLine[]; subtotal: number; tax: number; total: number; invoice_id: string | null }
function Quotes() {
  const q = useQuery(async () => ok(await supabase.from('quotations').select('*').order('created_at', { ascending: false })) as Quote[], [])
  const clis = useClients(); const [add, setAdd] = useState(false); const { run, busy } = useAction()
  const cn = (id: string) => { const c = (clis.data ?? []).find((x) => x.id === id); return c ? cname(c) : '—' }
  const setSt = (id: string, status: string) => run(async () => { ok(await supabase.from('quotations').update({ status }).eq('id', id)); q.reload() }, 'Updated')
  return (<>
    <Actions><button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> New quotation</button></Actions>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
      { header: 'No.', cell: (r) => r.number }, { header: 'Client', cell: (r) => cn(r.client_id) }, { header: 'Date', cell: (r) => date(r.issue_date) }, { header: 'Total', cell: (r) => ghs(r.total) }, { header: 'Status', cell: (r) => <Badge s={r.status} /> },
      { header: '', cell: (r) => <span className="flex gap-3 whitespace-nowrap">
        {r.status === 'draft' && <button disabled={busy} className="underline" onClick={() => setSt(r.id, 'sent')}>Mark sent</button>}
        {['sent', 'accepted'].includes(r.status) && <button disabled={busy} className="font-semibold text-brand-green" onClick={() => run(async () => { ok(await supabase.rpc('convert_quotation', { p_id: r.id })); q.reload() }, 'Converted to a draft invoice')}>Convert to invoice</button>}
        {r.status === 'sent' && <button disabled={busy} className="underline" onClick={() => setSt(r.id, 'accepted')}>Accepted</button>}</span> },
    ]} rows={rows} />}</Async>
    {add && <QuoteModal clients={clis.data ?? []} onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
  </>)
}
function QuoteModal({ clients, onClose, done }: { clients: Cli[]; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [cl, setCl] = useState(''); const [valid, setValid] = useState(''); const [tax, setTax] = useState('0'); const [notes, setNotes] = useState('')
  const [ls, setLs] = useState([{ description: '', quantity: '1', unit_price: '' }])
  const sub = ls.reduce((s, l) => s + num(l.quantity) * num(l.unit_price), 0)
  const up = (i: number, k: string, v: string) => setLs(ls.map((l, x) => (x === i ? { ...l, [k]: v } : l)))
  return (
    <Modal title="New quotation" onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Client"><select className="input" value={cl} onChange={(e) => setCl(e.target.value)}><option value="">Select</option>{clients.map((c) => <option key={c.id} value={c.id}>{cname(c)}</option>)}</select></Field>
        <Field label="Valid until"><input type="date" className="input" value={valid} onChange={(e) => setValid(e.target.value)} /></Field></div>
      <div className="mt-3 space-y-2">{ls.map((l, i) => (
        <div key={i} className="grid grid-cols-[1fr_4rem_6rem_2rem] gap-2"><input className="input" placeholder="Description" value={l.description} onChange={(e) => up(i, 'description', e.target.value)} />
          <input className="input" inputMode="decimal" value={l.quantity} onChange={(e) => up(i, 'quantity', e.target.value)} /><input className="input" placeholder="Price" inputMode="decimal" value={l.unit_price} onChange={(e) => up(i, 'unit_price', e.target.value)} />
          <button aria-label="Remove" disabled={ls.length < 2} onClick={() => setLs(ls.filter((_, x) => x !== i))}><Trash2 size={16} /></button></div>))}</div>
      <button className="mt-2 text-sm underline" onClick={() => setLs([...ls, { description: '', quantity: '1', unit_price: '' }])}>Add line</button>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Tax / VAT amount"><input className="input" inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} /></Field><div className="self-end text-sm">Subtotal {ghs(sub)} · Total <b>{ghs(sub + num(tax))}</b></div></div>
      <div className="mt-3"><Field label="Notes"><textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>
      <div className="mt-3 flex justify-end"><button className="btn-primary" disabled={busy || !cl || !sub || ls.some((l) => !clean(l.description))} onClick={() => run(async () => {
        const s = Math.round(sub * 100) / 100, t = Math.round(num(tax) * 100) / 100
        ok(await supabase.from('quotations').insert({ client_id: cl, valid_until: valid || null, line_items: ls.map((l) => ({ description: clean(l.description), quantity: num(l.quantity), unit_price: num(l.unit_price) })), subtotal: s, tax: t, total: Math.round((s + t) * 100) / 100, notes: clean(notes) || null })); done()
      }, 'Quotation saved')}>Save</button></div>
    </Modal>
  )
}

/* ---------------- fixed assets ---------------- */
type Asset = { id: string; tag: string; name: string; category: string | null; purchase_date: string; cost: number; salvage: number; life_months: number; accumulated: number; status: string }
function Assets() {
  const q = useQuery(async () => ok(await supabase.from('fixed_assets').select('*').order('tag')) as Asset[], [])
  const [add, setAdd] = useState(false); const [dis, setDis] = useState<Asset | null>(null); const { run, busy } = useAction(); const [m, setM] = useState(todayStr().slice(0, 7))
  return (<>
    <Actions>
      <input type="month" className="input !w-auto" value={m} onChange={(e) => setM(e.target.value)} />
      <button className="btn-ghost" disabled={busy} onClick={() => run(async () => { const n = ok(await supabase.rpc('run_depreciation', { p_month: m + '-01' })); q.reload(); return n }, 'Depreciation posted for the month')}>Run depreciation</button>
      <button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> Register asset</button>
    </Actions>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
      { header: 'Tag', cell: (a) => a.tag }, { header: 'Asset', cell: (a) => a.name }, { header: 'Bought', cell: (a) => date(a.purchase_date) }, { header: 'Cost', cell: (a) => ghs(a.cost) }, { header: 'Acc. dep.', cell: (a) => ghs(a.accumulated) },
      { header: 'Book value', cell: (a) => ghs(num(a.cost) - num(a.accumulated)) }, { header: 'Status', cell: (a) => <Badge s={a.status === 'active' ? 'active' : 'closed'} text={label(a.status)} /> },
      { header: '', cell: (a) => a.status === 'active' ? <button className="text-red-700" onClick={() => setDis(a)}>Dispose</button> : null },
    ]} rows={rows} />}</Async>
    {add && <AssetModal onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
    {dis && <DisposeModal asset={dis} onClose={() => setDis(null)} done={() => { setDis(null); q.reload() }} />}
  </>)
}
function AssetModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const banks = useBanks(); const sups = useSuppliers(); const { run, busy } = useAction()
  const [f, setF] = useState({ name: '', cat: '', date: todayStr(), cost: '', salv: '0', life: '60', bank: '', sup: '' })
  return (
    <Modal title="Register fixed asset" onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Asset name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div>
        <Field label="Category"><input className="input" value={f.cat} onChange={(e) => setF({ ...f, cat: e.target.value })} /></Field><Field label="Purchase date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Cost (GHS)"><input className="input" inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field><Field label="Salvage value"><input className="input" inputMode="decimal" value={f.salv} onChange={(e) => setF({ ...f, salv: e.target.value })} /></Field>
        <Field label="Useful life (months)" hint="Straight-line"><input className="input" inputMode="numeric" value={f.life} onChange={(e) => setF({ ...f, life: e.target.value })} /></Field>
        <Field label="Paid from"><BankSelect banks={banks.data ?? []} value={f.bank} onChange={(v) => setF({ ...f, bank: v })} /></Field>
        <Field label="Supplier (optional)"><select className="input" value={f.sup} onChange={(e) => setF({ ...f, sup: e.target.value })}><option value="">None</option>{(sups.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      </div>
      <div className="mt-4 flex justify-end"><button className="btn-primary" disabled={busy || !clean(f.name) || !num(f.cost) || !f.bank} onClick={() => run(async () => {
        ok(await supabase.rpc('register_asset', { p_name: clean(f.name), p_category: clean(f.cat) || null, p_date: f.date, p_cost: num(f.cost), p_salvage: num(f.salv), p_life: Math.round(num(f.life)), p_project: null, p_supplier: f.sup || null, p_bank: f.bank })); done()
      }, 'Asset registered')}>Register</button></div>
    </Modal>
  )
}
function DisposeModal({ asset, onClose, done }: { asset: Asset; onClose: () => void; done: () => void }) {
  const banks = useBanks(); const { run, busy } = useAction(); const [f, setF] = useState({ date: todayStr(), proceeds: '0', bank: '' })
  return (
    <Modal title={`Dispose ${asset.tag}`} onClose={onClose} small>
      <div className="space-y-3"><Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field><Field label="Sale proceeds"><input className="input" inputMode="decimal" value={f.proceeds} onChange={(e) => setF({ ...f, proceeds: e.target.value })} /></Field>
        {num(f.proceeds) > 0 && <Field label="Received into"><BankSelect banks={banks.data ?? []} value={f.bank} onChange={(v) => setF({ ...f, bank: v })} /></Field>}
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || (num(f.proceeds) > 0 && !f.bank)} onClick={() => run(async () => { ok(await supabase.rpc('dispose_asset', { p_asset: asset.id, p_date: f.date, p_proceeds: num(f.proceeds), p_bank: f.bank || null })); done() }, 'Asset disposed')}>Dispose</button></div></div>
    </Modal>
  )
}

/* ---------------- tax ---------------- */
type Filing = { id: string; tax_type: string; period_month: string; amount_due: number; due_date: string; status: string; filed_on: string | null; paid_on: string | null; reference: string | null }
function Tax() {
  const q = useQuery(async () => ok(await supabase.from('tax_filings').select('*').order('due_date', { ascending: false })) as Filing[], [])
  const [pay, setPay] = useState<Filing | null>(null); const [add, setAdd] = useState(false); const { run } = useAction()
  return (<>
    <Actions><button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} /> Add filing</button></Actions>
    <Async q={q} empty={(d) => !d.length}>{(rows) => <Table cols={[
      { header: 'Tax', cell: (f) => <b>{f.tax_type}</b> }, { header: 'Period', cell: (f) => new Date(f.period_month).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) }, { header: 'Amount', cell: (f) => ghs(f.amount_due) },
      { header: 'Due', cell: (f) => <span className={f.status !== 'paid' && f.due_date < todayStr() ? 'font-semibold text-red-700' : ''}>{date(f.due_date)}</span> }, { header: 'Status', cell: (f) => <Badge s={f.status} /> },
      { header: '', cell: (f) => <span className="flex gap-3 whitespace-nowrap">{f.status === 'due' && <button className="underline" onClick={() => run(async () => { ok(await supabase.from('tax_filings').update({ status: 'filed', filed_on: todayStr() }).eq('id', f.id)); q.reload() }, 'Marked as filed')}>Mark filed</button>}
        {f.status !== 'paid' && f.amount_due > 0 && <button className="font-semibold text-brand-green" onClick={() => setPay(f)}>Pay</button>}</span> },
    ]} rows={rows} />}</Async>
    {pay && <TaxPayModal f={pay} onClose={() => setPay(null)} done={() => { setPay(null); q.reload() }} />}
    {add && <TaxAddModal onClose={() => setAdd(false)} done={() => { setAdd(false); q.reload() }} />}
  </>)
}
function TaxPayModal({ f, onClose, done }: { f: Filing; onClose: () => void; done: () => void }) {
  const banks = useBanks(); const { run, busy } = useAction(); const [x, setX] = useState({ bank: '', date: todayStr(), ref: '', amt: String(f.amount_due) })
  return (
    <Modal title={`Pay ${f.tax_type}`} onClose={onClose} small>
      <div className="space-y-3"><Field label="Pay from"><BankSelect banks={banks.data ?? []} value={x.bank} onChange={(v) => setX({ ...x, bank: v })} /></Field><Field label="Amount"><input className="input" inputMode="decimal" value={x.amt} onChange={(e) => setX({ ...x, amt: e.target.value })} /></Field>
        <Field label="Date"><input type="date" className="input" value={x.date} onChange={(e) => setX({ ...x, date: e.target.value })} /></Field><Field label="Payment reference"><input className="input" value={x.ref} onChange={(e) => setX({ ...x, ref: e.target.value })} /></Field>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !x.bank || !num(x.amt)} onClick={() => run(async () => { ok(await supabase.rpc('pay_tax_filing', { p_id: f.id, p_bank: x.bank, p_date: x.date, p_ref: clean(x.ref) || null, p_amount: num(x.amt) })); done() }, 'Payment recorded')}>Record payment</button></div></div>
    </Modal>
  )
}
function TaxAddModal({ onClose, done }: { onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ type: 'VAT', month: todayStr().slice(0, 7), amt: '', due: todayStr() })
  return (
    <Modal title="Add tax filing" onClose={onClose} small>
      <div className="space-y-3"><Field label="Tax"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{['VAT', 'WHT', 'CIT', 'PAYE', 'SSNIT', 'TIER2'].map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Period"><input type="month" className="input" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} /></Field><Field label="Amount due"><input className="input" inputMode="decimal" value={f.amt} onChange={(e) => setF({ ...f, amt: e.target.value })} /></Field>
        <Field label="Due date"><input type="date" className="input" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !f.amt} onClick={() => run(async () => { ok(await supabase.from('tax_filings').insert({ tax_type: f.type, period_month: f.month + '-01', amount_due: num(f.amt), due_date: f.due })); done() }, 'Filing added')}>Add</button></div></div>
    </Modal>
  )
}

/* ---------------- reports ---------------- */
type RKind = 'tb' | 'is' | 'bs' | 'cf' | 'gl' | 'pp' | 'ar' | 'ap'
const REPORTS: { id: RKind; label: string }[] = [{ id: 'tb', label: 'Trial balance' }, { id: 'is', label: 'Income statement' }, { id: 'bs', label: 'Balance sheet' }, { id: 'cf', label: 'Cash flow' }, { id: 'gl', label: 'General ledger' }, { id: 'pp', label: 'Project profitability' }, { id: 'ar', label: 'Receivables ageing' }, { id: 'ap', label: 'Payables ageing' }]
type Row = Record<string, string | number | null> & { id: number }
function Reports() {
  const [kind, setKind] = useState<RKind>('tb'); const y = yr()
  const [from, setFrom] = useState(`${y}-01-01`); const [to, setTo] = useState(todayStr()); const [code, setCode] = useState('1000')
  const accs = useAccounts()
  const q = useQuery(async (): Promise<{ cols: { header: string; get: (r: Row) => string | number }[]; rows: Row[] }> => {
    const rpc = async (fn: string, args: Record<string, unknown>) => (ok(await supabase.rpc(fn, args)) as unknown as Record<string, string | number | null>[]).map((r, i) => ({ ...r, id: i })) as Row[]
    const t = (k: string) => (r: Row) => String(r[k] ?? ''); const n = (k: string) => (r: Row) => num(r[k] as number)
    if (kind === 'tb') return { cols: [{ header: 'Code', get: t('code') }, { header: 'Account', get: t('name') }, { header: 'Debit', get: n('debit') }, { header: 'Credit', get: n('credit') }], rows: await rpc('fin_trial_balance', { p_asof: to }) }
    if (kind === 'is') return { cols: [{ header: 'Code', get: t('code') }, { header: 'Account', get: t('name') }, { header: 'Type', get: t('type') }, { header: 'Amount', get: n('amount') }], rows: await rpc('fin_income_statement', { p_from: from, p_to: to, p_project: null }) }
    if (kind === 'bs') return { cols: [{ header: 'Code', get: t('code') }, { header: 'Account', get: t('name') }, { header: 'Type', get: t('type') }, { header: 'Amount', get: n('amount') }], rows: await rpc('fin_balance_sheet', { p_asof: to }) }
    if (kind === 'cf') return { cols: [{ header: 'Section', get: t('kind') }, { header: 'Category', get: t('category') }, { header: 'Amount', get: n('amount') }], rows: await rpc('fin_cash_flow', { p_from: from, p_to: to }) }
    if (kind === 'gl') return { cols: [{ header: 'Date', get: t('entry_date') }, { header: 'Description', get: t('description') }, { header: 'Debit', get: n('debit') }, { header: 'Credit', get: n('credit') }, { header: 'Balance', get: n('balance') }], rows: await rpc('fin_gl', { p_code: code, p_from: from, p_to: to }) }
    if (kind === 'pp') return { cols: [{ header: 'Project', get: t('code') }, { header: 'Title', get: t('title') }, { header: 'Revenue', get: n('revenue') }, { header: 'Cost', get: n('cost') }, { header: 'Margin', get: n('margin') }], rows: await rpc('fin_project_profit', { p_from: from, p_to: to }) }
    return { cols: [{ header: kind === 'ar' ? 'Client' : 'Supplier', get: t('party') }, { header: 'Current', get: n('current_amt') }, { header: '1-30', get: n('d30') }, { header: '31-60', get: n('d60') }, { header: '61-90', get: n('d90') }, { header: '90+', get: n('d90plus') }, { header: 'Total', get: n('total') }], rows: await rpc('fin_aging', { p_kind: kind }) }
  }, [kind, from, to, code])
  const title = REPORTS.find((r) => r.id === kind)!.label
  const money = (h: string) => ['Debit', 'Credit', 'Amount', 'Balance', 'Revenue', 'Cost', 'Margin', 'Current', '1-30', '31-60', '61-90', '90+', 'Total'].includes(h)
  const total = useMemo(() => (q.data ? q.data.rows.reduce((s, r) => s + num((r.amount ?? r.total ?? 0) as number), 0) : 0), [q.data])
  return (<>
    <div className="mb-3 flex flex-wrap items-end gap-2">
      <select className="input !w-auto" value={kind} onChange={(e) => setKind(e.target.value as RKind)}>{REPORTS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
      {!['tb', 'bs', 'ar', 'ap'].includes(kind) && <input type="date" className="input !w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />}
      {!['ar', 'ap'].includes(kind) && <input type="date" className="input !w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label={['tb', 'bs'].includes(kind) ? 'As at' : 'To'} />}
      {kind === 'gl' && <select className="input !w-auto" value={code} onChange={(e) => setCode(e.target.value)}>{(accs.data ?? []).map((a) => <option key={a.id} value={a.code}>{a.code} {a.name}</option>)}</select>}
      {q.data && <span className="ml-auto flex gap-2"><button className="btn-ghost" onClick={() => exportCsv(title.toLowerCase().replace(/ /g, '-'), q.data!.cols, q.data!.rows)}>CSV</button><button className="btn-ghost" onClick={() => exportPdf(title.toLowerCase().replace(/ /g, '-'), title, q.data!.cols, q.data!.rows, `${from} to ${to}`)}>PDF</button></span>}
    </div>
    <Async q={q} empty={(d) => !d.rows.length}>{(d) => (<>
      <Table cols={d.cols.map((c) => ({ header: c.header, cell: (r: Row) => (money(c.header) ? ghs(c.get(r) as number) : String(c.get(r))), className: money(c.header) ? 'text-right' : '' }))} rows={d.rows} />
      {['is', 'bs'].includes(kind) && <p className="mt-2 text-xs text-gray-500">Revenue and liabilities/equity show as positive amounts. Net result = revenue less expenses. Listed total of all lines: {ghs(total)}.</p>}
    </>)}</Async>
  </>)
}

/* ---------------- chart of accounts ---------------- */
function Coa() {
  const q = useAccounts(); const [edit, setEdit] = useState<Acc | 'new' | null>(null); const [period, setPeriod] = useState(false)
  return (<>
    <Actions><button className="btn-ghost" onClick={() => setPeriod(true)}>Close / reopen a month</button><button className="btn-primary" onClick={() => setEdit('new')}><Plus size={16} /> Add account</button></Actions>
    <Async q={q}>{(rows) => <Table cols={[
      { header: 'Code', cell: (a) => a.code }, { header: 'Name', cell: (a) => <span className={a.active ? '' : 'text-gray-400 line-through'}>{a.name}</span> }, { header: 'Type', cell: (a) => label(a.type) }, { header: 'Note', cell: (a) => a.description ?? '' },
    ]} rows={rows} onRow={(a) => setEdit(a)} />}</Async>
    {edit && <AccountModal acc={edit === 'new' ? null : edit} onClose={() => setEdit(null)} done={() => { setEdit(null); q.reload() }} />}
    {period && <PeriodModal onClose={() => setPeriod(false)} />}
  </>)
}
function AccountModal({ acc, onClose, done }: { acc: Acc | null; onClose: () => void; done: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ code: acc?.code ?? '', name: acc?.name ?? '', type: acc?.type ?? 'expense', desc: acc?.description ?? '', active: acc?.active ?? true })
  return (
    <Modal title={acc ? `Edit ${acc.code}` : 'Add account'} onClose={onClose} small>
      <div className="space-y-3"><Field label="Code"><input className="input" disabled={!!acc} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, '') })} /></Field><Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Type"><select className="input" disabled={!!acc} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{['asset', 'liability', 'equity', 'revenue', 'expense'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
        <Field label="Description"><input className="input" value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !f.code || !clean(f.name)} onClick={() => run(async () => { ok(await supabase.rpc('upsert_ledger_account', { p_code: f.code, p_name: clean(f.name), p_type: f.type, p_description: clean(f.desc) || null, p_active: f.active })); done() }, 'Saved')}>Save</button></div></div>
    </Modal>
  )
}
function PeriodModal({ onClose }: { onClose: () => void }) {
  const { run, busy } = useAction(); const [m, setM] = useState(todayStr().slice(0, 7))
  const q = useQuery(async () => ok(await supabase.from('fin_periods').select('period_month, closed').order('period_month', { ascending: false })) as { period_month: string; closed: boolean }[], [])
  return (
    <Modal title="Accounting periods" onClose={onClose} small>
      <p className="mb-3 text-sm text-gray-600">Nothing can be posted into a closed month. Only an Administrator can close or reopen one.</p>
      <div className="flex items-end gap-2"><Field label="Month"><input type="month" className="input" value={m} onChange={(e) => setM(e.target.value)} /></Field>
        <button className="btn-primary" disabled={busy} onClick={() => run(async () => { ok(await supabase.rpc('set_period_closed', { p_month: m + '-01', p_closed: true })); q.reload() }, 'Month closed')}>Close</button>
        <button className="btn-ghost" disabled={busy} onClick={() => run(async () => { ok(await supabase.rpc('set_period_closed', { p_month: m + '-01', p_closed: false })); q.reload() }, 'Month reopened')}>Reopen</button></div>
      <Async q={q} empty={() => false}>{(ps) => <ul className="mt-3 text-sm">{ps.map((p) => <li key={p.period_month}>{new Date(p.period_month).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })} · {p.closed ? 'Closed' : 'Open'}</li>)}</ul>}</Async>
    </Modal>
  )
}

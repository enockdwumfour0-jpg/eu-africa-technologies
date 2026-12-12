import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Copy, Download, Eye, EyeOff, Plus, Trash2, Upload } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { deleteAccount } from '../../lib/deleteAccount'
import { useAuth } from '../../auth/AuthContext'
import { callFn } from '../../lib/invoke'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, SearchBox, StatCard, Table, Tabs, matches, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { ACCEPT, checkFile, openFile, upload } from '../../lib/files'
import { bytes, clean, date, ghs, label, num } from '../../lib/format'
import { exportCsv, type Col } from '../../lib/export'

const TYPES = [['real_estate_agent', 'Real estate agent'], ['broker', 'Broker'], ['agent', 'Sales agent'], ['other', 'Other']]
const typeLabel = (t: string) => TYPES.find((x) => x[0] === t)?.[1] ?? t
type AgentRow = { user_id: string; code: string; agent_type: string; agency: string | null; default_rate: number; monthly_target: number | null; status: string; payout_details: string | null; notes: string | null; created_at: string; profiles: { full_name: string; email: string; phone: string | null } | null }
type Entry = { id: string; agent_id: string; created_at: string; invoice_number: string | null; receipt_number: string | null; product: string | null; base_amount: number; rate: number; amount: number; status: string }
type Payout = { id: string; agent_id: string; amount: number; method: string; reference: string | null; paid_at: string; note: string | null }
const balance = (agent: string, e: Entry[], p: Payout[]) => {
  const earned = e.filter((x) => x.agent_id === agent && x.status === 'accrued').reduce((s, x) => s + Number(x.amount), 0)
  const paid = p.filter((x) => x.agent_id === agent).reduce((s, x) => s + Number(x.amount), 0)
  return { earned, paid, owed: Math.round((earned - paid) * 100) / 100 }
}
const useCanEdit = () => { const { role } = useAuth(); return role === 'super_admin' || role === 'admin' }

export default function AdminAgents() {
  const nav = useNavigate(); const canEdit = useCanEdit(); const [s, setS] = useState(''); const [add, setAdd] = useState(false); const [sp] = useSearchParams(); const [tab, setTab] = useState(sp.get('tab') ?? 'agents')
  const q = useQuery(async () => {
    const [a, e, p, c] = await Promise.all([supabase.from('agents').select('*, profiles!inner(full_name, email, phone)').is('profiles.deleted_at', null).order('created_at', { ascending: false }),
      supabase.from('commission_entries').select('*'), supabase.from('commission_payouts').select('*'), supabase.from('clients').select('id, agent_id').not('agent_id', 'is', null)])
    return { a: ok(a) as unknown as AgentRow[], e: ok(e) as Entry[], p: ok(p) as Payout[], c: ok(c) as { id: string; agent_id: string }[] } }, [])
  return (<>
    <PageHeader title="Agents" sub="Agents and brokers, their commission rates and what they are owed." actions={canEdit && <button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} />New agent</button>} />
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'agents', label: 'Agents' }, { id: 'leads', label: 'Leads' }, { id: 'tiers', label: 'Bonus tiers' }, { id: 'resources', label: 'Resources' }, { id: 'requests', label: 'Requests' }]} />
    {tab === 'leads' && <AdminLeads canEdit={canEdit} />}
    {tab === 'tiers' && <Tiers canEdit={canEdit} />}
    {tab === 'resources' && <Resources canEdit={canEdit} />}
    {tab === 'requests' && <ResourceRequests canEdit={canEdit} />}
    {tab === 'agents' && <><div className="mb-3"><SearchBox value={s} onChange={setS} placeholder="Search agents" /></div>
    <Async q={q} empty={(d) => d.a.length === 0 && <EmptyState title="No agents yet" text="Create an agent account. They get an email to set their password and a referral link." />}>{({ a, e, p, c }) => <Table rows={a.map((x) => ({ ...x, id: x.user_id })).filter((x) => matches(s, x.profiles?.full_name, x.profiles?.email, x.agency, x.code))} onRow={(x) => nav(`/admin/agents/${x.user_id}`)} cols={[
      { header: 'Agent', cell: (x) => <div><p className="font-semibold">{x.profiles?.full_name || '—'}</p><p className="text-xs text-gray-500">{typeLabel(x.agent_type)}{x.agency ? ` · ${x.agency}` : ''}</p></div> },
      { header: 'Code', cell: (x) => x.code }, { header: 'Clients', cell: (x) => c.filter((k) => k.agent_id === x.user_id).length }, { header: 'Rate', cell: (x) => x.default_rate + '%' },
      { header: 'Earned', cell: (x) => ghs(balance(x.user_id, e, p).earned) }, { header: 'Owed', cell: (x) => <b>{ghs(balance(x.user_id, e, p).owed)}</b> }, { header: 'Status', cell: (x) => <Badge s={x.status} /> }]} />}</Async>
    </>}
    {add && <NewAgent onClose={() => setAdd(false)} onDone={() => { setAdd(false); q.reload() }} />}
  </>)
}

import { IdentityFields, IdentityView } from '../../components/Identity'
import { emptyIdentity, identityIssue, type Identity } from '../../lib/identity'
function NewAgent({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ full_name: '', email: '', phone: '', agency: '', agent_type: 'real_estate_agent', default_rate: '5' }); const [idn, setIdn] = useState<Identity>(emptyIdentity); const { run, busy } = useAction()
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const submit = async (e: FormEvent) => { e.preventDefault()
    const d = await run(async () => { const bad = identityIssue(idn); if (bad) throw new Error(bad); const { data, error } = await supabase.functions.invoke('admin-create-agent', { body: { ...f, identity: idn, full_name: clean(f.full_name), email: f.email.trim(), phone: clean(f.phone), agency: clean(f.agency), default_rate: num(f.default_rate) } })
      if (error) { let m = error.message; try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) m = j.error } catch { /* ignore */ } throw new Error(m) }
      if (data?.error) throw new Error(data.error) }, 'Agent account created. A password-setup email was sent.'); if (d) onDone() }
  return <Modal title="Create agent account" onClose={onClose} small><form onSubmit={submit} className="space-y-4">
    <Field label="Full name"><input className="input" required maxLength={120} value={f.full_name} onChange={set('full_name')} /></Field>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Email"><input className="input" type="email" required value={f.email} onChange={set('email')} /></Field><Field label="Phone"><input className="input" maxLength={40} value={f.phone} onChange={set('phone')} /></Field></div>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Type"><select className="input" value={f.agent_type} onChange={set('agent_type')}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field><Field label="Agency / company"><input className="input" maxLength={160} value={f.agency} onChange={set('agency')} /></Field></div>
    <p className="text-sm font-semibold text-gray-800">Identity details (required)</p><IdentityFields v={idn} set={setIdn} />
    <Field label="Standard commission rate (%)" hint="Applies to every payment unless a product rate is set later."><input className="input" type="number" min="0" max="100" step="0.01" required value={f.default_rate} onChange={set('default_rate')} /></Field>
    <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Create</button></div></form></Modal>
}

export function AgentDetail() {
  const nav = useNavigate(); const { id } = useParams(); const canEdit = useCanEdit(); const [tab, setTab] = useState('statement'); const { run } = useAction(); const { confirm, toast } = useFeedback()
  const [pay, setPay] = useState(false); const [edit, setEdit] = useState(false)
  const q = useQuery(async () => {
    const [a, r, e, p, c] = await Promise.all([supabase.from('agents').select('*, profiles(full_name, email, phone)').eq('user_id', id!).maybeSingle(), supabase.from('agent_rates').select('*').eq('agent_id', id!).order('product'),
      supabase.from('commission_entries').select('*').eq('agent_id', id!).order('created_at', { ascending: false }), supabase.from('commission_payouts').select('*').eq('agent_id', id!).order('paid_at', { ascending: false }),
      supabase.from('clients').select('id, company_name, profiles(full_name, status)').eq('agent_id', id!)])
    return { a: ok(a) as unknown as AgentRow | null, r: ok(r) as { id: string; product: string; rate: number }[], e: ok(e) as Entry[], p: ok(p) as Payout[], c: ok(c) as unknown as { id: string; company_name: string | null; profiles: { full_name: string; status: string } | null }[] } }, [id])
  const upd = async (patch: Record<string, unknown>, msg: string) => { await run(async () => { ok(await supabase.from('agents').update(patch).eq('user_id', id!)) }, msg); q.reload() }
  return (<>
    <Link to="/admin/agents" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-green"><ArrowLeft size={14} />All agents</Link>
    <Async q={q}>{({ a, r, e, p, c }) => { if (!a) return <p>Agent not found.</p>; const b = balance(a.user_id, e, p)
      const eCols: Col<Entry>[] = [{ header: 'Date', get: (x) => date(x.created_at) }, { header: 'Invoice', get: (x) => x.invoice_number ?? '' }, { header: 'Receipt', get: (x) => x.receipt_number ?? '' }, { header: 'Product', get: (x) => x.product ?? '' }, { header: 'Payment', get: (x) => x.base_amount }, { header: 'Rate %', get: (x) => x.rate }, { header: 'Commission', get: (x) => x.amount }, { header: 'Status', get: (x) => label(x.status) }]
      return (<>
        <PageHeader title={a.profiles?.full_name || 'Agent'} sub={`${typeLabel(a.agent_type)}${a.agency ? ' · ' + a.agency : ''} · code ${a.code}`} actions={<div className="flex gap-2">
          {canEdit && <button className="btn-ghost" onClick={() => setEdit(true)}>Edit</button>}
          {canEdit && (a.status === 'active' ? <button className="btn-ghost" onClick={async () => { if (await confirm({ title: 'Suspend this agent?', text: 'They lose dashboard access. Commission already earned is kept.', action: 'Suspend', danger: true })) upd({ status: 'suspended' }, 'Agent suspended') }}>Suspend</button> : <button className="btn-primary" onClick={() => upd({ status: 'active' }, 'Agent activated')}>Activate</button>)}
          {canEdit && <button className="btn-ghost text-red-600" title="Delete agent" onClick={async () => { if (await confirm({ title: `Delete ${a.profiles?.full_name || 'this agent'}?`, text: (b.owed > 0 ? `They are still owed ${ghs(b.owed)} in commission; settle it first if needed. ` : '') + 'Their personal details are erased and they can no longer sign in. Commission records are kept without their name. Their clients stay with EU-AFRIC. This cannot be undone.', action: 'Delete agent', danger: true })) { const d = await run(async () => { await deleteAccount(a.user_id) }, 'Agent deleted'); if (d) nav('/admin/agents') } }}><Trash2 size={15} />Delete</button>}
          <button className="btn-primary" disabled={b.owed <= 0} onClick={() => setPay(true)}>Record payout</button></div>} />
        <IdentityView userId={a.user_id} />
        <div className="mb-4 grid gap-3 sm:grid-cols-4"><StatCard label="Earned" value={ghs(b.earned)} tone="grey" /><StatCard label="Paid" value={ghs(b.paid)} /><StatCard label="Owed" value={ghs(b.owed)} tone="gold" /><StatCard label="Standard rate" value={a.default_rate + '%'} tone="grey" /></div>
        <p className="mb-3 text-sm text-gray-600">{a.profiles?.email}{a.profiles?.phone ? ` · ${a.profiles.phone}` : ''} · <Badge s={a.status} /> · Payout details: {a.payout_details || 'not provided yet'}</p>
        <button className="btn-ghost mb-3 !py-1 text-xs" onClick={() => navigator.clipboard.writeText(`${window.location.origin}/register?ref=${a.code}`).then(() => toast('Referral link copied'), () => toast('Could not copy', 'err'))}><Copy size={13} />Copy referral link</button>
        <Tabs value={tab} onChange={setTab} tabs={[{ id: 'statement', label: 'Statement', count: e.length }, { id: 'payouts', label: 'Payouts', count: p.length }, { id: 'rates', label: 'Product rates', count: r.length }, { id: 'clients', label: 'Clients', count: c.length }]} />
        {tab === 'statement' && <><div className="mb-2 flex justify-end"><button className="btn-ghost" onClick={() => exportCsv('statement-' + a.code, eCols, e)}>CSV</button></div><Table rows={e} cols={[{ header: 'Date', cell: (x) => date(x.created_at) }, { header: 'Invoice', cell: (x) => x.invoice_number ?? '—' }, { header: 'Product', cell: (x) => x.product ?? '—' }, { header: 'Payment', cell: (x) => ghs(x.base_amount) }, { header: 'Rate', cell: (x) => x.rate + '%' }, { header: 'Commission', cell: (x) => ghs(x.amount) }, { header: 'Status', cell: (x) => <Badge s={x.status} /> }]} /></>}
        {tab === 'payouts' && <Table rows={p} cols={[{ header: 'Date', cell: (x) => date(x.paid_at) }, { header: 'Amount', cell: (x) => <b>{ghs(x.amount)}</b> }, { header: 'Method', cell: (x) => label(x.method) }, { header: 'Reference', cell: (x) => x.reference ?? '—' }, { header: 'Note', cell: (x) => x.note ?? '—' }]} />}
        {tab === 'rates' && <Rates agent={a.user_id} rows={r} canEdit={canEdit} reload={q.reload} />}
        {tab === 'clients' && <Table rows={c} cols={[{ header: 'Client', cell: (x) => <Link className="font-semibold text-brand-green" to={`/admin/clients/${x.id}`}>{x.profiles?.full_name || '—'}</Link> }, { header: 'Company', cell: (x) => x.company_name ?? '—' }, { header: 'Status', cell: (x) => x.profiles && <Badge s={x.profiles.status} /> }]} />}
        {pay && <PayoutForm agent={a.user_id} owed={b.owed} onClose={() => setPay(false)} onDone={() => { setPay(false); q.reload() }} />}
        {edit && <EditAgent a={a} onClose={() => setEdit(false)} onDone={() => { setEdit(false); q.reload() }} />}</>) }}</Async></>)
}

function Rates({ agent, rows, canEdit, reload }: { agent: string; rows: { id: string; product: string; rate: number }[]; canEdit: boolean; reload: () => void }) {
  const [product, setProduct] = useState(''); const [rate, setRate] = useState(''); const { run, busy } = useAction()
  return (<div className="space-y-3"><p className="text-sm text-gray-600">A product rate replaces the standard rate when the invoice's product matches (not case sensitive).</p>
    <Table rows={rows} empty={<EmptyState title="No product rates" text="The standard rate applies to everything." />} cols={[{ header: 'Product', cell: (x) => x.product }, { header: 'Rate', cell: (x) => x.rate + '%' }, { header: '', cell: (x) => canEdit && <button className="btn-ghost !p-1.5 text-red-600" onClick={async () => { await run(async () => { ok(await supabase.from('agent_rates').delete().eq('id', x.id)) }, 'Rate removed'); reload() }}><Trash2 size={15} /></button> }]} />
    {canEdit && <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); const d = await run(async () => { const { error } = await supabase.from('agent_rates').insert({ agent_id: agent, product: clean(product), rate: num(rate) }); if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'That product already has a rate' : error.message) }, 'Rate added'); if (d) { setProduct(''); setRate(''); reload() } }}>
      <Field label="Product / service"><input className="input" required maxLength={80} value={product} onChange={(e) => setProduct(e.target.value)} placeholder="e.g. Solar installation" /></Field>
      <Field label="Rate (%)"><input className="input w-28" type="number" required min="0" max="100" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
      <button className="btn-primary" disabled={busy}><Plus size={15} />Add</button></form>}</div>)
}

function PayoutForm({ agent, owed, onClose, onDone }: { agent: string; owed: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(owed)); const [method, setMethod] = useState('mobile_money'); const [ref, setRef] = useState(''); const [paid, setPaid] = useState(new Date().toISOString().slice(0, 10)); const [note, setNote] = useState(''); const { run, busy } = useAction()
  const submit = async (e: FormEvent) => { e.preventDefault(); const d = await run(async () => { ok(await supabase.rpc('record_commission_payout', { p_agent: agent, p_amount: num(amount), p_method: method, p_reference: clean(ref) || null, p_paid_at: paid, p_note: clean(note) || null })) }, 'Payout recorded'); if (d) onDone() }
  return <Modal title="Record commission payout" onClose={onClose} small><form onSubmit={submit} className="space-y-4">
    <p className="text-sm text-gray-600">Owed to this agent: <b>{ghs(owed)}</b>. This records a payment you have already made; no money is moved by the portal.</p>
    <Field label="Amount (GHS)"><input className="input" type="number" required min="0.01" max={owed} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Method"><select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{['mobile_money', 'bank_transfer', 'cash', 'cheque', 'other'].map((m) => <option key={m} value={m}>{label(m)}</option>)}</select></Field><Field label="Date paid"><input className="input" type="date" required max={new Date().toISOString().slice(0, 10)} value={paid} onChange={(e) => setPaid(e.target.value)} /></Field></div>
    <Field label="Reference"><input className="input" maxLength={120} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
    <Field label="Note"><input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Record payout</button></div></form></Modal>
}

function EditAgent({ a, onClose, onDone }: { a: AgentRow; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ agent_type: a.agent_type, agency: a.agency ?? '', default_rate: String(a.default_rate), monthly_target: a.monthly_target == null ? '' : String(a.monthly_target), notes: a.notes ?? '' }); const { run, busy } = useAction()
  const submit = async (e: FormEvent) => { e.preventDefault(); const d = await run(async () => { ok(await supabase.from('agents').update({ agent_type: f.agent_type, agency: clean(f.agency) || null, default_rate: num(f.default_rate), monthly_target: f.monthly_target === '' ? null : num(f.monthly_target), notes: clean(f.notes) || null }).eq('user_id', a.user_id)) }, 'Agent updated'); if (d) onDone() }
  return <Modal title="Edit agent" onClose={onClose} small><form onSubmit={submit} className="space-y-4">
    <Field label="Type"><select className="input" value={f.agent_type} onChange={(e) => setF({ ...f, agent_type: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
    <Field label="Agency / company"><input className="input" maxLength={160} value={f.agency} onChange={(e) => setF({ ...f, agency: e.target.value })} /></Field>
    <Field label="Standard commission rate (%)" hint="Changes apply to future payments only; past commission keeps the rate it was earned at."><input className="input" type="number" min="0" max="100" step="0.01" required value={f.default_rate} onChange={(e) => setF({ ...f, default_rate: e.target.value })} /></Field>
    <Field label="Monthly target (GHS)" hint="Optional. Shown to the agent as a progress bar for payments collected from their clients each month."><input className="input" type="number" min="0" step="0.01" value={f.monthly_target} onChange={(e) => setF({ ...f, monthly_target: e.target.value })} /></Field>
    <Field label="Internal notes"><textarea className="input" rows={2} maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
    <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save</button></div></form></Modal>
}

type Tier = { id: string; min_monthly: number; bonus_rate: number }
function Tiers({ canEdit }: { canEdit: boolean }) {
  const q = useQuery(async () => ok(await supabase.from('commission_tiers').select('*').order('min_monthly')) as Tier[], [])
  const [min, setMin] = useState(''); const [bonus, setBonus] = useState(''); const { run, busy } = useAction()
  return (<div className="space-y-3"><p className="max-w-2xl text-sm text-gray-600">A bonus tier adds extra percentage points to an agent's commission rate once the payments collected from their clients in a calendar month reach the amount. The highest tier reached applies, from the payment that crosses it onwards.</p>
    <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No tiers yet" text="Without tiers every agent simply earns their normal rate." />}>{(rows) => <Table rows={rows} cols={[
      { header: 'Collected in a month', cell: (t) => <>{ghs(t.min_monthly)} or more</> }, { header: 'Bonus', cell: (t) => <b>+{t.bonus_rate} points</b> },
      { header: '', cell: (t) => canEdit && <button className="btn-ghost !p-1.5 text-red-600" onClick={async () => { await run(async () => { ok(await supabase.from('commission_tiers').delete().eq('id', t.id)) }, 'Tier removed'); q.reload() }}><Trash2 size={15} /></button> }]} />}</Async>
    {canEdit && <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); const d = await run(async () => { const { error } = await supabase.from('commission_tiers').insert({ min_monthly: num(min), bonus_rate: num(bonus) }); if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'There is already a tier at that amount' : error.message) }, 'Tier added'); if (d) { setMin(''); setBonus(''); q.reload() } }}>
      <Field label="Collected in a month (GHS)"><input className="input w-44" type="number" required min="1" step="0.01" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
      <Field label="Bonus (percentage points)"><input className="input w-36" type="number" required min="0.01" max="50" step="0.01" value={bonus} onChange={(e) => setBonus(e.target.value)} /></Field>
      <button className="btn-primary" disabled={busy}><Plus size={15} />Add tier</button></form>}</div>)
}

type Res = { id: string; title: string; description: string | null; category: string | null; storage_path: string; file_name: string; mime_type: string; size_bytes: number; published: boolean; created_at: string }
function Resources({ canEdit }: { canEdit: boolean }) {
  const q = useQuery(async () => ok(await supabase.from('agent_resources').select('*').order('created_at', { ascending: false })) as Res[], [])
  const [add, setAdd] = useState(false); const { run } = useAction(); const { confirm, toast } = useFeedback()
  return (<div className="space-y-3"><div className="flex items-center justify-between gap-2"><p className="text-sm text-gray-600">Files every agent can download: brochures, price lists, forms.</p>{canEdit && <button className="btn-primary" onClick={() => setAdd(true)}><Upload size={16} />Add resource</button>}</div>
    <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No resources yet" />}>{(rows) => <Table rows={rows} cols={[
      { header: 'Resource', cell: (r) => <div><p className="font-semibold">{r.title}</p><p className="text-xs text-gray-500">{r.file_name} · {bytes(r.size_bytes)}</p></div> },
      { header: 'Category', cell: (r) => r.category ?? '—' }, { header: 'Added', cell: (r) => date(r.created_at) }, { header: 'Visible to agents', cell: (r) => <Badge s={r.published ? 'active' : 'draft'} text={r.published ? 'Yes' : 'Hidden'} /> },
      { header: '', cell: (r) => <div className="flex gap-1"><button className="btn-ghost !p-1.5" title="Download" onClick={() => openFile('agent-resources', r.storage_path, r.file_name).catch(() => toast('Could not open the file', 'err'))}><Download size={15} /></button>
        {canEdit && <><button className="btn-ghost !p-1.5" title={r.published ? 'Hide from agents' : 'Show to agents'} onClick={async () => { await run(async () => { ok(await supabase.from('agent_resources').update({ published: !r.published }).eq('id', r.id)) }); q.reload() }}>{r.published ? <EyeOff size={15} /> : <Eye size={15} />}</button>
          <button className="btn-ghost !p-1.5 text-red-600" title="Delete" onClick={async () => { if (await confirm({ title: `Delete ${r.title}?`, action: 'Delete', danger: true })) { await run(async () => { ok(await supabase.from('agent_resources').delete().eq('id', r.id)); await supabase.storage.from('agent-resources').remove([r.storage_path]) }, 'Resource deleted'); q.reload() } }}><Trash2 size={15} /></button></>}</div> }]} />}</Async>
    {add && <ResourceForm onClose={() => setAdd(false)} onDone={() => { setAdd(false); q.reload() }} />}</div>)
}
function ResourceForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [title, setTitle] = useState(''); const [desc, setDesc] = useState(''); const [cat, setCat] = useState('Brochures'); const [file, setFile] = useState<File | null>(null); const { run, busy } = useAction(); const { toast } = useFeedback()
  const submit = async (e: FormEvent) => { e.preventDefault(); if (!file) return
    const bad = checkFile(file); if (bad) return toast(bad, 'err')
    const d = await run(async () => { const path = await upload('agent-resources', 'files', file)
      const { error } = await supabase.from('agent_resources').insert({ title: clean(title), description: clean(desc) || null, category: cat, storage_path: path, file_name: file.name.slice(0, 200), mime_type: file.type, size_bytes: file.size })
      if (error) { await supabase.storage.from('agent-resources').remove([path]); throw error } }, 'Resource added. Agents were notified.'); if (d) onDone() }
  return <Modal title="Add a resource" onClose={onClose} small><form onSubmit={submit} className="space-y-4">
    <Field label="Title"><input className="input" required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
    <Field label="Category"><select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>{['Brochures', 'Price lists', 'Forms', 'Training', 'Other'].map((x) => <option key={x}>{x}</option>)}</select></Field>
    <Field label="Description"><input className="input" maxLength={500} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
    <Field label="File" hint="PDF, DOCX, XLSX, JPG or PNG, up to 20 MB."><input className="input" type="file" required accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
    <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !file}>Upload</button></div></form></Modal>
}

type LeadRow = { id: string; agent_id: string; name: string; phone: string | null; email: string | null; interest: string | null; status: string; created_at: string; converted_client_id: string | null; agent: { full_name: string | null } | null }
function AdminLeads({ canEdit }: { canEdit: boolean }) {
  const nav = useNavigate(); const { run } = useAction(); const { confirm, toast } = useFeedback(); const [s, setS] = useState('')
  const q = useQuery(async () => {
    const [l, a] = await Promise.all([supabase.from('agent_leads').select('id, agent_id, name, phone, email, interest, status, created_at, converted_client_id').order('created_at', { ascending: false }).limit(300), supabase.from('agents').select('user_id, profiles(full_name)')])
    const names = new Map((ok(a) as unknown as { user_id: string; profiles: { full_name: string | null } | null }[]).map((x) => [x.user_id, x.profiles?.full_name ?? null]))
    return (ok(l) as Omit<LeadRow, 'agent'>[]).map((x) => ({ ...x, agent: { full_name: names.get(x.agent_id) ?? null } })) as LeadRow[] }, [])
  const convert = async (l: LeadRow) => {
    if (!l.email) return toast('This lead has no email. The agent needs to add one first.', 'err')
    if (!(await confirm({ title: `Convert ${l.name} to a client?`, text: 'Creates an approved client account with the agent attached, and emails a password link.', action: 'Convert' }))) return
    await run(async () => { await callFn('convert-lead', { lead_id: l.id }) }, `${l.name} is now a client`); q.reload() }
  return (<><div className="mb-3"><SearchBox value={s} onChange={setS} placeholder="Search leads" /></div>
    <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No leads yet" text="Leads your agents add appear here." />}>{(rows) => <Table rows={rows.filter((l) => matches(s, l.name, l.email, l.phone, l.agent?.full_name))} cols={[
      { header: 'Lead', cell: (l) => <div><p className="font-semibold">{l.name}</p><p className="text-xs text-gray-500">{[l.phone, l.email].filter(Boolean).join(' · ')}</p></div> },
      { header: 'Agent', cell: (l) => l.agent?.full_name || '—' }, { header: 'Interested in', cell: (l) => l.interest || '—' },
      { header: 'Status', cell: (l) => l.converted_client_id ? <Badge s="converted" text="Client" /> : <Badge s={l.status} /> },
      { header: '', cell: (l) => l.converted_client_id ? <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => nav('/admin/clients')}>View clients</button> : canEdit && l.status !== 'lost' ? <button className="btn-gold !px-2 !py-1 text-xs" onClick={() => convert(l)}>Convert to client</button> : null }]} />}</Async></>)
}

type ReqRow = { id: string; agent_id: string; title: string; details: string | null; status: string; response: string | null; created_at: string }
function ResourceRequests({ canEdit }: { canEdit: boolean }) {
  const q = useQuery(async () => {
    const r = ok(await supabase.from('agent_resource_requests').select('*').order('created_at', { ascending: false }).limit(200)) as ReqRow[]
    const ids = [...new Set(r.map((x) => x.agent_id))]
    const p = ids.length ? ok(await supabase.from('profiles').select('id, full_name').in('id', ids)) as { id: string; full_name: string }[] : []
    return { r, names: Object.fromEntries(p.map((x) => [x.id, x.full_name])) as Record<string, string> } }, [])
  const [open, setOpen] = useState<ReqRow | null>(null); const [reply, setReply] = useState(''); const { run, busy } = useAction()
  const answer = (st: 'fulfilled' | 'declined') => run(async () => { ok(await supabase.from('agent_resource_requests').update({ status: st, response: clean(reply) || null }).eq('id', open!.id)); setOpen(null); setReply(''); q.reload() }, st === 'fulfilled' ? 'Marked as done' : 'Declined')
  return (<>
    <p className="mb-3 text-sm text-gray-600">Things agents have asked for. Upload the file in Resources, then mark the request done and the agent is told.</p>
    <Async q={q} empty={(d) => d.r.length === 0 && <EmptyState title="No requests from agents" />}>{({ r, names }) => <Table rows={r} onRow={(x) => { setOpen(x); setReply(x.response ?? '') }} cols={[
      { header: 'Request', cell: (x) => <div><p className="font-semibold">{x.title}</p>{x.details && <p className="line-clamp-2 text-xs text-gray-500">{x.details}</p>}</div> },
      { header: 'Agent', cell: (x) => names[x.agent_id] ?? '—' }, { header: 'Sent', cell: (x) => date(x.created_at) }, { header: 'Status', cell: (x) => <Badge s={x.status} /> }]} />}</Async>
    {open && <Modal title={open.title} onClose={() => setOpen(null)} small><div className="space-y-3 text-sm">
      <p className="text-gray-600">From {q.data?.names[open.agent_id] ?? 'an agent'} on {date(open.created_at)}</p>{open.details && <p className="whitespace-pre-wrap rounded-lg bg-brand-grey p-2.5">{open.details}</p>}
      {canEdit ? <><Field label="Reply to the agent"><input className="input" maxLength={1000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="e.g. Uploaded under Price lists" /></Field>
        <div className="flex justify-end gap-2"><button className="btn-danger" disabled={busy} onClick={() => answer('declined')}>Decline</button><button className="btn-primary" disabled={busy} onClick={() => answer('fulfilled')}>Mark as done</button></div></> : <Badge s={open.status} />}</div></Modal>}
  </>)
}

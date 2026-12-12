import { useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Download, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, SearchBox, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, date, dateTime, label } from '../../lib/format'
import { exportCsv } from '../../lib/export'
import { useStaff } from '../../lib/hooks'

type Access = { manager: boolean; storekeeper: boolean; supervisor: boolean; reader: boolean }
type Stock = { id: string; name: string; category: string | null; unit: string; reorder_level: number; active: boolean; on_hand: number; received: number; issued: number; reserved: number; available: number }
type Supplier = { id: string; name: string; contact_person: string | null; phone: string | null; email: string | null; address: string | null; notes: string | null; active: boolean }
type Site = { id: string; name: string; location: string | null; status: string; notes: string | null }
type Req = { id: string; number: string; site_id: string; requested_by: string | null; status: string; needed_by: string | null; note: string | null; decision_note: string | null; decided_by: string | null; decided_at: string | null; created_at: string }
type Item = { id: string; request_id: string; material_id: string; qty_requested: number; qty_approved: number; qty_issued: number }
type Move = { id: string; material_id: string; kind: string; quantity: number; site_id: string | null; supplier_id: string | null; unit_cost: number | null; reference: string | null; note: string | null; created_by: string | null; created_at: string }

const n = (v: number) => Number(v).toLocaleString('en-GB', { maximumFractionDigits: 3 })
const lowStock = (s: Stock) => s.active && Number(s.on_hand) <= Number(s.reorder_level)

export default function Materials() {
  const [sp, setSp] = useSearchParams()
  const acc = useQuery(async () => ok(await supabase.rpc('my_store_access')) as Access, [])
  const tab = sp.get('tab') ?? (sp.get('request') ? 'requests' : 'stock')
  const set = (t: string) => { sp.set('tab', t); sp.delete('request'); setSp(sp, { replace: true }) }
  const { role } = useAuth(); const admin = role === 'super_admin' || role === 'admin'
  return (
    <>
      <PageHeader title="Materials and stock" sub="Register materials, record what comes in, request and approve what goes out to sites." />
      <Async q={acc}>{(a) => {
        if (!a.reader && !admin) return <EmptyState title="Not set up for stock yet" text="Ask an administrator to make you a storekeeper or site supervisor." />
        const canReports = a.manager || a.storekeeper || role === 'accountant'
        const tabs = [{ id: 'stock', label: 'Stock' }, { id: 'requests', label: 'Requests' }, { id: 'suppliers', label: 'Suppliers' }, { id: 'sites', label: 'Sites' },
          ...(canReports ? [{ id: 'reports', label: 'Reports' }] : []), ...(admin ? [{ id: 'team', label: 'Team access' }] : [])]
        return (<>
          <Tabs tabs={tabs} value={tab} onChange={set} />
          {tab === 'stock' && <StockTab a={a} />}
          {tab === 'requests' && <RequestsTab a={a} />}
          {tab === 'suppliers' && <SuppliersTab a={a} />}
          {tab === 'sites' && <SitesTab a={a} />}
          {tab === 'reports' && canReports && <ReportsTab />}
          {tab === 'team' && admin && <TeamTab />}
        </>)
      }}</Async>
    </>
  )
}

function StockTab({ a }: { a: Access }) {
  const q = useQuery(async () => ok(await supabase.from('material_stock').select('*').order('name')) as Stock[], [])
  const [s, setS] = useState(''); const [recv, setRecv] = useState<Stock | 'any' | null>(null); const [edit, setEdit] = useState<Stock | 'new' | null>(null)
  const [adj, setAdj] = useState<Stock | null>(null); const [hist, setHist] = useState<Stock | null>(null); const [ret, setRet] = useState<Stock | null>(null)
  const keeper = a.manager || a.storekeeper; const canHist = keeper || a.reader
  const rows = (q.data ?? []).filter((m) => !s || m.name.toLowerCase().includes(s.toLowerCase()) || (m.category ?? '').toLowerCase().includes(s.toLowerCase()))
  const low = (q.data ?? []).filter(lowStock).length
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2"><SearchBox value={s} onChange={setS} placeholder="Search materials" />
        {low > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700"><AlertTriangle size={13} />{low} low on stock</span>}
        <span className="ml-auto flex gap-2">{keeper && <button className="btn-primary" onClick={() => setRecv('any')}><Plus size={16} />Receive stock</button>}{keeper && <button className="btn-ghost" onClick={() => setEdit('new')}>New material</button>}</span></div>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No materials yet" text="Add the materials you keep in store." />}>{() =>
        <Table rows={rows} onRow={canHist ? setHist : undefined} cols={[
          { header: 'Material', cell: (m) => <div><p className="font-semibold">{m.name}</p><p className="text-xs text-gray-500">{m.category || '—'}</p></div> },
          { header: 'On hand', cell: (m) => <b>{n(m.on_hand)} {m.unit}</b> }, { header: 'Reserved', cell: (m) => n(m.reserved) }, { header: 'Available', cell: (m) => n(m.available) },
          { header: 'Reorder at', cell: (m) => n(m.reorder_level) },
          { header: 'Status', cell: (m) => !m.active ? <Badge s="inactive" /> : lowStock(m) ? <Badge s="failed" text="Low stock" /> : <Badge s="ok" text="In stock" /> },
          { header: '', cell: (m) => <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>{keeper && <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setRecv(m)}>Receive</button>}
            {keeper && <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setRet(m)}>Return</button>}
            {keeper && <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setEdit(m)}>Edit</button>}
            {a.manager && <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setAdj(m)}>Correct</button>}</div> }]} />}</Async>
      {recv && <Receive stock={q.data ?? []} first={recv === 'any' ? null : recv} onClose={() => setRecv(null)} onDone={() => { setRecv(null); q.reload() }} />}
      {edit && <MaterialForm m={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); q.reload() }} />}
      {adj && <Adjust m={adj} onClose={() => setAdj(null)} onDone={() => { setAdj(null); q.reload() }} />}
      {ret && <Return m={ret} onClose={() => setRet(null)} onDone={() => { setRet(null); q.reload() }} />}
      {hist && <History m={hist} onClose={() => setHist(null)} />}
    </>
  )
}

const useSites = () => useQuery(async () => ok(await supabase.from('work_sites').select('id, name, location, status, notes').order('name')) as Site[], [])
const useSuppliers = () => useQuery(async () => ok(await supabase.from('suppliers').select('*').order('name')) as Supplier[], [])

function Receive({ stock, first, onClose, onDone }: { stock: Stock[]; first: Stock | null; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const sup = useSuppliers()
  const [f, setF] = useState({ material: first?.id ?? '', qty: '', supplier: '', cost: '', ref: '', note: '' })
  const m = stock.find((x) => x.id === f.material)
  const go = (e: FormEvent) => { e.preventDefault(); run(async () => {
    ok(await supabase.rpc('store_receive', { p_material: f.material, p_qty: Number(f.qty), p_supplier: f.supplier || null, p_unit_cost: f.cost === '' ? null : Number(f.cost), p_reference: f.ref, p_note: f.note })); onDone()
  }, 'Stock received') }
  return (
    <Modal title="Receive stock" onClose={onClose} small><form onSubmit={go} className="space-y-3">
      <Field label="Material"><select className="input" required value={f.material} onChange={(e) => setF({ ...f, material: e.target.value })}><option value="">Choose…</option>{stock.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <div className="grid grid-cols-2 gap-3"><Field label={`Quantity${m ? ` (${m.unit})` : ''}`}><input className="input" type="number" required min="0.001" step="any" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
        <Field label="Unit cost (GHS)"><input className="input" type="number" min="0" step="any" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field></div>
      <Field label="Supplier"><select className="input" value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })}><option value="">Not recorded</option>{(sup.data ?? []).filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Delivery note or invoice number"><input className="input" maxLength={120} value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></Field>
      <Field label="Note"><input className="input" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.material}>Record</button></div></form></Modal>
  )
}

function Return({ m, onClose, onDone }: { m: Stock; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const sites = useSites(); const [f, setF] = useState({ qty: '', site: '', note: '' })
  return (
    <Modal title={`Return ${m.name} to store`} onClose={onClose} small><form onSubmit={(e) => { e.preventDefault(); run(async () => { ok(await supabase.rpc('store_return', { p_material: m.id, p_qty: Number(f.qty), p_site: f.site || null, p_note: f.note })); onDone() }, 'Returned to stock') }} className="space-y-3">
      <Field label={`Quantity (${m.unit})`}><input className="input" type="number" required min="0.001" step="any" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
      <Field label="Coming back from site"><select className="input" value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })}><option value="">Not recorded</option>{(sites.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Note"><input className="input" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Record</button></div></form></Modal>
  )
}

function Adjust({ m, onClose, onDone }: { m: Stock; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ delta: '', note: '' })
  return (
    <Modal title={`Correct stock: ${m.name}`} onClose={onClose} small><form onSubmit={(e) => { e.preventDefault(); run(async () => { ok(await supabase.rpc('store_adjust', { p_material: m.id, p_delta: Number(f.delta), p_note: f.note })); onDone() }, 'Stock corrected') }} className="space-y-3">
      <p className="text-sm text-gray-600">On hand now: <b>{n(m.on_hand)} {m.unit}</b>. Use a plus number to add and a minus number to remove (for example after a stock count). The correction stays in the history.</p>
      <Field label={`Change (${m.unit})`}><input className="input" type="number" required step="any" value={f.delta} onChange={(e) => setF({ ...f, delta: e.target.value })} placeholder="-5 or 10" /></Field>
      <Field label="Reason"><input className="input" required minLength={3} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save correction</button></div></form></Modal>
  )
}

function MaterialForm({ m, onClose, onDone }: { m: Stock | null; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction()
  const [f, setF] = useState({ name: m?.name ?? '', category: m?.category ?? '', unit: m?.unit ?? 'pcs', reorder: String(m?.reorder_level ?? 0), active: m?.active ?? true })
  const go = (e: FormEvent) => { e.preventDefault(); run(async () => {
    const row = { name: clean(f.name), category: clean(f.category) || null, unit: clean(f.unit) || 'pcs', reorder_level: Math.max(0, Number(f.reorder) || 0), active: f.active }
    if (m) ok(await supabase.from('materials').update(row).eq('id', m.id)); else ok(await supabase.from('materials').insert(row))
    onDone() }, m ? 'Material updated' : 'Material added') }
  return (
    <Modal title={m ? 'Edit material' : 'New material'} onClose={onClose} small><form onSubmit={go} className="space-y-3">
      <Field label="Name"><input className="input" required maxLength={160} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3"><Field label="Category"><input className="input" maxLength={80} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
        <Field label="Unit" hint="bags, pcs, tonnes…"><input className="input" required maxLength={24} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field></div>
      <Field label="Low-stock alert at" hint="You are warned when stock falls to this amount or less"><input className="input" type="number" min="0" step="any" value={f.reorder} onChange={(e) => setF({ ...f, reorder: e.target.value })} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />In use (untick to stop it appearing in new requests)</label>
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save</button></div></form></Modal>
  )
}

function History({ m, onClose }: { m: Stock; onClose: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('stock_movements').select('*').eq('material_id', m.id).order('created_at', { ascending: false }).limit(200)) as Move[], [m.id])
  const sites = useSites(); const sup = useSuppliers(); const staff = useStaff()
  const sn = Object.fromEntries((sites.data ?? []).map((x) => [x.id, x.name])), un = Object.fromEntries((sup.data ?? []).map((x) => [x.id, x.name])), pn = Object.fromEntries((staff.data ?? []).map((x) => [x.id, x.full_name]))
  return (
    <Modal title={`${m.name}: history`} onClose={onClose} wide>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="Nothing recorded yet" />}>{(d) => <Table rows={d} cols={[
        { header: 'When', cell: (x) => dateTime(x.created_at) }, { header: 'What', cell: (x) => <Badge s={x.kind === 'receive' ? 'received' : x.kind === 'issue' ? 'issued' : x.kind} text={label(x.kind)} /> },
        { header: 'Quantity', cell: (x) => <b className={x.quantity < 0 ? 'text-red-700' : 'text-green-700'}>{x.quantity > 0 ? '+' : ''}{n(x.quantity)} {m.unit}</b> },
        { header: 'Detail', cell: (x) => <span className="text-xs text-gray-600">{[x.site_id && `Site: ${sn[x.site_id] ?? '?'}`, x.supplier_id && `Supplier: ${un[x.supplier_id] ?? '?'}`, x.unit_cost != null && `GHS ${x.unit_cost}/${m.unit}`, x.reference, x.note].filter(Boolean).join(' · ')}</span> },
        { header: 'By', cell: (x) => (x.created_by ? pn[x.created_by] ?? 'Staff' : '—') }]} />}</Async>
    </Modal>
  )
}

// ---------------------------------------------------------------- requests
function RequestsTab({ a }: { a: Access }) {
  const [sp, setSp] = useSearchParams(); const [st, setSt] = useState(''); const [mk, setMk] = useState(false); const [open, setOpen] = useState<Req | null>(null)
  const q = useQuery(async () => ok(await supabase.from('material_requests').select('*').order('created_at', { ascending: false }).limit(200)) as Req[], [])
  const sites = useSites(); const staff = useStaff()
  const sn = Object.fromEntries((sites.data ?? []).map((x) => [x.id, x.name])), pn = Object.fromEntries((staff.data ?? []).map((x) => [x.id, x.full_name]))
  const linked = (q.data ?? []).find((r) => r.id === sp.get('request')) ?? null; const shown = open ?? linked
  const close = () => { setOpen(null); if (sp.get('request')) { sp.delete('request'); setSp(sp, { replace: true }) } }
  const rows = (q.data ?? []).filter((r) => !st || r.status === st)
  const pending = (q.data ?? []).filter((r) => r.status === 'pending').length
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="input !w-auto" value={st} onChange={(e) => setSt(e.target.value)} aria-label="Filter by status"><option value="">All requests</option>{['pending', 'approved', 'partially_issued', 'issued', 'rejected', 'cancelled'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
        {a.manager && pending > 0 && <span className="rounded-full bg-yellow-50 px-3 py-1 text-xs font-semibold text-yellow-800">{pending} waiting for approval</span>}
        {(a.manager || a.supervisor) && <button className="btn-primary ml-auto" onClick={() => setMk(true)}><Plus size={16} />New request</button>}</div>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No requests yet" text={a.supervisor || a.manager ? 'Site supervisors request materials here.' : undefined} />}>{() =>
        <Table rows={rows} onRow={setOpen} cols={[{ header: 'Request', cell: (r) => <b>{r.number}</b> }, { header: 'Site', cell: (r) => sn[r.site_id] ?? '—' },
          { header: 'Requested by', cell: (r) => (r.requested_by ? pn[r.requested_by] ?? 'Staff' : 'Former staff') }, { header: 'Date', cell: (r) => date(r.created_at) },
          { header: 'Needed by', cell: (r) => date(r.needed_by) }, { header: 'Status', cell: (r) => <Badge s={r.status} /> }]} />}</Async>
      {mk && <NewRequest onClose={() => setMk(false)} onDone={() => { setMk(false); q.reload() }} />}
      {shown && <RequestView r={shown} a={a} site={sn[shown.site_id] ?? '—'} by={shown.requested_by ? pn[shown.requested_by] ?? 'Staff' : 'Former staff'} onClose={close} onChanged={() => { q.reload() }} />}
    </>
  )
}

function NewRequest({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const { toast } = useFeedback(); const sites = useSites()
  const mats = useQuery(async () => ok(await supabase.from('material_stock').select('id, name, unit, available, active').eq('active', true).order('name')) as Pick<Stock, 'id' | 'name' | 'unit' | 'available' | 'active'>[], [])
  const [f, setF] = useState({ site: '', needed: '', note: '' }); const [lines, setLines] = useState<{ material: string; qty: string }[]>([{ material: '', qty: '' }])
  const upd = (i: number, p: Partial<{ material: string; qty: string }>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)))
  const go = (e: FormEvent) => { e.preventDefault()
    const items = lines.filter((l) => l.material && Number(l.qty) > 0).map((l) => ({ material_id: l.material, qty: Number(l.qty) }))
    if (!items.length) return toast('Add at least one material with a quantity', 'err')
    run(async () => { ok(await supabase.rpc('submit_material_request', { p_site: f.site, p_needed_by: f.needed || null, p_note: clean(f.note), p_items: items })); onDone() }, 'Request sent for approval') }
  return (
    <Modal title="New material request" onClose={onClose} wide><form onSubmit={go} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Site"><select className="input" required value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })}><option value="">Choose a site…</option>{(sites.data ?? []).filter((s) => s.status !== 'completed').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Needed by"><input className="input" type="date" value={f.needed} onChange={(e) => setF({ ...f, needed: e.target.value })} /></Field></div>
      <div className="space-y-2"><p className="text-sm font-semibold">Materials</p>{lines.map((l, i) => { const m = (mats.data ?? []).find((x) => x.id === l.material); return (
        <div key={i} className="flex gap-2"><select className="input" value={l.material} onChange={(e) => upd(i, { material: e.target.value })} aria-label="Material"><option value="">Choose…</option>{(mats.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <input className="input !w-28" type="number" min="0.001" step="any" placeholder={m ? m.unit : 'Qty'} value={l.qty} onChange={(e) => upd(i, { qty: e.target.value })} aria-label="Quantity" />
          <button type="button" className="btn-ghost !px-2" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button></div>) })}
        <button type="button" className="btn-ghost" onClick={() => setLines([...lines, { material: '', qty: '' }])}>Add another material</button></div>
      <Field label="Note"><textarea className="input min-h-16" maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Send request</button></div></form></Modal>
  )
}

function RequestView({ r, a, site, by, onClose, onChanged }: { r: Req; a: Access; site: string; by: string; onClose: () => void; onChanged: () => void }) {
  const { run, busy } = useAction(); const { confirm } = useFeedback(); const { session } = useAuth()
  const items = useQuery(async () => ok(await supabase.from('material_request_items').select('*').eq('request_id', r.id)) as Item[], [r.id, r.status])
  const mats = useQuery(async () => ok(await supabase.from('material_stock').select('id, name, unit, on_hand, available')) as Pick<Stock, 'id' | 'name' | 'unit' | 'on_hand' | 'available'>[], [r.id, r.status])
  const mm = Object.fromEntries((mats.data ?? []).map((x) => [x.id, x]))
  const [qty, setQty] = useState<Record<string, string>>({}); const [note, setNote] = useState('')
  const mine = r.requested_by === session?.user.id
  const keeper = a.manager || a.storekeeper
  const val = (id: string, dflt: number) => qty[id] ?? String(dflt)
  const refresh = () => { items.reload(); mats.reload(); onChanged() }
  const decide = (d: 'approved' | 'rejected') => run(async () => {
    const list = (items.data ?? []).map((i) => ({ item_id: i.id, qty: Math.min(i.qty_requested, Math.max(0, Number(val(i.id, i.qty_requested)) || 0)) }))
    ok(await supabase.rpc('decide_material_request', { p_request: r.id, p_decision: d, p_note: clean(note), p_items: d === 'approved' ? list : null })); setNote(''); refresh()
  }, d === 'approved' ? 'Approved' : 'Rejected')
  const issue = () => run(async () => {
    const list = (items.data ?? []).map((i) => ({ item_id: i.id, qty: Number(val(i.id, i.qty_approved - i.qty_issued)) || 0 })).filter((x) => x.qty > 0)
    if (!list.length) throw new Error('Enter a quantity to issue')
    ok(await supabase.rpc('issue_material_request', { p_request: r.id, p_items: list })); setQty({}); refresh()
  }, 'Materials issued')
  const cancel = async () => { if (!(await confirm({ title: `Cancel ${r.number}?`, action: 'Cancel request', danger: true }))) return; run(async () => { ok(await supabase.rpc('cancel_material_request', { p_request: r.id })); refresh() }, 'Request cancelled') }
  const canCancel = (mine && r.status === 'pending') || (a.manager && ['pending', 'approved'].includes(r.status))
  return (
    <Modal title={`${r.number}: ${site}`} onClose={onClose} wide>
      <div className="space-y-3 text-sm">
        <p className="flex flex-wrap items-center gap-2"><Badge s={r.status} /><span className="text-gray-500">Requested by {by} on {date(r.created_at)}{r.needed_by ? ` · needed by ${date(r.needed_by)}` : ''}</span></p>
        {r.note && <p className="rounded-lg bg-brand-grey p-2.5">{r.note}</p>}
        <Async q={items}>{(d) => <div className="overflow-x-auto"><table className="w-full min-w-[32rem] text-left"><thead className="text-xs uppercase text-gray-500"><tr><th className="py-1">Material</th><th>Requested</th><th>Approved</th><th>Issued</th><th>In store</th></tr></thead>
          <tbody className="divide-y">{d.map((i) => { const m = mm[i.material_id]; const u = m?.unit ?? ''; return (<tr key={i.id}><td className="py-1.5 font-semibold">{m?.name ?? '—'}</td><td>{n(i.qty_requested)} {u}</td>
            <td>{r.status === 'pending' && a.manager ? <input className="input !w-24 !py-1" type="number" min="0" max={i.qty_requested} step="any" value={val(i.id, i.qty_requested)} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} aria-label="Approve quantity" /> : `${n(i.qty_approved)} ${u}`}</td>
            <td>{['approved', 'partially_issued'].includes(r.status) && keeper && i.qty_approved > i.qty_issued
              ? <span className="flex items-center gap-1"><span>{n(i.qty_issued)} +</span><input className="input !w-24 !py-1" type="number" min="0" max={i.qty_approved - i.qty_issued} step="any" value={val(i.id, i.qty_approved - i.qty_issued)} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} aria-label="Issue quantity" /></span> : `${n(i.qty_issued)} ${u}`}</td>
            <td className="text-gray-600">{m ? `${n(m.on_hand)} ${u}` : '—'}</td></tr>) })}</tbody></table></div>}</Async>
        {r.decision_note && <p><b>{r.status === 'rejected' ? 'Reason' : 'Manager note'}:</b> {r.decision_note}</p>}
        {r.status === 'pending' && a.manager && <div className="space-y-2 border-t pt-3"><Field label="Note to the requester (needed if rejecting)"><input className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={busy} onClick={() => decide('approved')}>Approve</button><button className="btn-danger" disabled={busy} onClick={() => decide('rejected')}>Reject</button></div></div>}
        {['approved', 'partially_issued'].includes(r.status) && keeper && <div className="border-t pt-3"><button className="btn-primary" disabled={busy} onClick={issue}>Issue to site</button><p className="mt-1 text-xs text-gray-500">Issued amounts are taken off stock straight away.</p></div>}
        {canCancel && <div className="flex justify-end"><button className="btn-ghost" disabled={busy} onClick={cancel}>Cancel request</button></div>}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------- suppliers, sites
function SuppliersTab({ a }: { a: Access }) {
  const q = useSuppliers(); const [edit, setEdit] = useState<Supplier | 'new' | null>(null); const [view, setView] = useState<Supplier | null>(null); const keeper = a.manager || a.storekeeper
  return (
    <>
      {keeper && <div className="mb-3 flex justify-end"><button className="btn-primary" onClick={() => setEdit('new')}><Plus size={16} />Add supplier</button></div>}
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No suppliers yet" />}>{(d) => <Table rows={d} onRow={setView} cols={[{ header: 'Supplier', cell: (s) => <div><p className="font-semibold">{s.name}</p><p className="text-xs text-gray-500">{s.contact_person}</p></div> },
        { header: 'Contact', cell: (s) => [s.phone, s.email].filter(Boolean).join(' · ') || '—' }, { header: 'Address', cell: (s) => s.address || '—' }, { header: 'Status', cell: (s) => <Badge s={s.active ? 'active' : 'inactive'} /> }]} />}</Async>
      {edit && <SupplierForm s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); q.reload() }} />}
      {view && <Purchases s={view} canEdit={keeper} onEdit={() => { setEdit(view); setView(null) }} onClose={() => setView(null)} />}
    </>
  )
}
function SupplierForm({ s, onClose, onDone }: { s: Supplier | null; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ name: s?.name ?? '', contact_person: s?.contact_person ?? '', phone: s?.phone ?? '', email: s?.email ?? '', address: s?.address ?? '', notes: s?.notes ?? '', active: s?.active ?? true })
  const go = (e: FormEvent) => { e.preventDefault(); run(async () => {
    const row = { name: clean(f.name), contact_person: clean(f.contact_person) || null, phone: clean(f.phone) || null, email: clean(f.email) || null, address: clean(f.address) || null, notes: clean(f.notes) || null, active: f.active }
    if (s) ok(await supabase.from('suppliers').update(row).eq('id', s.id)); else ok(await supabase.from('suppliers').insert(row)); onDone() }, 'Supplier saved') }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal title={s ? 'Edit supplier' : 'Add supplier'} onClose={onClose}><form onSubmit={go} className="space-y-3">
      <Field label="Name"><input className="input" required maxLength={160} value={f.name} onChange={set('name')} /></Field>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Contact person"><input className="input" maxLength={120} value={f.contact_person} onChange={set('contact_person')} /></Field><Field label="Phone"><input className="input" maxLength={40} value={f.phone} onChange={set('phone')} /></Field></div>
      <Field label="Email"><input className="input" type="email" maxLength={254} value={f.email} onChange={set('email')} /></Field>
      <Field label="Address"><input className="input" maxLength={300} value={f.address} onChange={set('address')} /></Field>
      <Field label="Notes"><textarea className="input min-h-16" maxLength={1000} value={f.notes} onChange={set('notes')} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active supplier</label>
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save</button></div></form></Modal>
  )
}
function Purchases({ s, canEdit, onEdit, onClose }: { s: Supplier; canEdit: boolean; onEdit: () => void; onClose: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('stock_movements').select('id, quantity, unit_cost, reference, created_at, materials(name, unit)').eq('supplier_id', s.id).eq('kind', 'receive').order('created_at', { ascending: false }).limit(200)) as unknown as { id: string; quantity: number; unit_cost: number | null; reference: string | null; created_at: string; materials: { name: string; unit: string } | null }[], [s.id])
  const total = (q.data ?? []).reduce((t, x) => t + Number(x.quantity) * Number(x.unit_cost ?? 0), 0)
  return (
    <Modal title={s.name} onClose={onClose} wide><div className="space-y-3 text-sm">
      <p className="text-gray-600">{[s.contact_person, s.phone, s.email, s.address].filter(Boolean).join(' · ') || 'No contact details yet'}</p>
      {s.notes && <p className="rounded-lg bg-brand-grey p-2.5">{s.notes}</p>}
      <h3 className="font-semibold">Purchase records {q.data ? <span className="font-normal text-gray-500">· total GHS {total.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> : null}</h3>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="Nothing received from this supplier yet" />}>{(d) => <Table rows={d} cols={[{ header: 'Date', cell: (x) => date(x.created_at) }, { header: 'Material', cell: (x) => x.materials?.name ?? '—' },
        { header: 'Quantity', cell: (x) => `${n(x.quantity)} ${x.materials?.unit ?? ''}` }, { header: 'Unit cost', cell: (x) => (x.unit_cost == null ? '—' : `GHS ${x.unit_cost}`) }, { header: 'Reference', cell: (x) => x.reference || '—' }]} />}</Async>
      {canEdit && <div className="flex justify-end"><button className="btn-ghost" onClick={onEdit}>Edit supplier</button></div>}</div></Modal>
  )
}

function SitesTab({ a }: { a: Access }) {
  const q = useSites(); const [edit, setEdit] = useState<Site | 'new' | null>(null)
  const alloc = useQuery(async () => ok(await supabase.from('stock_movements').select('site_id, quantity, kind, materials(name, unit)').in('kind', ['issue', 'return']).not('site_id', 'is', null).limit(5000)) as unknown as { site_id: string; quantity: number; kind: string; materials: { name: string; unit: string } | null }[], [])
  const per = useMemo(() => { const o: Record<string, Record<string, { qty: number; unit: string }>> = {}; for (const x of alloc.data ?? []) { const s = (o[x.site_id] ??= {}); const k = x.materials?.name ?? '?'; (s[k] ??= { qty: 0, unit: x.materials?.unit ?? '' }).qty += -Number(x.quantity) } return o }, [alloc.data])
  return (
    <>
      {a.manager && <div className="mb-3 flex justify-end"><button className="btn-primary" onClick={() => setEdit('new')}><Plus size={16} />Add site</button></div>}
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No sites yet" text="Add the construction sites or projects materials go to." />}>{(d) => <Table rows={d} onRow={a.manager ? setEdit : undefined} cols={[
        { header: 'Site', cell: (s) => <div><p className="font-semibold">{s.name}</p><p className="text-xs text-gray-500">{s.location}</p></div> }, { header: 'Status', cell: (s) => <Badge s={s.status === 'active' ? 'active' : s.status} /> },
        { header: 'Materials at site (issued less returned)', cell: (s) => <span className="text-xs">{Object.entries(per[s.id] ?? {}).filter(([, v]) => v.qty > 0).map(([k, v]) => `${k} ${n(v.qty)} ${v.unit}`).join(' · ') || '—'}</span> }]} />}</Async>
      {edit && <SiteForm s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); q.reload() }} />}
    </>
  )
}
function SiteForm({ s, onClose, onDone }: { s: Site | null; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const [f, setF] = useState({ name: s?.name ?? '', location: s?.location ?? '', status: s?.status ?? 'active', notes: s?.notes ?? '' })
  const go = (e: FormEvent) => { e.preventDefault(); run(async () => { const row = { name: clean(f.name), location: clean(f.location) || null, status: f.status, notes: clean(f.notes) || null }
    if (s) ok(await supabase.from('work_sites').update(row).eq('id', s.id)); else ok(await supabase.from('work_sites').insert(row)); onDone() }, 'Site saved') }
  return (
    <Modal title={s ? 'Edit site' : 'Add site'} onClose={onClose} small><form onSubmit={go} className="space-y-3">
      <Field label="Site or project name"><input className="input" required maxLength={160} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Location"><input className="input" maxLength={300} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
      <Field label="Status"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="active">Active</option><option value="on_hold">On hold</option><option value="completed">Completed</option></select></Field>
      <Field label="Notes"><input className="input" maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save</button></div></form></Modal>
  )
}

// ---------------------------------------------------------------- reports
function ReportsTab() {
  const [from, setFrom] = useState(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)); const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10))
  const stock = useQuery(async () => ok(await supabase.from('material_stock').select('*').order('name')) as Stock[], [])
  const mv = useQuery(async () => ok(await supabase.from('stock_movements').select('kind, quantity, unit_cost, created_at, materials(name, unit), work_sites(name)').gte('created_at', from).lte('created_at', to + 'T23:59:59Z').order('created_at', { ascending: false }).limit(5000)) as unknown as { kind: string; quantity: number; unit_cost: number | null; created_at: string; materials: { name: string; unit: string } | null; work_sites: { name: string } | null }[], [from, to])
  const agg = useMemo(() => {
    const m: Record<string, { unit: string; received: number; issued: number; spent: number }> = {}; const s: Record<string, number> = {}
    for (const x of mv.data ?? []) { const k = x.materials?.name ?? '?'; const r = (m[k] ??= { unit: x.materials?.unit ?? '', received: 0, issued: 0, spent: 0 })
      if (x.kind === 'receive') { r.received += Number(x.quantity); r.spent += Number(x.quantity) * Number(x.unit_cost ?? 0) } if (x.kind === 'issue') { r.issued += -Number(x.quantity); const sk = x.work_sites?.name ?? '?'; s[sk] = (s[sk] ?? 0) + 1 } }
    return { m, s }
  }, [mv.data])
  const low = (stock.data ?? []).filter(lowStock)
  const csv = () => exportCsv(`stock-report-${from}-to-${to}`, [{ header: 'Material', get: (r: [string, { unit: string; received: number; issued: number; spent: number }]) => r[0] }, { header: 'Unit', get: (r) => r[1].unit }, { header: 'Received', get: (r) => r[1].received }, { header: 'Issued to sites', get: (r) => r[1].issued }, { header: 'Purchase value (GHS)', get: (r) => Math.round(r[1].spent * 100) / 100 }], Object.entries(agg.m))
  return (
    <div className="space-y-6">
      <section><h2 className="mb-2 flex items-center gap-2 font-semibold"><AlertTriangle size={16} className="text-red-600" />Low-stock alerts</h2>
        <Async q={stock}>{() => low.length === 0 ? <p className="text-sm text-gray-600">Everything is above its alert level.</p> :
          <Table rows={low} cols={[{ header: 'Material', cell: (m) => <b>{m.name}</b> }, { header: 'On hand', cell: (m) => `${n(m.on_hand)} ${m.unit}` }, { header: 'Alert level', cell: (m) => n(m.reorder_level) }, { header: 'Available after approvals', cell: (m) => n(m.available) }]} />}</Async></section>
      <section><div className="mb-2 flex flex-wrap items-end gap-3"><h2 className="font-semibold">Usage and receipts</h2>
        <Field label="From"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><input className="input" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <button className="btn-ghost" onClick={csv} disabled={!Object.keys(agg.m).length}><Download size={16} />CSV</button></div>
        <Async q={mv} empty={() => Object.keys(agg.m).length === 0 && <EmptyState title="No stock movements in this period" />}>{() =>
          <div className="grid gap-4 lg:grid-cols-2"><Table rows={Object.entries(agg.m).map(([k, v]) => ({ id: k, k, ...v }))} cols={[{ header: 'Material', cell: (r) => <b>{r.k}</b> }, { header: 'Received', cell: (r) => `${n(r.received)} ${r.unit}` }, { header: 'Issued (used)', cell: (r) => `${n(r.issued)} ${r.unit}` }, { header: 'Purchased (GHS)', cell: (r) => r.spent.toLocaleString('en-GB', { maximumFractionDigits: 2 }) }]} />
            <Table rows={Object.entries(agg.s).map(([k, v]) => ({ id: k, k, v }))} cols={[{ header: 'Site', cell: (r) => <b>{r.k}</b> }, { header: 'Issues made', cell: (r) => r.v }]} empty={<p className="p-3 text-sm text-gray-500">Nothing issued to sites in this period.</p>} /></div>}</Async></section>
    </div>
  )
}

// ---------------------------------------------------------------- who is a storekeeper / supervisor
function TeamTab() {
  const staff = useStaff(); const { session } = useAuth(); const { run, busy } = useAction()
  const q = useQuery(async () => ok(await supabase.from('store_members').select('user_id, kind')) as { user_id: string; kind: string }[], [])
  const has = (u: string, k: string) => (q.data ?? []).some((m) => m.user_id === u && m.kind === k)
  const toggle = (u: string, k: string, on: boolean) => run(async () => { if (on) ok(await supabase.from('store_members').insert({ user_id: u, kind: k, created_by: session!.user.id })); else ok(await supabase.from('store_members').delete().eq('user_id', u).eq('kind', k)); q.reload() })
  const people = (staff.data ?? []).filter((s) => s.status === 'active')
  return (
    <div className="space-y-2"><p className="text-sm text-gray-600">Managers (Super Administrator, Administrator, Project Manager) can do everything. Choose who works in the store and who may request materials for their sites.</p>
      <Async q={q}>{() => <Table rows={people} cols={[{ header: 'Staff member', cell: (s) => <div><p className="font-semibold">{s.full_name}</p><p className="text-xs text-gray-500">{s.job_title || label(s.role)}</p></div> },
        { header: 'Storekeeper', cell: (s) => <input type="checkbox" disabled={busy} checked={has(s.id, 'storekeeper')} onChange={(e) => toggle(s.id, 'storekeeper', e.target.checked)} aria-label={`${s.full_name} is a storekeeper`} /> },
        { header: 'Site supervisor', cell: (s) => <input type="checkbox" disabled={busy} checked={has(s.id, 'supervisor')} onChange={(e) => toggle(s.id, 'supervisor', e.target.checked)} aria-label={`${s.full_name} is a site supervisor`} /> }]} />}</Async></div>
  )
}

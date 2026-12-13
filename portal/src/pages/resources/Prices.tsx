import { useState, type FormEvent } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Async, Badge, EmptyState, Field, Modal, Table, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean } from '../../lib/format'
import { money, type PriceItem } from '../../lib/resources'

// The approved prices behind every price list. Accountants can edit (an edit goes back to draft); administrators approve.
export default function Prices({ isAdmin, onChanged }: { isAdmin: boolean; onChanged: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('br_price_items').select('*').order('category').order('sort_order')) as PriceItem[], [])
  const [edit, setEdit] = useState<PriceItem | 'new' | null>(null); const { run } = useAction(); const { confirm } = useFeedback()
  const done = () => { q.reload(); onChanged() }
  return (<>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">Only <b>approved</b> prices appear in price lists. Changing an approved price sends it back to draft until an administrator approves it. Land prices come from the land list under Website.</p>
      <button className="btn-primary" onClick={() => setEdit('new')}><Plus size={16} />Add price</button></div>
    <Async q={q}>{(rows) => <Table rows={rows} onRow={setEdit} empty={<EmptyState title="No prices yet" />} cols={[
      { header: 'Category', cell: (r) => r.category }, { header: 'Item', cell: (r) => <b>{r.name}</b> }, { header: 'Unit', cell: (r) => r.unit ?? '' },
      { header: 'Price', cell: (r) => money(r.amount, r.currency), className: 'text-right' }, { header: 'Status', cell: (r) => <Badge s={r.status} /> },
      { header: '', cell: (r) => <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        {isAdmin && r.status !== 'approved' && <button className="btn-ghost !py-1" onClick={async () => { if (await run(async () => { ok(await supabase.from('br_price_items').update({ status: 'approved' }).eq('id', r.id)) }, 'Approved')) done() }}><Check size={14} />Approve</button>}
        {isAdmin && <button aria-label="Delete" className="rounded p-1.5 text-red-600 hover:bg-red-50" onClick={async () => { if (await confirm({ title: `Delete "${r.name}"?`, action: 'Delete', danger: true })) { await run(async () => { ok(await supabase.from('br_price_items').delete().eq('id', r.id)) }, 'Deleted'); done() } }}><Trash2 size={14} /></button>}</span> }]} />}</Async>
    {edit && <PriceForm item={edit === 'new' ? null : edit} cats={Array.from(new Set((q.data ?? []).map((x) => x.category)))} isAdmin={isAdmin} onClose={() => setEdit(null)} onDone={() => { setEdit(null); done() }} />}
  </>)
}

function PriceForm({ item, cats, isAdmin, onClose, onDone }: { item: PriceItem | null; cats: string[]; isAdmin: boolean; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction()
  const [f, setF] = useState({ category: item?.category ?? '', name: item?.name ?? '', description: item?.description ?? '', unit: item?.unit ?? '', currency: item?.currency ?? 'GHS', amount: item?.amount == null ? '' : String(item.amount), approve: item?.status === 'approved' })
  const submit = async (e: FormEvent) => { e.preventDefault()
    const d = await run(async () => {
      const amount = f.amount.trim() === '' ? null : Number(f.amount); if (amount != null && (!Number.isFinite(amount) || amount < 0)) throw new Error('Enter a valid price, or leave it empty for "On request".')
      const body = { category: clean(f.category), name: clean(f.name), description: clean(f.description) || null, unit: clean(f.unit) || null, currency: f.currency, amount, status: isAdmin && f.approve ? 'approved' : 'draft' }
      const r = item ? await supabase.from('br_price_items').update(body).eq('id', item.id) : await supabase.from('br_price_items').insert(body); if (r.error) throw r.error
    }, 'Saved'); if (d) onDone() }
  return <Modal title={item ? 'Edit price' : 'Add price'} onClose={onClose} small><form onSubmit={submit} className="space-y-3">
    <Field label="Category"><input className="input" required list="price-cats" maxLength={60} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /><datalist id="price-cats">{cats.map((c) => <option key={c} value={c} />)}</datalist></Field>
    <Field label="Item"><input className="input" required maxLength={160} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
    <Field label="Details"><input className="input" maxLength={400} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
    <div className="grid grid-cols-3 gap-3"><Field label="Unit"><input className="input" maxLength={60} placeholder="per month" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field>
      <Field label="Currency"><select className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{['GHS', 'USD', 'EUR', 'GBP'].map((c) => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Price" hint="Empty = on request"><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field></div>
    {isAdmin ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.approve} onChange={(e) => setF({ ...f, approve: e.target.checked })} />Approved (shown in price lists)</label> : <p className="text-xs text-gray-500">Saved as a draft. An administrator approves it before it appears in price lists.</p>}
    <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save</button></div></form></Modal>
}

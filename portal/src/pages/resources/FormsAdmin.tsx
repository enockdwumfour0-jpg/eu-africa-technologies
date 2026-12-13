import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Download, Plus, Save, Trash2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Async, Badge, EmptyState, Field, Modal, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { dateTime } from '../../lib/format'
import { exportCsv } from '../../lib/export'
import { FIELD_TYPES, FORM_TEMPLATES, ROUTES, newFieldId, type FormField, type FormTemplate } from '../../lib/resources'
import { Answers, FormFields, type FormRow, type SubRow } from './FormFill'
import { History } from './Documents'

const AUD = [['client', 'Clients'], ['agent', 'Agents'], ['staff', 'Staff']] as const
const NOTIFY = [['admin', 'Administrators'], ['project_manager', 'Project managers'], ['accountant', 'Accountants'], ['support_officer', 'Support officers']] as const

export default function FormsAdmin({ uid }: { uid: string }) {
  const [tab, setTab] = useState('forms')
  const q = useQuery(async () => {
    const [f, s, p] = await Promise.all([supabase.from('br_forms').select('*').order('updated_at', { ascending: false }), supabase.from('br_form_submissions').select('*').order('created_at', { ascending: false }).limit(500), supabase.from('profiles').select('id,full_name,email')])
    return { forms: ok(f) as FormRow[], subs: ok(s) as SubRow[], people: new Map((ok(p) as { id: string; full_name: string | null; email: string }[]).map((x) => [x.id, x.full_name || x.email])) }
  }, [])
  const [edit, setEdit] = useState<FormRow | null>(null); const [pick, setPick] = useState(false); const [rev, setRev] = useState<SubRow | null>(null)
  const pending = q.data?.subs.filter((s) => s.status === 'submitted').length ?? 0
  return (<>
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'forms', label: 'Forms' }, { id: 'subs', label: 'Submissions', count: pending || undefined }]} />
    <Async q={q}>{({ forms, subs, people }) => tab === 'forms' ? (<>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-gray-600">Build a form once, choose who can fill it, whether it needs approval, and where the answers go.</p><button className="btn-primary" onClick={() => setPick(true)}><Plus size={16} />New form</button></div>
      <Table rows={forms} onRow={setEdit} empty={<EmptyState title="No forms yet" text="Start from a template such as Client application or Agent registration." />} cols={[
        { header: 'Form', cell: (r) => <b>{r.title}</b> }, { header: 'For', cell: (r) => r.audience.join(', ') || '—' }, { header: 'Approval', cell: (r) => (r.requires_approval ? 'Required' : 'Not needed') },
        { header: 'Goes to', cell: (r) => ROUTES.find((x) => x.v === r.route_to)?.l ?? r.route_to }, { header: 'Status', cell: (r) => <Badge s={r.published ? 'published' : 'draft'} /> }, { header: 'Submissions', cell: (r) => subs.filter((s) => s.form_id === r.id).length }]} />
    </>) : (<>
      <div className="mb-3 flex justify-end"><button className="btn-ghost" onClick={() => exportCsv('form-submissions', [{ header: 'Form', get: (r: SubRow) => r.form_title }, { header: 'From', get: (r) => people.get(r.submitted_by) ?? '' }, { header: 'Status', get: (r) => r.status }, { header: 'Sent', get: (r) => dateTime(r.created_at) }, { header: 'Routed to', get: (r) => r.routed_to ?? '' }], subs)}><Download size={16} />Export list</button></div>
      <Table rows={subs} onRow={setRev} empty={<EmptyState title="No submissions yet" />} cols={[{ header: 'Form', cell: (r) => <b>{r.form_title}</b> }, { header: 'From', cell: (r) => people.get(r.submitted_by) ?? '' }, { header: 'Sent', cell: (r) => dateTime(r.created_at) }, { header: 'Status', cell: (r) => <Badge s={r.status} /> }, { header: 'Routed to', cell: (r) => r.routed_to ?? '—' }]} />
      {rev && <Review sub={rev} form={forms.find((f) => f.id === rev.form_id)} from={people.get(rev.submitted_by) ?? ''} onClose={() => setRev(null)} onDone={() => { setRev(null); q.reload() }} />}
    </>)}</Async>
    {pick && <Pick onClose={() => setPick(false)} uid={uid} onDone={(f) => { setPick(false); q.reload(); setEdit(f) }} />}
    {edit && <Builder form={edit} uid={uid} onClose={() => { setEdit(null); q.reload() }} />}
  </>)
}

function Pick({ uid, onClose, onDone }: { uid: string; onClose: () => void; onDone: (f: FormRow) => void }) {
  const { run, busy } = useAction(); const [key, setKey] = useState('client'); const [title, setTitle] = useState('')
  const saved = useQuery(async () => ok(await supabase.from('br_templates').select('*').eq('kind', 'form').eq('active', true)) as { id: string; name: string; description: string | null; config: FormTemplate }[], [])
  const sv = saved.data?.find((x) => x.id === key); const t = FORM_TEMPLATES.find((x) => x.key === key)
  const make = () => run(async () => {
    const src = sv ? sv.config : t!
    const r = await supabase.from('br_forms').insert({ title: title.trim() || (sv?.name ?? t!.name), description: t?.description ?? sv?.description ?? null, template_key: sv ? null : key, fields: src.fields, audience: src.audience, requires_approval: src.requires_approval, route_to: src.route_to, created_by: uid }).select('*').single()
    if (r.error) throw r.error; onDone(r.data as FormRow)
  })
  return <Modal title="New form" onClose={onClose} small><div className="space-y-3">
    <Field label="Start from"><select className="input" value={key} onChange={(e) => setKey(e.target.value)}><optgroup label="Built in">{FORM_TEMPLATES.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</optgroup>{(saved.data?.length ?? 0) > 0 && <optgroup label="Saved templates">{saved.data!.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}</select></Field>
    <p className="text-xs text-gray-500">{t?.description ?? sv?.description}</p>
    <Field label="Form title" hint="Leave empty to use the template name."><input className="input" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
    <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={make}>Create</button></div></div></Modal>
}

function Builder({ form, uid, onClose }: { form: FormRow; uid: string; onClose: () => void }) {
  const { run, busy } = useAction(); const { confirm, toast } = useFeedback()
  const [f, setF] = useState<FormRow>(form); const [tab, setTab] = useState<'build' | 'preview' | 'history'>('build')
  const [pv, setPv] = useState<Record<string, string>>({}); const [pf, setPf] = useState<Record<string, File | undefined>>({})
  const route = ROUTES.find((r) => r.v === f.route_to)!
  const set = (p: Partial<FormRow>) => setF({ ...f, ...p })
  const setField = (i: number, p: Partial<FormField>) => set({ fields: f.fields.map((x, j) => (j === i ? { ...x, ...p } : x)) })
  const move = (i: number, d: number) => { const a = [...f.fields]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set({ fields: a }) }
  const mapIds = useMemo(() => route.maps, [route])
  const save = (extra: Partial<FormRow> = {}) => run(async () => {
    const n = { ...f, ...extra }
    if (n.fields.some((x) => !x.label.trim())) throw new Error('Every field needs a label.')
    const r = await supabase.from('br_forms').update({ title: n.title, description: n.description, fields: n.fields, audience: n.audience, requires_approval: n.requires_approval, route_to: n.route_to, route_config: n.route_config, published: n.published }).eq('id', f.id).select('*').single()
    if (r.error) throw r.error; setF(r.data as FormRow)
  }, 'Saved')
  const asTemplate = () => run(async () => { const name = window.prompt('Template name', f.title); if (!name) return; ok(await supabase.from('br_templates').insert({ kind: 'form', name: name.slice(0, 120), description: f.description, config: { fields: f.fields, audience: f.audience, requires_approval: f.requires_approval, route_to: f.route_to }, created_by: uid })) }, 'Saved as a template')
  const remove = async () => { if (await confirm({ title: `Delete "${f.title}"?`, text: 'All submissions to this form are deleted too.', action: 'Delete', danger: true })) { await run(async () => { ok(await supabase.from('br_forms').delete().eq('id', f.id)) }, 'Deleted'); onClose() } }
  return <Modal wide title={f.title || 'Form'} onClose={onClose}>
    <div className="mb-3 flex flex-wrap items-center gap-2"><Badge s={f.published ? 'published' : 'draft'} /><span className="text-xs text-gray-500">Version {f.version}</span><div className="flex-1" />
      <button className="btn-ghost" onClick={asTemplate}>Save as template</button><button className="btn-primary" disabled={busy} onClick={() => save()}><Save size={16} />Save</button></div>
    <div className="mb-3 flex gap-1 border-b border-gray-200">{(['build', 'preview', 'history'] as const).map((x) => <button key={x} onClick={() => setTab(x)} className={`border-b-2 px-3 py-2 text-sm font-semibold ${tab === x ? 'border-brand-green text-brand-green' : 'border-transparent text-gray-500'}`}>{x === 'build' ? 'Build' : x === 'preview' ? 'Preview' : 'Version history'}</button>)}</div>
    {tab === 'preview' && <div className="mx-auto max-w-2xl rounded-lg border border-gray-200 p-4"><h2 className="mb-1 font-display text-lg font-semibold">{f.title}</h2><p className="mb-3 text-sm text-gray-600">{f.description}</p><FormFields fields={f.fields} values={pv} setValues={setPv} files={pf} setFiles={setPf} /></div>}
    {tab === 'history' && <History entity="form" id={f.id} current={f.version} onRestore={(s) => { set({ title: s.title, description: s.description, fields: s.fields, requires_approval: s.requires_approval, route_to: s.route_to, route_config: s.route_config }); setTab('build'); toast('Restored into the builder. Press Save to keep it.') }} />}
    {tab === 'build' && <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Title"><input className="input" value={f.title} maxLength={160} onChange={(e) => set({ title: e.target.value })} /></Field><Field label="Description"><input className="input" value={f.description ?? ''} maxLength={1000} onChange={(e) => set({ description: e.target.value })} /></Field></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <fieldset><legend className="mb-1 text-sm font-semibold text-gray-700">Who can fill it</legend><div className="flex flex-wrap gap-3">{AUD.map(([v, l]) => <label key={v} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.audience.includes(v)} onChange={(e) => set({ audience: e.target.checked ? [...f.audience, v] : f.audience.filter((x) => x !== v) })} />{l}</label>)}</div></fieldset>
        <div className="space-y-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.requires_approval} onChange={(e) => set({ requires_approval: e.target.checked })} />An administrator must approve it</label><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.published} onChange={(e) => set({ published: e.target.checked })} />Published (open for people to fill)</label></div>
        <Field label="When submitted / approved, send the answers to" hint={route.hint}><select className="input" value={f.route_to} onChange={(e) => set({ route_to: e.target.value })}>{ROUTES.map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}</select></Field></div>
      {f.route_to === 'notify' && <fieldset><legend className="mb-1 text-sm font-semibold text-gray-700">Notify</legend><div className="flex flex-wrap gap-3">{NOTIFY.map(([v, l]) => { const cur: string[] = f.route_config.roles ?? ['admin']; return <label key={v} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={cur.includes(v)} onChange={(e) => set({ route_config: { ...f.route_config, roles: e.target.checked ? [...cur, v] : cur.filter((x) => x !== v) } })} />{l}</label> })}</div><p className="mt-1 text-xs text-gray-500">Super administrators are always included.</p></fieldset>}
      <div className="space-y-2"><h3 className="text-sm font-semibold text-gray-700">Fields</h3>
        {f.fields.map((x, i) => <div key={x.id} className="rounded-lg border border-gray-200 p-3"><div className="grid gap-2 sm:grid-cols-12">
          <input className="input sm:col-span-5" aria-label="Label" value={x.label} maxLength={200} onChange={(e) => setField(i, { label: e.target.value })} />
          <select className="input sm:col-span-3" aria-label="Type" value={x.type} onChange={(e) => setField(i, { type: e.target.value as FormField['type'] })}>{FIELD_TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}</select>
          {x.type !== 'heading' && x.type !== 'note' && <label className="flex items-center gap-1.5 text-sm sm:col-span-2"><input type="checkbox" checked={!!x.required} onChange={(e) => setField(i, { required: e.target.checked })} />Required</label>}
          <span className="flex justify-end gap-1 sm:col-span-2"><button aria-label="Move up" className="rounded p-1.5 hover:bg-gray-100" onClick={() => move(i, -1)}><ArrowUp size={14} /></button><button aria-label="Move down" className="rounded p-1.5 hover:bg-gray-100" onClick={() => move(i, 1)}><ArrowDown size={14} /></button><button aria-label="Remove field" className="rounded p-1.5 text-red-600 hover:bg-red-50" onClick={() => set({ fields: f.fields.filter((_, j) => j !== i) })}><X size={14} /></button></span></div>
          {x.type === 'select' && <input className="input mt-2" placeholder="Choices, separated by commas" value={(x.options ?? []).join(', ')} onChange={(e) => setField(i, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })} />}
          {x.type !== 'heading' && x.type !== 'note' && <div className="mt-2 grid gap-2 sm:grid-cols-2"><input className="input" placeholder="Help text (optional)" value={x.help ?? ''} onChange={(e) => setField(i, { help: e.target.value })} />
            {mapIds.length > 0 && <select className="input" aria-label="Save this answer as" value={x.map ?? ''} onChange={(e) => setField(i, { map: e.target.value || undefined })}><option value="">Not sent to {route.l.toLowerCase()}</option>{mapIds.map((m) => <option key={m} value={m}>Send as: {m.replace(/_/g, ' ')}</option>)}</select>}</div>}
        </div>)}
        <button className="btn-ghost" onClick={() => set({ fields: [...f.fields, { id: newFieldId(), label: 'New question', type: 'text' }] })}><Plus size={14} />Add field</button></div>
      <div className="flex items-center justify-between border-t pt-3"><button className="btn-ghost text-red-600" onClick={remove}><Trash2 size={16} />Delete form</button>{!f.published && <p className="text-xs text-gray-500">Not published yet. Nobody else can see it.</p>}</div>
    </div>}
  </Modal>
}

function Review({ sub, form, from, onClose, onDone }: { sub: SubRow; form: FormRow | undefined; from: string; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const [note, setNote] = useState('')
  const decide = (status: 'approved' | 'rejected') => run(async () => {
    const r = await supabase.from('br_form_submissions').update({ status, review_note: note.trim() || null }).eq('id', sub.id); if (r.error) throw r.error
  }, status === 'approved' ? 'Approved' : 'Rejected').then((okd) => okd && onDone())
  return <Modal wide title={sub.form_title} onClose={onClose}>
    <p className="mb-2 text-sm text-gray-600">From <b>{from}</b>, {dateTime(sub.created_at)} · <Badge s={sub.status} />{sub.routed_to && <span> · sent to {sub.routed_to}</span>}</p>
    <Answers form={form} sub={sub} />
    {sub.status === 'submitted' ? <div className="mt-4 space-y-2"><Field label="Note to the sender (optional)"><input className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex justify-end gap-2"><button className="btn-ghost text-red-600" disabled={busy} onClick={() => decide('rejected')}><X size={16} />Reject</button><button className="btn-primary" disabled={busy} onClick={() => decide('approved')}><Check size={16} />Approve{form && form.route_to !== 'none' ? ' and send' : ''}</button></div></div>
      : sub.review_note && <p className="mt-3 rounded bg-gray-50 p-2 text-sm">Note: {sub.review_note}</p>}
  </Modal>
}

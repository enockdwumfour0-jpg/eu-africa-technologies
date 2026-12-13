import { useState, type FormEvent } from 'react'
import { ClipboardList, FileText, Paperclip } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, ok, useAction, useQuery } from '../../components/ui'
import { dateTime } from '../../lib/format'
import { formatCard } from '../../lib/identity'
import { GHANA_CARD_RE, type FormField, type SubmissionFile } from '../../lib/resources'
import { safeName, signedUrl } from '../../lib/files'

export type FormRow = { id: string; title: string; description: string | null; fields: FormField[]; audience: string[]; requires_approval: boolean; route_to: string; route_config: Record<string, any>; published: boolean; version: number }
export type SubRow = { id: string; form_id: string; form_title: string; form_version: number; submitted_by: string; data: Record<string, string>; files: SubmissionFile[]; status: string; review_note: string | null; reviewed_at: string | null; routed_to: string | null; created_at: string }
export const BUCKET = 'business-resources'
const MAX_MB = 15
const OK_TYPES = ['application/pdf', 'image/jpeg', 'image/png']

// Draws the fields of a form. Used for the live preview in the builder and for filling it in.
export function FormFields({ fields, values, setValues, files, setFiles, disabled }: { fields: FormField[]; values: Record<string, string>; setValues: (v: Record<string, string>) => void; files: Record<string, File | undefined>; setFiles: (f: Record<string, File | undefined>) => void; disabled?: boolean }) {
  const set = (id: string, v: string) => setValues({ ...values, [id]: v })
  return <div className="space-y-4">{fields.map((f) => {
    const req = f.required ? ' *' : ''
    if (f.type === 'heading') return <h3 key={f.id} className="border-b border-gray-200 pb-1 pt-2 font-display font-semibold text-brand-green">{f.label}</h3>
    if (f.type === 'note') return <p key={f.id} className="rounded bg-amber-50 p-3 text-sm text-amber-900">{f.label}</p>
    const common = { disabled, required: f.required, id: 'ff-' + f.id }
    return <Field key={f.id} label={f.label + req} hint={f.help}>
      {f.type === 'textarea' ? <textarea className="input min-h-[5rem]" {...common} maxLength={2000} value={values[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)} />
        : f.type === 'select' ? <select className="input" {...common} value={values[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)}><option value="">Choose…</option>{(f.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
        : f.type === 'checkbox' ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={disabled} checked={values[f.id] === 'yes'} onChange={(e) => set(f.id, e.target.checked ? 'yes' : '')} />Yes</label>
        : f.type === 'file' ? <input type="file" className="input" disabled={disabled} accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFiles({ ...files, [f.id]: e.target.files?.[0] })} />
        : f.type === 'ghana_card' ? <input className="input" {...common} placeholder="GHA-000000000-0" maxLength={15} autoComplete="off" value={values[f.id] ?? ''} onChange={(e) => set(f.id, formatCard(e.target.value))} />
        : <input className="input" {...common} type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text'} maxLength={300} value={values[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)} />}
    </Field>
  })}</div>
}

function Fill({ form, onClose, onDone }: { form: FormRow; onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const uid = session!.user.id; const { run, busy } = useAction()
  const [values, setValues] = useState<Record<string, string>>({}); const [files, setFiles] = useState<Record<string, File | undefined>>({})
  const submit = async (e: FormEvent) => { e.preventDefault()
    const d = await run(async () => {
      for (const f of form.fields) {
        if (f.type === 'ghana_card' && values[f.id] && !GHANA_CARD_RE.test(values[f.id])) throw new Error('The Ghana Card number must look like GHA-000000000-0.')
        const file = files[f.id]; if (f.type === 'file' && file) { if (!OK_TYPES.includes(file.type)) throw new Error('Attach a PDF, JPG or PNG file.'); if (file.size > MAX_MB * 1048576) throw new Error(`Files must be under ${MAX_MB} MB.`) }
      }
      const up: SubmissionFile[] = []
      for (const f of form.fields) { const file = files[f.id]; if (f.type === 'file' && file) { const path = `forms/${uid}/${crypto.randomUUID()}-${safeName(file.name)}`; const r = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type }); if (r.error) throw r.error; up.push({ field: f.id, path, name: file.name }) } }
      const data: Record<string, string> = {}; for (const f of form.fields) if (values[f.id]?.trim()) data[f.id] = values[f.id].trim()
      const r = await supabase.from('br_form_submissions').insert({ form_id: form.id, form_title: form.title, submitted_by: uid, data, files: up })
      if (r.error) { if (up.length) await supabase.storage.from(BUCKET).remove(up.map((u) => u.path)); throw new Error(r.error.message) }
    }, form.requires_approval ? 'Submitted. An administrator will review it.' : 'Submitted. Thank you.'); if (d) onDone() }
  return <Modal title={form.title} onClose={onClose} wide><form onSubmit={submit} className="space-y-4">
    {form.description && <p className="text-sm text-gray-600">{form.description}</p>}
    <FormFields fields={form.fields} values={values} setValues={setValues} files={files} setFiles={setFiles} />
    <p className="text-xs text-gray-500">Your details are used to process this form in line with our Privacy Policy and the Data Protection Act, 2012 (Act 843). Only you and EU-AFRIC administrators can see your answers.</p>
    <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Submit</button></div></form></Modal>
}

// What I can fill in, and what I have already sent.
export default function FormFill() {
  const { session } = useAuth(); const uid = session!.user.id
  const q = useQuery(async () => {
    const [f, s] = await Promise.all([supabase.from('br_forms').select('*').eq('published', true).order('title'), supabase.from('br_form_submissions').select('*').eq('submitted_by', uid).order('created_at', { ascending: false })])
    return { forms: ok(f) as FormRow[], subs: ok(s) as SubRow[] }
  }, [uid])
  const [open, setOpen] = useState<FormRow | null>(null); const [view, setView] = useState<SubRow | null>(null)
  return (<Async q={q}>{({ forms, subs }) => (<div className="space-y-6">
    <section><h2 className="mb-2 font-semibold">Forms for you</h2>
      {forms.length === 0 ? <EmptyState title="No forms are open to you right now" /> : <div className="grid gap-3 sm:grid-cols-2">{forms.map((f) => (
        <button key={f.id} onClick={() => setOpen(f)} className="card flex items-start gap-3 text-left hover:border-brand-green"><ClipboardList className="mt-0.5 flex-none text-brand-green" size={20} /><span><b className="block">{f.title}</b><span className="text-sm text-gray-600">{f.description}</span></span></button>))}</div>}</section>
    <section><h2 className="mb-2 font-semibold">My submissions</h2>
      {subs.length === 0 ? <p className="text-sm text-gray-500">You have not submitted any forms yet.</p> : <div className="space-y-2">{subs.map((s) => (
        <button key={s.id} onClick={() => setView(s)} className="card flex w-full items-center justify-between text-left"><span><b>{s.form_title}</b><span className="block text-xs text-gray-500">{dateTime(s.created_at)}</span></span><Badge s={s.status} /></button>))}</div>}</section>
    {open && <Fill form={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); q.reload() }} />}
    {view && <Modal title={view.form_title} onClose={() => setView(null)} small><div className="space-y-2 text-sm"><Badge s={view.status} />{view.review_note && <p className="rounded bg-gray-50 p-2">Note from the reviewer: {view.review_note}</p>}<p className="text-gray-500">Sent {dateTime(view.created_at)}</p></div></Modal>}
  </div>)}</Async>)
}

// Answers with their labels, and the attached files (administrators and the owner only).
export function Answers({ form, sub }: { form: FormRow | undefined; sub: SubRow }) {
  const open = async (p: string) => { window.open(await signedUrl(BUCKET, p), '_blank', 'noopener') }
  const fields = form?.fields ?? Object.keys(sub.data).map((id) => ({ id, label: id, type: 'text' as const }))
  return <dl className="divide-y divide-gray-100 text-sm">{fields.filter((f) => f.type !== 'heading' && f.type !== 'note' && f.type !== 'file').map((f) => <div key={f.id} className="grid gap-1 py-2 sm:grid-cols-3"><dt className="text-gray-500">{f.label}</dt><dd className="sm:col-span-2 whitespace-pre-line font-medium">{sub.data[f.id] || '—'}</dd></div>)}
    {sub.files.length > 0 && <div className="py-2"><dt className="mb-1 text-gray-500">Attached files</dt>{sub.files.map((f) => <button key={f.path} className="mr-2 inline-flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs hover:bg-gray-50" onClick={() => open(f.path)}><Paperclip size={12} /><FileText size={12} />{f.name}</button>)}</div>}</dl>
}

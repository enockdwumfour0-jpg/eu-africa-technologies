import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Download, Send, Sparkles, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, dateTime, label } from '../../lib/format'
import { callFn, today } from '../../lib/invoke'
import { useStaff } from '../../lib/hooks'
import { ROLE_LABEL, STAFF_ROLES, type Role } from '../../lib/roles'
import { exportPdf } from '../../lib/export'

type Conv = { id: string; title: string; updated_at: string }
type Msg = { id: string; role: string; content: string; created_at: string; blocked_reason?: string | null }
type Report = { id: string; title: string; report_type: string; status: string; summary: string | null; content: ReportContent | null; error: string | null; created_at: string; period_start: string | null; period_end: string | null }
type ReportContent = { metrics: Record<string, unknown>; narrative: { summary?: string; highlights?: string[]; risks?: string[]; recommendations?: string[] } | null; skipped?: string[]; note?: string; period?: { from: string; to: string } }
type Rule = { role: string; capability: string; allowed: boolean; scope: string }
type Denial = { id: string; user_id: string | null; capability: string; requested_action: string | null; reason: string | null; created_at: string }

const CAPS: [string, string][] = [['read_attendance', 'Read attendance'], ['read_leave', 'Read leave'], ['read_field_ops', 'Read field operations'], ['read_drive', 'Search Drive'], ['read_finance', 'Read finance'], ['read_materials', 'Read materials stock'],
  ['run_workflow', 'Start workflows'], ['send_email', 'Draft email'], ['create_calendar_event', 'Create calendar events'], ['generate_report', 'Generate analyst reports']]

export default function AiHub() {
  const { role } = useAuth(); const admin = role === 'super_admin' || role === 'admin'
  const [tab, setTab] = useState('assistant')
  return (
    <>
      <PageHeader title="AI" sub="The assistant answers questions and drafts work. The analyst writes reports. Both can only use what your role allows." />
      <Tabs tabs={[{ id: 'assistant', label: 'Assistant' }, { id: 'analyst', label: 'Analyst reports' }, ...(admin ? [{ id: 'access', label: 'Access control' }] : [])]} value={tab} onChange={setTab} />
      {tab === 'assistant' && <Assistant />}
      {tab === 'analyst' && <Analyst />}
      {tab === 'access' && admin && <Access />}
    </>
  )
}

function Assistant() {
  const [cur, setCur] = useState<string | null>(null); const [text, setText] = useState(''); const [pending, setPending] = useState<string | null>(null); const [notes, setNotes] = useState<string[]>([])
  const { toast, confirm } = useFeedback(); const end = useRef<HTMLDivElement>(null)
  const convs = useQuery(async () => ok(await supabase.from('ai_conversations').select('id, title, updated_at').eq('archived', false).order('updated_at', { ascending: false }).limit(50)) as Conv[], [])
  const msgs = useQuery(async () => cur ? ok(await supabase.from('ai_messages').select('id, role, content, created_at, blocked_reason').eq('conversation_id', cur).in('role', ['user', 'assistant']).order('created_at')) as Msg[] : [], [cur])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs.data, pending])
  const send = async (e: FormEvent) => {
    e.preventDefault(); const m = clean(text); if (!m || pending) return
    setText(''); setPending(m); setNotes([])
    try {
      const r = await callFn<{ conversation_id: string; denied: string[] }>('ai-chat', { conversation_id: cur, message: m })
      if (r.denied?.length) setNotes(r.denied.map((d) => `Your role cannot use: ${label(d)}`))
      if (!cur) setCur(r.conversation_id); else msgs.reload(); convs.reload()
    } catch (err) { toast((err as Error).message, 'err'); setText(m) }
    finally { setPending(null); msgs.reload() }
  }
  const del = async (c: Conv) => { if (!(await confirm({ title: 'Delete this conversation?', action: 'Delete', danger: true }))) return; await supabase.from('ai_conversations').delete().eq('id', c.id); if (cur === c.id) setCur(null); convs.reload() }
  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
      <aside className="card !p-2">
        <button className="btn-ghost mb-2 w-full" onClick={() => { setCur(null); setNotes([]) }}><Sparkles size={15} />New chat</button>
        <ul className="max-h-[60vh] space-y-0.5 overflow-y-auto">{(convs.data ?? []).map((c) => <li key={c.id} className={`group flex items-center justify-between rounded-lg px-2 py-1.5 text-sm ${cur === c.id ? 'bg-brand-green/10 font-semibold' : 'hover:bg-gray-50'}`}>
          <button className="min-w-0 flex-1 truncate text-left" onClick={() => setCur(c.id)}>{c.title}</button><button className="p-1 text-gray-400 opacity-0 hover:text-red-600 group-hover:opacity-100 focus:opacity-100" aria-label="Delete conversation" onClick={() => del(c)}><Trash2 size={14} /></button></li>)}</ul>
      </aside>
      <section className="card flex h-[70vh] flex-col !p-0">
        <div className="chat-wall flex-1 space-y-3 overflow-y-auto rounded-t-xl p-4">
          {!cur && !pending && <EmptyState title="Ask the assistant" text="Try: “Who was late this week?”, “Which field tasks are overdue?”, “Draft an email to … about …”." icon={<Sparkles size={32} />} />}
          {(msgs.data ?? []).map((m) => <Bubble key={m.id} mine={m.role === 'user'}>{m.content}</Bubble>)}
          {pending && <><Bubble mine>{pending}</Bubble><Bubble>Thinking…</Bubble></>}
          {notes.map((n) => <p key={n} className="text-center text-xs font-semibold text-red-700">{n}</p>)}
          <div ref={end} />
        </div>
        <form onSubmit={send} className="flex gap-2 border-t p-3"><input className="input" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder="Message the assistant…" aria-label="Message" /><button className="btn-primary" disabled={!text.trim() || !!pending}><Send size={16} /></button></form>
      </section>
    </div>
  )
}
const Bubble = ({ mine, children }: { mine?: boolean; children: ReactNode }) => (
  <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}><p className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm shadow-sm ${mine ? 'bg-brand-green text-white' : 'bg-white text-brand-black'}`}>{children}</p></div>
)

const TYPES = [['attendance', 'Attendance'], ['field_ops', 'Field operations'], ['leave', 'Leave'], ['finance', 'Finance'], ['projects', 'Projects'], ['workflow', 'Workflows'], ['materials', 'Materials and stock'], ['custom', 'Overview (everything I may access)']]
function Analyst() {
  const { session } = useAuth()
  const q = useQuery(async () => ok(await supabase.from('ai_analyst_reports').select('*').order('created_at', { ascending: false }).limit(50)) as Report[], [])
  const [open, setOpen] = useState<Report | null>(null); const [mk, setMk] = useState(false)
  const busy = (q.data ?? []).some((r) => ['queued', 'running'].includes(r.status))
  useEffect(() => { if (!busy) return; const t = setInterval(q.reload, 3000); return () => clearInterval(t) }, [busy])
  void session
  return (
    <>
      <div className="mb-3 flex justify-end"><button className="btn-primary" onClick={() => setMk(true)}><Sparkles size={16} />New report</button></div>
      <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No reports yet" text="Pick a topic and a period; the analyst writes the findings." />}>{(d) =>
        <Table rows={d} onRow={setOpen} cols={[{ header: 'Report', cell: (r) => <div><p className="font-semibold">{r.title}</p><p className="text-xs text-gray-500">{label(r.report_type)}</p></div> }, { header: 'Created', cell: (r) => dateTime(r.created_at) },
          { header: 'Status', cell: (r) => <Badge s={r.status} /> }, { header: 'Summary', cell: (r) => <span className="line-clamp-2 max-w-sm text-xs text-gray-600">{r.error ?? r.summary}</span> }]} />}</Async>
      {mk && <NewReport onClose={() => setMk(false)} onDone={() => { setMk(false); q.reload() }} />}
      {open && <ReportView r={open} onClose={() => setOpen(null)} onDeleted={() => { setOpen(null); q.reload() }} />}
    </>
  )
}

function NewReport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction()
  const [f, setF] = useState({ title: '', type: 'attendance', from: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), to: today(), question: '' })
  const go = (e: FormEvent) => { e.preventDefault(); run(async () => {
    const row = ok(await supabase.from('ai_analyst_reports').insert({ requested_by: session!.user.id, title: clean(f.title) || `${label(f.type)} report`, report_type: f.type, period_start: f.from, period_end: f.to, params: { question: clean(f.question) } }).select('id').single()) as { id: string }
    onDone()
    callFn('ai-analyst', { report_id: row.id }).catch(() => { /* the report row records its own failure */ })
  }, 'Report started: it will appear in a moment') }
  return (
    <Modal title="New analyst report" onClose={onClose}>
      <form onSubmit={go} className="space-y-3">
        <Field label="Title (optional)"><input className="input" maxLength={150} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Topic"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="From"><input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field><Field label="To"><input className="input" type="date" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field></div>
        <Field label="A question for the analyst (optional)"><textarea className="input min-h-16" maxLength={500} value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Generate</button></div>
      </form>
    </Modal>
  )
}

function flat(o: unknown, p = ''): [string, string][] {
  if (o == null) return []
  if (Array.isArray(o)) return o.flatMap((x, i) => flat(x, `${p}[${i + 1}]`))
  if (typeof o === 'object') return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => flat(v, p ? `${p} › ${label(k)}` : label(k)))
  return [[p, String(o)]]
}
function Metric({ v }: { v: unknown }) {
  if (Array.isArray(v) && v.length && typeof v[0] === 'object') {
    const cols = Object.keys(v[0] as object)
    return <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr>{cols.map((c) => <th key={c} className="px-2 py-1 font-semibold text-gray-500">{label(c)}</th>)}</tr></thead><tbody>{v.slice(0, 50).map((r, i) => <tr key={i} className="border-t">{cols.map((c) => <td key={c} className="px-2 py-1">{String((r as Record<string, unknown>)[c] ?? '')}</td>)}</tr>)}</tbody></table></div>
  }
  if (v && typeof v === 'object') return <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">{Object.entries(v as object).map(([k, x]) => <div key={k} className="flex justify-between gap-2 border-b border-gray-100 py-0.5 text-sm"><dt className="text-gray-600">{label(k)}</dt><dd className="font-semibold">{typeof x === 'object' && x ? JSON.stringify(x) : String(x ?? '—')}</dd></div>)}</dl>
  return <span className="font-semibold">{String(v)}</span>
}
const List = ({ title, items }: { title: string; items?: string[] }) => items?.length ? <div><h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">{title}</h4><ul className="list-disc space-y-0.5 pl-5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div> : null

function ReportView({ r, onClose, onDeleted }: { r: Report; onClose: () => void; onDeleted: () => void }) {
  const { run } = useAction(); const c = r.content
  const pdf = () => exportPdf(`report-${r.id.slice(0, 8)}`, r.title, [{ header: 'Item', get: (x: [string, string]) => x[0] }, { header: 'Value', get: (x) => x[1] }],
    [...flat(c?.narrative ?? {}, 'Analysis'), ...flat(c?.metrics ?? {}, 'Figures')], c?.period ? `${c.period.from} to ${c.period.to}` : undefined)
  return (
    <Modal title={r.title} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        <p className="flex items-center gap-2"><Badge s={r.status} /><span className="text-gray-500">{label(r.report_type)} · {r.period_start} to {r.period_end}</span></p>
        {r.error && <p className="rounded-lg bg-red-50 p-3 text-red-800">{r.error}</p>}
        {['queued', 'running'].includes(r.status) && <p className="text-gray-500">The analyst is working on this…</p>}
        {c?.note && <p className="rounded-lg bg-yellow-50 p-2.5">{c.note}</p>}
        {c?.skipped?.length ? <p className="rounded-lg bg-yellow-50 p-2.5">Left out because your role is not allowed to read it: {c.skipped.map(label).join(', ')}.</p> : null}
        {c?.narrative && <div className="space-y-3 rounded-lg bg-brand-grey p-3">{c.narrative.summary && <p className="text-base">{c.narrative.summary}</p>}<List title="Highlights" items={c.narrative.highlights} /><List title="Risks" items={c.narrative.risks} /><List title="Recommendations" items={c.narrative.recommendations} /></div>}
        {c && Object.entries(c.metrics).map(([k, v]) => <section key={k}><h3 className="mb-1 font-semibold">{label(k)}</h3>
          {v && typeof v === 'object' ? <div className="space-y-2">{Object.entries(v as Record<string, unknown>).map(([kk, vv]) => <div key={kk}>{typeof vv === 'object' ? <><p className="text-xs font-semibold uppercase text-gray-500">{label(kk)}</p><Metric v={vv} /></> : <div className="flex justify-between border-b border-gray-100 py-0.5"><span className="text-gray-600">{label(kk)}</span><b>{String(vv ?? '—')}</b></div>}</div>)}</div> : <Metric v={v} />}</section>)}
        <p className="text-xs text-gray-500">Figures come straight from your data. The written analysis is produced by AI from those figures only; check important decisions against the source records.</p>
        <div className="flex justify-between"><button className="btn-ghost" onClick={() => run(async () => { ok(await supabase.from('ai_analyst_reports').delete().eq('id', r.id)); onDeleted() }, 'Report deleted')}>Delete</button>
          {r.status === 'ready' && <button className="btn-primary" onClick={pdf}><Download size={16} />Download PDF</button>}</div>
      </div>
    </Modal>
  )
}

function Access() {
  const { session } = useAuth(); const { run, busy } = useAction(); const staff = useStaff()
  const names = useMemo(() => Object.fromEntries((staff.data ?? []).map((s) => [s.id, s.full_name])), [staff.data])
  const rules = useQuery(async () => ok(await supabase.from('ai_permission_rules').select('role, capability, allowed, scope')) as Rule[], [])
  const den = useQuery(async () => ok(await supabase.from('ai_permission_denials').select('*').order('created_at', { ascending: false }).limit(100)) as Denial[], [])
  const roles = STAFF_ROLES.filter((r) => r !== 'super_admin')
  const get = (role: Role, cap: string) => (rules.data ?? []).find((x) => x.role === role && x.capability === cap)
  const set = (role: Role, cap: string, patch: Partial<Rule>) => run(async () => {
    const cur = get(role, cap)
    ok(await supabase.from('ai_permission_rules').upsert({ role, capability: cap, allowed: cur?.allowed ?? false, scope: cur?.scope ?? 'own', ...patch, updated_by: session!.user.id }, { onConflict: 'role,capability' })); rules.reload()
  })
  return (
    <div className="space-y-6">
      <div><h2 className="font-semibold">What the AI may do for each role</h2>
        <p className="mb-3 text-sm text-gray-600">Anything not ticked is blocked. The Super Administrator can always use everything. “Scope” limits whose data the AI may read: own, team or all.</p>
        <Async q={rules}>{() => (
          <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="bg-brand-grey text-xs uppercase text-gray-500"><tr><th className="px-3 py-2.5">Capability</th>{roles.map((r) => <th key={r} className="px-3 py-2.5">{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody className="divide-y">{CAPS.map(([cap, l]) => <tr key={cap}><td className="px-3 py-2 font-semibold">{l}</td>{roles.map((r) => { const x = get(r, cap); return (
              <td key={r} className="px-3 py-2"><label className="flex items-center gap-2"><input type="checkbox" disabled={busy} checked={!!x?.allowed} onChange={(e) => set(r, cap, { allowed: e.target.checked })} aria-label={`${l} for ${ROLE_LABEL[r]}`} />
                <select className="input !w-auto !py-0.5 text-xs" disabled={busy || !x?.allowed} value={x?.scope ?? 'own'} onChange={(e) => set(r, cap, { scope: e.target.value })} aria-label="Scope"><option value="own">own</option><option value="team">team</option><option value="all">all</option></select></label></td>) })}</tr>)}</tbody></table></div>)}</Async></div>
      <div><h2 className="mb-2 font-semibold">Blocked attempts</h2>
        <Async q={den} empty={(d) => d.length === 0 && <EmptyState title="Nothing has been blocked" />}>{(d) =>
          <Table rows={d} cols={[{ header: 'When', cell: (x) => dateTime(x.created_at) }, { header: 'Who', cell: (x) => (x.user_id ? names[x.user_id] ?? 'Staff member' : '—') }, { header: 'Wanted', cell: (x) => label(x.capability) }, { header: 'Detail', cell: (x) => <span className="text-xs text-gray-600">{x.requested_action}</span> }]} />}</Async></div>
    </div>
  )
}

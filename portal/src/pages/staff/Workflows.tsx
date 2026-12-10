import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, Play, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, dateTime, label } from '../../lib/format'

type WF = { id: string; name: string; description: string | null; trigger_type: string; trigger_config: { interval_minutes?: number }; definition: { steps: Step[] }; enabled: boolean; max_retries: number; retry_backoff_seconds: number; on_failure: string; last_run_at: string | null }
type Step = { type: string; key?: string; [k: string]: unknown }
type Run = { id: string; workflow_id: string; status: string; trigger_source: string; attempt: number; error: string | null; started_at: string | null; finished_at: string | null; created_at: string; workflows?: { name: string } | null }
type RunStep = { id: string; step_key: string; step_index: number; status: string; output: unknown; error: string | null }
type Fail = { id: string; run_id: string; workflow_id: string; step_key: string | null; error_message: string; retry_count: number; next_retry_at: string | null; status: string; created_at: string; resolution_note: string | null; workflows?: { name: string } | null }

type F = { k: string; label: string; ph?: string; area?: boolean; num?: boolean }
const SPEC: Record<string, { label: string; hint: string; fields: F[] }> = {
  notify: { label: 'Send in-app notification', hint: 'Give a person (user id) or a role such as admin.', fields: [{ k: 'role', label: 'To role', ph: 'admin' }, { k: 'user_id', label: 'or user id' }, { k: 'title', label: 'Title' }, { k: 'body', label: 'Message', area: true }, { k: 'link', label: 'Link (optional)', ph: '/admin/field' }] },
  email: { label: 'Send email', hint: 'Comma-separated addresses, or a user id.', fields: [{ k: 'to', label: 'To', ph: 'a@x.com, b@y.com' }, { k: 'user_id', label: 'or user id' }, { k: 'subject', label: 'Subject' }, { k: 'body', label: 'Message', area: true }] },
  create_field_task: { label: 'Create field task', hint: '', fields: [{ k: 'title', label: 'Title' }, { k: 'assigned_to', label: 'Assign to (user id)' }, { k: 'site_name', label: 'Site' }, { k: 'description', label: 'Instructions', area: true }, { k: 'due_in_hours', label: 'Due in (hours)', num: true }, { k: 'priority', label: 'Priority', ph: 'normal' }] },
  create_calendar_event: { label: 'Create calendar event', hint: 'The event is owned by whoever started the run unless you set an organizer.', fields: [{ k: 'title', label: 'Title' }, { k: 'organizer_id', label: 'Organizer (user id, optional)' }, { k: 'start_in_hours', label: 'Starts in (hours)', num: true }, { k: 'duration_minutes', label: 'Length (minutes)', num: true }, { k: 'description', label: 'Description', area: true }] },
  set: { label: 'Set a value', hint: 'Use it later as {{vars.name}}.', fields: [{ k: 'key', label: 'Name' }, { k: 'value', label: 'Value' }] },
  condition: { label: 'Only continue if…', hint: 'If false the run stops (it is not a failure).', fields: [{ k: 'left', label: 'Value', ph: '{{input.amount}}' }, { k: 'op', label: 'Operator (eq, neq, gt, lt, contains, exists)', ph: 'eq' }, { k: 'right', label: 'Compare with' }] },
  fail: { label: 'Fail on purpose (test)', hint: 'Use this to test failure handling and retries.', fields: [{ k: 'message', label: 'Error message', ph: 'Test failure' }] },
}
const blank = (): WF => ({ id: '', name: '', description: '', trigger_type: 'manual', trigger_config: {}, definition: { steps: [] }, enabled: false, max_retries: 3, retry_backoff_seconds: 60, on_failure: 'notify', last_run_at: null })

export default function Workflows() {
  const { role } = useAuth(); const admin = role === 'super_admin' || role === 'admin'; const supervise = admin || role === 'project_manager'
  const [sp, setSp] = useSearchParams(); const [tab, setTab] = useState(sp.get('run') ? 'runs' : 'flows')
  const wfs = useQuery(async () => ok(await supabase.from('workflows').select('*').order('name')) as WF[], [])
  const runs = useQuery(async () => ok(await supabase.from('workflow_runs').select('*, workflows(name)').order('created_at', { ascending: false }).limit(100)) as unknown as Run[], [])
  const fails = useQuery(async () => ok(await supabase.from('workflow_failures').select('*, workflows(name)').order('created_at', { ascending: false }).limit(100)) as unknown as Fail[], [])
  const [edit, setEdit] = useState<WF | null>(null); const [view, setView] = useState<Run | null>(null)
  const { run, busy } = useAction(); const { toast, confirm } = useFeedback()
  const openFails = (fails.data ?? []).filter((f) => f.status === 'open').length

  // refresh while something is queued or running
  const live = (runs.data ?? []).some((r) => ['queued', 'running', 'retrying'].includes(r.status))
  useEffect(() => { if (!live) return; const t = setInterval(() => { runs.reload(); fails.reload() }, 4000); return () => clearInterval(t) }, [live])
  useEffect(() => { const id = sp.get('run'); if (id && runs.data) { const r = runs.data.find((x) => x.id === id); if (r) setView(r) } }, [sp, runs.data])

  const start = (w: WF) => run(async () => { ok(await supabase.rpc('start_workflow', { p_workflow: w.id, p_input: {} })); runs.reload(); setTab('runs') }, `“${w.name}” started`)
  const toggle = (w: WF) => run(async () => { ok(await supabase.from('workflows').update({ enabled: !w.enabled }).eq('id', w.id)); wfs.reload() }, w.enabled ? 'Workflow switched off' : 'Workflow switched on')
  const retry = (f: Fail) => run(async () => { ok(await supabase.rpc('retry_workflow_failure', { p_failure: f.id })); fails.reload(); runs.reload(); setTab('runs') }, 'Retry started')
  const close = async (f: Fail, status: 'resolved' | 'ignored') => { if (!(await confirm({ title: status === 'resolved' ? 'Mark as resolved?' : 'Ignore this failure?', action: 'Yes' }))) return
    run(async () => { ok(await supabase.from('workflow_failures').update({ status, resolved_at: new Date().toISOString(), resolved_by: (await supabase.auth.getUser()).data.user?.id }).eq('id', f.id)); fails.reload() }, 'Updated') }
  const cancelRun = (r: Run) => run(async () => { ok(await supabase.from('workflow_runs').update({ status: 'cancelled' }).eq('id', r.id).eq('status', 'queued')); runs.reload(); setView(null) }, 'Run cancelled')
  void toast

  return (
    <>
      <PageHeader title="Workflow automation" sub="Chains of steps that run on demand, on a schedule or when something fails and needs a retry."
        actions={admin ? <button className="btn-primary" onClick={() => setEdit(blank())}><Plus size={16} />New workflow</button> : undefined} />
      <Tabs tabs={[{ id: 'flows', label: 'Workflows' }, { id: 'runs', label: 'Runs' }, { id: 'fails', label: 'Failures', count: openFails || undefined }]} value={tab} onChange={setTab} />

      {tab === 'flows' && <Async q={wfs} empty={(d) => d.length === 0 && <EmptyState title="No workflows yet" text={admin ? 'Create one: pick a trigger, then add steps.' : 'An administrator can create workflows.'} />}>{(d) =>
        <Table rows={d} onRow={admin ? setEdit : undefined} cols={[
          { header: 'Workflow', cell: (w) => <div><p className="font-semibold">{w.name}</p><p className="text-xs text-gray-500">{w.description}</p></div> },
          { header: 'Trigger', cell: (w) => w.trigger_type === 'schedule' ? `Every ${w.trigger_config.interval_minutes ?? '?'} min` : label(w.trigger_type) },
          { header: 'Steps', cell: (w) => w.definition.steps.length }, { header: 'Last run', cell: (w) => (w.last_run_at ? dateTime(w.last_run_at) : '—') },
          { header: 'On', cell: (w) => <Badge s={w.enabled ? 'active' : 'draft'} text={w.enabled ? 'On' : 'Off'} /> },
          { header: '', cell: (w) => <span className="flex gap-1" onClick={(e) => e.stopPropagation()}>
            {supervise && <button className="btn-ghost !py-1" disabled={busy || !w.enabled} onClick={() => start(w)} title={w.enabled ? 'Run now' : 'Switch the workflow on first'}><Play size={14} />Run</button>}
            {admin && <button className="btn-ghost !py-1" disabled={busy} onClick={() => toggle(w)}>{w.enabled ? 'Turn off' : 'Turn on'}</button>}</span> }]} />}</Async>}

      {tab === 'runs' && <Async q={runs} empty={(d) => d.length === 0 && <EmptyState title="No runs yet" />}>{(d) =>
        <Table rows={d} onRow={setView} cols={[{ header: 'Workflow', cell: (r) => r.workflows?.name }, { header: 'Started', cell: (r) => dateTime(r.started_at ?? r.created_at) }, { header: 'Source', cell: (r) => label(r.trigger_source) + (r.attempt > 1 ? ` · try ${r.attempt}` : '') },
          { header: 'Status', cell: (r) => <Badge s={r.status} /> }, { header: 'Error', cell: (r) => <span className="line-clamp-1 max-w-xs text-xs text-red-700">{r.error}</span> }]} />}</Async>}

      {tab === 'fails' && <Async q={fails} empty={(d) => d.length === 0 && <EmptyState title="No failures" text="When a step fails it is recorded here and the administrators are notified." />}>{(d) =>
        <Table rows={d} cols={[{ header: 'Workflow', cell: (f) => <div><p className="font-semibold">{f.workflows?.name}</p><p className="text-xs text-gray-500">{dateTime(f.created_at)}{f.step_key ? ` · ${f.step_key}` : ''}</p></div> },
          { header: 'Error', cell: (f) => <span className="text-xs text-red-700">{f.error_message}</span> },
          { header: 'Retries', cell: (f) => f.retry_count + (f.next_retry_at ? ` · next ${dateTime(f.next_retry_at)}` : '') }, { header: 'Status', cell: (f) => <Badge s={f.status} /> },
          { header: '', cell: (f) => admin && ['open', 'retrying'].includes(f.status) ? <span className="flex gap-1"><button className="btn-ghost !py-1" disabled={busy} onClick={() => retry(f)}>Retry</button><button className="btn-ghost !py-1" disabled={busy} onClick={() => close(f, 'resolved')}>Resolve</button><button className="btn-ghost !py-1" disabled={busy} onClick={() => close(f, 'ignored')}>Ignore</button></span> : null }]} />}</Async>}

      {edit && <Editor w={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); wfs.reload() }} />}
      {view && <RunView r={view} admin={admin} onCancel={() => cancelRun(view)} onClose={() => { setView(null); if (sp.get('run')) { sp.delete('run'); setSp(sp, { replace: true }) } }} />}
    </>
  )
}

function Editor({ w, onClose, onDone }: { w: WF; onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction(); const { confirm } = useFeedback()
  const [f, setF] = useState({ name: w.name, description: w.description ?? '', trigger_type: w.trigger_type, interval: String(w.trigger_config.interval_minutes ?? 60), on_failure: w.on_failure, max_retries: String(w.max_retries), backoff: String(w.retry_backoff_seconds), enabled: w.enabled })
  const [steps, setSteps] = useState<Step[]>(() => w.definition.steps.map((s) => ({ ...s })))
  const setStep = (i: number, k: string, v: string) => setSteps((a) => a.map((s, j) => (j === i ? { ...s, [k]: v === '' ? undefined : v } : s)))
  const move = (i: number, d: number) => setSteps((a) => { const b = [...a]; const j = i + d; if (j < 0 || j >= b.length) return a;[b[i], b[j]] = [b[j]!, b[i]!]; return b })
  const save = () => run(async () => {
    if (!clean(f.name)) throw new Error('Give the workflow a name.')
    const clean_steps = steps.map((s) => { const spec = SPEC[s.type]; const o: Step = { type: s.type }; if (s.key) o.key = String(s.key); for (const fl of spec?.fields ?? []) { const v = s[fl.k]; if (v !== undefined && v !== '') o[fl.k] = fl.num ? Number(v) : v } return o })
    const body = { name: clean(f.name), description: clean(f.description) || null, trigger_type: f.trigger_type, trigger_config: f.trigger_type === 'schedule' ? { interval_minutes: Math.max(1, Number(f.interval) || 60) } : {},
      definition: { steps: clean_steps }, on_failure: f.on_failure, max_retries: Math.max(0, Number(f.max_retries) || 0), retry_backoff_seconds: Math.max(0, Number(f.backoff) || 0), enabled: f.enabled }
    if (w.id) ok(await supabase.from('workflows').update({ ...body, version: undefined }).eq('id', w.id))
    else ok(await supabase.from('workflows').insert({ ...body, created_by: session!.user.id }))
    onDone()
  }, 'Workflow saved')
  const del = async () => { if (!(await confirm({ title: `Delete “${w.name}”?`, text: 'Its runs and failure history are deleted too.', action: 'Delete', danger: true }))) return; run(async () => { ok(await supabase.from('workflows').delete().eq('id', w.id)); onDone() }, 'Deleted') }
  return (
    <Modal title={w.id ? 'Edit workflow' : 'New workflow'} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name"><input className="input" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Trigger"><select className="input" value={f.trigger_type} onChange={(e) => setF({ ...f, trigger_type: e.target.value })}><option value="manual">Manual (press Run)</option><option value="schedule">On a schedule</option></select></Field>
          <div className="sm:col-span-2"><Field label="What it does"><input className="input" maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div>
          {f.trigger_type === 'schedule' && <Field label="Run every (minutes)" hint="Needs the one-time scheduler setup in docs/PORTAL_SETUP.md"><input className="input" inputMode="numeric" value={f.interval} onChange={(e) => setF({ ...f, interval: e.target.value })} /></Field>}
          <Field label="When a step fails"><select className="input" value={f.on_failure} onChange={(e) => setF({ ...f, on_failure: e.target.value })}><option value="notify">Notify administrators</option><option value="retry">Retry automatically, then notify</option><option value="stop">Stop quietly (still recorded)</option></select></Field>
          {f.on_failure === 'retry' && <><Field label="Max retries"><input className="input" inputMode="numeric" value={f.max_retries} onChange={(e) => setF({ ...f, max_retries: e.target.value })} /></Field>
            <Field label="Wait between retries (seconds)"><input className="input" inputMode="numeric" value={f.backoff} onChange={(e) => setF({ ...f, backoff: e.target.value })} /></Field></>}
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between"><h3 className="font-semibold">Steps <span className="text-xs font-normal text-gray-500">run top to bottom · use {'{{input.x}}'} and {'{{steps.key.field}}'} in text</span></h3></div>
          <div className="space-y-3">{steps.map((s, i) => { const spec = SPEC[s.type]; return (
            <div key={i} className="rounded-lg border p-3">
              <div className="mb-2 flex items-center justify-between gap-2"><b className="text-sm">{i + 1}. {spec?.label ?? s.type}</b>
                <span className="flex items-center gap-1"><input className="input !w-28 !py-1 text-xs" placeholder="key (optional)" value={String(s.key ?? '')} onChange={(e) => setStep(i, 'key', e.target.value)} />
                  <button className="p-1 text-gray-500" aria-label="Move up" onClick={() => move(i, -1)}><ArrowUp size={15} /></button><button className="p-1 text-gray-500" aria-label="Move down" onClick={() => move(i, 1)}><ArrowDown size={15} /></button>
                  <button className="p-1 text-red-600" aria-label="Remove step" onClick={() => setSteps((a) => a.filter((_, j) => j !== i))}><Trash2 size={15} /></button></span></div>
              {spec?.hint && <p className="mb-2 text-xs text-gray-500">{spec.hint}</p>}
              <div className="grid gap-2 sm:grid-cols-2">{spec?.fields.map((fl) => <div key={fl.k} className={fl.area ? 'sm:col-span-2' : ''}><Field label={fl.label}>{fl.area ? <textarea className="input min-h-16" value={String(s[fl.k] ?? '')} onChange={(e) => setStep(i, fl.k, e.target.value)} /> : <input className="input" placeholder={fl.ph} value={String(s[fl.k] ?? '')} onChange={(e) => setStep(i, fl.k, e.target.value)} />}</Field></div>)}</div>
            </div>) })}
            {steps.length === 0 && <p className="rounded-lg border border-dashed p-4 text-center text-sm text-gray-500">No steps yet. Add the first one below.</p>}</div>
          <div className="mt-2 flex flex-wrap gap-2">{Object.entries(SPEC).map(([t, sp]) => <button key={t} className="btn-ghost !py-1 text-xs" onClick={() => setSteps((a) => [...a, { type: t }])}><Plus size={13} />{sp.label}</button>)}</div>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />Switched on</label>
        <div className="flex justify-between gap-2">{w.id ? <button className="btn-danger" disabled={busy} onClick={del}>Delete</button> : <span />}<span className="flex gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Save workflow</button></span></div>
      </div>
    </Modal>
  )
}

function RunView({ r, admin, onClose, onCancel }: { r: Run; admin: boolean; onClose: () => void; onCancel: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('workflow_run_steps').select('*').eq('run_id', r.id).order('step_index')) as RunStep[], [r.id, r.status])
  const rows = useMemo(() => q.data ?? [], [q.data])
  return (
    <Modal title={r.workflows?.name ?? 'Run'} onClose={onClose} wide>
      <div className="space-y-3 text-sm">
        <p className="flex flex-wrap items-center gap-2"><Badge s={r.status} /><span className="text-gray-600">{label(r.trigger_source)} · try {r.attempt} · {dateTime(r.started_at ?? r.created_at)}</span></p>
        {r.error && <p className="rounded-lg bg-red-50 p-2.5 text-red-800">{r.error}</p>}
        <Async q={q} empty={(d) => d.length === 0 && <p className="text-gray-500">No steps have run yet.</p>}>{() =>
          <ol className="space-y-2">{rows.map((s) => <li key={s.id} className="rounded-lg border p-2.5"><p className="flex items-center gap-2"><b>{s.step_index + 1}. {s.step_key}</b><Badge s={s.status} /></p>
            {s.error && <p className="mt-1 text-xs text-red-700">{s.error}</p>}{s.output != null && <pre className="mt-1 overflow-x-auto rounded bg-brand-grey p-2 text-xs">{JSON.stringify(s.output, null, 1)}</pre>}</li>)}</ol>}</Async>
        {admin && r.status === 'queued' && <div className="flex justify-end"><button className="btn-danger" onClick={onCancel}>Cancel run</button></div>}
      </div>
    </Modal>
  )
}

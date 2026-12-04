import { useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, SearchBox, Select, Table, Tabs, matches, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, date, dateTime, label } from '../../lib/format'
import { useStaff } from '../../lib/hooks'
import { TASK_PRIORITIES, TASK_STATUSES, isOpen, isOverdue, type Task } from '../../lib/tasks'

type Row = Task & { assignee: { full_name: string } | null; projects: { title: string } | null }
type Note = { id: string; note: string; created_at: string; profiles: { full_name: string } | null }
const PRIORITY_TONE: Record<string, string> = { low: 'draft', normal: 'current', high: 'pending', urgent: 'overdue' }

export default function AdminTasks() {
  const { session, role } = useAuth(); const uid = session!.user.id
  const admin = role === 'super_admin' || role === 'admin'
  const q = useQuery(async () => ok(await supabase.from('tasks').select('*, assignee:profiles!tasks_assignee_id_fkey(full_name), projects(title)').order('due_date', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }).limit(500)) as unknown as Row[], [])
  const [tab, setTab] = useState('mine'); const [st, setSt] = useState('open'); const [s, setS] = useState('')
  const [openId, setOpenId] = useState<string | null>(null); const [creating, setCreating] = useState(false)
  const inTab = (t: Row, id: string) => id === 'mine' ? t.assignee_id === uid : id === 'created' ? t.created_by === uid : true
  const inStatus = (t: Row) => st === 'all' || (st === 'open' ? isOpen(t) : st === 'overdue' ? isOverdue(t) : t.status === st)
  const current = q.data?.find((t) => t.id === openId)
  return (
    <>
      <PageHeader title="Tasks" sub="Assign work, set deadlines and follow progress." actions={<button className="btn-primary" onClick={() => setCreating(true)}>New task</button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'mine', label: 'My tasks', count: q.data?.filter((t) => inTab(t, 'mine') && isOpen(t)).length }, { id: 'created', label: 'Created by me' }, { id: 'all', label: admin ? 'All tasks' : 'All I can see' }]} />
      <div className="my-3 flex flex-wrap gap-2"><SearchBox value={s} onChange={setS} placeholder="Search tasks" /><Select value={st} onChange={setSt} options={['open', 'overdue', ...TASK_STATUSES]} all="All statuses" /></div>
      <Async q={q}>{(rows) => {
        const shown = rows.filter((t) => inTab(t, tab) && inStatus(t) && matches(s, t.title, t.assignee?.full_name, t.projects?.title))
        return shown.length === 0 ? <EmptyState title="No tasks here" /> : <Table rows={shown} onRow={(t) => setOpenId(t.id)} cols={[
          { header: 'Task', cell: (t) => <div><p className="font-semibold">{t.title}</p><p className="text-xs text-gray-500">{t.projects?.title ?? 'General'}</p></div> },
          { header: 'Assigned to', cell: (t) => t.assignee?.full_name ?? 'Unassigned' },
          { header: 'Due', cell: (t) => <span className={isOverdue(t) ? 'font-semibold text-red-700' : ''}>{date(t.due_date)}{isOverdue(t) ? ' (overdue)' : ''}</span> },
          { header: 'Priority', cell: (t) => <Badge s={PRIORITY_TONE[t.priority]!} text={label(t.priority)} /> },
          { header: 'Status', cell: (t) => <Badge s={t.status === 'todo' ? 'upcoming' : t.status} text={t.status === 'todo' ? 'To do' : label(t.status)} /> }]} />
      }}</Async>
      {creating && <TaskForm onClose={() => setCreating(false)} onSaved={() => { setCreating(false); q.reload() }} />}
      {current && <Detail key={current.id} t={current} onClose={() => setOpenId(null)} onChanged={q.reload} />}
    </>
  )
}

// Who the signed-in user may assign to, and which projects they may link (the database enforces the same rules).
function useChoices() {
  const { session, role } = useAuth(); const uid = session!.user.id
  const admin = role === 'super_admin' || role === 'admin'
  const staff = useStaff()
  const projects = useQuery(async () => ok(await supabase.from('projects').select('id, title, project_members(user_id)').eq('archived', false).order('title')) as unknown as { id: string; title: string; project_members: { user_id: string }[] }[], [])
  const manages = (pid: string) => admin || (role === 'project_manager' && !!projects.data?.find((p) => p.id === pid)?.project_members.some((m) => m.user_id === uid))
  const assignees = (pid: string) => (staff.data ?? []).filter((x) => x.status === 'active' && (x.id === uid || admin || (pid && manages(pid))))
  return { uid, projects: projects.data ?? [], assignees }
}

function TaskForm({ task, onClose, onSaved }: { task?: Row; onClose?: () => void; onSaved: () => void }) {
  const c = useChoices(); const { run, busy } = useAction()
  const [f, setF] = useState({ title: task?.title ?? '', description: task?.description ?? '', project_id: task?.project_id ?? '', assignee_id: task ? task.assignee_id ?? '' : c.uid, priority: task?.priority ?? 'normal', due_date: task?.due_date ?? '' })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const options = c.assignees(f.project_id)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const body = { title: clean(f.title), description: clean(f.description) || null, project_id: f.project_id || null, assignee_id: f.assignee_id || null, priority: f.priority, due_date: f.due_date || null }
    if (await run(async () => { ok(task ? await supabase.from('tasks').update(body).eq('id', task.id).select('id').single() : await supabase.from('tasks').insert(body).select('id').single()) }, task ? 'Task saved' : 'Task created')) onSaved()
  }
  const form = (
    <form onSubmit={save} className="space-y-3">
      <Field label="Title"><input className="input" required maxLength={200} value={f.title} onChange={set('title')} /></Field>
      <Field label="Instructions"><textarea className="input" rows={3} maxLength={4000} value={f.description} onChange={set('description')} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Project (optional)"><select className="input" value={f.project_id} onChange={set('project_id')}><option value="">General (no project)</option>{c.projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></Field>
        <Field label="Assigned to"><select className="input" value={f.assignee_id} onChange={set('assignee_id')}><option value="">Unassigned</option>{options.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}{f.assignee_id && !options.some((x) => x.id === f.assignee_id) && <option value={f.assignee_id}>{task?.assignee?.full_name ?? 'Me'}</option>}</select></Field>
        <Field label="Priority"><select className="input" value={f.priority} onChange={set('priority')}>{TASK_PRIORITIES.map((p) => <option key={p} value={p}>{label(p)}</option>)}</select></Field>
        <Field label="Due date"><input type="date" className="input" value={f.due_date} onChange={set('due_date')} /></Field>
      </div>
      <div className="flex justify-end"><button className="btn-primary" disabled={busy || !f.title.trim()}>{task ? 'Save changes' : 'Create task'}</button></div>
    </form>
  )
  return onClose ? <Modal title="New task" onClose={onClose}>{form}</Modal> : form
}

function Detail({ t, onClose, onChanged }: { t: Row; onClose: () => void; onChanged: () => void }) {
  const { session, role } = useAuth(); const uid = session!.user.id
  const admin = role === 'super_admin' || role === 'admin'
  const c = useChoices(); const { run, busy } = useAction(); const { confirm } = useFeedback()
  const mine = c.projects.find((p) => p.id === t.project_id)?.project_members.some((m) => m.user_id === uid)
  const canEdit = admin || t.created_by === uid || (role === 'project_manager' && !!mine)
  const [note, setNote] = useState('')
  const notes = useQuery(async () => ok(await supabase.from('task_updates').select('id, note, created_at, profiles(full_name)').eq('task_id', t.id).order('created_at')) as unknown as Note[], [t.id])
  const setStatus = async (status: string) => { if (await run(async () => { ok(await supabase.from('tasks').update({ status }).eq('id', t.id).select('id').single()) }, 'Status updated')) onChanged() }
  const addNote = async () => { if (await run(async () => { ok(await supabase.from('task_updates').insert({ task_id: t.id, note: clean(note) })) }, 'Update added')) { setNote(''); notes.reload() } }
  const remove = async () => { if (!(await confirm({ title: 'Delete this task?', text: 'Its updates are deleted too.', action: 'Delete', danger: true }))) return
    if (await run(async () => { ok(await supabase.from('tasks').delete().eq('id', t.id)) }, 'Task deleted')) { onClose(); onChanged() } }
  return (
    <Modal title={t.title} onClose={onClose} wide>
      <div className="space-y-5">
        <Field label="Status"><select className="input" disabled={busy} value={t.status} onChange={(e) => setStatus(e.target.value)}>{TASK_STATUSES.map((x) => <option key={x} value={x}>{x === 'todo' ? 'To do' : label(x)}</option>)}</select></Field>
        {canEdit ? <TaskForm task={t} onSaved={onChanged} /> : <div className="space-y-2 text-sm"><p className="text-gray-600">{t.projects?.title ?? 'General'} · Due {date(t.due_date)} · {label(t.priority)} priority</p>{t.description && <p className="whitespace-pre-wrap rounded-lg bg-brand-grey p-3">{t.description}</p>}</div>}
        <section><h3 className="mb-2 font-semibold">Progress updates</h3>
          <Async q={notes} empty={(d) => d.length === 0 && <p className="text-sm text-gray-500">No updates yet.</p>}>{(rows) => <ul className="space-y-2">{rows.map((n) => <li key={n.id} className="rounded-lg bg-gray-50 p-2.5 text-sm"><p className="whitespace-pre-wrap">{n.note}</p><p className="text-[11px] text-gray-500">{n.profiles?.full_name ?? 'Staff'} · {dateTime(n.created_at)}</p></li>)}</ul>}</Async>
          <div className="mt-2 flex gap-2"><input className="input" placeholder="Add an update…" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /><button type="button" className="btn-ghost" disabled={busy || !note.trim()} onClick={addNote}>Add</button></div></section>
        {admin && <div className="border-t pt-3"><button type="button" className="btn-danger" disabled={busy} onClick={remove}>Delete task</button></div>}
      </div>
    </Modal>
  )
}

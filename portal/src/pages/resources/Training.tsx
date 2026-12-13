import { useMemo, useState } from 'react'
import { Award, BookOpen, Download, Paperclip, Plus, Save, Trash2, Upload, UserPlus, Wand2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, Progress, Table, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { date } from '../../lib/format'
import { exportCsv } from '../../lib/export'
import { STARTER_COURSES } from '../../lib/starterCourses'
import { certificatePdf, fileSafe, lessonParts, saveBlob, type Lesson, type Material } from '../../lib/resources'
import { safeName, signedUrl } from '../../lib/files'
import { BUCKET } from './FormFill'
import { History } from './Documents'

type Course = { id: string; title: string; description: string | null; audience: string[]; department: string | null; lessons: Lesson[]; materials: Material[]; pass_mark: number; certificate: boolean; mandatory: boolean; published: boolean; version: number }
type Q = { id?: string; prompt: string; options: string[]; answer: number }
type Asg = { id: string; course_id: string; user_id: string; due_on: string | null; status: string; last_lesson: number; score: number | null; attempts: number; completed_at: string | null; certificate_no: string | null }
const AUD = [['client', 'Clients'], ['agent', 'Agents'], ['staff', 'Staff']] as const
const Body = ({ text }: { text: string }) => <div className="space-y-2 text-sm leading-relaxed">{lessonParts(text).map((p, i) => p.kind === 'p' ? <p key={i}>{p.text[0]}</p> : <ul key={i} className="list-disc space-y-1 pl-5">{p.text.map((t, j) => <li key={j}>{t}</li>)}</ul>)}</div>

// ------------------------------------------------------------------ administrators
export function TrainingAdmin({ uid }: { uid: string }) {
  const [tab, setTab] = useState('courses'); const { run, busy } = useAction()
  const q = useQuery(async () => {
    const [c, a, p, r, e] = await Promise.all([supabase.from('br_courses').select('*').order('title'), supabase.from('br_assignments').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('id,full_name,email,status'), supabase.from('user_roles').select('user_id,role'), supabase.from('employees').select('profile_id,department')])
    return { courses: ok(c) as Course[], asg: ok(a) as Asg[], people: ok(p) as { id: string; full_name: string | null; email: string; status: string }[], roles: ok(r) as { user_id: string; role: string }[], emps: ok(e) as { profile_id: string; department: string | null }[] }
  }, [])
  const [edit, setEdit] = useState<Course | null>(null); const [assign, setAssign] = useState<Course | null>(null)
  const nameOf = useMemo(() => new Map((q.data?.people ?? []).map((p) => [p.id, p.full_name || p.email])), [q.data])
  const create = (init: Partial<Course> = {}) => run(async () => {
    const r = await supabase.from('br_courses').insert({ title: init.title ?? 'New course', description: init.description ?? null, audience: init.audience ?? ['staff'], lessons: init.lessons ?? [{ title: 'Lesson 1', body: 'Write the lesson here.' }], created_by: uid }).select('*').single(); if (r.error) throw r.error; q.reload(); setEdit(r.data as Course)
  })
  const starters = () => run(async () => {
    for (const s of STARTER_COURSES) {
      const c = await supabase.from('br_courses').insert({ title: s.title, description: s.summary, audience: s.audience, lessons: [{ title: 'Overview', body: s.summary }, { title: 'Key points', body: s.points.map((p) => '- ' + p).join('\n') }], created_by: uid }).select('id').single(); if (c.error) throw c.error
      const qs = await supabase.from('br_questions').insert(s.quiz.map((z, i) => ({ course_id: c.data.id, position: i + 1, prompt: z.q, options: z.options, answer: z.answer }))); if (qs.error) throw qs.error
    }
    q.reload()
  }, 'Starter courses added as drafts. Review them, then publish.')
  return (<>
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'courses', label: 'Courses' }, { id: 'progress', label: 'Progress and certificates' }]} />
    <Async q={q}>{({ courses, asg }) => tab === 'courses' ? (<>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-gray-600">Create courses with lessons, manuals and a quiz, assign them to people or whole teams, and track results. Passing a course by an employee also adds a record in HR training.</p>
        <span className="flex gap-2">{courses.length === 0 && <button className="btn-ghost" disabled={busy} onClick={starters}><Wand2 size={16} />Add starter courses</button>}<button className="btn-primary" disabled={busy} onClick={() => create()}><Plus size={16} />New course</button></span></div>
      <Table rows={courses} onRow={setEdit} empty={<EmptyState title="No courses yet" text="Add the starter courses (written from the approved website content, as drafts) or create your own." />} cols={[
        { header: 'Course', cell: (r) => <b>{r.title}</b> }, { header: 'For', cell: (r) => r.audience.join(', ') || '—' }, { header: 'Status', cell: (r) => <Badge s={r.published ? 'published' : 'draft'} /> },
        { header: 'Assigned', cell: (r) => asg.filter((a) => a.course_id === r.id).length }, { header: 'Completed', cell: (r) => asg.filter((a) => a.course_id === r.id && a.status === 'completed').length },
        { header: '', cell: (r) => <button className="btn-ghost !py-1" onClick={(e) => { e.stopPropagation(); setAssign(r) }}><UserPlus size={14} />Assign</button> }]} />
    </>) : (<>
      <div className="mb-3 flex justify-end"><button className="btn-ghost" onClick={() => exportCsv('training-progress', [{ header: 'Person', get: (a: Asg) => nameOf.get(a.user_id) ?? '' }, { header: 'Course', get: (a) => courses.find((c) => c.id === a.course_id)?.title ?? '' }, { header: 'Status', get: (a) => a.status }, { header: 'Score', get: (a) => a.score ?? '' }, { header: 'Due', get: (a) => a.due_on ?? '' }, { header: 'Completed', get: (a) => a.completed_at ?? '' }, { header: 'Certificate', get: (a) => a.certificate_no ?? '' }], asg)}><Download size={16} />Export</button></div>
      <Table rows={asg} empty={<EmptyState title="Nothing assigned yet" />} cols={[{ header: 'Person', cell: (a) => <b>{nameOf.get(a.user_id) ?? ''}</b> }, { header: 'Course', cell: (a) => courses.find((c) => c.id === a.course_id)?.title ?? '' }, { header: 'Status', cell: (a) => <Badge s={a.status} /> },
        { header: 'Score', cell: (a) => (a.score == null ? '—' : a.score + '%') }, { header: 'Due', cell: (a) => (a.due_on ? date(a.due_on) : '—') }, { header: 'Certificate', cell: (a) => a.certificate_no ?? '—' }]} /></>)}</Async>
    {edit && <CourseEditor course={edit} uid={uid} onClose={() => { setEdit(null); q.reload() }} />}
    {assign && q.data && <Assign course={assign} data={q.data} onClose={() => setAssign(null)} onDone={() => { setAssign(null); q.reload() }} />}
  </>)
}

function Assign({ course, data, onClose, onDone }: { course: Course; data: { people: { id: string; full_name: string | null; email: string; status: string }[]; roles: { user_id: string; role: string }[]; emps: { profile_id: string; department: string | null }[]; asg: Asg[] }; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction(); const [by, setBy] = useState('audience'); const [group, setGroup] = useState(course.audience[0] ?? 'staff'); const [dept, setDept] = useState(''); const [picked, setPicked] = useState<string[]>([]); const [due, setDue] = useState('')
  const groupOf = (r: string) => (r === 'client' ? 'client' : r === 'agent' ? 'agent' : 'staff')
  const active = data.people.filter((p) => p.status === 'active'); const roleOf = new Map(data.roles.map((r) => [r.user_id, r.role]))
  const depts = Array.from(new Set(data.emps.map((e) => e.department).filter(Boolean))) as string[]
  const ids = by === 'people' ? picked : by === 'department' ? data.emps.filter((e) => e.department === dept).map((e) => e.profile_id) : active.filter((p) => groupOf(roleOf.get(p.id) ?? '') === group).map((p) => p.id)
  const fresh = ids.filter((i) => !data.asg.some((a) => a.course_id === course.id && a.user_id === i))
  return <Modal title={`Assign: ${course.title}`} onClose={onClose}><div className="space-y-3">
    {!course.published && <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">This course is still a draft. People can start it once you assign it, so check it first.</p>}
    <Field label="Assign by"><select className="input" value={by} onChange={(e) => setBy(e.target.value)}><option value="audience">Everyone in a group</option><option value="department">A department (from HR)</option><option value="people">Chosen people</option></select></Field>
    {by === 'audience' && <Field label="Group"><select className="input" value={group} onChange={(e) => setGroup(e.target.value)}>{AUD.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
    {by === 'department' && <Field label="Department">{depts.length ? <select className="input" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">Choose…</option>{depts.map((d) => <option key={d}>{d}</option>)}</select> : <p className="text-sm text-gray-500">No departments are set in HR yet.</p>}</Field>}
    {by === 'people' && <div className="max-h-56 space-y-1 overflow-y-auto rounded border border-gray-200 p-2">{active.map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />{p.full_name || p.email}<span className="text-xs text-gray-400">{roleOf.get(p.id)}</span></label>)}</div>}
    <Field label="Due date (optional)"><input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
    <p className="text-sm text-gray-600">{fresh.length} new {fresh.length === 1 ? 'person' : 'people'} will be assigned{ids.length - fresh.length > 0 ? ` (${ids.length - fresh.length} already have it)` : ''}.</p>
    <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !fresh.length} onClick={async () => { if (await run(async () => { const r = await supabase.rpc('br_assign', { p_course: course.id, p_users: fresh, p_due: due || null }); if (r.error) throw r.error }, 'Assigned')) onDone() }}>Assign</button></div></div></Modal>
}

function CourseEditor({ course, uid, onClose }: { course: Course; uid: string; onClose: () => void }) {
  const { run, busy } = useAction(); const { confirm, toast } = useFeedback()
  const [c, setC] = useState<Course>(course); const [tab, setTab] = useState<'edit' | 'quiz' | 'history'>('edit'); const [qs, setQs] = useState<Q[] | null>(null)
  useQuery(async () => { const r = ok(await supabase.from('br_questions').select('*').eq('course_id', course.id).order('position')) as Q[]; setQs(r.map((x) => ({ ...x, options: x.options as string[] }))); return r }, [course.id])
  const set = (p: Partial<Course>) => setC({ ...c, ...p })
  const save = () => run(async () => {
    if (c.published && (qs ?? []).some((x) => x.options.length < 2 || x.options.some((o) => !o.trim()))) throw new Error('Every question needs at least two filled-in choices.')
    const r = await supabase.from('br_courses').update({ title: c.title, description: c.description, audience: c.audience, department: c.department, lessons: c.lessons, materials: c.materials, pass_mark: c.pass_mark, certificate: c.certificate, mandatory: c.mandatory, published: c.published }).eq('id', c.id).select('*').single(); if (r.error) throw r.error; setC(r.data as Course)
    if (qs) { ok(await supabase.from('br_questions').delete().eq('course_id', c.id)); if (qs.length) ok(await supabase.from('br_questions').insert(qs.map((x, i) => ({ course_id: c.id, position: i + 1, prompt: x.prompt, options: x.options, answer: x.answer })))) }
  }, 'Saved')
  const upload = (f: File | undefined) => { if (!f) return; run(async () => {
    if (f.size > 20 * 1048576) throw new Error('Files must be under 20 MB.')
    const path = `training/${crypto.randomUUID()}-${safeName(f.name)}`; const r = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type }); if (r.error) throw r.error
    set({ materials: [...c.materials, { name: f.name, path }] })
  }, 'Attached. Press Save to keep it.') }
  const asTemplate = () => run(async () => { const name = window.prompt('Template name', c.title); if (!name) return; ok(await supabase.from('br_templates').insert({ kind: 'course', name: name.slice(0, 120), config: { lessons: c.lessons, audience: c.audience, pass_mark: c.pass_mark, questions: qs ?? [] }, created_by: uid })) }, 'Saved as a template')
  const remove = async () => { if (await confirm({ title: `Delete "${c.title}"?`, text: 'Assignments and results for this course are deleted too.', action: 'Delete', danger: true })) { await run(async () => { ok(await supabase.from('br_courses').delete().eq('id', c.id)) }, 'Deleted'); onClose() } }
  const L = c.lessons; const setL = (i: number, p: Partial<Lesson>) => set({ lessons: L.map((x, j) => (j === i ? { ...x, ...p } : x)) })
  return <Modal wide title={c.title} onClose={onClose}>
    <div className="mb-3 flex flex-wrap items-center gap-2"><Badge s={c.published ? 'published' : 'draft'} /><span className="text-xs text-gray-500">Version {c.version}</span><div className="flex-1" /><button className="btn-ghost" onClick={asTemplate}>Save as template</button><button className="btn-primary" disabled={busy} onClick={save}><Save size={16} />Save</button></div>
    <div className="mb-3 flex gap-1 border-b border-gray-200">{(['edit', 'quiz', 'history'] as const).map((x) => <button key={x} onClick={() => setTab(x)} className={`border-b-2 px-3 py-2 text-sm font-semibold ${tab === x ? 'border-brand-green text-brand-green' : 'border-transparent text-gray-500'}`}>{x === 'edit' ? 'Lessons and settings' : x === 'quiz' ? `Quiz (${qs?.length ?? 0})` : 'Version history'}</button>)}</div>
    {tab === 'history' && <History entity="course" id={c.id} current={c.version} onRestore={(s) => { set({ title: s.title, description: s.description, lessons: s.lessons, pass_mark: s.pass_mark }); setTab('edit'); toast('Restored. Press Save to keep it.') }} />}
    {tab === 'edit' && <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Title"><input className="input" maxLength={160} value={c.title} onChange={(e) => set({ title: e.target.value })} /></Field><Field label="Short description"><input className="input" maxLength={1000} value={c.description ?? ''} onChange={(e) => set({ description: e.target.value })} /></Field></div>
      <div className="grid gap-3 sm:grid-cols-3"><fieldset><legend className="mb-1 text-sm font-semibold text-gray-700">Open to</legend><div className="flex flex-wrap gap-3">{AUD.map(([v, l]) => <label key={v} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={c.audience.includes(v)} onChange={(e) => set({ audience: e.target.checked ? [...c.audience, v] : c.audience.filter((x) => x !== v) })} />{l}</label>)}</div></fieldset>
        <Field label="Pass mark (%)"><input className="input" type="number" min={1} max={100} value={c.pass_mark} onChange={(e) => set({ pass_mark: Math.min(100, Math.max(1, Number(e.target.value) || 70)) })} /></Field>
        <div className="space-y-1"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.certificate} onChange={(e) => set({ certificate: e.target.checked })} />Give a certificate</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.mandatory} onChange={(e) => set({ mandatory: e.target.checked })} />Mandatory</label><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={c.published} onChange={(e) => set({ published: e.target.checked })} />Published</label></div></div>
      <div className="space-y-2"><h3 className="text-sm font-semibold text-gray-700">Lessons</h3>{L.map((l, i) => <div key={i} className="rounded-lg border border-gray-200 p-3"><div className="mb-2 flex gap-2"><input className="input" aria-label="Lesson title" value={l.title} onChange={(e) => setL(i, { title: e.target.value })} /><button aria-label="Remove lesson" className="rounded p-2 text-red-600 hover:bg-red-50" onClick={() => set({ lessons: L.filter((_, j) => j !== i) })}><X size={14} /></button></div><textarea className="input min-h-[7rem]" aria-label="Lesson text" value={l.body} onChange={(e) => setL(i, { body: e.target.value })} /><p className="mt-1 text-xs text-gray-500">Start a line with "- " for a bullet point.</p></div>)}
        <button className="btn-ghost" onClick={() => set({ lessons: [...L, { title: `Lesson ${L.length + 1}`, body: '' }] })}><Plus size={14} />Add lesson</button></div>
      <div className="space-y-2"><h3 className="text-sm font-semibold text-gray-700">Manuals, presentations and other files</h3>
        {c.materials.map((m, i) => <div key={m.path} className="flex items-center justify-between rounded border border-gray-200 px-3 py-1.5 text-sm"><span className="flex items-center gap-1"><Paperclip size={14} />{m.name}</span><button aria-label="Remove" className="text-red-600" onClick={() => set({ materials: c.materials.filter((_, j) => j !== i) })}><X size={14} /></button></div>)}
        <label className="btn-ghost cursor-pointer"><Upload size={14} />Attach a file<input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx,.pptx" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} /></label></div>
      <div className="border-t pt-3"><button className="btn-ghost text-red-600" onClick={remove}><Trash2 size={16} />Delete course</button></div></div>}
    {tab === 'quiz' && <div className="space-y-3">{qs == null ? <p className="text-sm text-gray-500">Loading…</p> : <>
      <p className="text-sm text-gray-600">Learners never receive the correct answers. Marking is done on the server.</p>
      {qs.map((x, i) => <div key={i} className="rounded-lg border border-gray-200 p-3"><div className="mb-2 flex gap-2"><input className="input" aria-label="Question" value={x.prompt} onChange={(e) => setQs(qs.map((y, j) => (j === i ? { ...y, prompt: e.target.value } : y)))} /><button aria-label="Remove question" className="rounded p-2 text-red-600 hover:bg-red-50" onClick={() => setQs(qs.filter((_, j) => j !== i))}><X size={14} /></button></div>
        {x.options.map((o, k) => <div key={k} className="mb-1 flex items-center gap-2"><input type="radio" name={'ans' + i} aria-label="Correct answer" checked={x.answer === k} onChange={() => setQs(qs.map((y, j) => (j === i ? { ...y, answer: k } : y)))} /><input className="input" value={o} onChange={(e) => setQs(qs.map((y, j) => (j === i ? { ...y, options: y.options.map((z, m) => (m === k ? e.target.value : z)) } : y)))} />{x.options.length > 2 && <button aria-label="Remove choice" onClick={() => setQs(qs.map((y, j) => (j === i ? { ...y, options: y.options.filter((_, m) => m !== k), answer: y.answer >= k && y.answer > 0 ? y.answer - 1 : y.answer } : y)))}><X size={14} /></button>}</div>)}
        {x.options.length < 6 && <button className="text-sm font-semibold text-brand-green" onClick={() => setQs(qs.map((y, j) => (j === i ? { ...y, options: [...y.options, ''] } : y)))}>+ Add choice</button>}</div>)}
      <button className="btn-ghost" onClick={() => setQs([...qs, { prompt: 'New question', options: ['Choice 1', 'Choice 2'], answer: 0 }])}><Plus size={14} />Add question</button></>}</div>}
  </Modal>
}

// ------------------------------------------------------------------ learners
export function MyTraining() {
  const { session } = useAuth(); const uid = session!.user.id
  const q = useQuery(async () => {
    const [a, p] = await Promise.all([supabase.from('br_assignments').select('*, br_courses(*)').eq('user_id', uid).order('created_at', { ascending: false }), supabase.from('profiles').select('full_name,email').eq('id', uid).single()])
    return { asg: ok(a) as unknown as (Asg & { br_courses: Course })[], name: (ok(p) as { full_name: string | null; email: string }).full_name || session!.user.email || '' }
  }, [uid])
  const [open, setOpen] = useState<(Asg & { br_courses: Course }) | null>(null)
  return <Async q={q}>{({ asg, name }) => asg.length === 0 ? <EmptyState title="No training assigned to you yet" text="When an administrator assigns you a course, it appears here." icon={<BookOpen />} /> : (
    <div className="space-y-3">{asg.map((a) => <div key={a.id} className="card flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1"><b>{a.br_courses.title}</b>{a.br_courses.mandatory && <span className="ml-2 text-xs font-semibold text-red-600">Mandatory</span>}<p className="text-sm text-gray-600">{a.br_courses.description}</p><div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500"><Badge s={a.status} />{a.due_on && <span>Due {date(a.due_on)}</span>}{a.score != null && <span>Score {a.score}%</span>}</div></div>
      <span className="flex gap-2">{a.status === 'completed' && a.certificate_no && <button className="btn-ghost" onClick={async () => saveBlob(await certificatePdf({ name, course: a.br_courses.title, score: a.score ?? 100, certNo: a.certificate_no!, date: date(a.completed_at) }), fileSafe('Certificate ' + a.br_courses.title) + '.pdf')}><Award size={16} />Certificate</button>}
        {a.status !== 'completed' && <button className="btn-primary" onClick={() => setOpen(a)}>{a.status === 'assigned' ? 'Start' : a.status === 'failed' ? 'Try again' : 'Continue'}</button>}</span></div>)}
      {open && <Learn a={open} onClose={() => { setOpen(null); q.reload() }} />}</div>)}</Async>
}

function Learn({ a, onClose }: { a: Asg & { br_courses: Course }; onClose: () => void }) {
  const c = a.br_courses; const { run, busy } = useAction()
  const [step, setStep] = useState(a.status === 'failed' ? c.lessons.length : Math.min(a.last_lesson, Math.max(0, c.lessons.length - 1)))
  const quiz = useQuery(async () => ok(await supabase.rpc('br_learner_questions', { p_assignment: a.id })) as { id: string; position: number; prompt: string; options: string[] }[], [a.id])
  const [ans, setAns] = useState<number[]>([]); const [res, setRes] = useState<{ score: number; passed: boolean; pass_mark: number; certificate_no: string | null } | null>(null)
  const atQuiz = step >= c.lessons.length; const l = c.lessons[step]
  const go = (n: number) => { setStep(n); void supabase.rpc('br_set_progress', { p_assignment: a.id, p_lesson: n }) }
  const open = async (p: string) => { window.open(await signedUrl(BUCKET, p), '_blank', 'noopener') }
  return <Modal wide title={c.title} onClose={onClose}>
    <Progress value={Math.round((Math.min(step, c.lessons.length) / (c.lessons.length + 1)) * 100)} />
    {res ? <div className="space-y-3 py-6 text-center"><p className={`text-xl font-semibold ${res.passed ? 'text-brand-green' : 'text-red-600'}`}>{res.passed ? 'Well done, you passed!' : 'Not passed this time'}</p><p>Your score: <b>{res.score}%</b> (pass mark {res.pass_mark}%)</p>{res.certificate_no && <p className="text-sm text-gray-600">Certificate {res.certificate_no} is on your Training page.</p>}<button className="btn-primary" onClick={onClose}>Close</button></div>
    : !atQuiz ? <div className="mt-4 space-y-3"><h3 className="font-display text-lg font-semibold">{l.title}</h3><Body text={l.body} />
      {step === 0 && c.materials.length > 0 && <div className="space-y-1"><p className="text-sm font-semibold">Course files</p>{c.materials.map((m) => <button key={m.path} className="mr-2 inline-flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs hover:bg-gray-50" onClick={() => open(m.path)}><Paperclip size={12} />{m.name}</button>)}</div>}
      <div className="flex justify-between pt-2"><button className="btn-ghost" disabled={step === 0} onClick={() => go(step - 1)}>Back</button><button className="btn-primary" onClick={() => go(step + 1)}>{step === c.lessons.length - 1 ? 'Go to the quiz' : 'Next lesson'}</button></div></div>
    : <Async q={quiz}>{(qs) => qs.length === 0 ? <div className="space-y-3 py-4"><p className="text-sm">This course has no quiz. Press the button to complete it.</p><button className="btn-primary" disabled={busy} onClick={() => run(async () => { const r = await supabase.rpc('br_grade', { p_assignment: a.id, p_answers: [] }); if (r.error) throw r.error; setRes(r.data) })}>Complete course</button></div> : (
      <div className="mt-4 space-y-4">{qs.map((x, i) => <fieldset key={x.id}><legend className="mb-1 text-sm font-semibold">{i + 1}. {x.prompt}</legend>{x.options.map((o, k) => <label key={k} className="flex items-center gap-2 py-0.5 text-sm"><input type="radio" name={'q' + i} checked={ans[i] === k} onChange={() => { const n = [...ans]; n[i] = k; setAns(n) }} />{o}</label>)}</fieldset>)}
        <div className="flex justify-between"><button className="btn-ghost" onClick={() => go(c.lessons.length - 1)}>Back to lessons</button><button className="btn-primary" disabled={busy || qs.some((_, i) => ans[i] == null)} onClick={() => run(async () => { const r = await supabase.rpc('br_grade', { p_assignment: a.id, p_answers: qs.map((_, i) => ans[i]) }); if (r.error) throw r.error; setRes(r.data) })}>Submit answers</button></div></div>)}</Async>}
  </Modal>
}

import { useMemo, useRef, useState, type FormEvent } from 'react'
import { ChevronRight, Download, File as FileIcon, Folder, FolderPlus, Share2, Trash2, Undo2, Upload } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, Badge, EmptyState, Field, Modal, PageHeader, SearchBox, Tabs, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { bytes, clean, dateTime, label } from '../../lib/format'
import { safeName } from '../../lib/files'
import { callFn } from '../../lib/invoke'
import { useStaff } from '../../lib/hooks'
import { ROLE_LABEL, STAFF_ROLES } from '../../lib/roles'

// New uploads go to Cloudflare R2 once the r2-files function is configured; older files stay in Supabase Storage.
let r2State: Promise<boolean> | null = null
const r2Ready = () => (r2State ??= callFn<{ configured: boolean }>('r2-files', { action: 'status' }).then((r) => r.configured).catch(() => false))
const r2Call = (body: Record<string, unknown>) => callFn('r2-files', body)

type Fold = { id: string; name: string; parent_id: string | null; owner_id: string }
type DFile = { id: string; folder_id: string | null; name: string; storage_path: string; mime_type: string; size_bytes: number; owner_id: string; is_trashed: boolean; updated_at: string }
type Perm = { id: string; grantee_user_id: string | null; grantee_role: string | null; level: string; expires_at: string | null }
type Act = { id: number; file_name: string | null; actor_id: string | null; action: string; created_at: string }
type Target = { kind: 'file' | 'folder'; id: string; name: string }
const MAX_MB = 100

export default function Drive() {
  const { session, role } = useAuth(); const uid = session!.user.id; const admin = role === 'super_admin' || role === 'admin'
  const [tab, setTab] = useState('files'); const [cur, setCur] = useState<string | null>(null); const [s, setS] = useState('')
  const [share, setShare] = useState<Target | null>(null); const [mk, setMk] = useState(false)
  const q = useQuery(async () => {
    const [f, d] = await Promise.all([supabase.from('drive_folders').select('*').order('name'), supabase.from('drive_files').select('*').order('name').limit(2000)])
    return { folders: ok(f) as Fold[], files: ok(d) as DFile[] }
  }, [])
  const staff = useStaff(); const names = useMemo(() => Object.fromEntries((staff.data ?? []).map((x) => [x.id, x.full_name])), [staff.data])
  const { run, busy } = useAction(); const { toast, confirm } = useFeedback()
  const pick = useRef<HTMLInputElement>(null)
  const can = (owner: string) => admin || owner === uid // others only download; the database decides the rest

  const data = q.data
  const ids = new Set((data?.folders ?? []).map((f) => f.id))
  const inCur = (parent: string | null) => (cur === null ? parent === null || !ids.has(parent) : parent === cur)
  const folders = (data?.folders ?? []).filter((f) => inCur(f.parent_id) && (!s || f.name.toLowerCase().includes(s.toLowerCase())))
  const files = (data?.files ?? []).filter((f) => !f.is_trashed && inCur(f.folder_id) && (!s || f.name.toLowerCase().includes(s.toLowerCase())))
  const trash = (data?.files ?? []).filter((f) => f.is_trashed)
  const crumbs: Fold[] = []; for (let c = cur; c;) { const f = data?.folders.find((x) => x.id === c); if (!f) break; crumbs.unshift(f); c = f.parent_id }

  const upload = (list: FileList | null) => { if (!list?.length) return; run(async () => {
    for (const f of Array.from(list)) {
      if (f.size > MAX_MB * 1048576) throw new Error(`${f.name} is larger than ${MAX_MB} MB.`)
      if (f.size === 0) throw new Error(`${f.name} is empty.`)
      let path = `${uid}/${crypto.randomUUID()}/${safeName(f.name)}`
      if (await r2Ready()) {
        const g = await r2Call({ action: 'put', name: f.name, size: f.size, type: f.type }) as { key: string; url: string }
        const put = await fetch(g.url, { method: 'PUT', body: f }); if (!put.ok) throw new Error('Upload to storage failed. Check the R2 bucket CORS settings.')
        path = 'r2:' + g.key
      } else {
        const up = await supabase.storage.from('drive').upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false }); if (up.error) throw up.error
      }
      const r = await supabase.from('drive_files').insert({ folder_id: cur, name: clean(f.name).slice(0, 200), storage_path: path, mime_type: f.type || 'application/octet-stream', size_bytes: f.size, owner_id: uid })
      if (r.error) { if (!path.startsWith('r2:')) await supabase.storage.from('drive').remove([path]); throw r.error }
    }
    q.reload() }, 'Uploaded') }
  const download = (f: DFile) => run(async () => {
    let url: string
    if (f.storage_path.startsWith('r2:')) url = ((await r2Call({ action: 'get', path: f.storage_path, name: f.name })) as { url: string }).url
    else {
      const { data: u, error } = await supabase.storage.from('drive').createSignedUrl(f.storage_path, 120, { download: f.name })
      if (error || !u) throw new Error('You do not have permission to download this file.')
      url = u.signedUrl
    }
    await supabase.from('drive_activity').insert({ file_id: f.id, file_name: f.name, actor_id: uid, action: 'download' })
    window.open(url, '_blank', 'noopener') })
  const setTrashed = (f: DFile, v: boolean) => run(async () => { ok(await supabase.from('drive_files').update({ is_trashed: v }).eq('id', f.id)); q.reload() }, v ? 'Moved to trash' : 'Restored')
  const rename = async (f: DFile) => { const n = window.prompt('New name', f.name); if (!n || !clean(n) || clean(n) === f.name) return; await run(async () => { ok(await supabase.from('drive_files').update({ name: clean(n).slice(0, 200) }).eq('id', f.id)); q.reload() }, 'Renamed') }
  const purge = async (f: DFile) => { if (!(await confirm({ title: `Delete “${f.name}” forever?`, text: 'This cannot be undone.', action: 'Delete forever', danger: true }))) return
    run(async () => {
      if (f.storage_path.startsWith('r2:')) await r2Call({ action: 'delete', id: f.id })
      else { const rm = await supabase.storage.from('drive').remove([f.storage_path]); if (rm.error) throw rm.error; ok(await supabase.from('drive_files').delete().eq('id', f.id)) }
      q.reload() }, 'Deleted') }
  const delFolder = async (f: Fold) => { if (!(await confirm({ title: `Delete folder “${f.name}”?`, text: 'Sub-folders go with it. Files inside move to the top level.', action: 'Delete folder', danger: true }))) return
    run(async () => { ok(await supabase.from('drive_folders').delete().eq('id', f.id)); q.reload() }, 'Folder deleted') }

  return (
    <>
      <PageHeader title="EU-AFRIC Drive" sub="Company files with per-person and per-role access. Every upload, download and share is logged."
        actions={<><button className="btn-ghost" onClick={() => setMk(true)}><FolderPlus size={16} />New folder</button>
          <button className="btn-primary" disabled={busy} onClick={() => pick.current?.click()}><Upload size={16} />Upload</button>
          <input ref={pick} type="file" multiple className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = '' }} /></>} />
      <Tabs tabs={[{ id: 'files', label: 'Files' }, { id: 'trash', label: 'Trash', count: trash.length }, { id: 'activity', label: 'Activity' }]} value={tab} onChange={setTab} />

      {tab === 'files' && <>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <button className={`font-semibold ${cur === null ? 'text-brand-black' : 'text-brand-green hover:underline'}`} onClick={() => setCur(null)}>Drive</button>
          {crumbs.map((c) => <span key={c.id} className="flex items-center gap-2"><ChevronRight size={14} className="text-gray-400" /><button className="font-semibold text-brand-green hover:underline" onClick={() => setCur(c.id)}>{c.name}</button></span>)}
          <div className="ml-auto"><SearchBox value={s} onChange={setS} placeholder="Search this folder" /></div>
        </div>
        <Async q={q} empty={() => !folders.length && !files.length && <EmptyState title="This folder is empty" text="Upload files or create a folder." icon={<Folder size={32} />} />}>{() => (
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white"><table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="bg-brand-grey text-xs uppercase tracking-wide text-gray-500"><tr><th className="px-3 py-2.5">Name</th><th className="px-3 py-2.5">Owner</th><th className="px-3 py-2.5">Size</th><th className="px-3 py-2.5">Modified</th><th /></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {folders.map((f) => <tr key={f.id} className="hover:bg-brand-grey/70">
                <td className="px-3 py-2.5"><button className="flex items-center gap-2 font-semibold" onClick={() => { setCur(f.id); setS('') }}><Folder size={18} className="text-brand-yellow" />{f.name}</button></td>
                <td className="px-3 py-2.5">{names[f.owner_id] ?? 'Staff member'}</td><td className="px-3 py-2.5">—</td><td className="px-3 py-2.5">—</td>
                <td className="px-3 py-2.5 text-right">{can(f.owner_id) && <><button className="p-1.5 text-gray-500 hover:text-brand-green" aria-label="Share folder" onClick={() => setShare({ kind: 'folder', id: f.id, name: f.name })}><Share2 size={16} /></button>
                  <button className="p-1.5 text-gray-500 hover:text-red-600" aria-label="Delete folder" onClick={() => delFolder(f)}><Trash2 size={16} /></button></>}</td></tr>)}
              {files.map((f) => <tr key={f.id} className="hover:bg-brand-grey/70">
                <td className="px-3 py-2.5"><span className="flex items-center gap-2 font-semibold"><FileIcon size={18} className="text-gray-400" /><span className="break-all">{f.name}</span></span></td>
                <td className="px-3 py-2.5">{names[f.owner_id] ?? 'Staff member'}</td><td className="px-3 py-2.5">{bytes(f.size_bytes)}</td><td className="px-3 py-2.5">{dateTime(f.updated_at)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">
                  <button className="p-1.5 text-gray-500 hover:text-brand-green" aria-label="Download" disabled={busy} onClick={() => download(f)}><Download size={16} /></button>
                  {can(f.owner_id) && <><button className="p-1.5 text-gray-500 hover:text-brand-green" aria-label="Share" onClick={() => setShare({ kind: 'file', id: f.id, name: f.name })}><Share2 size={16} /></button>
                    <button className="px-1.5 text-xs font-semibold text-gray-500 hover:text-brand-green" onClick={() => rename(f)}>Rename</button>
                    <button className="p-1.5 text-gray-500 hover:text-red-600" aria-label="Move to trash" onClick={() => setTrashed(f, true)}><Trash2 size={16} /></button></>}
                </td></tr>)}
            </tbody></table></div>)}</Async></>}

      {tab === 'trash' && (trash.length === 0 ? <EmptyState title="Trash is empty" /> :
        <ul className="divide-y rounded-xl border bg-white">{trash.map((f) => <li key={f.id} className="flex items-center justify-between gap-3 p-3 text-sm">
          <span className="break-all font-semibold">{f.name} <span className="font-normal text-gray-500">· {bytes(f.size_bytes)}</span></span>
          {can(f.owner_id) && <span className="flex gap-2"><button className="btn-ghost !py-1" onClick={() => setTrashed(f, false)}><Undo2 size={14} />Restore</button><button className="btn-danger !py-1" onClick={() => purge(f)}>Delete forever</button></span>}</li>)}</ul>)}

      {tab === 'activity' && <ActivityTab names={names} />}
      {share && <ShareDialog t={share} onClose={() => setShare(null)} toast={toast} />}
      {mk && <NewFolder parent={cur} onClose={() => setMk(false)} onDone={() => { setMk(false); q.reload() }} />}
    </>
  )
}

function NewFolder({ parent, onClose, onDone }: { parent: string | null; onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction(); const [n, setN] = useState('')
  const go = (e: FormEvent) => { e.preventDefault(); run(async () => { ok(await supabase.from('drive_folders').insert({ name: clean(n).slice(0, 120), parent_id: parent, owner_id: session!.user.id })); onDone() }, 'Folder created') }
  return <Modal title="New folder" onClose={onClose} small><form onSubmit={go} className="space-y-3"><Field label="Name"><input className="input" autoFocus required maxLength={120} value={n} onChange={(e) => setN(e.target.value)} /></Field>
    <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !n.trim()}>Create</button></div></form></Modal>
}

function ActivityTab({ names }: { names: Record<string, string> }) {
  const q = useQuery(async () => ok(await supabase.from('drive_activity').select('*').order('created_at', { ascending: false }).limit(200)) as Act[], [])
  return <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="No activity yet" />}>{(d) =>
    <ul className="divide-y rounded-xl border bg-white">{d.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-2 p-3 text-sm"><Badge s={a.action === 'download' || a.action === 'view' ? 'open' : a.action === 'trash' || a.action === 'unshare' ? 'cancelled' : 'active'} text={label(a.action)} />
      <b className="break-all">{a.file_name ?? 'a file'}</b><span className="text-gray-500">by {a.actor_id ? names[a.actor_id] ?? 'Staff member' : 'system'} · {dateTime(a.created_at)}</span></li>)}</ul>}</Async>
}

function ShareDialog({ t, onClose, toast }: { t: Target; onClose: () => void; toast: (s: string, k?: 'ok' | 'err') => void }) {
  const staff = useStaff(); const { session } = useAuth(); const { run, busy } = useAction()
  const col = t.kind === 'file' ? 'file_id' : 'folder_id'
  const q = useQuery(async () => ok(await supabase.from('drive_permissions').select('id, grantee_user_id, grantee_role, level, expires_at').eq(col, t.id).order('created_at')) as Perm[], [t.id])
  const [who, setWho] = useState(''); const [level, setLevel] = useState('download'); const [exp, setExp] = useState('')
  const names = Object.fromEntries((staff.data ?? []).map((x) => [x.id, x.full_name]))
  const add = () => run(async () => {
    if (!who) throw new Error('Choose a person or a role.')
    const row: Record<string, unknown> = { [col]: t.id, level, granted_by: session!.user.id, expires_at: exp ? new Date(exp + 'T23:59:59').toISOString() : null }
    if (who.startsWith('role:')) row.grantee_role = who.slice(5); else row.grantee_user_id = who
    ok(await supabase.from('drive_permissions').insert(row)); setWho(''); q.reload()
  }, 'Access granted')
  const remove = (p: Perm) => run(async () => { ok(await supabase.from('drive_permissions').delete().eq('id', p.id)); q.reload() }, 'Access removed')
  const change = (p: Perm, l: string) => run(async () => { ok(await supabase.from('drive_permissions').update({ level: l }).eq('id', p.id)); q.reload(); toast('Access updated') })
  return (
    <Modal title={`Share “${t.name}”`} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
          <select className="input" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person or role"><option value="">Add a person or role…</option>
            <optgroup label="Roles">{STAFF_ROLES.map((r) => <option key={r} value={'role:' + r}>Everyone who is {ROLE_LABEL[r]}</option>)}</optgroup>
            <optgroup label="People">{(staff.data ?? []).filter((x) => x.id !== session!.user.id && x.status === 'active').map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}</optgroup></select>
          <select className="input" value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Access level"><option value="view">Can see it exists</option><option value="download">Can download</option><option value="edit">Can edit</option><option value="manage">Can manage and share</option></select>
          <input className="input" type="date" value={exp} onChange={(e) => setExp(e.target.value)} aria-label="Expires on" title="Expires (optional)" />
          <button className="btn-primary" disabled={busy} onClick={add}>Share</button></div>
        <Async q={q} empty={(d) => d.length === 0 && <p className="text-gray-500">Only you and administrators can open this {t.kind}.</p>}>{(d) =>
          <ul className="divide-y rounded-lg border">{d.map((p) => <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
            <span className="font-semibold">{p.grantee_user_id ? names[p.grantee_user_id] ?? 'Staff member' : `All ${ROLE_LABEL[p.grantee_role as keyof typeof ROLE_LABEL] ?? p.grantee_role}s`}{p.expires_at && <span className="ml-2 text-xs font-normal text-gray-500">until {new Date(p.expires_at).toLocaleDateString('en-GB')}</span>}</span>
            <span className="flex items-center gap-2"><select className="input !w-auto !py-1" value={p.level} onChange={(e) => change(p, e.target.value)}>{['view', 'download', 'edit', 'manage'].map((l) => <option key={l} value={l}>{label(l)}</option>)}</select>
              <button className="btn-ghost !py-1" disabled={busy} onClick={() => remove(p)}>Remove</button></span></li>)}</ul>}</Async>
      </div>
    </Modal>
  )
}

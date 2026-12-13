import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Check, Pause, Play, Plus, Trash2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Async, Badge, Field, Modal, PageHeader, SearchBox, Select, Table, Tabs, matches, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, date, dateTime, ghs } from '../../lib/format'
import { useAuth } from '../../auth/AuthContext'
import { deleteAccount } from '../../lib/deleteAccount'
import MessagesView from '../../components/Messages'
import type { Client, Invoice, Payment, Project } from '../../lib/types'
import { IdentityFields, IdentityView } from '../../components/Identity'
import { emptyIdentity, identityIssue, type Identity } from '../../lib/identity'

type Row = Client & { profiles: { id: string; full_name: string; email: string; phone: string | null; status: string; rejection_reason: string | null; created_at: string } }

function NewClient({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ full_name: '', email: '', phone: '', company: '', agent_id: '' }); const [idn, setIdn] = useState<Identity>(emptyIdentity); const { run, busy } = useAction()
  const agents = useQuery(async () => ok(await supabase.from('agents').select('user_id, code, profiles(full_name)').eq('status', 'active')) as unknown as { user_id: string; code: string; profiles: { full_name: string } | null }[], [])
  const submit = async (e: FormEvent) => { e.preventDefault()
    const d = await run(async () => { const bad = identityIssue(idn, false); if (bad) throw new Error(bad); const { data, error } = await supabase.functions.invoke('admin-create-client', { body: { full_name: clean(f.full_name), email: f.email.trim(), phone: clean(f.phone), company: clean(f.company), address: clean(idn.residential_address), identity: idn, agent_id: f.agent_id } })
      if (error) { let m = error.message; try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) m = j.error } catch { /* ignore */ } throw new Error(m) }
      if (data?.error) throw new Error(data.error) }, 'Client added. A password-setup email was sent.'); if (d) onDone() }
  return <Modal title="Add client" onClose={onClose} small><form onSubmit={submit} className="space-y-4">
    <Field label="Full name"><input className="input" required maxLength={120} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
    <Field label="Email"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
    <Field label="Phone (optional)"><input className="input" maxLength={40} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
    <Field label="Company (optional)"><input className="input" maxLength={160} value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></Field>
    <p className="text-sm font-semibold text-gray-800">Client details (Ghana Card optional)</p><IdentityFields v={idn} set={setIdn} strict={false} />
    <Field label="Referred by agent (optional)"><select className="input" value={f.agent_id} onChange={(e) => setF({ ...f, agent_id: e.target.value })}><option value="">No agent</option>{(agents.data ?? []).map((a) => <option key={a.user_id} value={a.user_id}>{a.profiles?.full_name || a.code}</option>)}</select></Field>
    <p className="text-xs text-gray-500">The client is approved straight away and receives an email to set their own password.</p>
    <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Add client</button></div></form></Modal>
}

function useReview(reload: () => void) {
  const { run } = useAction(); const { confirm } = useFeedback()
  const [rejecting, setRejecting] = useState<Row | null>(null)
  return {
    rejecting, setRejecting,
    approve: async (r: Row) => { if (await confirm({ title: `Approve ${r.profiles.full_name}?`, text: 'They will be able to sign in and use the client portal.', action: 'Approve' })) { await run(async () => { ok(await supabase.rpc('review_client_application', { p_user: r.profile_id, p_decision: 'approved' })) }, 'Client approved'); reload() } },
    setStatus: async (r: Row, s: 'active' | 'suspended') => { if (await confirm({ title: `${s === 'active' ? 'Activate' : 'Suspend'} ${r.profiles.full_name}?`, text: s === 'suspended' ? 'They will lose access immediately.' : undefined, action: s === 'active' ? 'Activate' : 'Suspend', danger: s === 'suspended' })) { await run(async () => { ok(await supabase.rpc('set_account_status', { p_user: r.profile_id, p_status: s })) }, 'Account updated'); reload() } },
    remove: async (r: Row, then?: () => void) => { if (await confirm({ title: `Delete ${r.profiles.full_name || r.profiles.email}?`, text: 'Their personal details are erased and they can no longer sign in. Invoices and payments are kept for accounting, without their name. This cannot be undone.', action: 'Delete account', danger: true })) { const d = await run(async () => { await deleteAccount(r.profile_id) }, 'Account deleted'); if (d) { reload(); then?.() } } },
    reject: async (r: Row, note: string) => { const d = await run(async () => { ok(await supabase.rpc('review_client_application', { p_user: r.profile_id, p_decision: 'rejected', p_note: note || null })) }, 'Registration rejected'); if (d) { setRejecting(null); reload() } },
  }
}
function RejectModal({ r, onClose, onSubmit }: { r: Row; onClose: () => void; onSubmit: (n: string) => void }) {
  const [n, setN] = useState('')
  return <Modal title={`Reject ${r.profiles.full_name}`} onClose={onClose} small>
    <Field label="Reason (shown to the applicant)"><textarea className="input" rows={3} maxLength={500} value={n} onChange={(e) => setN(e.target.value)} /></Field>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-danger" onClick={() => onSubmit(n.trim())}>Reject</button></div></Modal>
}
const Actions = ({ r, rv, then }: { r: Row; rv: ReturnType<typeof useReview>; then?: () => void }) => (
  <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
    {(r.profiles.status === 'pending' || r.profiles.status === 'rejected') && <button className="btn-primary !px-2 !py-1 text-xs" onClick={() => rv.approve(r)}><Check size={13} />Approve</button>}
    {r.profiles.status === 'pending' && <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => rv.setRejecting(r)}><X size={13} />Reject</button>}
    {r.profiles.status === 'active' && <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => rv.setStatus(r, 'suspended')}><Pause size={13} />Suspend</button>}
    {r.profiles.status === 'suspended' && <button className="btn-primary !px-2 !py-1 text-xs" onClick={() => rv.setStatus(r, 'active')}><Play size={13} />Activate</button>}
    <button className="btn-ghost !px-2 !py-1 text-xs text-red-600" title="Delete account" onClick={() => rv.remove(r, then)}><Trash2 size={13} /></button>
  </div>
)

export default function AdminClients() {
  const nav = useNavigate()
  const q = useQuery(async () => {
    const [c, r] = await Promise.all([
      supabase.from('clients').select('*, profiles!inner(id, full_name, email, phone, status, rejection_reason, created_at)').is('profiles.deleted_at', null).order('created_at', { ascending: false }),
      supabase.from('user_roles').select('user_id').neq('role', 'client'),
    ])
    // Staff and agents never belong on the client list, even if an old client record is left over.
    const notClients = new Set((r.error ? [] : r.data).map((x) => x.user_id))
    return (ok(c) as unknown as Row[]).filter((x) => !notClients.has(x.profile_id))
  }, [])
  const rv = useReview(q.reload)
  const [s, setS] = useState(''); const [st, setSt] = useState('all'); const [add, setAdd] = useState(false)
  const { role } = useAuth(); const canAdd = role === 'super_admin' || role === 'admin'
  return (
    <>
      <PageHeader title="Clients" sub="Review registrations and manage client accounts." actions={canAdd && <button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} />Add client</button>} />
      {add && <NewClient onClose={() => setAdd(false)} onDone={() => { setAdd(false); q.reload() }} />}
      <div className="mb-3 flex flex-wrap gap-2"><SearchBox value={s} onChange={setS} placeholder="Search name, email, company" /><Select value={st} onChange={setSt} options={['pending', 'active', 'rejected', 'suspended']} all="All statuses" /></div>
      <Async q={q}>{(rows) => <Table rows={rows.filter((r) => (st === 'all' || r.profiles.status === st) && matches(s, r.profiles.full_name, r.profiles.email, r.company_name, r.profiles.phone))} onRow={(r) => nav(`/admin/clients/${r.id}`)} cols={[
        { header: 'Client', cell: (r) => <div><p className="font-semibold">{r.profiles.full_name || '—'}</p><p className="text-xs text-gray-500">{r.profiles.email}</p></div> },
        { header: 'Company', cell: (r) => r.company_name || '—' }, { header: 'Phone', cell: (r) => r.profiles.phone || '—' },
        { header: 'Registered', cell: (r) => date(r.profiles.created_at) }, { header: 'Status', cell: (r) => <Badge s={r.profiles.status} /> },
        { header: 'Actions', cell: (r) => <Actions r={r} rv={rv} /> },
      ]} />}</Async>
      {rv.rejecting && <RejectModal r={rv.rejecting} onClose={() => rv.setRejecting(null)} onSubmit={(n) => rv.reject(rv.rejecting!, n)} />}
    </>
  )
}

export function ClientDetail() {
  const { id } = useParams()
  const [tab, setTab] = useState('overview')
  const q = useQuery(async () => {
    const [c, p, i, pay, ag] = await Promise.all([
      supabase.from('clients').select('*, profiles!inner(id, full_name, email, phone, status, rejection_reason, created_at)').eq('id', id!).maybeSingle(),
      supabase.from('projects').select('*').eq('client_id', id!).order('created_at', { ascending: false }),
      supabase.from('invoices').select('*').eq('client_id', id!).order('created_at', { ascending: false }),
      supabase.from('payments').select('*, invoices(number)').eq('client_id', id!).order('paid_at', { ascending: false }),
      supabase.from('agents').select('user_id, code, profiles(full_name)'),
    ])
    return { c: ok(c) as unknown as Row | null, projects: ok(p) as Project[], inv: ok(i) as Invoice[], pay: ok(pay) as unknown as Payment[], agents: (ag.error ? [] : ag.data) as unknown as { user_id: string; code: string; profiles: { full_name: string } | null }[] }
  }, [id])
  const rv = useReview(q.reload)
  const nav = useNavigate()
  const { role } = useAuth(); const { run } = useAction()
  const canAssign = role === 'super_admin' || role === 'admin'
  return (
    <>
      <Link to="/admin/clients" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-green"><ArrowLeft size={14} />All clients</Link>
      <Async q={q}>{({ c, projects, inv, pay, agents }) => !c ? <p>Client not found.</p> : (
        <>
          <PageHeader title={c.profiles.full_name || c.profiles.email} sub={c.company_name ?? undefined} actions={<Actions r={c} rv={rv} then={() => nav('/admin/clients')} />} />
          <IdentityView userId={c.profile_id} />
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'overview', label: 'Profile' }, { id: 'projects', label: 'Projects', count: projects.length }, { id: 'payments', label: 'Payments', count: pay.length }, { id: 'messages', label: 'Messages' }]} />
          {tab === 'overview' && <div className="card grid gap-4 text-sm sm:grid-cols-2">
            {([['Email', c.profiles.email], ['Phone', c.profiles.phone || '—'], ['Company', c.company_name || '—'], ['Address', c.address || '—'], ['Registered', dateTime(c.profiles.created_at)]] as [string, string][]).map(([k, v]) => <div key={k}><p className="text-xs font-semibold uppercase text-gray-500">{k}</p><p>{v}</p></div>)}
            <div><p className="text-xs font-semibold uppercase text-gray-500">Referred by agent</p>
              {canAssign ? <select className="input mt-1" value={c.agent_id ?? ''} onChange={async (e) => { await run(async () => { const { error } = await supabase.from('clients').update({ agent_id: e.target.value || null }).eq('id', c.id); if (error) throw error }, 'Agent updated'); q.reload() }}><option value="">No agent</option>{agents.map((a) => <option key={a.user_id} value={a.user_id}>{a.profiles?.full_name || a.code} ({a.code})</option>)}</select>
                : <p>{agents.find((a) => a.user_id === c.agent_id)?.profiles?.full_name ?? '—'}</p>}
              <p className="mt-1 text-xs text-gray-500">Commission applies to payments received after the agent is set.</p></div>
            <div><p className="text-xs font-semibold uppercase text-gray-500">Status</p><Badge s={c.profiles.status} />{c.profiles.rejection_reason && <p className="mt-1 text-xs text-gray-600">Reason: {c.profiles.rejection_reason}</p>}</div></div>}
          {tab === 'projects' && <Table rows={projects} cols={[{ header: 'Project', cell: (p) => <Link className="font-semibold text-brand-green" to={`/admin/projects/${p.id}`}>{p.title}</Link> }, { header: 'Code', cell: (p) => p.code }, { header: 'Status', cell: (p) => <Badge s={p.status} /> }, { header: 'Progress', cell: (p) => p.progress + '%' }, { header: 'ETA', cell: (p) => date(p.estimated_completion) }]} />}
          {tab === 'payments' && <div className="space-y-4">
            <Table rows={inv} cols={[{ header: 'Invoice', cell: (i) => <b>{i.number}</b> }, { header: 'Total', cell: (i) => ghs(i.total) }, { header: 'Paid', cell: (i) => ghs(i.amount_paid) }, { header: 'Status', cell: (i) => <Badge s={i.status} /> }]} />
            <Table rows={pay} cols={[{ header: 'Receipt', cell: (p) => p.receipt_number }, { header: 'Date', cell: (p) => date(p.paid_at) }, { header: 'Amount', cell: (p) => ghs(p.amount) }, { header: 'Status', cell: (p) => <Badge s={p.status} /> }]} /></div>}
          {tab === 'messages' && <MessagesView mode="staff" onlyClientId={c.id} canStart={false} />}
        </>)}</Async>
      {rv.rejecting && <RejectModal r={rv.rejecting} onClose={() => rv.setRejecting(null)} onSubmit={(n) => rv.reject(rv.rejecting!, n)} />}
    </>
  )
}

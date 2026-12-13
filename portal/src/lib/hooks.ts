import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { ok, useQuery } from '../components/ui'
import type { Client } from './types'
import { useAuth } from '../auth/AuthContext'

// The signed-in client's own record (RLS returns only their row, and only while active)
export function useMyClient() {
  return useQuery(async () => ok(await supabase.from('clients').select('*').limit(1).maybeSingle()) as Client | null, [])
}

export type StaffMember = { id: string; full_name: string; email: string; role: string; status: string; job_title: string | null; agent_contact: boolean }
// All staff accounts (non-client). Staff may read these rows under RLS.
// The Super Administrator account is not listed for anyone else.
export function useStaff() {
  const { role: viewer } = useAuth()
  return useQuery(async () => {
    let rq = supabase.from('user_roles').select('user_id, role').neq('role', 'client').neq('role', 'agent')
    if (viewer !== 'super_admin') rq = rq.neq('role', 'super_admin')
    const roles = ok(await rq) as { user_id: string; role: string }[]
    if (!roles.length) return [] as StaffMember[]
    const ps = ok(await supabase.from('profiles').select('id, full_name, email, status, job_title').in('id', roles.map((r) => r.user_id))) as { id: string; full_name: string; email: string; status: string; job_title: string | null }[]
    // staff an administrator has chosen as people agents may message
    const contacts = new Set((ok(await supabase.from('staff_agent_contacts').select('staff_id')) as { staff_id: string }[]).map((c) => c.staff_id))
    return roles.map((r) => { const p = ps.find((x) => x.id === r.user_id); return { id: r.user_id, role: r.role, full_name: p?.full_name || p?.email || 'Staff', email: p?.email ?? '', status: p?.status ?? '', job_title: p?.job_title ?? null, agent_contact: contacts.has(r.user_id) } }) as StaffMember[]
  }, [viewer])
}

export const AREA_LIST = [
  { id: 'clients', label: 'Clients & registrations', hint: 'See clients, review registrations' },
  { id: 'agents', label: 'Agents & commission', hint: 'See agents, rates and commission' },
  { id: 'finance', label: 'Finance', hint: 'Invoices, payments, ledger, online payments' },
  { id: 'requests', label: 'Requests & support', hint: 'Project requests and support tickets' },
  { id: 'documents', label: 'Documents', hint: 'All client documents' },
  { id: 'reports', label: 'Reports', hint: 'The Reports pages (figures still follow the other ticks)' },
] as const
export const AREA_DEFAULT: Record<string, string[]> = {
  clients: ['support_officer', 'accountant'], agents: ['accountant'], finance: ['accountant'], requests: ['support_officer'], documents: ['support_officer'], reports: ['project_manager', 'accountant', 'support_officer'],
}

/** The admin areas the signed-in staff member may use (null while loading). Enforced by the database; this only drives the menus. */
export function useAreas() {
  const { session, role } = useAuth()
  const [areas, setAreas] = useState<string[] | null>(null)
  const uid = session?.user.id
  useEffect(() => {
    if (!uid) { setAreas([]); return }
    let live = true
    supabase.rpc('my_areas').then((r) => { if (live) setAreas(r.error ? [] : ((r.data as string[]) ?? [])) })
    return () => { live = false }
  }, [uid, role])
  return areas
}

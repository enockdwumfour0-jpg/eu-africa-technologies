import { useMemo } from 'react'
import { supabase } from './supabase'
import { ok, useQuery } from '../components/ui'

export type EmpLite = { id: string; profile_id: string; employee_no: string | null; department: string | null; position: string | null; status: string; name: string }

// Employee records with display names (profiles are readable by staff under RLS).
export function useEmployees() {
  const q = useQuery(async () => {
    const es = ok(await supabase.from('employees').select('id, profile_id, employee_no, department, position, status').order('employee_no')) as Omit<EmpLite, 'name'>[]
    if (!es.length) return [] as EmpLite[]
    const ps = ok(await supabase.from('profiles').select('id, full_name, email').in('id', es.map((e) => e.profile_id))) as { id: string; full_name: string; email: string }[]
    return es.map((e) => { const p = ps.find((x) => x.id === e.profile_id); return { ...e, name: p?.full_name || p?.email || 'Employee' } })
  }, [])
  const byId = useMemo(() => Object.fromEntries((q.data ?? []).map((e) => [e.id, e])) as Record<string, EmpLite>, [q.data])
  return { ...q, list: q.data ?? [], byId, nameOf: (id: string | null | undefined) => (id ? byId[id]?.name ?? '—' : '—') }
}

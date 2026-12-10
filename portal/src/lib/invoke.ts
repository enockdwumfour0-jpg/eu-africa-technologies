import { supabase } from './supabase'

/** Calls an edge function and turns every failure into a readable Error (the function's own message when it sent one). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function callFn<T = any>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown> })
  if (error) {
    let msg = error.message
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    try { const j = await (error as any).context?.json?.(); if (j?.error) msg = String(j.error) } catch { /* keep default */ }
    throw new Error(msg)
  }
  if (data && typeof data === 'object' && 'error' in data && (data as { error?: string }).error) throw new Error(String((data as { error: string }).error))
  return data as T
}

/** Staff names by id, from the staff list already used across the dashboard. */
export const dtLocal = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
export const today = () => new Date().toISOString().slice(0, 10)

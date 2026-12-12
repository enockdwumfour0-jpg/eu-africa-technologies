import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, Megaphone, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'

export type Broadcast = { id: string; title: string; body: string; tone: 'info' | 'success' | 'warning' | 'urgent'; display: 'popup' | 'ticker' | 'both'; starts_at: string; ends_at: string | null }

export const TONES: Record<Broadcast['tone'], { bar: string; card: string; icon: typeof Info }> = {
  info: { bar: 'bg-brand-black text-white', card: 'border-brand-green', icon: Info },
  success: { bar: 'bg-brand-green text-white', card: 'border-green-600', icon: CheckCircle2 },
  warning: { bar: 'bg-brand-yellow text-black', card: 'border-yellow-500', icon: AlertTriangle },
  urgent: { bar: 'bg-red-700 text-white', card: 'border-red-600', icon: Megaphone },
}

/** Live broadcasts for the signed-in person, minus the ones they already closed. */
function useBroadcasts() {
  const { session } = useAuth(); const uid = session?.user.id
  const [rows, setRows] = useState<Broadcast[]>([]); const [closed, setClosed] = useState<Set<string>>(new Set())
  const load = useCallback(async () => {
    const now = new Date().toISOString()
    const [b, d] = await Promise.all([
      supabase.from('broadcasts').select('id, title, body, tone, display, starts_at, ends_at').eq('active', true).lte('starts_at', now).order('created_at', { ascending: false }).limit(20),
      supabase.from('broadcast_dismissals').select('broadcast_id')])
    if (b.error || d.error) return
    setRows(((b.data as Broadcast[]) ?? []).filter((x) => !x.ends_at || x.ends_at > now))
    setClosed(new Set((d.data ?? []).map((x: { broadcast_id: string }) => x.broadcast_id)))
  }, [])
  useEffect(() => {
    if (!uid) return
    load()
    const t = window.setInterval(load, 60000)
    const ch = supabase.channel('broadcasts-' + uid).on('postgres_changes', { event: '*', schema: 'public', table: 'broadcasts' }, load).subscribe()
    return () => { window.clearInterval(t); supabase.removeChannel(ch) }
  }, [uid, load])
  const close = useCallback(async (ids: string[]) => {
    if (!uid || !ids.length) return
    setClosed((c) => new Set([...c, ...ids]))
    await supabase.from('broadcast_dismissals').upsert(ids.map((broadcast_id) => ({ broadcast_id, user_id: uid })), { onConflict: 'broadcast_id,user_id', ignoreDuplicates: true })
  }, [uid])
  return { open: rows.filter((r) => !closed.has(r.id)), close }
}

/** Scrolling banner under the header and a pop-up card in the corner. Both can be closed. */
export default function BroadcastLayer() {
  const { open, close } = useBroadcasts()
  const ticker = useMemo(() => open.filter((b) => b.display !== 'popup'), [open])
  const popups = useMemo(() => open.filter((b) => b.display !== 'ticker'), [open])
  // a banner and a pop-up for the same message would nag; each is closed on its own, and closing either one finishes the message
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const pop = popups.find((p) => !hidden.has(p.id))
  const top = ticker[0]
  const text = ticker.map((b) => `${b.title}: ${b.body}`).join('      •      ')
  const secs = Math.max(18, Math.min(120, Math.round(text.length / 6)))
  return (<>
    {top && (
      <div className={`eu-ticker relative flex items-center overflow-hidden ${TONES[top.tone].bar}`} role="status" aria-live="polite" style={{ ['--eu-ticker-dur' as string]: `${secs}s` }}>
        <Megaphone size={16} className="mx-3 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 overflow-hidden py-2 text-sm font-semibold"><span className="eu-ticker-track">{text}</span></div>
        <button className="shrink-0 p-2 hover:bg-black/20" onClick={() => close(ticker.map((b) => b.id))} aria-label="Close announcement"><X size={16} /></button>
      </div>)}
    {pop && (() => { const T = TONES[pop.tone]; const Icon = T.icon; return (
      <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[60] sm:left-auto sm:right-4 sm:w-96" role="alertdialog" aria-labelledby={'bc-' + pop.id}>
        <div className={`eu-pop pointer-events-auto rounded-xl border-l-4 bg-white p-4 shadow-2xl ring-1 ring-black/10 ${T.card}`}>
          <div className="flex items-start gap-3"><Icon size={20} className="mt-0.5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1"><p id={'bc-' + pop.id} className="font-bold">{pop.title}</p><p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm text-gray-700">{pop.body}</p></div>
            <button className="-m-1 rounded p-1 text-gray-500 hover:bg-gray-100" onClick={() => { setHidden(new Set([...hidden, pop.id])); close([pop.id]) }} aria-label="Close message"><X size={18} /></button></div>
          <div className="mt-3 flex justify-end"><button className="btn-primary !py-1.5 text-sm" onClick={() => { setHidden(new Set([...hidden, pop.id])); close([pop.id]) }}>Got it</button></div>
        </div>
      </div>) })()}
  </>)
}

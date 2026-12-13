import { useEffect, useState, type FormEvent } from 'react'
import { Archive, Inbox, Pencil, Reply, Send, Star, Trash2, FileText, ArrowLeft } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthContext'
import { Async, EmptyState, Field, Modal, PageHeader, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { clean, dateTime, listTime } from '../../lib/format'
import { callFn } from '../../lib/invoke'

type Mail = { id: string; in_reply_to?: string | null; thread_id: string; direction: string; folder: string; status: string; from_address: string | null; from_name: string | null; to_addresses: string[]; cc_addresses: string[]; subject: string; body_text: string | null; body_html: string | null; is_read: boolean; is_starred: boolean; error: string | null; created_at: string; sent_at: string | null; received_at: string | null }
const FOLDERS = [['inbox', 'Inbox', Inbox], ['sent', 'Sent', Send], ['drafts', 'Drafts', FileText], ['archive', 'Archive', Archive], ['trash', 'Trash', Trash2]] as const
const EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/
const parse = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)

export default function MailPage() {
  const { session } = useAuth(); const uid = session!.user.id
  const [folder, setFolder] = useState('inbox'); const [open, setOpen] = useState<Mail | null>(null); const [compose, setCompose] = useState<{ reply?: Mail; draft?: Mail } | null>(null)
  const q = useQuery(async () => ok(await supabase.from('email_messages').select('id, in_reply_to, thread_id, direction, folder, status, from_address, from_name, to_addresses, cc_addresses, subject, body_text, body_html, is_read, is_starred, error, created_at, sent_at, received_at').eq('folder', folder).order('created_at', { ascending: false }).limit(100)) as Mail[], [folder])
  const mbox = useQuery(async () => { const r = await supabase.rpc('my_mailbox'); return (r.data as string | null) ?? null }, [])
  const unread = useQuery(async () => { const r = await supabase.from('email_messages').select('id', { count: 'exact', head: true }).eq('folder', 'inbox').eq('is_read', false); return r.count ?? 0 }, [])
  useEffect(() => {
    const ch = supabase.channel('mail-' + uid).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'email_messages', filter: `owner_id=eq.${uid}` }, () => { q.reload(); unread.reload() }).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [uid])
  const refresh = () => { q.reload(); unread.reload() }
  return (
    <>
      <PageHeader title="Mail" sub={mbox.data ? `Your address: ${mbox.data}. Messages are sent from it and replies come back here.` : 'Your work email. Replies come back here.'} actions={<button className="btn-primary" onClick={() => setCompose({})}><Pencil size={16} />Compose</button>} />
      <div className="grid gap-4 md:grid-cols-[12rem_1fr]">
        <nav className="card flex gap-1 overflow-x-auto !p-2 md:flex-col">{FOLDERS.map(([id, l, Icon]) => <button key={id} onClick={() => { setFolder(id); setOpen(null) }} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${folder === id ? 'bg-brand-green/10 font-semibold text-brand-green' : 'hover:bg-gray-50'}`}><Icon size={15} />{l}{id === 'inbox' && !!unread.data && <span className="ml-auto rounded-full bg-brand-green px-1.5 text-xs text-white">{unread.data}</span>}</button>)}</nav>
        <section className="card !p-0">
          {open ? <Reader m={open} onBack={() => setOpen(null)} onChanged={() => { setOpen(null); refresh() }} onReply={() => setCompose({ reply: open })} onEdit={() => setCompose({ draft: open })} />
            : <Async q={q} empty={(d) => d.length === 0 && <EmptyState title="Nothing here" text={folder === 'inbox' ? 'New mail appears here automatically.' : undefined} />}>{(rows) =>
              <ul className="divide-y">{rows.map((m) => <li key={m.id}><button className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-gray-50 ${m.is_read ? '' : 'bg-brand-green/5'}`} onClick={async () => { if (m.folder === 'drafts') return setCompose({ draft: m }); setOpen(m); if (!m.is_read) { await supabase.from('email_messages').update({ is_read: true }).eq('id', m.id); unread.reload() } }}>
                <span className="min-w-0 flex-1"><span className={`block truncate text-sm ${m.is_read ? '' : 'font-bold'}`}>{m.direction === 'inbound' ? m.from_name || m.from_address : `To: ${m.to_addresses.join(', ') || '(no recipient)'}`}</span><span className="block truncate text-sm text-gray-600">{m.subject || '(no subject)'} <span className="text-gray-400">— {(m.body_text ?? '').slice(0, 80)}</span></span></span>
                {m.is_starred && <Star size={14} className="mt-1 fill-brand-gold text-brand-gold" />}<span className="shrink-0 text-xs text-gray-500">{listTime(m.created_at)}</span></button></li>)}</ul>}</Async>}
        </section>
      </div>
      {compose && <Compose reply={compose.reply} draft={compose.draft} onClose={() => setCompose(null)} onDone={() => { setCompose(null); refresh() }} />}
    </>
  )
}

// Remote content and scripts are blocked: the message renders in an empty sandbox with a strict CSP.
const frameDoc = (html: string) => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><base target="_blank"><style>body{font:14px/1.5 Arial,sans-serif;color:#151515;margin:12px;word-wrap:break-word}img{max-width:100%}</style>${html}`

function Reader({ m, onBack, onChanged, onReply, onEdit }: { m: Mail; onBack: () => void; onChanged: () => void; onReply: () => void; onEdit: () => void }) {
  const { run } = useAction(); const { confirm } = useFeedback(); const [star, setStar] = useState(m.is_starred)
  const move = (folder: string, msg: string) => run(async () => { ok(await supabase.from('email_messages').update({ folder }).eq('id', m.id)); onChanged() }, msg)
  const purge = async () => { if (!(await confirm({ title: 'Delete this message forever?', action: 'Delete', danger: true }))) return; run(async () => { ok(await supabase.from('email_messages').delete().eq('id', m.id)); onChanged() }, 'Deleted') }
  void onEdit
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1 border-b p-2">
        <button className="btn-ghost !px-2" onClick={onBack} aria-label="Back"><ArrowLeft size={16} /></button>
        {m.direction === 'inbound' && <button className="btn-ghost !px-2" onClick={onReply}><Reply size={16} />Reply</button>}
        <button className="btn-ghost !px-2" aria-label="Star" onClick={async () => { const v = !star; setStar(v); await supabase.from('email_messages').update({ is_starred: v }).eq('id', m.id) }}><Star size={16} className={star ? 'fill-brand-gold text-brand-gold' : ''} /></button>
        {m.folder !== 'archive' && <button className="btn-ghost !px-2" onClick={() => move('archive', 'Archived')}><Archive size={16} />Archive</button>}
        {m.folder === 'trash' ? <button className="btn-ghost !px-2 text-red-600" onClick={purge}><Trash2 size={16} />Delete forever</button> : <button className="btn-ghost !px-2" onClick={() => move('trash', 'Moved to trash')}><Trash2 size={16} />Trash</button>}
      </div>
      <div className="space-y-1 p-4 text-sm"><h2 className="text-lg font-semibold">{m.subject || '(no subject)'}</h2>
        <p className="text-gray-600">From {m.from_name ? `${m.from_name} <${m.from_address}>` : m.from_address}</p><p className="text-gray-600">To {m.to_addresses.join(', ')}{m.cc_addresses.length ? ` · Cc ${m.cc_addresses.join(', ')}` : ''}</p>
        <p className="text-xs text-gray-500">{dateTime(m.received_at ?? m.sent_at ?? m.created_at)}{m.status === 'failed' || m.status === 'bounced' ? ` · ${m.status}${m.error ? `: ${m.error}` : ''}` : ''}</p></div>
      <div className="border-t">{m.body_html
        ? <iframe title="Message" sandbox="" referrerPolicy="no-referrer" srcDoc={frameDoc(m.body_html)} className="h-[28rem] w-full" />
        : <pre className="whitespace-pre-wrap break-words p-4 font-sans text-sm">{m.body_text}</pre>}</div>
    </div>
  )
}

function Compose({ reply, draft, onClose, onDone }: { reply?: Mail; draft?: Mail; onClose: () => void; onDone: () => void }) {
  const { session } = useAuth(); const { run, busy } = useAction(); const { toast } = useFeedback()
  const [f, setF] = useState({ to: draft?.to_addresses.join(', ') ?? (reply ? reply.from_address ?? '' : ''), cc: draft?.cc_addresses.join(', ') ?? '', subject: draft?.subject ?? (reply ? (/^re:/i.test(reply.subject) ? reply.subject : `Re: ${reply.subject}`) : ''),
    body: draft?.body_text ?? (reply ? `\n\nOn ${dateTime(reply.received_at ?? reply.created_at)}, ${reply.from_name || reply.from_address} wrote:\n${(reply.body_text ?? '').split('\n').map((l) => '> ' + l).join('\n')}` : '') })
  const save = async (send: boolean) => {
    const to = parse(f.to), cc = parse(f.cc), bad = [...to, ...cc].find((a) => !EMAIL.test(a))
    if (send && to.length === 0) return toast('Add at least one recipient', 'err')
    if (bad) return toast(`“${bad}” is not a valid email address`, 'err')
    if (send && !clean(f.body) && !clean(f.subject)) return toast('Write a subject or message first', 'err')
    await run(async () => {
      const row = { owner_id: session!.user.id, direction: 'outbound', folder: 'drafts', status: 'draft', to_addresses: to, cc_addresses: cc, subject: clean(f.subject).slice(0, 300), body_text: f.body.slice(0, 50000), in_reply_to: reply?.id ?? draft?.in_reply_to ?? null, ...(reply ? { thread_id: reply.thread_id } : {}) }
      let id = draft?.id
      if (id) ok(await supabase.from('email_messages').update(row).eq('id', id)); else id = (ok(await supabase.from('email_messages').insert(row).select('id').single()) as { id: string }).id
      if (send) await callFn('email-send', { id })
      onDone()
    }, send ? 'Message sent' : 'Draft saved')
  }
  return (
    <Modal title={reply ? 'Reply' : 'New message'} onClose={onClose} wide>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); save(true) }} className="space-y-3">
        <Field label="To" hint="Separate several addresses with commas"><input className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        <Field label="Cc"><input className="input" value={f.cc} onChange={(e) => setF({ ...f, cc: e.target.value })} /></Field>
        <Field label="Subject"><input className="input" maxLength={300} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
        <Field label="Message"><textarea className="input min-h-48" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <div className="flex justify-between"><button type="button" className="btn-ghost" disabled={busy} onClick={() => save(false)}>Save draft</button><div className="flex gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}><Send size={16} />Send</button></div></div>
      </form>
    </Modal>
  )
}

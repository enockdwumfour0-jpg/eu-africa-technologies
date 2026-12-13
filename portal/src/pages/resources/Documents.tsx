import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Download, FileSpreadsheet, FolderInput, History as HistoryIcon, Plus, RefreshCw, Save, Trash2, Wand2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Async, Badge, EmptyState, Field, Modal, Table, ok, useAction, useFeedback, useQuery } from '../../components/ui'
import { date } from '../../lib/format'
import { BROCHURE_TEMPLATES, PRICE_TEMPLATES, SECTION_LABEL, SITE_IMAGES, blocksToPdf, buildBrochure, fileSafe, makeXlsx, priceBlocks, priceRows, saveBlob, templateByKey, type Block, type DataCtx, type GenInput, type PriceContent, type SectionKey } from '../../lib/resources'
import { saveToDrive } from '../../lib/driveSave'
import BlockView from './BlockView'

export type Doc = { id: string; kind: 'brochure' | 'price_list'; title: string; template_key: string | null; content: Record<string, any>; status: string; audience: string[]; project_id: string | null; drive_file_id: string | null; version: number; updated_at: string }
type SavedTpl = { id: string; kind: string; name: string; description: string | null; config: Record<string, any> }
const AUD = [['client', 'Clients'], ['agent', 'Agents'], ['staff', 'Staff']] as const
const blocksOf = (d: Doc, ctx: DataCtx): Block[] => (d.kind === 'brochure' ? ((d.content.blocks ?? []) as Block[]) : priceBlocks(ctx, d.title, d.content as PriceContent))

export default function Documents({ kind, ctx, uid, isAdmin, reloadCtx }: { kind: 'brochure' | 'price_list'; ctx: DataCtx; uid: string; isAdmin: boolean; reloadCtx: () => void }) {
  const q = useQuery(async () => ok(await supabase.from('br_documents').select('*').eq('kind', kind).order('updated_at', { ascending: false })) as Doc[], [kind])
  const tq = useQuery(async () => ok(await supabase.from('br_templates').select('*').eq('kind', kind).eq('active', true).order('name')) as SavedTpl[], [kind])
  const [wiz, setWiz] = useState(false); const [open, setOpen] = useState<Doc | null>(null)
  const word = kind === 'brochure' ? 'brochure' : 'price list'
  return (<>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">{kind === 'brochure' ? 'Pick a template, confirm a few details and the brochure is built from your company information, land list, prices, team and projects.' : 'Price lists are built from the land list and the approved prices. When an approved price changes, every price list shows the new price.'}</p>
      {isAdmin && <button className="btn-primary" onClick={() => setWiz(true)}><Wand2 size={16} />New {word}</button>}
    </div>
    <Async q={q}>{(rows) => <Table rows={rows} onRow={setOpen} empty={<EmptyState title={`No ${word}s yet`} text={isAdmin ? `Choose "New ${word}" to generate your first one.` : undefined} />} cols={[
      { header: 'Title', cell: (r) => <b>{r.title}</b> }, { header: 'Template', cell: (r) => (kind === 'brochure' ? templateByKey(r.template_key)?.name : PRICE_TEMPLATES.find((t) => t.key === r.template_key)?.name) ?? 'Custom' },
      { header: 'Status', cell: (r) => <Badge s={r.status} /> }, { header: 'Shared with', cell: (r) => (r.audience.length ? r.audience.join(', ') : 'Admins only') }, { header: 'Version', cell: (r) => 'v' + r.version }, { header: 'Updated', cell: (r) => date(r.updated_at) }]} />}</Async>
    {wiz && <Wizard kind={kind} ctx={ctx} uid={uid} saved={tq.data ?? []} onClose={() => setWiz(false)} onDone={(d) => { setWiz(false); q.reload(); setOpen(d) }} />}
    {open && <Editor doc={open} ctx={ctx} uid={uid} isAdmin={isAdmin} onClose={() => { setOpen(null); q.reload() }} reloadCtx={reloadCtx} onSavedTemplate={tq.reload} />}
  </>)
}

function Wizard({ kind, ctx, uid, saved, onClose, onDone }: { kind: 'brochure' | 'price_list'; ctx: DataCtx; uid: string; saved: SavedTpl[]; onClose: () => void; onDone: (d: Doc) => void }) {
  const { run, busy } = useAction()
  const cats = useMemo(() => Array.from(new Set(ctx.prices.filter((p) => p.status === 'approved').map((p) => p.category))), [ctx])
  const [key, setKey] = useState(kind === 'brochure' ? BROCHURE_TEMPLATES[0].key : PRICE_TEMPLATES[0].key)
  const t = BROCHURE_TEMPLATES.find((x) => x.key === key); const st = saved.find((x) => x.id === key)
  const base = st ? (st.config as Partial<GenInput>) : undefined
  const [title, setTitle] = useState(''); const [subtitle, setSubtitle] = useState(''); const [cover, setCover] = useState(''); const [sections, setSections] = useState<SectionKey[] | null>(null); const [projectId, setProjectId] = useState('')
  const [chosen, setChosen] = useState<string[] | null>(null); const [land, setLand] = useState<boolean | null>(null); const [note, setNote] = useState('')
  const pt = PRICE_TEMPLATES.find((x) => x.key === key)
  const secs = sections ?? base?.sections ?? t?.sections ?? []
  const needsProject = secs.includes('project')
  const defCats = pt ? cats.filter((c) => pt.categoryPrefixes.some((p) => p !== '__none__' && c.startsWith(p))) : []
  const go = async () => {
    const d = await run(async () => {
      let row: Record<string, unknown>
      if (kind === 'brochure') {
        const gen: GenInput = { title: title || base?.title || t?.title || 'Brochure', subtitle: subtitle || (base?.subtitle ?? t?.subtitle ?? ''), cover: cover || base?.cover || t?.cover || '', sections: secs, projectId: projectId || undefined }
        if (needsProject && !projectId) throw new Error('Choose the project for this brochure.')
        const project = ctx.projects.find((p) => p.id === projectId)
        if (needsProject && project && !title) gen.title = project.title
        row = { kind, title: gen.title, template_key: st ? null : key, content: { gen, blocks: buildBrochure(ctx, gen) }, project_id: projectId || null }
      } else {
        const content: PriceContent = { categories: chosen ?? base?.['categories' as keyof typeof base] as string[] ?? defCats, includeLand: land ?? pt?.includeLand ?? true, note }
        row = { kind, title: title || pt?.name || st?.name || 'Price list', template_key: st ? null : key, content }
      }
      const r = await supabase.from('br_documents').insert({ ...row, created_by: uid }).select('*').single(); if (r.error) throw r.error
      onDone(r.data as Doc)
    }, 'Generated')
    void d
  }
  return (
    <Modal title={kind === 'brochure' ? 'New brochure' : 'New price list'} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Template"><select className="input" value={key} onChange={(e) => { setKey(e.target.value); setSections(null); setChosen(null); setLand(null) }}>
          <optgroup label="Built in">{(kind === 'brochure' ? BROCHURE_TEMPLATES : PRICE_TEMPLATES).map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</optgroup>
          {saved.length > 0 && <optgroup label="Saved templates">{saved.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}</select></Field>
        <p className="text-xs text-gray-500">{t?.description ?? pt?.description ?? st?.description}</p>
        <Field label="Title" hint="Leave empty to use the template title."><input className="input" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={base?.title ?? t?.title ?? pt?.name ?? ''} /></Field>
        {kind === 'brochure' ? (<>
          <Field label="Subtitle"><input className="input" maxLength={200} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder={base?.subtitle ?? t?.subtitle ?? ''} /></Field>
          <Field label="Cover image"><select className="input" value={cover || base?.cover || t?.cover || ''} onChange={(e) => setCover(e.target.value)}>{SITE_IMAGES.map((i) => <option key={i.src} value={i.src}>{i.label}</option>)}</select></Field>
          <fieldset><legend className="mb-1 text-sm font-semibold text-gray-700">Sections to include</legend><div className="grid gap-1 sm:grid-cols-2">
            {(Object.keys(SECTION_LABEL) as SectionKey[]).map((s) => <label key={s} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={secs.includes(s)} onChange={(e) => setSections(e.target.checked ? (Object.keys(SECTION_LABEL) as SectionKey[]).filter((x) => x === s || secs.includes(x)) : secs.filter((x) => x !== s))} />{SECTION_LABEL[s]}</label>)}</div></fieldset>
          {needsProject && <Field label="Project" hint="Taken from the Projects module."><select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}><option value="">Choose a project…</option>{ctx.projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></Field>}
        </>) : (<>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={land ?? pt?.includeLand ?? true} onChange={(e) => setLand(e.target.checked)} />Include land for sale (from the land list)</label>
          <fieldset><legend className="mb-1 text-sm font-semibold text-gray-700">Approved price categories</legend>{cats.length === 0 ? <p className="text-sm text-gray-500">No approved prices yet. Add and approve them under Prices.</p> :
            <div className="grid gap-1">{cats.map((c) => { const on = (chosen ?? defCats).includes(c); return <label key={c} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={on} onChange={(e) => setChosen(e.target.checked ? [...(chosen ?? defCats), c] : (chosen ?? defCats).filter((x) => x !== c))} />{c}</label> })}</div>}</fieldset>
          <Field label="Note at the bottom (optional)"><input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Prices can change. Please confirm the current price with EU-AFRIC before you pay." /></Field>
        </>)}
        <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={go}><Wand2 size={16} />Generate</button></div>
      </div>
    </Modal>)
}

function Editor({ doc, ctx, uid, isAdmin, onClose, reloadCtx, onSavedTemplate }: { doc: Doc; ctx: DataCtx; uid: string; isAdmin: boolean; onClose: () => void; reloadCtx: () => void; onSavedTemplate: () => void }) {
  const { run, busy } = useAction(); const { confirm, toast } = useFeedback()
  const [d, setD] = useState<Doc>(doc); const [tab, setTab] = useState<'edit' | 'preview' | 'history'>(isAdmin ? 'edit' : 'preview')
  const blocks = useMemo(() => blocksOf(d, ctx), [d, ctx])
  const isB = d.kind === 'brochure'
  const set = (p: Partial<Doc>) => setD({ ...d, ...p })
  const setBlocks = (b: Block[]) => set({ content: { ...d.content, blocks: b } })
  const upd = (i: number, b: Block) => setBlocks(blocks.map((x, j) => (j === i ? b : x)))
  const move = (i: number, dir: number) => { const a = [...blocks]; const j = i + dir; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setBlocks(a) }
  const save = (extra: Partial<Doc> = {}) => run(async () => {
    const nd = { ...d, ...extra }
    const r = await supabase.from('br_documents').update({ title: nd.title, content: nd.content, status: nd.status, audience: nd.audience, ...(nd.status === 'approved' || nd.status === 'published' ? { approved_by: uid, approved_at: new Date().toISOString() } : {}) }).eq('id', d.id).select('*').single()
    if (r.error) throw r.error; setD(r.data as Doc)
  }, 'Saved')
  const regenerate = async () => {
    const gen = d.content.gen as GenInput | undefined; if (!gen) return
    if (!(await confirm({ title: 'Rebuild from current data?', text: 'The brochure is rebuilt from the latest land list, prices, team and projects. Manual edits to the text are replaced. The previous version stays in the history.', action: 'Rebuild' }))) return
    reloadCtx(); setBlocks(buildBrochure(ctx, gen)); toast('Rebuilt. Review it, then save.')
  }
  const pdf = () => run(async () => { saveBlob(await blocksToPdf(blocks, d.title), fileSafe(d.title) + '.pdf') })
  const xlsx = () => run(async () => { const pc = d.content as PriceContent; saveBlob(makeXlsx('Prices', ['Category', 'Item', 'Details', 'Unit', 'Currency', 'Price'], priceRows(ctx, pc), [26, 40, 44, 14, 10, 16]), fileSafe(d.title) + '.xlsx') })
  const drive = () => run(async () => {
    const fid = await saveToDrive(await blocksToPdf(blocks, d.title), fileSafe(d.title) + '.pdf', uid)
    ok(await supabase.from('br_documents').update({ drive_file_id: fid }).eq('id', d.id)); set({ drive_file_id: fid })
  }, 'Saved to EU-AFRIC Drive')
  const asTemplate = () => run(async () => {
    const name = window.prompt('Template name', d.title); if (!name) return
    ok(await supabase.from('br_templates').insert({ kind: d.kind, name: name.slice(0, 120), config: isB ? { ...(d.content.gen ?? {}) } : { ...d.content }, created_by: uid })); onSavedTemplate()
  }, 'Saved as a template')
  const remove = async () => { if (await confirm({ title: `Delete "${d.title}"?`, action: 'Delete', danger: true })) { await run(async () => { ok(await supabase.from('br_documents').delete().eq('id', d.id)) }, 'Deleted'); onClose() } }
  const cats = Array.from(new Set(ctx.prices.filter((p) => p.status === 'approved').map((p) => p.category)))
  const pc = d.content as PriceContent
  return (
    <Modal wide title={d.title} onClose={onClose}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Badge s={d.status} /><span className="text-xs text-gray-500">Version {d.version}</span><div className="flex-1" />
        <button className="btn-ghost" onClick={pdf} disabled={busy}><Download size={16} />PDF</button>
        {!isB && <button className="btn-ghost" onClick={xlsx} disabled={busy}><FileSpreadsheet size={16} />Excel</button>}
        {isAdmin && <button className="btn-ghost" onClick={drive} disabled={busy}><FolderInput size={16} />{d.drive_file_id ? 'Save again to Drive' : 'Save to Drive'}</button>}
        {isAdmin && <button className="btn-ghost" onClick={asTemplate}>Save as template</button>}
        {isAdmin && <button className="btn-primary" onClick={() => save()} disabled={busy}><Save size={16} />Save</button>}
      </div>
      <div className="mb-3 flex gap-1 border-b border-gray-200">{(['edit', 'preview', 'history'] as const).filter((x) => isAdmin || x === 'preview').map((x) => <button key={x} onClick={() => setTab(x)} className={`border-b-2 px-3 py-2 text-sm font-semibold ${tab === x ? 'border-brand-green text-brand-green' : 'border-transparent text-gray-500'}`}>{x === 'edit' ? 'Edit' : x === 'preview' ? 'Preview' : 'Version history'}</button>)}</div>
      {tab === 'preview' && <BlockView blocks={blocks} />}
      {tab === 'edit' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Title"><input className="input" value={d.title} onChange={(e) => set({ title: e.target.value })} /></Field>
            <Field label="Status" hint="Published items are visible to the audiences ticked."><select className="input" value={d.status} onChange={(e) => set({ status: e.target.value })}><option value="draft">Draft</option><option value="approved">Approved</option><option value="published">Published</option></select></Field>
            <fieldset><legend className="mb-1 text-sm font-semibold text-gray-700">Share with</legend><div className="flex flex-wrap gap-3 pt-1">{AUD.map(([v, l]) => <label key={v} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={d.audience.includes(v)} onChange={(e) => set({ audience: e.target.checked ? [...d.audience, v] : d.audience.filter((x) => x !== v) })} />{l}</label>)}</div></fieldset>
          </div>
          {isB ? (<>
            {Boolean(d.content.gen) && <button className="btn-ghost" onClick={regenerate}><RefreshCw size={16} />Rebuild from current data</button>}
            <div className="space-y-2">{blocks.map((b, i) => (
              <div key={i} className="rounded-lg border border-gray-200 p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase text-gray-500"><span>{({ cover: 'Cover', h: 'Heading', p: 'Paragraph', list: 'List', table: 'Table', image: 'Image', note: 'Highlighted note', contact: 'Contact box' } as Record<string, string>)[b.t]}</span>
                  <span className="flex gap-1"><button aria-label="Move up" onClick={() => move(i, -1)} className="rounded p-1 hover:bg-gray-100"><ArrowUp size={14} /></button><button aria-label="Move down" onClick={() => move(i, 1)} className="rounded p-1 hover:bg-gray-100"><ArrowDown size={14} /></button><button aria-label="Remove" onClick={() => setBlocks(blocks.filter((_, j) => j !== i))} className="rounded p-1 text-red-600 hover:bg-red-50"><Trash2 size={14} /></button></span></div>
                {b.t === 'cover' && <div className="grid gap-2"><input className="input" value={b.title} onChange={(e) => upd(i, { ...b, title: e.target.value })} /><input className="input" value={b.subtitle} onChange={(e) => upd(i, { ...b, subtitle: e.target.value })} /><select className="input" value={b.image ?? ''} onChange={(e) => upd(i, { ...b, image: e.target.value || undefined })}><option value="">No image</option>{SITE_IMAGES.map((s) => <option key={s.src} value={s.src}>{s.label}</option>)}</select></div>}
                {(b.t === 'h') && <input className="input" value={b.text} onChange={(e) => upd(i, { ...b, text: e.target.value })} />}
                {(b.t === 'p' || b.t === 'note') && <textarea className="input min-h-[5rem]" value={b.text} onChange={(e) => upd(i, { ...b, text: e.target.value })} />}
                {b.t === 'list' && <textarea className="input min-h-[6rem]" value={b.items.join('\n')} onChange={(e) => upd(i, { ...b, items: e.target.value.split('\n').filter((x) => x.trim()) })} aria-label="One item per line" />}
                {b.t === 'table' && <><textarea className="input min-h-[7rem] font-mono text-xs" value={[b.head, ...b.rows].map((r) => r.join(' | ')).join('\n')} onChange={(e) => { const ls = e.target.value.split('\n').filter((x) => x.trim()).map((l) => l.split('|').map((c) => c.trim())); upd(i, { ...b, head: ls[0] ?? [], rows: ls.slice(1) }) }} /><p className="mt-1 text-xs text-gray-500">One row per line, columns separated by |. The first line is the heading row.</p></>}
                {b.t === 'image' && <div className="grid gap-2 sm:grid-cols-2"><select className="input" value={b.src} onChange={(e) => upd(i, { ...b, src: e.target.value })}>{SITE_IMAGES.map((s) => <option key={s.src} value={s.src}>{s.label}</option>)}</select><input className="input" placeholder="Caption" value={b.caption ?? ''} onChange={(e) => upd(i, { ...b, caption: e.target.value })} /></div>}
                {b.t === 'contact' && <p className="text-sm text-gray-500">Company address, email and website.</p>}
              </div>))}</div>
            <div className="flex flex-wrap gap-2"><span className="py-2 text-sm text-gray-500">Add:</span>
              {([['Heading', { t: 'h', text: 'New heading' }], ['Paragraph', { t: 'p', text: 'Write here.' }], ['List', { t: 'list', items: ['First point'] }], ['Image', { t: 'image', src: SITE_IMAGES[0].src }], ['Note', { t: 'note', text: 'Important note' }], ['Contact box', { t: 'contact' }]] as [string, Block][]).map(([l, b]) => <button key={l} className="btn-ghost !py-1" onClick={() => setBlocks([...blocks, b])}><Plus size={14} />{l}</button>)}</div>
          </>) : (
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pc.includeLand} onChange={(e) => set({ content: { ...pc, includeLand: e.target.checked } })} />Include land for sale (from the land list)</label>
              <fieldset><legend className="mb-1 text-sm font-semibold text-gray-700">Approved price categories</legend><div className="grid gap-1">{cats.map((c) => <label key={c} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pc.categories.includes(c)} onChange={(e) => set({ content: { ...pc, categories: e.target.checked ? [...pc.categories, c] : pc.categories.filter((x) => x !== c) } })} />{c}</label>)}</div></fieldset>
              <Field label="Note at the bottom"><input className="input" maxLength={300} value={pc.note ?? ''} onChange={(e) => set({ content: { ...pc, note: e.target.value } })} /></Field>
              <p className="text-xs text-gray-500">This list always shows the latest approved prices and land list. Nothing needs to be regenerated.</p>
            </div>)}
          <div className="flex justify-between border-t pt-3"><button className="btn-ghost text-red-600" onClick={remove}><Trash2 size={16} />Delete</button><span className="text-xs text-gray-500">Last updated {date(d.updated_at)}</span></div>
        </div>)}
      {tab === 'history' && <History entity="document" id={d.id} current={d.version} onRestore={(snap) => { set({ title: snap.title, content: snap.content }); setTab('edit'); toast('Restored into the editor. Press Save to keep it.') }} />}
    </Modal>)
}

export function History({ entity, id, current, onRestore }: { entity: 'document' | 'form' | 'course'; id: string; current: number; onRestore: (snap: Record<string, any>) => void }) {
  const q = useQuery(async () => ok(await supabase.from('br_versions').select('*').eq('entity', entity).eq('entity_id', id).order('version', { ascending: false })) as { id: number; version: number; snapshot: Record<string, any>; created_at: string }[], [entity, id])
  return <Async q={q}>{(rows) => (
    <div className="space-y-2"><p className="text-sm text-gray-600">You are on version {current}. Earlier versions are kept every time the content changes.</p>
      {rows.length === 0 ? <p className="text-sm text-gray-500">No earlier versions yet.</p> : rows.map((r) => <div key={r.id} className="flex items-center justify-between rounded-lg border border-gray-200 p-3 text-sm"><span><b>Version {r.version}</b> <span className="text-gray-500">saved over on {date(r.created_at)}</span></span><button className="btn-ghost !py-1" onClick={() => onRestore(r.snapshot)}><HistoryIcon size={14} />Restore</button></div>)}</div>)}</Async>
}

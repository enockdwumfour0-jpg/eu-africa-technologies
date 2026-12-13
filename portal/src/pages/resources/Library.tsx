import { useState } from 'react'
import { Download, Eye, FileSpreadsheet } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Async, Badge, EmptyState, Modal, ok, useAction, useQuery } from '../../components/ui'
import { date } from '../../lib/format'
import { blocksToPdf, fileSafe, loadCtx, makeXlsx, priceBlocks, priceRows, saveBlob, type PriceContent } from '../../lib/resources'
import type { Doc } from './Documents'
import BlockView from './BlockView'

// Published brochures and price lists for the signed-in person's group.
export default function Library() {
  const q = useQuery(async () => ({ docs: ok(await supabase.from('br_documents').select('*').eq('status', 'published').order('title')) as Doc[], ctx: await loadCtx() }), [])
  const [view, setView] = useState<Doc | null>(null); const { run, busy } = useAction()
  return <Async q={q}>{({ docs, ctx }) => {
    const blocksOf = (d: Doc) => (d.kind === 'brochure' ? d.content.blocks : priceBlocks(ctx, d.title, d.content as PriceContent))
    return docs.length === 0 ? <EmptyState title="Nothing has been shared with you yet" text="Brochures and price lists appear here once EU-AFRIC publishes them." /> : (
      <div className="grid gap-3 sm:grid-cols-2">{docs.map((d) => <div key={d.id} className="card space-y-2"><div className="flex items-start justify-between gap-2"><b>{d.title}</b><Badge s={d.kind} text={d.kind === 'brochure' ? 'Brochure' : 'Price list'} /></div><p className="text-xs text-gray-500">Updated {date(d.updated_at)}</p>
        <div className="flex flex-wrap gap-2"><button className="btn-ghost !py-1" onClick={() => setView(d)}><Eye size={14} />View</button>
          <button className="btn-ghost !py-1" disabled={busy} onClick={() => run(async () => saveBlob(await blocksToPdf(blocksOf(d), d.title), fileSafe(d.title) + '.pdf'))}><Download size={14} />PDF</button>
          {d.kind === 'price_list' && <button className="btn-ghost !py-1" onClick={() => saveBlob(makeXlsx('Prices', ['Category', 'Item', 'Details', 'Unit', 'Currency', 'Price'], priceRows(ctx, d.content as PriceContent), [26, 40, 44, 14, 10, 16]), fileSafe(d.title) + '.xlsx')}><FileSpreadsheet size={14} />Excel</button>}</div></div>)}
        {view && <Modal wide title={view.title} onClose={() => setView(null)}><BlockView blocks={blocksOf(view)} /></Modal>}</div>)
  }}</Async>
}

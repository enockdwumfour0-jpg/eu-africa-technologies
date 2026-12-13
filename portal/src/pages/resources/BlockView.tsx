import { COMPANY, type Block } from '../../lib/resources'

// On-screen preview of a brochure or price list, styled like the exported PDF.
export default function BlockView({ blocks }: { blocks: Block[] }) {
  return (
    <div className="mx-auto max-w-3xl overflow-hidden rounded-lg border border-gray-200 bg-white text-gray-800 shadow-sm">
      {blocks.map((b, i) => {
        if (b.t === 'cover') return (
          <div key={i} className="relative flex min-h-[15rem] items-end bg-brand-black bg-cover bg-center p-6 text-white" style={{ backgroundImage: b.image ? `linear-gradient(rgba(10,58,35,.62),rgba(10,58,35,.7)),url(${b.image})` : undefined, backgroundColor: '#0a3a23' }}>
            <div><div className="mb-3 h-1 w-14 rounded bg-brand-yellow" /><h2 className="font-display text-3xl font-semibold leading-tight">{b.title}</h2>{b.subtitle && <p className="mt-2 text-sm text-green-50">{b.subtitle}</p>}</div>
          </div>)
        const body = (() => {
          if (b.t === 'h') return <div><h3 className="font-display text-xl font-semibold text-brand-green">{b.text}</h3><div className="mt-1 h-0.5 w-9 bg-brand-yellow" /></div>
          if (b.t === 'p') return <p className="whitespace-pre-line text-sm leading-relaxed">{b.text}</p>
          if (b.t === 'list') return <ul className="space-y-1.5 text-sm">{b.items.map((x, j) => <li key={j} className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-brand-yellow" />{x}</li>)}</ul>
          if (b.t === 'table') return <div><div className="overflow-x-auto rounded-lg border border-gray-200"><table className="w-full min-w-[26rem] text-left text-sm"><thead className="bg-[#0a3a23] text-white"><tr>{b.head.map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead><tbody>{b.rows.map((r, j) => <tr key={j} className={j % 2 ? 'bg-gray-50' : ''}>{r.map((c, k) => <td key={k} className="px-3 py-2">{c}</td>)}</tr>)}</tbody></table></div>{b.note && <p className="mt-1 text-xs italic text-gray-500">{b.note}</p>}</div>
          if (b.t === 'image') return <figure><img src={b.src} alt={b.caption ?? ''} className="max-h-72 rounded-lg object-cover" />{b.caption && <figcaption className="mt-1 text-xs italic text-gray-500">{b.caption}</figcaption>}</figure>
          if (b.t === 'note') return <p className="rounded border-l-4 border-brand-yellow bg-amber-50 p-3 text-sm text-amber-900">{b.text}</p>
          return <div className="rounded-lg bg-[#0a3a23] p-4 text-sm text-white"><p className="font-semibold text-yellow-300">Contact {COMPANY.name}</p><p className="mt-1">{COMPANY.address}</p><p>Email: {COMPANY.email}</p><p>Website: {COMPANY.web}</p></div>
        })()
        return <div key={i} className="px-6 py-3">{body}</div>
      })}
      <p className="border-t border-brand-yellow px-6 py-2 text-xs text-gray-500">{COMPANY.name} | {COMPANY.web}</p>
    </div>
  )
}

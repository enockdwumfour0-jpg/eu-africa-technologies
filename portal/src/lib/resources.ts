import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { zipSync, strToU8 } from 'fflate'
import { supabase } from './supabase'

// ------------------------------------------------------------------ company information (as published on eatl.co.com)
export const COMPANY = {
  name: 'EU-AFRIC Technologies Ltd', tagline: 'Land, homes and solar power for Ghanaians at home and abroad',
  address: 'C.C. Lokko Street 4, East Legon, Accra, Ghana', email: 'info@eatl.co.com', web: 'eatl.co.com',
  intro: 'EU-AFRIC Technologies Ltd was founded in October 2026 in Accra, Ghana. We help Ghanaians at home and abroad buy land, build homes and power them with solar energy, with clear terms and regular updates.',
  services: [
    'Block Factory: solid and hollow blocks (5-inch to 9-inch) and decorative glass blocks',
    'Building Construction: houses and other buildings for individuals and companies',
    'Solar Installations and Panels',
    'Lands for Sale: confirmed plots with clear prices',
    'Solar Village: a proposed project of solar-powered homes',
    'Teacher Dabre Housing Project: rent, pay and own homes for teachers',
  ],
}
export const BRAND = { green: [15, 90, 54] as [number, number, number], dark: [10, 58, 35] as [number, number, number], gold: [212, 160, 23] as [number, number, number], ink: [31, 37, 39] as [number, number, number] }

// Site images that can be used on a brochure (served by the website next to the portal).
export const SITE_IMAGES: { src: string; label: string }[] = [
  { src: '/img/aerial.jpg', label: 'Aerial view' }, { src: '/img/estate-aerial.jpg', label: 'Estate aerial' }, { src: '/img/estate-homes.jpg', label: 'Estate homes' },
  { src: '/img/street-houses.jpg', label: 'Street of houses' }, { src: '/img/house-row.jpg', label: 'Row of houses' }, { src: '/img/boulevard.jpg', label: 'Boulevard' },
  { src: '/img/construction-1.jpg', label: 'Construction 1' }, { src: '/img/construction-2.jpg', label: 'Construction 2' }, { src: '/img/block-factory.jpg', label: 'Block factory' },
  { src: '/img/asenema-land-poster.jpg', label: 'Asenema land' }, { src: '/img/solar-village-poster.jpg', label: 'Solar Village' },
  { src: '/img/design-2bed-bungalow.jpg', label: '2-bed bungalow design' }, { src: '/img/design-4bed-duplex.jpg', label: '4-bed duplex design' },
  { src: '/img/design-bungalow-exterior.jpg', label: 'Bungalow exterior design' }, { src: '/img/design-3bed-bungalow.jpg', label: '3-bed bungalow design' },
]

// ------------------------------------------------------------------ document blocks
export type Block =
  | { t: 'cover'; title: string; subtitle: string; image?: string }
  | { t: 'h'; text: string }
  | { t: 'p'; text: string }
  | { t: 'list'; items: string[] }
  | { t: 'table'; head: string[]; rows: string[][]; note?: string }
  | { t: 'image'; src: string; caption?: string }
  | { t: 'note'; text: string }
  | { t: 'contact' }

export type LandRow = { id: string; name: string; region: string; plots: number | null; price_ghs: number | null; plot_size: string | null; status: string; note: string | null; published: boolean; sort_order: number }
export type PriceItem = { id: string; category: string; name: string; description: string | null; unit: string | null; currency: string; amount: number | null; status: string; sort_order: number; approved_at: string | null; updated_at: string }
export type Team = { id: string; name: string; title: string; section: string; published: boolean; sort_order: number }
export type ProjectLite = { id: string; title: string; description: string | null; location: string | null; status: string; progress: number; start_date: string | null; estimated_completion: string | null }
export type DataCtx = { land: LandRow[]; prices: PriceItem[]; team: Team[]; projects: ProjectLite[] }

export async function loadCtx(): Promise<DataCtx> {
  const [l, p, t, pr] = await Promise.all([
    supabase.from('land_listings').select('id,name,region,plots,price_ghs,plot_size,status,note,published,sort_order').eq('published', true).order('sort_order'),
    supabase.from('br_price_items').select('*').order('category').order('sort_order'),
    supabase.from('team_members').select('id,name,title,section,published,sort_order').eq('published', true).order('sort_order'),
    supabase.from('projects').select('id,title,description,location,status,progress,start_date,estimated_completion').eq('archived', false).order('title'),
  ])
  for (const r of [l, p, t, pr]) if (r.error) throw new Error(r.error.message)
  return { land: (l.data ?? []) as LandRow[], prices: (p.data ?? []) as PriceItem[], team: (t.data ?? []) as Team[], projects: (pr.data ?? []) as ProjectLite[] }
}

export const money = (n: number | null | undefined, cur = 'GHS') => {
  if (n == null) return 'On request'
  const sym = cur === 'GHS' ? 'GH¢ ' : cur === 'USD' ? '$ ' : cur === 'EUR' ? 'EUR ' : 'GBP '
  return sym + n.toLocaleString('en-GB', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })
}
const landStatus = (s: string) => (s === 'available' ? 'Available' : s === 'sold' ? 'Sold out' : 'Coming soon')
const landTable = (land: LandRow[]): Block => ({
  t: 'table', head: ['Location', 'Region', 'Plots', 'Plot size', 'Price per plot'],
  rows: land.filter((l) => l.status !== 'sold').map((l) => [l.name, l.region, l.plots ? String(l.plots) : 'TBA', l.plots ? l.plot_size ?? '' : '', l.price_ghs ? money(l.price_ghs) : 'To be announced']),
  note: 'Please confirm availability and the current price with EU-AFRIC before you pay.',
})
const priceTable = (items: PriceItem[]): Block => ({ t: 'table', head: ['Item', 'Details', 'Unit', 'Price'], rows: items.map((i) => [i.name, i.description ?? '', i.unit ?? '', money(i.amount, i.currency)]) })
const approved = (c: DataCtx, cat: string) => c.prices.filter((p) => p.status === 'approved' && p.category.startsWith(cat))

// ------------------------------------------------------------------ brochure templates (built in)
export type SectionKey = 'intro' | 'services' | 'land' | 'teacher_dabre' | 'solar_village' | 'team' | 'project' | 'contact'
export const SECTION_LABEL: Record<SectionKey, string> = { intro: 'About EU-AFRIC', services: 'Our services', land: 'Land for sale (live from the land list)', teacher_dabre: 'Teacher Dabre Housing Project', solar_village: 'Solar Village (proposed)', team: 'Our leadership team', project: 'Project details', contact: 'Contact us' }
export type BrochureTemplate = { key: string; name: string; description: string; sections: SectionKey[]; cover: string; title: string; subtitle: string; needsProject?: boolean }
export const BROCHURE_TEMPLATES: BrochureTemplate[] = [
  { key: 'company', name: 'Company brochure', description: 'Who we are, what we do, land, projects and team.', sections: ['intro', 'services', 'land', 'teacher_dabre', 'solar_village', 'team', 'contact'], cover: '/img/aerial.jpg', title: 'EU-AFRIC Technologies Ltd', subtitle: 'Land, homes and solar power for Ghanaians at home and abroad' },
  { key: 'services', name: 'Services brochure', description: 'A short overview of every service.', sections: ['intro', 'services', 'contact'], cover: '/img/construction-1.jpg', title: 'Our Services', subtitle: 'Blocks, building, solar and land' },
  { key: 'land', name: 'Land for sale', description: 'Current plots and prices, pulled from the land list.', sections: ['intro', 'land', 'contact'], cover: '/img/estate-aerial.jpg', title: 'Land for Sale in Ghana', subtitle: 'Confirmed plots with clear prices' },
  { key: 'teacher_dabre', name: 'Teacher Dabre Housing Project', description: 'Rent, pay and own homes for teachers (15-year plan).', sections: ['teacher_dabre', 'contact'], cover: '/img/design-2bed-bungalow.jpg', title: 'Teacher Dabre Housing Project', subtitle: 'Rent, pay and own' },
  { key: 'solar_village', name: 'Solar Village (proposed)', description: 'The proposed Solar Village, clearly labelled as a proposal.', sections: ['solar_village', 'contact'], cover: '/img/solar-village-poster.jpg', title: 'The Solar Village', subtitle: 'A proposed project of solar-powered homes' },
  { key: 'project', name: 'Project brochure', description: 'One project from the Projects module.', sections: ['project', 'contact'], cover: '/img/construction-2.jpg', title: 'Project', subtitle: '', needsProject: true },
]
export const templateByKey = (k: string | null | undefined) => BROCHURE_TEMPLATES.find((t) => t.key === k)

export type GenInput = { title: string; subtitle: string; cover: string; sections: SectionKey[]; projectId?: string }
export function buildBrochure(c: DataCtx, g: GenInput): Block[] {
  const out: Block[] = [{ t: 'cover', title: g.title, subtitle: g.subtitle, image: g.cover || undefined }]
  for (const s of g.sections) {
    if (s === 'intro') out.push({ t: 'h', text: 'About EU-AFRIC' }, { t: 'p', text: COMPANY.intro })
    if (s === 'services') out.push({ t: 'h', text: 'Our services' }, { t: 'list', items: COMPANY.services })
    if (s === 'land') {
      const land = c.land.filter((l) => l.status !== 'sold')
      out.push({ t: 'h', text: 'Land for sale' }, land.length ? landTable(land) : { t: 'p', text: 'New plots will be announced soon. Please contact us.' })
    }
    if (s === 'teacher_dabre') {
      const rows = approved(c, 'Teacher Dabre')
      out.push({ t: 'h', text: 'Teacher Dabre Housing Project' },
        { t: 'p', text: 'A rent, pay and own project for teachers, launched on 4 December 2026. It is not a mortgage: you stay in the house while you pay and you own it when you finish. 2 and 3 bedroom houses are planned in every district, as storey buildings or bungalows depending on the land. Teachers choose where their house is built, and teacher couples can buy one together.' },
        { t: 'list', items: ['One payment plan: 15 years, paid monthly', 'Teachers within five years of retirement can join and keep paying after they retire', 'If a teacher does not finish paying, their children or grandchildren can continue and the house becomes theirs', 'Defaulting means the house is taken and given to someone who can pay'] },
        ...(rows.length ? [priceTable(rows)] : []), { t: 'image', src: '/img/design-2bed-bungalow.jpg', caption: 'Design concept: 2 bedroom bungalow' })
    }
    if (s === 'solar_village') {
      const rows = approved(c, 'Solar Village')
      out.push({ t: 'h', text: 'The Solar Village (proposed project)' },
        { t: 'p', text: 'The Solar Village is a proposed project of solar-powered homes with fibre internet, water and electricity planned in. The images are design concepts and the figures are estimates, not a price offer.' },
        ...(rows.length ? [priceTable(rows)] : []), { t: 'image', src: '/img/design-4bed-duplex.jpg', caption: 'Design concept: 4 bedroom duplex' })
    }
    if (s === 'team') {
      const lead = c.team.filter((m) => m.section === 'leadership' || m.section === 'management' || !m.section).slice(0, 12)
      const list = lead.length ? lead : c.team.slice(0, 12)
      if (list.length) out.push({ t: 'h', text: 'Our leadership team' }, { t: 'list', items: list.map((m) => `${m.name}, ${m.title}`) })
    }
    if (s === 'project') {
      const p = c.projects.find((x) => x.id === g.projectId)
      if (p) out.push({ t: 'h', text: p.title }, { t: 'p', text: p.description ?? '' },
        { t: 'table', head: ['Detail', ''], rows: [['Location', p.location ?? 'To be confirmed'], ['Status', p.status.replace(/_/g, ' ')], ['Progress', p.progress + '%'], ['Start date', p.start_date ?? ''], ['Estimated completion', p.estimated_completion ?? '']].filter((r) => r[1]) })
    }
    if (s === 'contact') out.push({ t: 'contact' })
  }
  return out
}

// ------------------------------------------------------------------ price lists (rendered live from approved prices)
export type PriceContent = { categories: string[]; includeLand: boolean; note: string }
export const PRICE_TEMPLATES: { key: string; name: string; description: string; includeLand: boolean; categoryPrefixes: string[] }[] = [
  { key: 'full', name: 'Full price list', description: 'Land plus every approved price.', includeLand: true, categoryPrefixes: [''] },
  { key: 'land', name: 'Land price list', description: 'Plots from the land list.', includeLand: true, categoryPrefixes: ['__none__'] },
  { key: 'teacher_dabre', name: 'Teacher Dabre price list', description: 'Monthly payments for the 15-year plan.', includeLand: false, categoryPrefixes: ['Teacher Dabre'] },
  { key: 'homes_solar', name: 'Homes and solar', description: 'Solar Village estimates and block factory.', includeLand: false, categoryPrefixes: ['Solar', 'Block'] },
]
export function priceBlocks(c: DataCtx, title: string, pc: PriceContent): Block[] {
  const out: Block[] = [{ t: 'cover', title, subtitle: 'Prices as at ' + new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), image: '/img/estate-aerial.jpg' }]
  if (pc.includeLand) { const land = c.land.filter((l) => l.status !== 'sold'); out.push({ t: 'h', text: 'Land for sale' }, land.length ? landTable(land) : { t: 'p', text: 'New plots will be announced soon.' }) }
  const cats = Array.from(new Set(c.prices.filter((p) => p.status === 'approved').map((p) => p.category)))
  for (const cat of cats.filter((x) => pc.categories.includes(x))) out.push({ t: 'h', text: cat }, priceTable(c.prices.filter((p) => p.status === 'approved' && p.category === cat)))
  out.push({ t: 'note', text: pc.note || 'Prices can change. Please confirm the current price with EU-AFRIC before you pay.' }, { t: 'contact' })
  return out
}
export function priceRows(c: DataCtx, pc: PriceContent): (string | number)[][] {
  const rows: (string | number)[][] = []
  if (pc.includeLand) for (const l of c.land.filter((x) => x.status !== 'sold')) rows.push(['Land for sale', l.name, `${l.region}${l.plots ? ', ' + l.plots + ' plots' : ''}${l.plot_size && l.plots ? ', plot ' + l.plot_size : ''}`, 'per plot', 'GHS', l.price_ghs ?? 'To be announced'])
  for (const p of c.prices.filter((x) => x.status === 'approved' && pc.categories.includes(x.category))) rows.push([p.category, p.name, p.description ?? '', p.unit ?? '', p.currency, p.amount ?? 'On request'])
  return rows
}

// ------------------------------------------------------------------ rendering: PDF
const clean = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x00-\xFF]/g, '')
async function imageData(src: string): Promise<{ url: string; w: number; h: number; fmt: 'JPEG' | 'PNG' } | null> {
  try {
    const r = await fetch(src); if (!r.ok) return null
    const b = await r.blob(); if (!b.type.startsWith('image/')) return null
    const url = await new Promise<string>((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.onerror = rej; f.readAsDataURL(b) })
    const dim = await new Promise<{ w: number; h: number }>((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = rej; i.src = url })
    return { url, ...dim, fmt: b.type.includes('png') ? 'PNG' : 'JPEG' }
  } catch { return null }
}
export async function blocksToPdf(blocks: Block[], filename: string, footer = COMPANY.name + ' | ' + COMPANY.web): Promise<Blob> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 48, CW = W - M * 2
  let y = M
  const need = (h: number) => { if (y + h > H - 56) { doc.addPage(); y = M } }
  const logo = await imageData('/img/logo.png')
  for (const b of blocks) {
    if (b.t === 'cover') {
      doc.setFillColor(...BRAND.dark); doc.rect(0, 0, W, 330, 'F')
      const im = b.image ? await imageData(b.image) : null
      if (im) { const ih = 330, iw = Math.min(W, (im.w / im.h) * ih); const s = Math.max(W / im.w, ih / im.h); doc.addImage(im.url, im.fmt, (W - im.w * s) / 2, (ih - im.h * s) / 2, im.w * s, im.h * s); doc.setFillColor(10, 58, 35); doc.setGState(new (doc as any).GState({ opacity: 0.62 })); doc.rect(0, 0, W, 330, 'F'); doc.setGState(new (doc as any).GState({ opacity: 1 })); void iw }
      doc.setFillColor(...BRAND.gold); doc.rect(M, 232, 56, 5, 'F')
      doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(30)
      const t = doc.splitTextToSize(clean(b.title), CW); doc.text(t, M, 270)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(13); doc.setTextColor(225, 235, 228); doc.text(doc.splitTextToSize(clean(b.subtitle), CW), M, 270 + t.length * 34)
      if (logo) { const lh = 40; doc.setFillColor(255, 255, 255); doc.roundedRect(M - 8, 28, (logo.w / logo.h) * lh + 16, lh + 16, 6, 6, 'F'); doc.addImage(logo.url, logo.fmt, M, 36, (logo.w / logo.h) * lh, lh) }
      y = 360; continue
    }
    if (b.t === 'h') { need(48); doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(...BRAND.green); doc.text(clean(b.text), M, y + 14); doc.setFillColor(...BRAND.gold); doc.rect(M, y + 22, 36, 3, 'F'); y += 44; continue }
    if (b.t === 'p') { doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(...BRAND.ink); const ls = doc.splitTextToSize(clean(b.text), CW) as string[]; for (const l of ls) { need(16); doc.text(l, M, y); y += 15 } y += 8; continue }
    if (b.t === 'list') { doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(...BRAND.ink); for (const it of b.items) { const ls = doc.splitTextToSize(clean(it), CW - 18) as string[]; need(ls.length * 15 + 4); doc.setFillColor(...BRAND.gold); doc.circle(M + 4, y - 3.5, 2.2, 'F'); ls.forEach((l, i) => doc.text(l, M + 16, y + i * 15)); y += ls.length * 15 + 3 } y += 8; continue }
    if (b.t === 'table') {
      autoTable(doc, { startY: y, margin: { left: M, right: M, bottom: 56 }, head: [b.head.map(clean)], body: b.rows.map((r) => r.map((c) => clean(String(c)))), styles: { fontSize: 9, cellPadding: 5, textColor: BRAND.ink }, headStyles: { fillColor: BRAND.dark, textColor: 255 }, alternateRowStyles: { fillColor: [244, 246, 243] } })
      y = (doc as any).lastAutoTable.finalY + 8
      if (b.note) { doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.setTextColor(95); const ls = doc.splitTextToSize(clean(b.note), CW) as string[]; ls.forEach((l) => { need(13); doc.text(l, M, y + 6); y += 13 }) }
      y += 12; continue
    }
    if (b.t === 'image') {
      const im = await imageData(b.src); if (!im) continue
      const w = Math.min(CW, 380), h = (im.h / im.w) * w; need(h + 30); doc.addImage(im.url, im.fmt, M, y, w, h); y += h + 12
      if (b.caption) { doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.setTextColor(95); doc.text(clean(b.caption), M, y); y += 14 }
      y += 8; continue
    }
    if (b.t === 'note') { need(54); doc.setFillColor(255, 248, 227); const ls = doc.splitTextToSize(clean(b.text), CW - 24) as string[]; const h = ls.length * 14 + 16; doc.rect(M, y, CW, h, 'F'); doc.setFillColor(...BRAND.gold); doc.rect(M, y, 4, h, 'F'); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(74, 58, 0); ls.forEach((l, i) => doc.text(l, M + 14, y + 18 + i * 14)); y += h + 14; continue }
    if (b.t === 'contact') {
      need(110); doc.setFillColor(...BRAND.dark); doc.roundedRect(M, y, CW, 96, 8, 8, 'F'); doc.setTextColor(241, 198, 74); doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text('Contact EU-AFRIC Technologies Ltd', M + 18, y + 26)
      doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.text(clean(COMPANY.address), M + 18, y + 48); doc.text('Email: ' + COMPANY.email, M + 18, y + 64); doc.text('Website: ' + COMPANY.web, M + 18, y + 80); y += 112; continue
    }
  }
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setDrawColor(...BRAND.gold); doc.setLineWidth(1.2); doc.line(M, H - 40, W - M, H - 40); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(110); doc.text(clean(footer), M, H - 26); doc.text(`Page ${i} of ${n}`, W - M, H - 26, { align: 'right' }) }
  const blob = doc.output('blob'); void filename; return blob
}

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
export const fileSafe = (s: string) => s.replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'document'

// ------------------------------------------------------------------ rendering: Excel (.xlsx written directly)
const colName = (i: number) => String.fromCharCode(65 + i)
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
export function makeXlsx(sheet: string, head: string[], rows: (string | number)[][], widths: number[] = []): Blob {
  const safe = (v: string | number) => (typeof v === 'string' ? v : v)
  const cell = (v: string | number, r: number, c: number, style = 0) => {
    const ref = colName(c) + (r + 1)
    if (typeof v === 'number') return `<c r="${ref}" s="${style || 2}"><v>${v}</v></c>`
    const t = safe(v) as string; return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${esc(/^[=+\-@]/.test(t) ? "'" + t : t)}</t></is></c>`
  }
  const all = [head, ...rows]
  const sd = all.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c, i === 0 ? 1 : 0)).join('')}</row>`).join('')
  const cols = head.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${widths[i] ?? 22}" customWidth="1"/>`).join('')
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(sheet.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/styles.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0A3A23"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${sd}</sheetData></worksheet>`),
  }
  return new Blob([zipSync(files) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

// ------------------------------------------------------------------ certificate
export async function certificatePdf(p: { name: string; course: string; score: number; certNo: string; date: string }) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight()
  doc.setFillColor(...BRAND.dark); doc.rect(0, 0, W, H, 'F'); doc.setFillColor(255, 255, 255); doc.rect(18, 18, W - 36, H - 36, 'F')
  doc.setDrawColor(...BRAND.gold); doc.setLineWidth(3); doc.rect(30, 30, W - 60, H - 60)
  const logo = await imageData('/img/logo.png'); if (logo) { const lh = 52; doc.addImage(logo.url, logo.fmt, W / 2 - ((logo.w / logo.h) * lh) / 2, 52, (logo.w / logo.h) * lh, lh) }
  doc.setTextColor(...BRAND.green); doc.setFont('helvetica', 'bold'); doc.setFontSize(34); doc.text('Certificate of Completion', W / 2, 160, { align: 'center' })
  doc.setFillColor(...BRAND.gold); doc.rect(W / 2 - 40, 174, 80, 4, 'F')
  doc.setTextColor(95); doc.setFont('helvetica', 'normal'); doc.setFontSize(13); doc.text('This certifies that', W / 2, 218, { align: 'center' })
  doc.setTextColor(...BRAND.ink); doc.setFont('helvetica', 'bold'); doc.setFontSize(30); doc.text(clean(p.name), W / 2, 262, { align: 'center' })
  doc.setTextColor(95); doc.setFont('helvetica', 'normal'); doc.setFontSize(13); doc.text('has successfully completed the training course', W / 2, 296, { align: 'center' })
  doc.setTextColor(...BRAND.green); doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.text(doc.splitTextToSize(clean(p.course), W - 160), W / 2, 330, { align: 'center' })
  doc.setTextColor(95); doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.text(`Score ${p.score}%   |   ${p.date}   |   Certificate no. ${p.certNo}`, W / 2, H - 92, { align: 'center' })
  doc.setFontSize(10); doc.text(COMPANY.name + ' | ' + COMPANY.web, W / 2, H - 70, { align: 'center' })
  return doc.output('blob')
}

// ------------------------------------------------------------------ forms
export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'checkbox' | 'phone' | 'email' | 'ghana_card' | 'file' | 'heading' | 'note'
export type FormField = { id: string; label: string; type: FieldType; required?: boolean; options?: string[]; help?: string; map?: string }
export const FIELD_TYPES: { v: FieldType; l: string }[] = [
  { v: 'text', l: 'Short text' }, { v: 'textarea', l: 'Long text' }, { v: 'number', l: 'Number' }, { v: 'date', l: 'Date' }, { v: 'select', l: 'Choice (dropdown)' }, { v: 'checkbox', l: 'Tick box' },
  { v: 'phone', l: 'Phone number' }, { v: 'email', l: 'Email address' }, { v: 'ghana_card', l: 'Ghana Card number' }, { v: 'file', l: 'File upload' }, { v: 'heading', l: 'Section heading' }, { v: 'note', l: 'Note / instructions' },
]
export const ROUTES: { v: string; l: string; hint: string; maps: string[] }[] = [
  { v: 'none', l: 'Keep in Resources only', hint: 'Administrators review it here.', maps: [] },
  { v: 'enquiries', l: 'Create a website enquiry', hint: 'Appears in Requests as a new enquiry.', maps: ['name', 'phone', 'email', 'country', 'topic', 'message'] },
  { v: 'agent_leads', l: 'Create an agent lead', hint: 'Adds a lead for the agent who submits it.', maps: ['name', 'phone', 'email', 'interest', 'notes'] },
  { v: 'identity', l: 'Update my identity details', hint: 'Saves the Ghana Card, address and next of kin to the person’s profile.', maps: ['ghana_card_number', 'date_of_birth', 'residential_address', 'digital_address', 'nationality', 'occupation', 'next_of_kin_name', 'next_of_kin_relationship', 'next_of_kin_phone'] },
  { v: 'notify', l: 'Notify a team', hint: 'Sends an in-app notification to the roles you pick.', maps: [] },
]
const f = (id: string, label: string, type: FieldType, extra: Partial<FormField> = {}): FormField => ({ id, label, type, ...extra })
const identityFields = (card: boolean): FormField[] => [
  f('h_id', 'Personal details', 'heading'),
  f('ghana_card', 'Ghana Card number', 'ghana_card', { required: card, map: 'ghana_card_number', help: 'Format GHA-000000000-0' + (card ? '' : '. Optional. Clients abroad can attach a passport instead.') }),
  f('dob', 'Date of birth', 'date', { required: card, map: 'date_of_birth' }),
  f('address', 'Residential address', 'textarea', { required: true, map: 'residential_address' }),
  f('digital', 'Ghana Post digital address', 'text', { map: 'digital_address' }),
  f('nationality', 'Nationality', 'text', { map: 'nationality' }),
  f('occupation', 'Occupation', 'text', { map: 'occupation' }),
  f('nok_name', 'Next of kin: full name', 'text', { required: card, map: 'next_of_kin_name' }),
  f('nok_rel', 'Next of kin: relationship', 'text', { map: 'next_of_kin_relationship' }),
  f('nok_phone', 'Next of kin: phone', 'phone', { required: card, map: 'next_of_kin_phone' }),
  f('id_copy', card ? 'Copy of Ghana Card (front and back)' : 'Copy of an ID (Ghana Card or passport)', 'file', { required: card }),
]
export type FormTemplate = { key: string; name: string; description: string; audience: ('client' | 'agent' | 'staff')[]; requires_approval: boolean; route_to: string; fields: FormField[] }
export const FORM_TEMPLATES: FormTemplate[] = [
  { key: 'client', name: 'Client application', description: 'A client tells us what they need. Ghana Card optional.', audience: ['client'], requires_approval: false, route_to: 'notify', fields: [f('name', 'Full name', 'text', { required: true, map: 'name' }), f('need', 'What do you need?', 'select', { required: true, options: ['Land purchase', 'Building project', 'Solar', 'Solar Village', 'Teacher Dabre Housing', 'Communal Pot', 'Block factory'], map: 'topic' }), f('budget', 'Budget range', 'text'), f('location', 'Preferred location or region', 'text'), f('notes', 'Tell us more', 'textarea', { map: 'message' }), ...identityFields(false)] },
  { key: 'land', name: 'Land reservation', description: 'Reserve a plot. Approved by an administrator.', audience: ['client', 'agent'], requires_approval: true, route_to: 'notify', fields: [f('name', 'Full name', 'text', { required: true }), f('plot', 'Location and number of plots', 'text', { required: true }), f('plan', 'Payment plan', 'select', { options: ['Full payment', 'Instalments', 'To be agreed'] }), f('notes', 'Notes', 'textarea'), ...identityFields(false)] },
  { key: 'teacher', name: 'Teacher Dabre application', description: 'Rent, pay and own. 15-year plan.', audience: ['client'], requires_approval: true, route_to: 'notify', fields: [f('h_t', 'Teaching details', 'heading'), f('school', 'School', 'text', { required: true }), f('district', 'District', 'text', { required: true }), f('region', 'Region', 'text', { required: true }), f('staff_id', 'Staff ID', 'text'), f('years', 'Years to retirement', 'number'), f('h_h', 'Your house', 'heading'), f('type', 'House type', 'select', { required: true, options: ['2 bedroom (GH¢1,667 a month)', '3 bedroom (GH¢2,000 a month)'] }), f('where', 'District where you want your house', 'text', { required: true }), f('building', 'Building type', 'select', { options: ['Storey building', 'Bungalow', 'Either'] }), f('joint', 'Joint applicant (teacher couple), full name', 'text'), ...identityFields(false)] },
  { key: 'agent', name: 'Agent registration', description: 'Ghana Card compulsory. Saves identity details when approved.', audience: ['agent'], requires_approval: true, route_to: 'identity', fields: [f('h_a', 'Agency', 'heading'), f('agency', 'Agency or company name (if any)', 'text'), f('areas', 'Areas you cover', 'text', { required: true }), f('years', 'Years of experience', 'number'), f('momo', 'Mobile money network and number', 'text', { required: true }), f('ref1', 'Referee 1: name and phone', 'text', { required: true }), f('ref2', 'Referee 2: name and phone', 'text', { required: true }), ...identityFields(true)] },
  { key: 'staff', name: 'Staff information', description: 'Ghana Card compulsory. Saves identity details when approved.', audience: ['staff'], requires_approval: true, route_to: 'identity', fields: [f('h_s', 'Employment', 'heading'), f('position', 'Position', 'text', { required: true }), f('dept', 'Department', 'text', { required: true }), f('ssnit', 'SSNIT number', 'text'), f('tin', 'Tax Identification Number (TIN)', 'text'), f('qual', 'Highest qualification', 'text'), f('momo', 'Mobile money or bank account (name and number)', 'text', { required: true }), ...identityFields(true)] },
  { key: 'blank', name: 'Blank form', description: 'Start from nothing.', audience: ['staff'], requires_approval: false, route_to: 'none', fields: [f('q1', 'Question 1', 'text')] },
]
export const newFieldId = () => 'f' + Math.random().toString(36).slice(2, 8)
export type SubmissionFile = { field: string; path: string; name: string }
export const GHANA_CARD_RE = /^GHA-\d{9}-\d$/

export const lessonParts = (body: string): { kind: 'p' | 'ul'; text: string[] }[] => {
  const out: { kind: 'p' | 'ul'; text: string[] }[] = []
  for (const line of body.split('\n')) {
    const t = line.trim(); if (!t) continue
    if (t.startsWith('- ')) { const last = out[out.length - 1]; if (last?.kind === 'ul') last.text.push(t.slice(2)); else out.push({ kind: 'ul', text: [t.slice(2)] }) } else out.push({ kind: 'p', text: [t] })
  }
  return out
}
export type Lesson = { title: string; body: string }
export type Material = { name: string; path: string }

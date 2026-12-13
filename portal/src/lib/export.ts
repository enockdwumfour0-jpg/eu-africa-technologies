import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'

export type Col<T> = { header: string; get: (r: T) => string | number }

function save(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
// Neutralise spreadsheet formula injection (=, +, -, @) in exported text.
const cell = (v: string | number) => {
  const s = String(v ?? '')
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? "'" + s : s
  return /[",\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe
}
export function exportCsv<T>(name: string, cols: Col<T>[], rows: T[]) {
  const body = [cols.map((c) => cell(c.header)).join(','), ...rows.map((r) => cols.map((c) => cell(c.get(r))).join(','))].join('\r\n')
  save(new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' }), name + '.csv')
}
export function exportPdf<T>(name: string, title: string, cols: Col<T>[], rows: T[], subtitle?: string) {
  const doc = new jsPDF({ orientation: cols.length > 6 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' })
  doc.setFontSize(16); doc.setTextColor(21, 21, 21); doc.text('EU-AFRIC Technologies Ltd', 40, 42)
  doc.setFontSize(12); doc.text(title, 40, 62)
  doc.setFontSize(9); doc.setTextColor(110); doc.text(`${subtitle ? subtitle + ' · ' : ''}Generated ${new Date().toLocaleString('en-GB')}`, 40, 78)
  autoTable(doc, {
    startY: 90, head: [cols.map((c) => c.header)], body: rows.map((r) => cols.map((c) => String(c.get(r) ?? ''))),
    styles: { fontSize: 8, cellPadding: 4 }, headStyles: { fillColor: [22, 132, 71] }, alternateRowStyles: { fillColor: [245, 247, 245] },
  })
  doc.save(name + '.pdf')
}
// Single-document PDF (receipts / statements header block)
export function receiptPdf(r: { number: string; client: string; invoice: string; amount: string; method: string; date: string; reference?: string | null }) {
  const doc = new jsPDF({ unit: 'pt', format: 'a5' })
  doc.setFillColor(22, 132, 71); doc.rect(0, 0, 420, 70, 'F')
  doc.setTextColor(255); doc.setFontSize(16); doc.text('EU-AFRIC Technologies Ltd', 30, 32)
  doc.setFontSize(10); doc.text('Payment receipt', 30, 52)
  doc.setTextColor(21, 21, 21); doc.setFontSize(11)
  const rows: [string, string][] = [['Receipt no.', r.number], ['Received from', r.client], ['Invoice', r.invoice], ['Amount', r.amount], ['Method', r.method.replace(/_/g, ' ')], ['Date', r.date], ['Reference', r.reference || '—']]
  rows.forEach(([k, v], i) => { doc.setTextColor(110); doc.text(k, 30, 110 + i * 28); doc.setTextColor(21, 21, 21); doc.text(v, 150, 110 + i * 28) })
  doc.setFontSize(9); doc.setTextColor(110); doc.text('This receipt was generated electronically and is valid without a signature.', 30, 330)
  doc.save(r.number + '.pdf')
}

export function invoicePdf(i: { number: string; client: string; issue: string; due: string; status: string; currency: string; items: { description: string; quantity: number; unit_price: number }[]; subtotal: number; tax: number; total: number; paid: number; notes?: string | null }) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' }); const W = doc.internal.pageSize.getWidth(); const M = 44
  const n = (v: number) => (i.currency === 'GHS' ? 'GHS ' : i.currency + ' ') + v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  doc.setFillColor(22, 132, 71); doc.rect(0, 0, W, 86, 'F'); doc.setTextColor(255, 255, 255); doc.setFontSize(18); doc.text('EU-AFRIC Technologies Ltd', M, 40); doc.setFontSize(10); doc.text('C.C. Lokko Street 4, East Legon, Accra, Ghana | info@eatl.co.com | eatl.co.com', M, 60)
  doc.setTextColor(21, 21, 21); doc.setFontSize(20); doc.text('INVOICE', M, 124); doc.setFontSize(10)
  const meta: [string, string][] = [['Invoice no.', i.number], ['Billed to', i.client], ['Issued', i.issue], ['Due', i.due], ['Status', i.status.replace(/_/g, ' ')]]
  meta.forEach(([k, v], r) => { doc.setTextColor(110, 110, 110); doc.text(k, M, 148 + r * 16); doc.setTextColor(21, 21, 21); doc.text(v, M + 80, 148 + r * 16) })
  autoTable(doc, { startY: 240, margin: { left: M, right: M }, head: [['Description', 'Qty', 'Unit price', 'Amount']], body: i.items.map((l) => [l.description, String(l.quantity), n(l.unit_price), n(l.quantity * l.unit_price)]), headStyles: { fillColor: [10, 58, 35] }, styles: { fontSize: 9.5 }, columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } } })
  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22
  const tot: [string, string, boolean][] = [['Subtotal', n(i.subtotal), false], ['Tax', n(i.tax), false], ['Total', n(i.total), true], ['Paid', n(i.paid), false], ['Balance due', n(Math.max(0, i.total - i.paid)), true]]
  tot.forEach(([k, v, b]) => { doc.setFont('helvetica', b ? 'bold' : 'normal'); doc.text(k, W - M - 200, y); doc.text(v, W - M, y, { align: 'right' }); y += 18 })
  if (i.notes) { doc.setFont('helvetica', 'normal'); doc.setTextColor(110, 110, 110); doc.text(doc.splitTextToSize('Notes: ' + i.notes, W - M * 2), M, y + 14) }
  doc.setFontSize(8.5); doc.setTextColor(120, 120, 120); doc.text('Generated electronically and valid without a signature.', M, 800)
  doc.save(i.number + '.pdf')
}

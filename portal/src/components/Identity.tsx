import { useEffect, useState, type FormEvent } from 'react'
import { ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Field, ok, useAction, useQuery, Async } from './ui'
import { emptyIdentity, formatCard, identityIssue, identityRow, type Identity } from '../lib/identity'
import { date } from '../lib/format'

// The identity inputs, shared by sign-up, the admin "add" forms and the profile pages.
export function IdentityFields({ v, set, strict = true }: { v: Identity; set: (v: Identity) => void; strict?: boolean }) {
  const star = strict ? ' *' : ''
  const on = (k: keyof Identity) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value })
  return (<>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={`Ghana Card number${star}`} hint={strict ? 'Format GHA-000000000-0. It is on the front of your Ghana Card.' : 'Optional. Format GHA-000000000-0. Leave empty if you do not have one.'}><input className="input" required={strict} inputMode="text" autoComplete="off" placeholder="GHA-000000000-0" maxLength={15} value={v.ghana_card_number} onChange={(e) => set({ ...v, ghana_card_number: formatCard(e.target.value) })} /></Field>
      <Field label={`Date of birth${star}`}><input className="input" type="date" required={strict} max={new Date().toISOString().slice(0, 10)} value={v.date_of_birth} onChange={on('date_of_birth')} /></Field>
    </div>
    <Field label="Residential address *"><input className="input" required autoComplete="street-address" maxLength={300} placeholder="House number, street, area, town or city" value={v.residential_address} onChange={on('residential_address')} /></Field>
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label="Ghana Post digital address" hint="For example GA-123-4567"><input className="input" maxLength={20} value={v.digital_address} onChange={on('digital_address')} /></Field>
      <Field label="Nationality"><input className="input" maxLength={60} value={v.nationality} onChange={on('nationality')} /></Field>
      <Field label="Occupation"><input className="input" maxLength={120} value={v.occupation} onChange={on('occupation')} /></Field>
    </div>
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label={`Next of kin name${star}`}><input className="input" required={strict} maxLength={120} value={v.next_of_kin_name} onChange={on('next_of_kin_name')} /></Field>
      <Field label="Relationship"><input className="input" maxLength={60} value={v.next_of_kin_relationship} onChange={on('next_of_kin_relationship')} /></Field>
      <Field label={`Next of kin phone${star}`}><input className="input" type="tel" required={strict} maxLength={40} value={v.next_of_kin_phone} onChange={on('next_of_kin_phone')} /></Field>
    </div>
  </>)
}

type Row = Identity & { user_id: string }
// My own identity details: shows a form until they are filled in, then lets the person correct them.
export function MyIdentity({ uid, strict = true }: { uid: string; strict?: boolean }) {
  const q = useQuery(async () => (ok(await supabase.from('identity_details').select('*').eq('user_id', uid).maybeSingle()) as Row | null), [uid])
  const [f, setF] = useState<Identity>(emptyIdentity); const { run, busy } = useAction()
  useEffect(() => { if (q.data) setF({ ...emptyIdentity, ...Object.fromEntries(Object.entries(q.data).map(([k, x]) => [k, x ?? ''])) } as Identity) }, [q.data])
  const submit = (e: FormEvent) => { e.preventDefault(); const i = identityIssue(f, strict)
    return run(async () => { if (i) throw new Error(i); const r = await supabase.from('identity_details').upsert({ user_id: uid, ...identityRow(f) }); if (r.error) throw new Error(/duplicate|unique/i.test(r.error.message) ? 'That Ghana Card number is already registered.' : r.error.message); q.reload() }, 'Identity details saved') }
  return (<form onSubmit={submit} className="card mt-5 space-y-4">
    <div className="flex items-center gap-2"><ShieldCheck className="text-brand-green" size={18} /><h2 className="font-semibold">Identity details</h2></div>
    <Async q={q}>{(d) => (<>
      {!d && <p className="rounded bg-amber-50 p-3 text-sm text-amber-900">Your identity details are missing. {strict ? 'Please complete them: your Ghana Card number, address and next of kin are required.' : 'Please add your address. A Ghana Card number is optional.'}</p>}
      <IdentityFields v={f} set={setF} strict={strict} />
      <p className="text-xs text-gray-500">Only you and EU-AFRIC administrators can see these details. They are used to verify your identity and are handled as set out in our Privacy Policy.</p>
      <div className="flex justify-end"><button className="btn-primary" disabled={busy}>{d ? 'Save changes' : 'Save details'}</button></div></>)}</Async>
  </form>)
}

// Administrator view of someone's identity details.
export function IdentityView({ userId }: { userId: string }) {
  const q = useQuery(async () => (ok(await supabase.from('identity_details').select('*').eq('user_id', userId).maybeSingle()) as Row | null), [userId])
  const item = (l: string, v: string | null | undefined) => <div><p className="text-xs text-gray-500">{l}</p><p className="font-medium">{v || '—'}</p></div>
  return (<section className="card mb-4"><div className="mb-3 flex items-center gap-2"><ShieldCheck className="text-brand-green" size={18} /><h2 className="font-semibold">Identity details</h2></div>
    <Async q={q}>{(d) => !d ? <p className="text-sm text-amber-700">Not provided yet. Ask this person to complete them under Profile or on the application form.</p> : (
      <div className="grid gap-3 text-sm sm:grid-cols-3">{item('Ghana Card number', d.ghana_card_number)}{item('Date of birth', d.date_of_birth ? date(d.date_of_birth) : null)}{item('Nationality', d.nationality)}
        <div className="sm:col-span-2">{item('Residential address', d.residential_address)}</div>{item('Digital address', d.digital_address)}{item('Occupation', d.occupation)}
        {item('Next of kin', d.next_of_kin_name ? `${d.next_of_kin_name}${d.next_of_kin_relationship ? ' (' + d.next_of_kin_relationship + ')' : ''}` : null)}{item('Next of kin phone', d.next_of_kin_phone)}</div>)}</Async></section>)
}

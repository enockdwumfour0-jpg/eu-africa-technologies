// Identity details. Compulsory for agents and staff; for clients only the address is required (a Ghana Card is optional, e.g. for people abroad).
export type Identity = {
  ghana_card_number: string; date_of_birth: string; residential_address: string; digital_address: string
  nationality: string; occupation: string; next_of_kin_name: string; next_of_kin_relationship: string; next_of_kin_phone: string
}
export const emptyIdentity: Identity = {
  ghana_card_number: '', date_of_birth: '', residential_address: '', digital_address: '', nationality: 'Ghanaian',
  occupation: '', next_of_kin_name: '', next_of_kin_relationship: '', next_of_kin_phone: '',
}
export const CARD_RE = /^GHA-\d{9}-\d$/
// Types as GHA-000000000-0: keeps only the digits and adds the dashes.
export function formatCard(v: string): string {
  const d = v.toUpperCase().replace(/^GHA/, '').replace(/\D/g, '').slice(0, 10)
  if (!d && !/^GHA/i.test(v)) return ''
  return 'GHA-' + d.slice(0, 9) + (d.length > 9 ? '-' + d[9] : '')
}
export function identityIssue(i: Identity, strict = true): string | null {
  const card = i.ghana_card_number.trim()
  if (strict || card) { if (!CARD_RE.test(card)) return strict ? 'Enter a valid Ghana Card number, like GHA-000000000-0.' : 'The Ghana Card number is not valid. Use GHA-000000000-0, or leave it empty.' }
  if (strict || i.date_of_birth) {
    const d = new Date(i.date_of_birth + 'T00:00:00'); const min = new Date(); min.setFullYear(min.getFullYear() - 16)
    if (!i.date_of_birth || isNaN(d.getTime()) || d > min || d.getFullYear() < 1900) return 'Enter a valid date of birth (at least 16 years old).'
  }
  if (i.residential_address.trim().length < 5) return 'Enter your residential address.'
  if (strict || i.next_of_kin_name.trim() || i.next_of_kin_phone.trim()) {
    if (i.next_of_kin_name.trim().length < 2) return 'Enter the name of your next of kin.'
    if (!/^[+\d][\d\s()-]{5,}$/.test(i.next_of_kin_phone.trim())) return 'Enter a valid phone number for your next of kin.'
  }
  return null
}
export const identityRow = (i: Identity) => ({
  ghana_card_number: i.ghana_card_number.trim() || null, date_of_birth: i.date_of_birth || null, residential_address: i.residential_address.trim(),
  digital_address: i.digital_address.trim() || null, nationality: i.nationality.trim() || null, occupation: i.occupation.trim() || null,
  next_of_kin_name: i.next_of_kin_name.trim() || null, next_of_kin_relationship: i.next_of_kin_relationship.trim() || null, next_of_kin_phone: i.next_of_kin_phone.trim() || null,
})

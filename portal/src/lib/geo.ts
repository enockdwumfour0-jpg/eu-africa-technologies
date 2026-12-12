export type Fix = { lat: number; lng: number; accuracy: number }

/** One GPS reading from the browser. Rejects with a readable message if the user says no or it times out. */
export function getPosition(timeoutMs = 15000): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('This device cannot share its location.'))
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), accuracy: Math.round(p.coords.accuracy) }),
      (e) => reject(new Error(e.code === 1 ? 'Location permission was denied. Allow location for this site and try again.' : e.code === 3 ? 'Getting your location timed out. Try again outdoors or with better signal.' : 'Could not get your location.')),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    )
  })
}
/** Like getPosition but never throws: used where location is a nice-to-have (clocking in). */
export const tryPosition = (ms = 6000) => getPosition(ms).catch(() => null)

export const mapLink = (lat: number | string | null, lng: number | string | null) =>
  lat == null || lng == null ? null : `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`

export const metres = (m: number | null | undefined) => (m == null ? '—' : m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m')

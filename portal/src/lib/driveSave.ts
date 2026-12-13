import { supabase } from './supabase'
import { callFn } from './invoke'
import { safeName } from './files'

// Saves a generated file into EU-AFRIC Drive, the same way the Drive page uploads (R2 when configured, otherwise Supabase Storage).
export async function saveToDrive(blob: Blob, name: string, uid: string): Promise<string> {
  const type = blob.type || 'application/octet-stream'
  const file = new File([blob], name, { type })
  let path = `${uid}/${crypto.randomUUID()}/${safeName(name)}`
  const r2 = await callFn<{ configured: boolean }>('r2-files', { action: 'status' }).then((r) => r.configured).catch(() => false)
  if (r2) {
    const g = await callFn<{ key: string; url: string }>('r2-files', { action: 'put', name, size: file.size, type })
    const put = await fetch(g.url, { method: 'PUT', body: file }); if (!put.ok) throw new Error('Upload to storage failed.')
    path = 'r2:' + g.key
  } else {
    const up = await supabase.storage.from('drive').upload(path, file, { contentType: type, upsert: false }); if (up.error) throw up.error
  }
  const r = await supabase.from('drive_files').insert({ folder_id: null, name: name.slice(0, 200), storage_path: path, mime_type: type, size_bytes: file.size, owner_id: uid }).select('id').single()
  if (r.error) { if (!path.startsWith('r2:')) await supabase.storage.from('drive').remove([path]); throw r.error }
  return r.data.id as string
}

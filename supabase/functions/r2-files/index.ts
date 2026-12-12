// Cloudflare R2 storage for Drive.
//   POST { action: "status" }                     -> { configured }
//   POST { action: "put", name, size, type }      -> { key, url }  short-lived presigned upload URL
//   POST { action: "get", path, name }            -> { url }       short-lived presigned download URL
//   POST { action: "delete", id }                 -> { ok }        deletes the drive_files row, then the object
//
// Authorisation uses the CALLER's session: they can only get a file that row-level security lets them see
// in drive_files, and only delete a row that RLS lets them delete. Upload URLs are only issued to staff.
// R2 credentials stay in this function. Secrets (set by you in Supabase > Edge Functions > Secrets):
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const ORIGINS = new Set(["https://eatl.co.com", "https://www.eatl.co.com", "http://localhost:5173"]);
const cors = (req: Request) => ({
  "Access-Control-Allow-Origin": ORIGINS.has(req.headers.get("origin") ?? "") ? req.headers.get("origin")! : "https://eatl.co.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
});
const reply = (req: Request, o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAFF = ["super_admin", "admin", "project_manager", "accountant", "support_officer"];
const MAX = 50 * 1048576;
const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "file";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "Method not allowed" }, 405);

  const acc = Deno.env.get("R2_ACCOUNT_ID"), key = Deno.env.get("R2_ACCESS_KEY_ID"), sec = Deno.env.get("R2_SECRET_ACCESS_KEY"), bucket = Deno.env.get("R2_BUCKET");
  const configured = !!(acc && key && sec && bucket);

  const auth = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!u?.user) return reply(req, { error: "Sign in required" }, 401);
  const uid = u.user.id;

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return reply(req, { error: "Invalid request" }, 400); }
  const action = String(b.action ?? "");
  if (action === "status") return reply(req, { configured });
  if (!configured) return reply(req, { error: "R2 is not configured" }, 503);

  const aws = new AwsClient({ accessKeyId: key!, secretAccessKey: sec!, service: "s3", region: "auto" });
  const base = `https://${acc}.r2.cloudflarestorage.com/${bucket}/`;
  const presign = async (method: string, k: string, extra = "") => {
    const url = `${base}${k.split("/").map(encodeURIComponent).join("/")}?X-Amz-Expires=300${extra}`;
    const s = await aws.sign(new Request(url, { method }), { aws: { signQuery: true } });
    return s.url;
  };

  if (action === "put") {
    const { data: roles } = await sb.from("user_roles").select("role").eq("user_id", uid);
    if (!(roles ?? []).some((r: { role: string }) => STAFF.includes(r.role))) return reply(req, { error: "Not allowed" }, 403);
    const size = Number(b.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX) return reply(req, { error: "File must be between 1 byte and 50 MB" }, 400);
    const k = `${uid}/${crypto.randomUUID()}/${safeName(String(b.name ?? "file"))}`;
    return reply(req, { key: k, url: await presign("PUT", k) });
  }

  if (action === "get") {
    const path = String(b.path ?? "");
    if (!path.startsWith("r2:")) return reply(req, { error: "Not an R2 file" }, 400);
    const { data } = await sb.from("drive_files").select("id").eq("storage_path", path).limit(1);
    if (!data?.length) return reply(req, { error: "You do not have permission to download this file." }, 403);
    const name = safeName(String(b.name ?? "file"));
    return reply(req, { url: await presign("GET", path.slice(3), `&response-content-disposition=${encodeURIComponent(`attachment; filename="${name}"`)}`) });
  }

  if (action === "delete") {
    const id = String(b.id ?? "");
    if (!UUID.test(id)) return reply(req, { error: "Invalid file" }, 400);
    const { data, error } = await sb.from("drive_files").delete().eq("id", id).select("storage_path");
    if (error || !data?.length) return reply(req, { error: "You cannot delete this file." }, 403);
    const p = String(data[0].storage_path);
    if (p.startsWith("r2:")) {
      const r = await aws.fetch(`${base}${p.slice(3).split("/").map(encodeURIComponent).join("/")}`, { method: "DELETE" });
      if (!r.ok && r.status !== 404) return reply(req, { error: "File record removed, but storage cleanup failed" }, 502);
    } else {
      await sb.storage.from("drive").remove([p]);
    }
    return reply(req, { ok: true });
  }
  return reply(req, { error: "Unknown action" }, 400);
});

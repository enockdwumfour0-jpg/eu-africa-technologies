// Sends a staff member's own outbound email (a row in email_messages) through Resend.
// The caller names only the message id; sender, recipients and content come from the database row
// that belongs to the signed-in user. Capped at 100 sent emails per person per day.
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGINS = new Set(["https://eatl.co.com", "https://www.eatl.co.com", "http://localhost:5173"]);
const cors = (req: Request) => ({
  "Access-Control-Allow-Origin": ORIGINS.has(req.headers.get("origin") ?? "") ? req.headers.get("origin")! : "https://eatl.co.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
});
const reply = (req: Request, o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!; const auth = req.headers.get("authorization") ?? "";
  const ub = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const sb = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: u } = await ub.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!u?.user) return reply(req, { error: "Not signed in" }, 401);
  const key = Deno.env.get("RESEND_API_KEY"); if (!key) return reply(req, { error: "Email is not configured (RESEND_API_KEY)." }, 503);

  let b: Record<string, unknown> = {}; try { b = await req.json(); } catch { /* */ }
  const id = String(b.id ?? ""); if (!UUID.test(id)) return reply(req, { error: "Bad id" }, 400);
  const { data: m } = await ub.from("email_messages").select("*").eq("id", id).maybeSingle(); // RLS: own messages only
  if (!m) return reply(req, { error: "Message not found" }, 404);
  if (m.direction !== "outbound" || !["draft", "queued", "failed"].includes(m.status)) return reply(req, { error: "This message was already sent" }, 409);

  const clean = (a: string[]) => [...new Set((a ?? []).map((x) => String(x).trim().toLowerCase()).filter((x) => EMAIL.test(x)))];
  const to = clean(m.to_addresses), cc = clean(m.cc_addresses), bcc = clean(m.bcc_addresses);
  if (!to.length) return reply(req, { error: "Add at least one valid recipient" }, 400);
  if (to.length + cc.length + bcc.length > 50) return reply(req, { error: "Too many recipients (max 50)" }, 400);
  const subject = String(m.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  if (!subject) return reply(req, { error: "Add a subject" }, 400);

  const since = new Date(); since.setUTCHours(0, 0, 0, 0);
  const { count } = await sb.from("email_messages").select("id", { count: "exact", head: true }).eq("owner_id", u.user.id).eq("direction", "outbound").gte("sent_at", since.toISOString());
  if ((count ?? 0) >= 100) return reply(req, { error: "Daily sending limit reached (100)" }, 429);

  const { data: p } = await sb.from("profiles").select("full_name,email,job_title").eq("id", u.user.id).maybeSingle();
  const name = String(p?.full_name ?? "EU-AFRIC").replace(/[<>"\r\n]/g, "").trim().slice(0, 60);
  // Each staff member sends from their own address on the verified domain; replies come back to it.
  const { data: mb } = await ub.rpc("my_mailbox");
  const addr = (typeof mb === "string" && EMAIL.test(mb)) ? mb : (Deno.env.get("MAIL_FROM_ADDRESS") || "alerts@alerts.eatl.co.com");
  const reply_to = (typeof mb === "string" && EMAIL.test(mb)) ? mb : (Deno.env.get("MAIL_REPLY_TO") || p?.email || undefined);
  const text = String(m.body_text ?? "");
  const html = m.body_html ? String(m.body_html) : `<div style="font-family:Arial,Helvetica,sans-serif;color:#151515;white-space:pre-wrap">${esc(text)}</div>`;
  const footer = `\n\n--\n${p?.full_name ?? ""}${p?.job_title ? ", " + p.job_title : ""}\nEU-AFRIC Technologies Ltd`;

  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `${name} (EU-AFRIC) <${addr}>`, to, cc: cc.length ? cc : undefined, bcc: bcc.length ? bcc : undefined, reply_to, subject, text: text + footer,
      html: html + `<p style="font-family:Arial,sans-serif;color:#667;font-size:12px;white-space:pre-wrap">${esc(footer.trim())}</p>` }) });
  if (!r.ok) {
    const detail = (await r.text()).slice(0, 300);
    await sb.from("email_messages").update({ status: "failed", error: `Resend ${r.status}: ${detail}` }).eq("id", id);
    return reply(req, { ok: false, error: "The email could not be sent. Please try again." }, 502);
  }
  const d = await r.json();
  await sb.from("email_messages").update({ status: "sent", folder: "sent", sent_at: new Date().toISOString(), provider_message_id: d.id ?? null, from_address: addr, from_name: name, error: null }).eq("id", id);
  return reply(req, { ok: true });
});

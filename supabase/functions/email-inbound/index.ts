// Resend webhook: delivers inbound email into staff mailboxes and updates delivery status of sent mail.
// Configure in Resend: Webhooks -> endpoint https://<project>.supabase.co/functions/v1/email-inbound,
// events email.received, email.delivered, email.bounced. Secret: RESEND_WEBHOOK_SECRET (whsec_...).
//
// Mailbox rule: a message goes to every staff member whose personal mailbox address (table mailboxes)
// or sign-in email equals one of the recipient addresses, or who holds a role behind a department address (mail_aliases). If none matches, it goes to the Administrators so nothing is lost.
// Message bodies from outside are untrusted: the portal shows HTML only inside a sandboxed frame.
import { createClient } from "npm:@supabase/supabase-js@2";

// deno-lint-ignore no-explicit-any
type Any = any;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const STAFF = ["super_admin", "admin", "project_manager", "accountant", "support_officer"];

async function verify(req: Request, body: string): Promise<boolean> {
  const secret = Deno.env.get("RESEND_WEBHOOK_SECRET"); if (!secret) return false;
  const id = req.headers.get("svix-id"), ts = req.headers.get("svix-timestamp"), sig = req.headers.get("svix-signature");
  if (!id || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  const want = btoa(String.fromCharCode(...mac));
  return sig.split(" ").some((p) => { const v = p.split(",")[1] ?? ""; return v.length === want.length && v === want; });
}
const addrOf = (s: string) => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim().toLowerCase();
const nameOf = (s: string) => (/^\s*"?([^"<]+?)"?\s*</.exec(s)?.[1] ?? "").trim();
const norm = (s: string) => s.replace(/^((re|fwd?|aw)\s*:\s*)+/i, "").trim().toLowerCase();

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false }, 405);
  const body = await req.text();
  if (!(await verify(req, body))) return json({ ok: false, error: "bad signature" }, 401);
  let ev: Any; try { ev = JSON.parse(body); } catch { return json({ ok: false }, 400); }
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const d = ev.data ?? {};

  if (ev.type === "email.delivered" || ev.type === "email.bounced" || ev.type === "email.delivery_delayed") {
    if (ev.type !== "email.delivery_delayed" && d.email_id) {
      await sb.from("email_messages").update(ev.type === "email.bounced" ? { status: "bounced", error: "Bounced: the address could not receive mail" } : { status: "delivered" })
        .eq("provider", "resend").eq("provider_message_id", d.email_id).eq("direction", "outbound");
    }
    return json({ ok: true });
  }
  if (ev.type !== "email.received") return json({ ok: true, ignored: ev.type });

  const key = Deno.env.get("RESEND_API_KEY");
  let full: Any = d;
  if (key && d.email_id) {
    const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(d.email_id)}`, { headers: { Authorization: `Bearer ${key}` } });
    if (r.ok) full = { ...d, ...(await r.json()) };
  }
  const from = String(full.from ?? ""); const subject = String(full.subject ?? "(no subject)").slice(0, 300);
  const toList: string[] = [...(full.to ?? []), ...(full.cc ?? [])].map((x: string) => addrOf(String(x)));
  if (!toList.length) return json({ ok: true, skipped: "no recipients" });

  // mailbox owners
  const { data: staffRoles } = await sb.from("user_roles").select("user_id,role").in("role", STAFF);
  const staffIds = (staffRoles ?? []).map((r: Any) => r.user_id);
  const { data: profs } = await sb.from("profiles").select("id,email").in("id", staffIds).eq("status", "active");
  const { data: boxes } = await sb.from("mailboxes").select("user_id,address").in("address", toList);
  const boxIds = new Set((boxes ?? []).map((b: Any) => b.user_id));
  // department addresses (hr@, accounts@ ...) reach everyone holding one of the listed roles
  const { data: dset } = await sb.from("app_settings").select("value").eq("key", "mail_domain").maybeSingle();
  const dom = String((dset?.value as string | null) ?? "").trim().toLowerCase() || "alerts.eatl.co.com";
  const { data: aliases } = await sb.from("mail_aliases").select("local_part,roles");
  const aliasRoles = new Set<string>();
  for (const a of aliases ?? []) if (toList.includes(`${a.local_part}@${dom}`)) for (const r of a.roles) aliasRoles.add(r);
  const aliasIds = new Set((staffRoles ?? []).filter((r: Any) => aliasRoles.has(r.role)).map((r: Any) => r.user_id));
  let owners = (profs ?? []).filter((p: Any) => boxIds.has(p.id) || aliasIds.has(p.id) || toList.includes(String(p.email).toLowerCase())).map((p: Any) => p.id);
  if (!owners.length) owners = (staffRoles ?? []).filter((r: Any) => ["super_admin", "admin"].includes(r.role)).map((r: Any) => r.user_id);
  owners = [...new Set(owners)];

  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  let n = 0;
  for (const owner of owners) {
    const pid = `${d.email_id ?? full.id ?? crypto.randomUUID()}#${String(owner).slice(0, 8)}`;
    const { data: prev } = await sb.from("email_messages").select("thread_id,subject").eq("owner_id", owner).gte("created_at", since).order("created_at", { ascending: false }).limit(50);
    const thread = (prev ?? []).find((m: Any) => norm(m.subject) === norm(subject))?.thread_id;
    const { error } = await sb.from("email_messages").insert({
      owner_id: owner, ...(thread ? { thread_id: thread } : {}), direction: "inbound", folder: "inbox", status: "received",
      from_address: addrOf(from), from_name: nameOf(from) || null, to_addresses: (full.to ?? []).map((x: string) => addrOf(String(x))), cc_addresses: (full.cc ?? []).map((x: string) => addrOf(String(x))),
      subject, body_text: full.text ? String(full.text).slice(0, 200000) : null, body_html: full.html ? String(full.html).slice(0, 500000) : null,
      attachments: (full.attachments ?? []).slice(0, 20).map((a: Any) => ({ id: a.id, filename: a.filename, content_type: a.content_type, size: a.size })),
      provider: "resend", provider_message_id: pid, received_at: new Date().toISOString(),
    });
    if (!error) {
      n++;
      await sb.from("notifications").insert({ user_id: owner, type: "mail", title: `New email: ${subject}`.slice(0, 200), body: `From ${nameOf(from) || addrOf(from)}`, link: "/admin/mail" });
    }
  }
  return json({ ok: true, delivered: n });
});

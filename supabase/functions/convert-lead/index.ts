// Converts an agent's lead into a client account and keeps the agent attached to that client.
// Caller must be the lead's own agent (account is created pending, an administrator approves it)
// or an Administrator / Super Administrator (account is approved straight away).
import { createClient } from "npm:@supabase/supabase-js@2";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ORIGINS = new Set(["https://eatl.co.com", "https://www.eatl.co.com", "http://localhost:5173"]);
const cors = (req: Request) => ({
  "Access-Control-Allow-Origin": ORIGINS.has(req.headers.get("origin") ?? "") ? req.headers.get("origin")! : "https://eatl.co.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const reply = (req: Request, o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

// deno-lint-ignore no-explicit-any
async function sendWelcome(sb: any, email: string, name: string, approved: boolean): Promise<boolean> {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return false;
  const { data, error } = await sb.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: "https://eatl.co.com/reset-password" } });
  const link = data?.properties?.action_link;
  if (error || !link) return false;
  const first = esc(name.split(" ")[0] || "");
  const line = approved
    ? "A client account has been created for you at EU-AFRIC Technologies Ltd. You can follow your projects, documents and payments there."
    : "An account has been set up for you at EU-AFRIC Technologies Ltd. Our team is confirming it; you will be able to use it as soon as it is approved.";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#151515;max-width:560px">
<h2 style="color:#168447;margin:0 0 4px">EU-AFRIC Technologies Ltd</h2><p style="margin:0 0 18px;color:#667">Welcome</p>
<p>Hello${first ? " " + first : ""},</p><p>${line}</p>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#168447;color:#fff;padding:11px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Set your password</a></p>
<p style="color:#667;font-size:12px">Then sign in at https://eatl.co.com/login. If you were not expecting this, you can ignore this email.</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("ALERT_FROM") || "EU-AFRIC Technologies <alerts@alerts.eatl.co.com>", to: [email],
      subject: "Your EU-AFRIC Technologies account", html, text: `${line} Set your password: ${link}` }),
  });
  return r.ok;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u, error: ue } = await sb.auth.getUser(token);
  if (ue || !u?.user) return reply(req, { error: "Not signed in" }, 401);
  const me = u.user.id;
  const [{ data: role }, { data: prof }] = await Promise.all([
    sb.from("user_roles").select("role").eq("user_id", me).maybeSingle(),
    sb.from("profiles").select("status").eq("id", me).maybeSingle(),
  ]);
  if (prof?.status !== "active") return reply(req, { error: "Your account is not active" }, 403);
  const isAdmin = ["super_admin", "admin"].includes(role?.role ?? "");

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return reply(req, { error: "Invalid request" }, 400); }
  const leadId = String(b.lead_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(leadId)) return reply(req, { error: "Invalid lead" }, 400);

  const { data: lead } = await sb.from("agent_leads").select("*").eq("id", leadId).maybeSingle();
  if (!lead) return reply(req, { error: "Lead not found" }, 404);
  const ownsLead = lead.agent_id === me && role?.role === "agent";
  if (!isAdmin && !ownsLead) return reply(req, { error: "You cannot convert this lead" }, 403);
  if (lead.converted_client_id) return reply(req, { error: "This lead has already been converted" }, 409);

  const email = String(b.email ?? lead.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return reply(req, { error: "Add a valid email address to the lead first. The client signs in with it." }, 400);
  const company = String(b.company ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 160);

  const { data: agent } = await sb.from("agents").select("user_id, status").eq("user_id", lead.agent_id).maybeSingle();
  const agentActive = agent?.status === "active";

  const { data: created, error: ce } = await sb.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { full_name: lead.name, phone: lead.phone || undefined, company: company || undefined },
  });
  if (ce || !created?.user) {
    const taken = /already|registered|exists/i.test(ce?.message ?? "");
    return reply(req, { error: taken ? "An account with this email already exists" : "Could not create the account" }, taken ? 409 : 500);
  }
  const id = created.user.id;
  const now = new Date().toISOString();

  if (agentActive) await sb.from("clients").update({ agent_id: lead.agent_id }).eq("profile_id", id);
  await sb.from("notifications").delete().eq("user_id", id).eq("type", "registration_received");

  if (isAdmin) {
    await sb.from("profiles").update({ status: "active", approved_by: me, approved_at: now }).eq("id", id);
    await sb.from("client_applications").update({ status: "approved", reviewed_by: me, reviewed_at: now, review_note: "Converted from an agent lead" }).eq("user_id", id);
    if (agentActive) await sb.from("notifications").insert({ user_id: lead.agent_id, type: "agent_client_approved", title: `${lead.name} is now your client`, link: "/agent/clients" });
  } else {
    await sb.from("client_applications").update({ notes: `Converted from agent lead${lead.interest ? ` (interested in: ${lead.interest})` : ""}` }).eq("user_id", id);
    const { data: admins } = await sb.from("user_roles").select("user_id").in("role", ["super_admin", "admin"]);
    if (admins?.length) await sb.from("notifications").insert(admins.map((a: { user_id: string }) => ({ user_id: a.user_id, type: "agent_lead_converted", title: `New client to approve: ${lead.name}`, body: "Converted from an agent lead.", link: "/admin/clients" })));
  }

  await sb.from("agent_leads").update({ status: "converted", converted_client_id: id, converted_at: now }).eq("id", lead.id);
  const sent = await sendWelcome(sb, email, lead.name, isAdmin);
  return reply(req, { ok: true, client_user_id: id, approved: isAdmin, agent_linked: agentActive, email_sent: sent });
});

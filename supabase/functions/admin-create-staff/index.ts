// Creates a staff account. A Super Administrator may create any role; an Administrator may create
// any role except Super Administrator.
// The role is written to app_metadata (service role only), where the signup trigger picks it up,
// so a user can never choose or change their own role. The new person then gets a password-setup email.
import { createClient } from "npm:@supabase/supabase-js@2";

const ROLES = new Set(["super_admin", "admin", "project_manager", "accountant", "support_officer"]);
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

// Welcome email with a set-password link (our own wording, so it never says "client portal").
// deno-lint-ignore no-explicit-any
async function sendWelcome(sb: any, email: string, name: string, what: string): Promise<boolean> {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return false;
  const { data, error } = await sb.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: "https://eatl.co.com/reset-password" } });
  const link = data?.properties?.action_link;
  if (error || !link) return false;
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  const first = esc(name.split(" ")[0] || "");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#151515;max-width:560px">
<h2 style="color:#168447;margin:0 0 4px">EU-AFRIC Technologies Ltd</h2>
<p style="margin:0 0 18px;color:#667">Welcome to the team</p>
<p>Hello${first ? " " + first : ""},</p>
<p>An account has been created for you as ${esc(what)} at EU-AFRIC Technologies Ltd.</p>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#168447;color:#fff;padding:11px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Set your password</a></p>
<p style="color:#667;font-size:12px">After setting your password, sign in at https://eatl.co.com/login. If you were not expecting this, you can ignore this email.</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("ALERT_FROM") || "EU-AFRIC Technologies <alerts@alerts.eatl.co.com>", to: [email],
      subject: "Your EU-AFRIC Technologies account", html, text: `An account was created for you as ${what}. Set your password: ${link}` }),
  });
  return r.ok;
}


// ---- Identity details (Ghana Card, address, next of kin): required for every account created here.
const CARD_RE = /^GHA-[0-9]{9}-[0-9]$/;
const icl = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);
// deno-lint-ignore no-explicit-any
function readIdentity(b: Record<string, any>): { id?: Record<string, string | null>; error?: string } {
  const i = (b.identity ?? {}) as Record<string, unknown>;
  const card = icl(i.ghana_card_number, 15).toUpperCase();
  if (!CARD_RE.test(card)) return { error: "Enter a valid Ghana Card number (GHA-000000000-0)" };
  const dob = icl(i.date_of_birth, 10);
  const d = new Date(dob + "T00:00:00Z");
  const min = new Date(); min.setUTCFullYear(min.getUTCFullYear() - 16);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || isNaN(d.getTime()) || d > min || d.getUTCFullYear() < 1900) return { error: "Enter a valid date of birth (at least 16 years old)" };
  const address = icl(i.residential_address, 300);
  if (address.length < 5) return { error: "Residential address is required" };
  const kin = icl(i.next_of_kin_name, 120), kinPhone = icl(i.next_of_kin_phone, 40);
  if (kin.length < 2) return { error: "Next of kin name is required" };
  if (!/^[+\d][\d\s()-]{5,}$/.test(kinPhone)) return { error: "Enter a valid phone number for the next of kin" };
  return { id: { ghana_card_number: card, date_of_birth: dob, residential_address: address, digital_address: icl(i.digital_address, 20) || null,
    nationality: icl(i.nationality, 60) || null, occupation: icl(i.occupation, 120) || null, next_of_kin_name: kin,
    next_of_kin_relationship: icl(i.next_of_kin_relationship, 60) || null, next_of_kin_phone: kinPhone } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // 1. Who is calling? Verify the JWT, then check the role in the database (never trust the client).
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u, error: ue } = await sb.auth.getUser(token);
  if (ue || !u?.user) return reply(req, { error: "Not signed in" }, 401);
  const [{ data: role }, { data: prof }] = await Promise.all([
    sb.from("user_roles").select("role").eq("user_id", u.user.id).maybeSingle(),
    sb.from("profiles").select("status").eq("id", u.user.id).maybeSingle(),
  ]);
  const caller = role?.role ?? "";
  if (!["super_admin", "admin"].includes(caller) || prof?.status !== "active") return reply(req, { error: "Only an Administrator can create staff accounts" }, 403);

  // 2. Validate input.
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return reply(req, { error: "Invalid request" }, 400); }
  const full_name = String(b.full_name ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 120);
  const email = String(b.email ?? "").trim().toLowerCase();
  const newRole = String(b.role ?? "");
  // Position / job title is free text and has no effect on permissions (the role does).
  const job_title = String(b.job_title ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80);
  if (!full_name) return reply(req, { error: "Full name is required" }, 400);
  if (!EMAIL.test(email) || email.length > 254) return reply(req, { error: "Enter a valid email address" }, 400);
  const ident = readIdentity(b);
  if (ident.error) return reply(req, { error: ident.error }, 400);
  { const { data: dup } = await sb.from("identity_details").select("user_id").eq("ghana_card_number", ident.id!.ghana_card_number!).maybeSingle();
    if (dup) return reply(req, { error: "That Ghana Card number is already registered" }, 409); }
  if (!ROLES.has(newRole)) return reply(req, { error: "Invalid role" }, 400);
  if (caller === "admin" && newRole === "super_admin") {
    return reply(req, { error: "Only a Super Administrator can create a Super Administrator" }, 403);
  }

  // 3. Create the confirmed account with its role.
  const { data: created, error: ce } = await sb.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { full_name },
    app_metadata: { provisioned_role: newRole },
  });
  if (ce || !created?.user) {
    const taken = /already|registered|exists/i.test(ce?.message ?? "");
    return reply(req, { error: taken ? "An account with this email already exists" : "Could not create the account" }, taken ? 409 : 500);
  }

  { const { error: ide } = await sb.from("identity_details").insert({ user_id: created.user.id, ...ident.id });
    if (ide) { await sb.auth.admin.deleteUser(created.user.id); return reply(req, { error: "The identity details could not be saved, so the account was not created" }, 400); } }
  // The profile row is created by the signup trigger; record the position on it (service role, so the guard allows it).
  if (job_title) await sb.from("profiles").update({ job_title }).eq("id", created.user.id);

  // 4. Let them choose their own password.
  let sent = await sendWelcome(sb, email, full_name, "a member of staff");
  if (!sent) { // fall back to the standard reset email
    const anon = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
    sent = !(await anon.auth.resetPasswordForEmail(email, { redirectTo: "https://eatl.co.com/reset-password" })).error;
  }
  const re = sent ? null : true;
  return reply(req, { ok: true, user_id: created.user.id, email_sent: !re });
});

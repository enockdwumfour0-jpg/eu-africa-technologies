// AI Analyst: turns a queued ai_analyst_reports row into figures plus a written analysis.
// The figures are computed here from the database using the CALLER's session (row-level security still
// applies), then the model (Groq) writes the narrative from those figures only. Without GROQ_API_KEY the report
// is still produced with figures and no narrative.
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGINS = new Set(["https://eatl.co.com", "https://www.eatl.co.com", "http://localhost:5173"]);
const cors = (req: Request) => ({
  "Access-Control-Allow-Origin": ORIGINS.has(req.headers.get("origin") ?? "") ? req.headers.get("origin")! : "https://eatl.co.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
});
const reply = (req: Request, o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// deno-lint-ignore no-explicit-any
type Any = any;
const CAP: Record<string, string> = { attendance: "read_attendance", field_ops: "read_field_ops", leave: "read_leave", finance: "read_finance", workflow: "run_workflow", materials: "read_materials" };
const count = (rows: Any[], key: string) => rows.reduce((m: Any, r) => { const k = String(r[key] ?? "none"); m[k] = (m[k] ?? 0) + 1; return m; }, {});
const sum = (rows: Any[], key: string) => Math.round(rows.reduce((s, r) => s + Number(r[key] ?? 0), 0) * 100) / 100;

async function collect(ub: Any, type: string, from: string, to: string): Promise<Any> {
  const toEnd = to + "T23:59:59Z";
  if (type === "attendance") {
    const { data } = await ub.from("attendance_records").select("employee_id,work_date,status,worked_minutes").gte("work_date", from).lte("work_date", to).limit(5000);
    const rows = data ?? []; const ids = [...new Set(rows.map((r: Any) => r.employee_id))];
    const { data: ps } = ids.length ? await ub.from("profiles").select("id,full_name").in("id", ids) : { data: [] };
    const nm = Object.fromEntries((ps ?? []).map((p: Any) => [p.id, p.full_name]));
    const per: Any = {};
    for (const r of rows) { const k = nm[r.employee_id] ?? "?"; const p = (per[k] ??= { days: 0, late: 0, minutes: 0 }); p.days++; if (r.status === "late") p.late++; p.minutes += r.worked_minutes ?? 0; }
    return { records: rows.length, by_status: count(rows, "status"), avg_hours_per_day: rows.length ? Math.round((sum(rows, "worked_minutes") / rows.length / 60) * 10) / 10 : 0,
      per_employee: Object.entries(per).map(([name, p]: [string, Any]) => ({ name, days: p.days, late_days: p.late, hours: Math.round(p.minutes / 6) / 10 })) };
  }
  if (type === "field_ops") {
    const [t, c, r] = await Promise.all([
      ub.from("field_tasks").select("status,priority,due_at,completed_at,created_at").gte("created_at", from).lte("created_at", toEnd).limit(5000),
      ub.from("field_checkins").select("within_geofence,in_distance_m,checked_in_at,checked_out_at").gte("checked_in_at", from).lte("checked_in_at", toEnd).limit(5000),
      ub.from("field_reports").select("status,created_at").gte("created_at", from).lte("created_at", toEnd).limit(5000),
    ]);
    const tasks = t.data ?? [], ch = c.data ?? [];
    const withGeo = ch.filter((x: Any) => x.within_geofence !== null);
    return { tasks: tasks.length, tasks_by_status: count(tasks, "status"), tasks_by_priority: count(tasks, "priority"),
      overdue_open: tasks.filter((x: Any) => x.due_at && !["completed", "cancelled"].includes(x.status) && new Date(x.due_at) < new Date()).length,
      checkins: ch.length, inside_geofence_pct: withGeo.length ? Math.round(100 * withGeo.filter((x: Any) => x.within_geofence).length / withGeo.length) : null,
      reports: (r.data ?? []).length, reports_by_status: count(r.data ?? [], "status") };
  }
  if (type === "leave") {
    const { data } = await ub.from("leave_requests").select("status,days,start_date,leave_types(name)").gte("start_date", from).lte("start_date", to).limit(5000);
    const rows = (data ?? []).map((x: Any) => ({ ...x, type: x.leave_types?.name }));
    return { requests: rows.length, by_status: count(rows, "status"), by_type: count(rows, "type"), approved_days: sum(rows.filter((x: Any) => x.status === "approved"), "days"), pending: rows.filter((x: Any) => x.status === "pending").length };
  }
  if (type === "finance") {
    const [i, p] = await Promise.all([
      ub.from("invoices").select("status,total,amount_paid,due_date").gte("issue_date", from).lte("issue_date", to).limit(5000),
      ub.from("payments").select("amount,method,status").gte("paid_at", from).lte("paid_at", to).limit(5000),
    ]);
    const inv = i.data ?? [], pay = (p.data ?? []).filter((x: Any) => x.status !== "reversed");
    return { invoices: inv.length, invoices_by_status: count(inv, "status"), invoiced_ghs: sum(inv, "total"), collected_on_invoices_ghs: sum(inv, "amount_paid"),
      outstanding_ghs: Math.round((sum(inv, "total") - sum(inv, "amount_paid")) * 100) / 100, payments_received_ghs: sum(pay, "amount"), payments_by_method: count(pay, "method") };
  }
  if (type === "projects") {
    const { data } = await ub.from("projects").select("status,progress,estimated_completion").eq("archived", false).limit(2000);
    const rows = data ?? [];
    return { projects: rows.length, by_status: count(rows, "status"), avg_progress_pct: rows.length ? Math.round(sum(rows, "progress") / rows.length) : 0,
      past_estimated_completion: rows.filter((x: Any) => x.estimated_completion && x.status === "active" && new Date(x.estimated_completion) < new Date()).length };
  }
  if (type === "materials") {
    const [s, m, q] = await Promise.all([
      ub.from("material_stock").select("name,unit,on_hand,reorder_level").eq("active", true).limit(500),
      ub.from("stock_movements").select("kind,quantity,materials(name,unit),work_sites(name)").gte("created_at", from).lte("created_at", toEnd).limit(5000),
      ub.from("material_requests").select("status").gte("created_at", from).lte("created_at", toEnd).limit(5000),
    ]);
    const mv = m.data ?? [];
    const by = (kind: string, key: (x: Any) => string) => { const o: Any = {}; for (const x of mv.filter((y: Any) => y.kind === kind)) { const k = key(x); o[k] = Math.round(((o[k] ?? 0) + Math.abs(Number(x.quantity))) * 1000) / 1000; } return o; };
    return { materials: (s.data ?? []).length,
      low_stock: (s.data ?? []).filter((x: Any) => Number(x.on_hand) <= Number(x.reorder_level)).map((x: Any) => ({ name: x.name, on_hand: x.on_hand, reorder_level: x.reorder_level, unit: x.unit })),
      received_in_period: by("receive", (x) => x.materials?.name ?? "?"), issued_in_period: by("issue", (x) => x.materials?.name ?? "?"),
      issued_by_site: by("issue", (x) => x.work_sites?.name ?? "?"), requests: (q.data ?? []).length, requests_by_status: count(q.data ?? [], "status") };
  }
  if (type === "workflow") {
    const [r, f] = await Promise.all([
      ub.from("workflow_runs").select("status,trigger_source,attempt").gte("created_at", from).lte("created_at", toEnd).limit(5000),
      ub.from("workflow_failures").select("status,step_key").gte("created_at", from).lte("created_at", toEnd).limit(5000),
    ]);
    return { runs: (r.data ?? []).length, runs_by_status: count(r.data ?? [], "status"), runs_by_source: count(r.data ?? [], "trigger_source"), failures: (f.data ?? []).length, failures_by_status: count(f.data ?? [], "status"), failing_steps: count(f.data ?? [], "step_key") };
  }
  return {};
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!; const auth = req.headers.get("authorization") ?? "";
  const ub = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const sb = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: u } = await ub.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!u?.user) return reply(req, { error: "Not signed in" }, 401);

  let b: Any = {}; try { b = await req.json(); } catch { /* */ }
  const id = String(b.report_id ?? ""); if (!UUID.test(id)) return reply(req, { error: "Bad report id" }, 400);
  const { data: rep } = await ub.from("ai_analyst_reports").select("*").eq("id", id).maybeSingle();
  if (!rep || rep.requested_by !== u.user.id) return reply(req, { error: "Report not found" }, 404);
  if (rep.status !== "queued") return reply(req, { ok: true, status: rep.status });

  const fail = async (error: string) => { await sb.from("ai_analyst_reports").update({ status: "failed", error, completed_at: new Date().toISOString() }).eq("id", id); return reply(req, { ok: false, error }); };
  const { data: can } = await ub.rpc("ai_can", { cap: "generate_report" });
  if (!can) return fail("Your role is not allowed to generate AI reports.");
  const { data: roleRow } = await ub.from("user_roles").select("role").eq("user_id", u.user.id).maybeSingle();

  const types = rep.report_type === "custom" ? ["attendance", "field_ops", "leave", "finance", "projects", "materials"] : [rep.report_type];
  const today = new Date().toISOString().slice(0, 10);
  const to = rep.period_end ?? today;
  const from = rep.period_start ?? new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  await sb.from("ai_analyst_reports").update({ status: "running" }).eq("id", id).eq("status", "queued");

  const metrics: Any = {}; const skipped: string[] = [];
  for (const t of types) {
    const cap = CAP[t];
    if (cap) {
      const { data: ok } = await ub.rpc("ai_can", { cap });
      if (!ok) {
        skipped.push(t);
        await sb.from("ai_permission_denials").insert({ user_id: u.user.id, capability: cap, requested_action: `analyst report: ${t}`, reason: `Role ${roleRow?.role} is not allowed to use ${cap}` });
        continue;
      }
    }
    metrics[t] = await collect(ub, t, from, to);
  }
  if (!Object.keys(metrics).length) return fail(`Your role is not allowed to analyse: ${skipped.join(", ")}.`);

  let narrative: Any = null; let model: string | null = null; let note = "";
  const key = Deno.env.get("GROQ_API_KEY");
  if (key) {
    model = Deno.env.get("AI_MODEL") || "llama-3.3-70b-versatile";
    const question = rep.params?.question ? String(rep.params.question).slice(0, 500) : "";
    const prompt = `You are the business analyst for EU-AFRIC Technologies Ltd (Ghana). Period ${from} to ${to}. Report: "${rep.title}".${question ? ` The reader also asks: "${question}"` : ""}
Below are figures computed from the company database (JSON). Use ONLY these figures; never invent numbers. If data is thin or empty, say so.
Reply with JSON only: {"summary": "2-3 sentence overview", "highlights": ["..."], "risks": ["..."], "recommendations": ["..."]}
${JSON.stringify(metrics).slice(0, 30000)}`;
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: 1500, temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "user", content: prompt }] }) });
      if (r.ok) { const d = await r.json(); const txt = String(d.choices?.[0]?.message?.content ?? ""); const m = txt.match(/\{[\s\S]*\}/); if (m) narrative = JSON.parse(m[0]); }
      else note = `AI narrative unavailable (${r.status}).`;
    } catch { note = "AI narrative unavailable."; }
  } else note = "AI narrative is off: the GROQ_API_KEY secret is not set. Figures are still shown.";

  const summary = narrative?.summary ?? note ?? "";
  await sb.from("ai_analyst_reports").update({ status: "ready", summary, model, completed_at: new Date().toISOString(), period_start: from, period_end: to,
    content: { metrics, narrative, skipped, note, period: { from, to } } }).eq("id", id);
  return reply(req, { ok: true });
});

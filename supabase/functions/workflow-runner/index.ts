// Executes workflow runs.
//   POST { run_id }   called by the database trigger private.workflow_dispatch() when a run is queued.
//   POST { sweep: true } + header x-runner-secret  called every minute by pg_cron (see docs/PORTAL_SETUP.md):
//        starts scheduled workflows, queues due retries and picks up runs that were never dispatched.
//
// A caller can only name a run id. What runs comes from the database, and a run is claimed atomically
// (queued -> running) so it can never execute twice. Failures are recorded by a database trigger, which
// also notifies the administrators.
import { createClient } from "npm:@supabase/supabase-js@2";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const STAFF = ["super_admin", "admin", "project_manager", "accountant", "support_officer"];
const MAX_STEPS = 25;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
// deno-lint-ignore no-explicit-any
type Any = any;

const get = (obj: Any, path: string) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
function render(v: Any, ctx: Any): Any {
  if (typeof v === "string") return v.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, p) => { const x = get(ctx, p); return x == null ? "" : typeof x === "object" ? JSON.stringify(x) : String(x); });
  if (Array.isArray(v)) return v.map((x) => render(x, ctx));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, render(x, ctx)]));
  return v;
}
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const clip = (s: unknown, n: number) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").slice(0, n);

class Stop extends Error {} // a condition step ended the run early (not a failure)

async function runStep(sb: Any, run: Any, wf: Any, step: Any, ctx: Any): Promise<Any> {
  const type = String(step.type ?? "");
  switch (type) {
    case "set": {
      if (!step.key) throw new Error("set: key is required");
      ctx.vars[String(step.key)] = step.value;
      return { [String(step.key)]: step.value };
    }
    case "condition": {
      const { left, op = "eq", right } = step;
      const l = left, r = right;
      const ok = op === "eq" ? String(l) === String(r) : op === "neq" ? String(l) !== String(r)
        : op === "gt" ? Number(l) > Number(r) : op === "lt" ? Number(l) < Number(r)
        : op === "contains" ? String(l).includes(String(r)) : op === "exists" ? l !== "" && l != null : false;
      if (!ok) throw new Stop(`Condition not met (${op})`);
      return { passed: true };
    }
    case "notify": {
      const title = clip(step.title, 200); if (!title) throw new Error("notify: title is required");
      let ids: string[] = [];
      if (step.user_id && UUID.test(step.user_id)) ids = [step.user_id];
      else if (step.role) {
        if (!["super_admin", "admin", "project_manager", "accountant", "support_officer", "agent", "client"].includes(step.role)) throw new Error("notify: unknown role");
        const { data } = await sb.from("user_roles").select("user_id").eq("role", step.role);
        ids = (data ?? []).map((r: Any) => r.user_id);
      } else if (run.triggered_by) ids = [run.triggered_by];
      if (!ids.length) throw new Error("notify: no recipients");
      const link = typeof step.link === "string" && step.link.startsWith("/") ? step.link : null;
      const { error } = await sb.from("notifications").insert(ids.slice(0, 200).map((user_id) => ({ user_id, type: "workflow", title, body: clip(step.body, 1000) || null, link })));
      if (error) throw new Error("notify: " + error.message);
      return { notified: Math.min(ids.length, 200) };
    }
    case "email": {
      const key = Deno.env.get("RESEND_API_KEY"); if (!key) throw new Error("email: RESEND_API_KEY is not set");
      let to: string[] = Array.isArray(step.to) ? step.to : step.to ? [step.to] : [];
      if (step.user_id && UUID.test(step.user_id)) {
        const { data } = await sb.from("profiles").select("email").eq("id", step.user_id).maybeSingle();
        if (data?.email) to.push(data.email);
      }
      to = [...new Set(to.map((x) => String(x).trim().toLowerCase()).filter((x) => EMAIL.test(x)))].slice(0, 20);
      if (!to.length) throw new Error("email: no valid recipients");
      const subject = clip(step.subject, 150).replace(/[\r\n]+/g, " "); if (!subject) throw new Error("email: subject is required");
      const body = clip(step.body, 10000);
      const from = Deno.env.get("ALERT_FROM") || "EU-AFRIC Technologies <alerts@alerts.eatl.co.com>";
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to, subject, text: body, html: `<div style="font-family:Arial,sans-serif;white-space:pre-wrap">${esc(body)}</div>` }),
      });
      if (!r.ok) throw new Error(`email: Resend ${r.status} ${(await r.text()).slice(0, 200)}`);
      return { sent_to: to.length };
    }
    case "create_field_task": {
      if (!step.assigned_to || !UUID.test(step.assigned_to)) throw new Error("create_field_task: assigned_to (user id) is required");
      const title = clip(step.title, 200); if (!title) throw new Error("create_field_task: title is required");
      const due = step.due_in_hours ? new Date(Date.now() + Number(step.due_in_hours) * 3600_000).toISOString() : null;
      const row: Any = { title, description: clip(step.description, 2000) || null, assigned_to: step.assigned_to, assigned_by: run.triggered_by ?? null,
        site_name: clip(step.site_name, 200) || null, address: clip(step.address, 300) || null, priority: ["low", "normal", "high", "urgent"].includes(step.priority) ? step.priority : "normal", due_at: due };
      if (step.latitude != null && step.longitude != null) { row.latitude = Number(step.latitude); row.longitude = Number(step.longitude); }
      const { data, error } = await sb.from("field_tasks").insert(row).select("id").single();
      if (error) throw new Error("create_field_task: " + error.message);
      return { task_id: data.id };
    }
    case "create_calendar_event": {
      const organizer = step.organizer_id && UUID.test(step.organizer_id) ? step.organizer_id : run.triggered_by;
      if (!organizer) throw new Error("create_calendar_event: organizer_id is required");
      const title = clip(step.title, 200); if (!title) throw new Error("create_calendar_event: title is required");
      const start = new Date(Date.now() + Number(step.start_in_hours ?? 24) * 3600_000);
      const end = new Date(start.getTime() + Number(step.duration_minutes ?? 60) * 60_000);
      const { data, error } = await sb.from("calendar_events").insert({ title, description: clip(step.description, 2000) || null, start_at: start.toISOString(), end_at: end.toISOString(), organizer_id: organizer }).select("id").single();
      if (error) throw new Error("create_calendar_event: " + error.message);
      const att = (Array.isArray(step.attendees) ? step.attendees : []).filter((x: string) => UUID.test(x) && x !== organizer).slice(0, 50);
      if (att.length) await sb.from("calendar_event_attendees").insert(att.map((user_id: string) => ({ event_id: data.id, user_id })));
      return { event_id: data.id };
    }
    case "fail": // for testing failure handling
      throw new Error(clip(step.message, 300) || "Deliberate failure");
    default:
      throw new Error(`Unknown step type "${type}"`);
  }
}

async function execute(sb: Any, runId: string) {
  const { data: run } = await sb.from("workflow_runs").update({ status: "running", started_at: new Date().toISOString() })
    .eq("id", runId).eq("status", "queued").select("*").maybeSingle();
  if (!run) return { skipped: "unknown or already handled" };
  const finish = async (status: string, extra: Any = {}) => { await sb.from("workflow_runs").update({ status, finished_at: new Date().toISOString(), ...extra }).eq("id", runId); };

  const { data: wf } = await sb.from("workflows").select("*").eq("id", run.workflow_id).maybeSingle();
  if (!wf) { await finish("failed", { error: "Workflow no longer exists" }); return { ok: false }; }
  if (!wf.enabled) { await finish("failed", { error: "Workflow is disabled" }); return { ok: false }; }
  const steps: Any[] = Array.isArray(wf.definition?.steps) ? wf.definition.steps : [];
  if (steps.length > MAX_STEPS) { await finish("failed", { error: `Too many steps (max ${MAX_STEPS})` }); return { ok: false }; }

  const ctx: Any = { input: run.input ?? {}, vars: {}, steps: {} };
  const results: Any[] = [];
  for (let i = 0; i < steps.length; i++) {
    const raw = steps[i] ?? {};
    const key = String(raw.key || `step${i + 1}`).replace(/[^\w-]/g, "_").slice(0, 40);
    const step = render(raw, ctx);
    const t0 = new Date().toISOString();
    const { data: row } = await sb.from("workflow_run_steps").insert({ run_id: runId, step_key: key, step_index: i, status: "running", input: step, started_at: t0 }).select("id").single();
    try {
      const out = await runStep(sb, run, wf, step, ctx);
      ctx.steps[key] = out; results.push({ key, ...out });
      await sb.from("workflow_run_steps").update({ status: "succeeded", output: out, finished_at: new Date().toISOString() }).eq("id", row?.id);
    } catch (e) {
      if (e instanceof Stop) {
        await sb.from("workflow_run_steps").update({ status: "skipped", error: e.message, finished_at: new Date().toISOString() }).eq("id", row?.id);
        await finish("succeeded", { output: { stopped_at: key, reason: e.message, results } });
        return { ok: true, stopped: key };
      }
      const msg = (e as Error).message || "Step failed";
      await sb.from("workflow_run_steps").update({ status: "failed", error: msg, finished_at: new Date().toISOString() }).eq("id", row?.id);
      await finish("failed", { error: `Step "${key}": ${msg}` });
      return { ok: false, failed_at: key };
    }
  }
  await finish("succeeded", { output: { results } });
  // a successful retry resolves the earlier failure
  if (run.trigger_source === "retry") {
    await sb.from("workflow_failures").update({ status: "resolved", resolved_at: new Date().toISOString(), resolution_note: "Resolved by a successful retry" })
      .eq("workflow_id", run.workflow_id).eq("status", "retrying");
  }
  return { ok: true };
}

async function sweep(sb: Any) {
  const out = { scheduled: 0, retried: 0, dispatched: 0 };
  const now = Date.now();
  // 1. scheduled workflows: trigger_config.interval_minutes
  const { data: sch } = await sb.from("workflows").select("id,trigger_config,last_run_at").eq("enabled", true).eq("trigger_type", "schedule");
  for (const w of sch ?? []) {
    const every = Number(w.trigger_config?.interval_minutes); if (!(every >= 1)) continue;
    if (!w.last_run_at || now - new Date(w.last_run_at).getTime() >= every * 60_000) {
      await sb.from("workflow_runs").insert({ workflow_id: w.id, trigger_source: "schedule" }); out.scheduled++;
    }
  }
  // 2. due retries
  const { data: due } = await sb.from("workflow_failures").select("id,run_id,workflow_id").eq("status", "open").lte("next_retry_at", new Date().toISOString()).limit(20);
  for (const f of due ?? []) {
    const { data: r } = await sb.from("workflow_runs").select("attempt,input").eq("id", f.run_id).maybeSingle();
    const { data: claimed } = await sb.from("workflow_failures").update({ status: "retrying", next_retry_at: null }).eq("id", f.id).eq("status", "open").select("id").maybeSingle();
    if (!claimed) continue;
    await sb.from("workflow_runs").insert({ workflow_id: f.workflow_id, trigger_source: "retry", attempt: (r?.attempt ?? 1) + 1, input: r?.input ?? {} });
    out.retried++;
  }
  // 3. runs that were queued but never dispatched
  const { data: stuck } = await sb.from("workflow_runs").select("id").eq("status", "queued").lt("created_at", new Date(now - 120_000).toISOString()).limit(20);
  for (const r of stuck ?? []) { await execute(sb, r.id); out.dispatched++; }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false }, 405);
  let b: Any = {};
  try { b = await req.json(); } catch { /* ignore */ }
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  if (b.sweep) {
    const secret = Deno.env.get("WORKFLOW_RUNNER_SECRET");
    if (!secret || req.headers.get("x-runner-secret") !== secret) return json({ ok: false, error: "forbidden" }, 403);
    return json({ ok: true, ...(await sweep(sb)) });
  }
  const id = String(b.run_id ?? "");
  if (!UUID.test(id)) return json({ ok: false, error: "bad id" }, 400);
  try { return json({ ok: true, ...(await execute(sb, id)) }); }
  catch (e) {
    await sb.from("workflow_runs").update({ status: "failed", error: clip((e as Error).message, 500), finished_at: new Date().toISOString() }).eq("id", id).eq("status", "running");
    return json({ ok: false, error: "execution error" });
  }
});

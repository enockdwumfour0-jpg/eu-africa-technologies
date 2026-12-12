# EU-AFRIC Client Portal and Admin Dashboard: setup guide

The portal is a React + TypeScript + Vite + Tailwind app in `portal/`, backed by Supabase (Postgres, Auth,
Storage, Realtime, Edge Functions) and Resend for email. It lives on the same domain as the public site
(`eatl.co.com`); the public pages are unchanged apart from a **Client Portal** button next to
**Book a Consultation**.

| Route | Who |
|---|---|
| `/login`, `/register`, `/forgot-password`, `/reset-password` | everyone |
| `/portal`, `/portal/projects`, `/portal/documents`, `/portal/messages`, `/portal/payments`, `/portal/profile` | approved clients |
| `/admin` and `/admin/*` (clients, projects, requests, documents, messages, finance, reports, settings, website) | staff; each page is limited by role |

After login: clients go to `/portal`; Super Administrators, Administrators, Accountants and Support Officers go
to `/admin`; Project Managers go to `/admin/projects` and only see projects they are assigned to. The old
`/admin.html` website editor (enquiries, land listings, gallery) is now **Admin > Website**.

## How it is built, in one paragraph

Netlify runs `npm run build` (see `netlify.toml`), builds `portal/`, and `scripts/assemble.mjs` copies it to
`/portal-app/` next to the untouched static pages. Rewrites send `/login`, `/portal/*`, `/admin/*` etc. to the app,
so refreshing any dashboard page works. **Security is enforced in the database**: every table has Row Level
Security, roles live in `user_roles` (no one can edit their own), money moves only through checked database
functions, and documents sit in private storage buckets. The screens hide things for convenience, but a hidden
button is never the protection.

## 1. Configure Supabase

The project already exists (`enlkrucktzppkyxrljpr`). In the Supabase dashboard:

1. **Authentication > URL Configuration**: Site URL `https://eatl.co.com`; add redirect URLs
   `https://eatl.co.com/reset-password` and `https://eatl.co.com/login`.
2. **Authentication > Providers > Email**: keep **Confirm email** ON (clients must verify their address).
3. **Authentication > SMTP Settings**: enable custom SMTP so verification and password-reset emails come from your
   domain through Resend: host `smtp.resend.com`, port `465`, username `resend`, password = your Resend API key,
   sender `alerts@alerts.eatl.co.com`.
4. **Database > Extensions**: enable **pg_net** (migration 009 tries to enable it too).

## 2. Run the SQL migrations

Files are in `supabase/migrations/`, numbered 001 to 014, and must run in order. They only **add** objects; the
existing `admins`, `enquiries`, `land_listings` and `gallery_items` tables and the current website keep working.

- With the CLI: `supabase link --project-ref enlkrucktzppkyxrljpr` then `supabase db push`.
- Or paste each file, in order, into **SQL Editor** and run it.

Afterwards open **Advisors > Security** and confirm there are no warnings about missing RLS.

To re-check permissions at any time on a scratch Postgres: `supabase/tests/run.sh <socket-dir> <port>`.
It applies every migration and runs 245 checks (for example, one client cannot read another client's projects,
documents, messages or invoices; nobody can edit their own role; the ledger cannot be edited).

## 3. Environment variables

| Where | Name | Value |
|---|---|---|
| Netlify (Site settings > Environment variables) | `VITE_SUPABASE_URL` | `https://enlkrucktzppkyxrljpr.supabase.co` |
| Netlify | `VITE_SUPABASE_ANON_KEY` | the project's **anon / publishable** key |
| Supabase (Edge Functions > Secrets) | `RESEND_API_KEY` | already set for enquiry alerts; reused |
| Supabase (optional) | `ALERT_FROM` | override sender, e.g. `EU-AFRIC <alerts@alerts.eatl.co.com>` |

For local work copy `portal/.env.example` to `portal/.env.local`. **Never** put the service-role key in Netlify
or in the app; Edge Functions receive it from Supabase automatically.

## 4. Configure Resend and deploy the functions

The sending domain `alerts.eatl.co.com` is already verified in Resend. Deploy the two functions:

```
supabase functions deploy send-notification-email --no-verify-jwt
supabase functions deploy admin-create-staff
```

- `send-notification-email` emails the copy of every in-app notification (registration received, approved,
  rejected, project assigned, progress update, new message, document shared/approved/rejected, invoice issued,
  payment received). A database trigger calls it. Admins can switch each type on or off in **Admin > Settings >
  Notifications**; clients can opt out under **Profile**.
- `admin-create-staff` lets a Super Administrator create staff accounts (checks the caller's role on the server).
- Password reset and email verification are sent by Supabase Auth through the SMTP you set in step 1.

## 5. Deploy on Netlify

The GitHub repo is already connected to the Netlify site `eu-africa-technologies`. Merge the
`feature/client-portal` pull request into `main` and Netlify builds and publishes automatically. Add the two
`VITE_` variables **before** merging. Use the deploy preview that Netlify builds for the pull request to check
everything first. `netlify.toml` already holds the build command, SPA rewrites and security headers.

## 6. Create the first Super Administrator

If you already sign in to the old `admin.html`, migration 001 turns every email in the `admins` table that has an
account into an active **Super Administrator**, so nothing else is needed: sign in at `/login`.

To create one from scratch: in **Authentication > Users** add the user (tick *Auto Confirm*), then run in the SQL
Editor, replacing the email:

```sql
update public.profiles set status = 'active', approved_at = now() where email = 'you@eatl.co.com';
update public.user_roles set role = 'super_admin'
  where user_id = (select id from auth.users where email = 'you@eatl.co.com');
delete from public.clients where profile_id = (select id from auth.users where email = 'you@eatl.co.com');
```

Every other staff member is created from **Admin > Settings > Staff** (they get an email to set a password).

## 7. Day-to-day: clients and projects

1. **New client registers** at `/register` and verifies their email. They appear in **Admin > Clients** as *Pending*.
2. **Approve or reject** (with a reason). The client is emailed; only approved clients can enter the portal.
   Suspend or reactivate an account at any time.
3. **Projects**: create one from **Admin > Projects** (or convert an approved request in **Requests**), pick the
   client and project manager. Ten standard milestones are created automatically; edit, add or reorder them.
   Progress is calculated from completed milestones.
4. **Updates and photos**: project managers post progress updates with photos; tick *visible to client* to show them.
5. **Documents**: upload to a client or project; clients upload requested documents; admins approve or reject with
   comments. Allowed: PDF, DOCX, XLSX, JPG, PNG.
6. **Messages**: clients and staff chat per project or in general, in real time, with attachments.
7. **Finance** (Accountants, Administrators): create and issue invoices, record payments (receipts are generated),
   view balances and the ledger, export CSV/PDF. Every change is written to the audit log.
8. **Reports** (CSV and PDF) and **Settings** (company details, notification toggles, email sender, role matrix).

### Editing website text

**Admin > Website > Page text** lets an Administrator or Super Administrator change headings and paragraphs on the
public pages. Pick a page, edit the text, press Save: it appears on eatl.co.com straight away. **Reset to original**
restores the wording that is in the page file. Photos (team portraits and other page images) can be replaced the same way with
**Upload new photo**; they are resized and stored in the public `gallery` bucket under `site/`. Plain text only; the legal pages (privacy, terms, cookies) are not editable.
How it works: editable elements carry `data-cms="key"` in the HTML, `cms.js` overrides them from the `site_content`
table, and the HTML text stays as the fallback. For new editable text on a page, add `data-cms="page.tag.N"` to a text-only
heading or paragraph, or `data-cms-img="page.img.N"` to an `<img>` (or re-run `scripts/tag-cms.py`).

### Account credit (advance deposits)

When a client pays in advance, the accountant records it under **Finance > Account credit > Record deposit**.
The money is held as a credit balance for that client (ledger account 2100, a liability). It can only be applied to
that client's own invoices (**Apply credit** on an open invoice). Reversing a credit-applied payment returns the
money to the credit balance. Clients see their balance, deposit receipts and movements under **Payments > Account credit**.
It is not a wallet: it cannot be withdrawn or transferred, and nothing is connected to a payment provider.

### Online payments with Paystack (off by default)

Clients can pay an invoice by card or mobile money (**Pay online** on the Payments page). Switch it on only after
Crestonic Solutions and EU-AFRIC have agreed the payment arrangement and commission.

1. **Paystack accounts.** The Paystack account of the platform owner (Crestonic Solutions) is the *main* account; EU-AFRIC is
   created as a *subaccount* in the Paystack dashboard (Subaccounts). Copy its code (`ACCT_...`).
2. **Secret key.** Supabase > Edge Functions > Secrets: add `PAYSTACK_SECRET_KEY` (use the `sk_test_...` key first, `sk_live_...`
   later). Never put this key in the website, the portal code or chat.
3. **Webhook.** Paystack dashboard > Settings > API Keys & Webhooks > Webhook URL:
   `https://enlkrucktzppkyxrljpr.supabase.co/functions/v1/paystack-webhook`
4. **Settings.** Admin > Settings > Online payments (Super Administrator): enter the subaccount code, the commission %, who bears
   Paystack's fee, and tick *Allow clients to pay online*.
5. Test with a test key and a Paystack test card, then switch to the live key.

How it works: the client's browser never sets the amount. The server reads the invoice balance, creates the Paystack
checkout with the commission as a split (Crestonic gets the commission, EU-AFRIC the rest; the client pays exactly the invoice
amount), and records the payment only after Paystack's server confirms it (webhook plus a check when the client returns).
Each payment is recorded once, even if confirmed twice. If the invoice was settled in the meantime the money is kept as the
client's account credit. Admin > Finance > Online payments lists every attempt with commission and fees. Refunds are made in
the Paystack dashboard; reversing a Paystack payment in the portal only corrects the books.

Payment safeguards: the amount and currency are checked against what the server asked for; each Paystack reference can be
recorded once; a differing amount is kept as account credit and flagged to the finance team; Paystack outages and timeouts
leave the payment pending (the webhook retries, the client can press *Check again*, and finance can press *Check status*);
the browser is only ever sent to checkout.paystack.com; attempts are rate-limited; commission details are visible to
finance staff only. Changing the subaccount code is a Super Administrator action and is written to the audit log; review it
if the Paystack settings ever change unexpectedly.

## Not included in this version

Stored-value wallets, withdrawals and transfers (the Paystack integration above is optional and switched off until approved). Payments and deposits are **recorded** by the accountant. Add a gateway only after the company's payment model and provider are approved.

## Staff workspace modules (added 10 Dec 2026)

Routes (all under `/admin`): `field` (field tasks, GPS check-in/out, reports), `me` (attendance, leave, my details), `hr` (leave approvals, attendance, employees; Administrators and Project Managers), `drive` (files and sharing), `calendar`, `mail`, `meetings`, `workflows` (Administrators), `ai` (assistant, analyst reports, access control).

Database: migrations `20261210000100` to `20261210000600`. Everything is protected by row-level security; the AI runs with the signed-in person's own session and is also limited by the `ai_permission_rules` table (anything not ticked is blocked).

### Server functions
| Function | JWT | Purpose |
|---|---|---|
| `workflow-runner` | off | Runs queued workflow runs (called by a database trigger). `{sweep:true}` with header `x-runner-secret` starts scheduled workflows and retries |
| `ai-chat`, `ai-analyst` | on | AI assistant and analyst reports |
| `email-send` | on | Sends a staff member's own mail through Resend |
| `email-inbound` | off | Resend webhook (signature verified) delivering incoming mail |
| `convert-lead` | on | Turns an agent lead into a client account and keeps the agent attached |

### Secrets to set (Supabase dashboard → Edge Functions → Secrets)
- `GROQ_API_KEY` (optional `AI_MODEL`, default `llama-3.3-70b-versatile`): switches the AI on. Enter it in the Supabase dashboard (Edge Functions > Secrets), never in chat or code. Without it the assistant says it is not set up and analyst reports show figures only.
- `RESEND_WEBHOOK_SECRET`: from the Resend webhook (`whsec_...`).
- `WORKFLOW_RUNNER_SECRET`: any long random string; needed only for scheduled workflows and automatic retries.
- Optional: `MAIL_FROM_ADDRESS` (default `alerts@alerts.eatl.co.com`), `MAIL_REPLY_TO`.

### Receiving mail
In Resend, enable inbound email for the domain, then add a webhook to `https://<project>.supabase.co/functions/v1/email-inbound` for `email.received`, `email.delivered`, `email.bounced`. Mail addressed to a staff member's sign-in email lands in their Mail inbox; anything else goes to the Administrators.

### Scheduled workflows and retries
Run once in the SQL editor (replace the secret):
```sql
select cron.schedule('workflow-sweep', '* * * * *', $$
  select net.http_post(url := '<project-url>/functions/v1/workflow-runner',
    headers := '{"Content-Type":"application/json","x-runner-secret":"<WORKFLOW_RUNNER_SECRET>"}'::jsonb,
    body := '{"sweep":true}'::jsonb) $$);
```

### Leads to clients
An agent's lead has a **Convert to client** button (and Administrators have a Leads tab on the Agents page). Converting creates the client account, links the agent to it, and emails a set-password link. A conversion started by an agent waits for an Administrator's approval; one started by an Administrator is approved straight away. A lead cannot be marked "converted" by hand.

### Materials and stock (`/admin/materials`)
Flow: storekeeper records stock received, a site supervisor requests materials for a site, a manager approves (or rejects with a reason), the storekeeper issues, and issued quantities come off stock. Stock changes only through database functions and every change is kept in a permanent history.
- Managers: Super Administrator, Administrator, Project Manager. Accountants can view and see reports.
- Storekeepers and site supervisors are chosen in the **Team access** tab (Administrators). They are not login roles.
- Set each material's low-stock alert level; the seeded materials (cement, iron rods, sand, blocks, roofing sheets, tiles) start at 0 (no alert).
- Add your work sites in the Sites tab before supervisors can request.

### HR policy
Administrators: **HR > Policy** sets the work start time (late cut-off), grace minutes, and the days per year for each leave type. Changing days updates this year's balances that were still at the old default.

### Meetings (Jitsi)
The public meet.jit.si service now makes the first person sign in (Google, GitHub or Facebook) before a room opens. For reliable staff and client calls, move to a hosted JaaS account, a self-hosted Jitsi, or LiveKit.

### Broadcasts and agent resource requests
- **Admin > Broadcasts** (Super Administrator and Administrator): write a message, choose who gets it (everyone, all staff, agents, clients, or any roles), pick a style, and choose pop-up, scrolling banner or both. Optional start and stop times. People who close it do not see it again, on any device. It also lands in their notification bell.
- Agents can use **Resources > Request a resource**; the request appears under **Agents > Requests** for admins, who reply and mark it done.
- Refreshing any `/agent/...` page used to show Netlify's 404; the `/agent` rewrites are now in `netlify.toml`.

### Assumptions to review
Late after 08:30 (Africa/Accra); default leave days (Annual 15, Sick 10, Maternity 84, Paternity 5, Compassionate 5); the starting AI permissions per role (Access control tab); meetings use public Jitsi rooms with unguessable names (see Meetings note above); store roles (Team access) and reorder levels.

## HR, payroll and finance (added 12 Dec 2026)

New screens: **Accounts** (`/admin/accounts`), **Payroll** (`/admin/payroll`), **People & HR** (`/admin/people`), and extra tabs in **My workspace** (payslips, loans, timesheets, performance, records). Existing finance, HR and invoice screens are unchanged and feed the same ledger.

### Who can do what
- **Accounts and Payroll**: administrators, super administrator and accountants (the "finance" area; it can be granted or removed per person in Settings).
- **Approvals** (journals, income and expenses, supplier bills, payroll runs, loans, payroll inputs, timesheets): need an administrator **other than the person who prepared them**. The super administrator may approve their own.
- **People & HR**: administrators only. Disciplinary and grievance cases, personnel files, applicants and appraisals are confidential to administrators; employees see only their own records, and files only if not marked confidential.
- **Employees** see their own payslips (only after a run is approved), loans, timesheets, appraisals, contracts, training and shared documents.
- Everything above is recorded in the audit log. The ledger cannot be edited; mistakes are corrected with a new approved journal. A closed accounting month (Accounts → Chart of accounts → Close / reopen a month) rejects new postings.

### Payroll cycle
1. **Pay setup**: give each employee a pay profile (basic salary, resident or not, TIN, SSNIT number, bank, provident %) and any recurring allowances or deductions.
2. **Inputs**: overtime, bonus, commission, arrears or extra deductions. Approved timesheet overtime is added automatically. Inputs need approval before payroll uses them.
3. **Payroll runs → Calculate a month**: pro-rates joiners and leavers, takes unpaid leave off, applies SSNIT, Tier 2, provident, PAYE and loan repayments, and lists warnings to check.
4. **Submit** then **Approve** (a different administrator). Approval posts the payroll journal (salaries and employer SSNIT expense; PAYE, SSNIT, Tier 2, loans and net salaries payable), updates loans, notifies employees and creates PAYE, SSNIT and Tier 2 filings under Accounts → Tax.
5. **Mark as paid** from a bank account. A run cannot be cancelled after approval; reverse it with a journal.
Payroll is not split by project.

### Statutory rates (Payroll → Statutory rates)
Rates are stored as dated versions with their source and the date they were checked. To change a rate, add a **new version** with its start date; earlier months keep the old one. Verified on 11 Dec 2026:
- **PAYE** (monthly, from 1 Sep 2026, GRA, Act 1178): first 588 at 0%, next 80 at 5%, next 100 at 10%, next 2,900 at 17.5%, next 16,000 at 25%, next 30,332 at 30%, above 50,000 at 35%. Non-residents 25%. Return due the 15th of the next month.
- **SSNIT** (SSNIT notice of 13 Jan 2026): insurable earnings between 587.80 and 69,000 a month; employee 5.5%, employer 13%, of which 5% of insurable earnings goes to Tier 2. Payment day (14th) comes from a secondary source, so confirm it.
- Overtime for junior staff (qualifying annual income up to GHS 18,000): 5% on overtime up to 50% of monthly basic, 10% above. Bonus: 5% up to 15% of annual basic. Non-resident bonus and overtime 20%. Provident fund deductible up to 16.5% of basic.
- **VAT** from 1 Jan 2026: 15% plus NHIL 2.5% and GETFund 2.5% (now claimable as input tax). Withholding tax on resident payments over GHS 2,000: goods 3%, works 5%, services 7.5%. These are not calculated automatically; enter them on bills and filings.
- The **PAYE bands before 1 Sep 2026** were entered from memory and are marked unverified. Check them before recalculating an old month.

### Accounts
Dashboard, journals, income and expenses, supplier bills and payments, banks and reconciliation, budgets with variance, quotations (convert to invoice), fixed assets and monthly depreciation, tax filings, and reports (trial balance, income statement, balance sheet, cash flow, general ledger, project profitability, receivables and payables ageing; CSV and PDF). Stock receipts and issues in Materials post to inventory and project cost automatically.

### Scheduled workflows: setting WORKFLOW_RUNNER_SECRET
1. Make a long random value (for example `openssl rand -hex 32`).
2. Supabase → Edge Functions → Secrets: add `WORKFLOW_RUNNER_SECRET` with that value.
3. Supabase → Database → Extensions: enable **pg_cron** (`pg_net` is already on).
4. In the SQL editor run the `cron.schedule` block in "Scheduled workflows and retries" above, using the same value.
5. After a few minutes, check Edge Functions → workflow-runner → Logs for 200 responses (401 means the values differ).

### Cloudflare R2 file storage for Drive
The `r2-files` function is deployed and the Drive screen uses it automatically **once these four secrets exist**. Until then Drive keeps using Supabase Storage. Files already in Supabase stay there and keep working.
1. Cloudflare dashboard → R2 → **Manage R2 API tokens** → Create API token. Permission: **Object Read & Write**. Apply to the bucket `eu-afric-files` only. Copy the Access Key ID and Secret Access Key (shown once).
2. Note your **Account ID** (R2 overview page, right side).
3. Bucket `eu-afric-files` → Settings → **CORS policy**, add:
```json
[{"AllowedOrigins":["https://eatl.co.com","https://www.eatl.co.com"],"AllowedMethods":["GET","PUT"],"AllowedHeaders":["*"],"MaxAgeSeconds":3600}]
```
4. Supabase → Edge Functions → Secrets: add `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET` (= `eu-afric-files`). Enter them yourself; do not send them to anyone.
5. Upload a small file in Drive, then download and delete it to confirm. Keep the bucket private (no public access).
The function only issues upload links to staff and a download link only for files the person is allowed to see in Drive. Not moved to R2: personnel files, client documents and other buckets.

### Assumptions to review
- Staff loan policy limits (loan up to 3× basic, advance up to 1× basic, up to 24 instalments), 22 working days and 173.33 hours per month, and the SSNIT minimum and maximum applied to basic salary.
- The junior-staff overtime test uses (basic + taxable allowances) × 12 against GHS 18,000.
- Finance role design: accountants prepare, administrators approve.
- Not tested in a browser: the Accounts, Payroll and People screens and the new My workspace tabs.

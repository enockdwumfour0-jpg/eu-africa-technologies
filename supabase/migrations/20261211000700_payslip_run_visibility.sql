-- (A first draft of this migration added a policy runs_emp; it is dropped here because it exposed company-wide totals.)
drop policy if exists runs_emp on public.payroll_runs;
-- Employees must not read company-wide payroll_runs totals, so payslips are served by an RPC
-- that returns only the caller's own approved or paid lines together with the pay month.
create or replace function public.my_payslips() returns table(
  line_id uuid, period_month date, run_status text, paid_on date,
  basic numeric, allowances numeric, overtime numeric, bonus numeric, commission numeric, other_earnings numeric, gross numeric,
  ssnit_employee numeric, provident numeric, paye numeric, loan numeric, other_deductions numeric, net numeric)
language sql stable security definer set search_path = '' as $$
  select l.id, r.period_month, r.status, r.paid_on, l.basic, l.allowances, l.overtime, l.bonus, l.commission, l.other_earnings, l.gross,
         l.ssnit_employee, l.provident, l.paye, l.loan, l.other_deductions, l.net
  from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id
  where l.employee_id = private.my_employee() and r.status in ('approved','paid')
  order by r.period_month desc
$$;
revoke execute on function public.my_payslips() from public, anon;
grant execute on function public.my_payslips() to authenticated;

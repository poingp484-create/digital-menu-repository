-- =============================================================================
-- 0600 TENANT BOOTSTRAP, EMPLOYEE ADMINISTRATION, REPORTING
-- =============================================================================

alter table public.business_profiles
  add column timezone text not null default 'Asia/Kolkata'
  check (timezone in ('Asia/Kolkata'));   -- extend the list when needed; used for day boundaries

-- ---------------------------------------------------------------------------
-- Bootstrap a new business. Service role only (run by scripts/bootstrap.mjs).
-- ---------------------------------------------------------------------------
create or replace function public.bootstrap_tenant(
  p_owner_id uuid, p_owner_name text, p_owner_email text, p_business jsonb
) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_location uuid;
begin
  if not exists (select 1 from auth.users where id = p_owner_id) then
    raise exception using errcode = 'P0002', message = 'AUTH_USER_NOT_FOUND', detail = 'Create the auth user first.';
  end if;
  if exists (select 1 from public.users where id = p_owner_id) then
    raise exception using errcode = '23505', message = 'USER_ALREADY_ASSIGNED', detail = 'This user already belongs to a business.';
  end if;

  insert into public.tenants (name) values (p_business ->> 'display_name') returning id into v_tenant;
  insert into public.business_profiles (tenant_id, legal_name, display_name, address_line1, address_line2, city, state,
    state_code, postal_code, phone, email, gst_registered, gstin, invoice_prefix, credit_note_prefix)
  values (v_tenant,
    coalesce(p_business ->> 'legal_name', p_business ->> 'display_name'), p_business ->> 'display_name',
    coalesce(p_business ->> 'address_line1', ''), coalesce(p_business ->> 'address_line2', ''),
    coalesce(p_business ->> 'city', ''), coalesce(p_business ->> 'state', ''),
    coalesce(p_business ->> 'state_code', '00'), coalesce(p_business ->> 'postal_code', ''),
    coalesce(p_business ->> 'phone', ''), coalesce(p_business ->> 'email', ''),
    coalesce((p_business ->> 'gst_registered')::boolean, false), nullif(upper(p_business ->> 'gstin'), ''),
    coalesce(nullif(p_business ->> 'invoice_prefix', ''), 'INV'), coalesce(nullif(p_business ->> 'credit_note_prefix', ''), 'CN'));
  insert into public.tenant_settings (tenant_id) values (v_tenant);
  insert into public.locations (tenant_id, name, code, is_default) values (v_tenant, 'Main shop', 'MAIN', true)
  returning id into v_location;
  insert into public.registers (tenant_id, location_id, name) values (v_tenant, v_location, 'Counter 1');
  insert into public.payment_methods (tenant_id, code, name, kind, requires_reference, sort_order) values
    (v_tenant, 'cash', 'Cash', 'cash', false, 1),
    (v_tenant, 'upi',  'UPI',  'upi',  false, 2),
    (v_tenant, 'card', 'Card', 'card', false, 3);
  insert into public.role_permissions (tenant_id, role, permission)
    select v_tenant, role, permission from public.default_role_permissions;
  insert into public.expense_categories (tenant_id, name, employee_allowed) values
    (v_tenant, 'Rent', false), (v_tenant, 'Electricity', false), (v_tenant, 'Salaries', false),
    (v_tenant, 'Transportation', true), (v_tenant, 'Packaging', true), (v_tenant, 'Maintenance', true),
    (v_tenant, 'Supplies', true), (v_tenant, 'Miscellaneous', true);
  insert into public.users (id, tenant_id, full_name, email, employee_code, role)
  values (p_owner_id, v_tenant, p_owner_name, lower(p_owner_email), 'OWNER', 'owner');
  return v_tenant;
end;
$$;
revoke execute on function public.bootstrap_tenant(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.bootstrap_tenant(uuid, text, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Employee administration
-- The Next.js server creates the Auth account with the service role, then calls
-- this AS THE ADMIN (their session), so the audit log records the real actor.
-- ---------------------------------------------------------------------------
create or replace function public.admin_register_employee(
  p_user_id uuid, p_full_name text, p_email text, p_employee_code text, p_role public.app_role, p_phone text default ''
) returns public.users
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_admin public.users := public.require_permission('employees.manage');
  v_row public.users;
begin
  if p_role = 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_ONLY', detail = 'There is one owner per business.';
  end if;
  if p_role = 'admin' and v_admin.role <> 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_ONLY', detail = 'Only the owner can create administrators.';
  end if;
  if not exists (select 1 from auth.users where id = p_user_id and lower(email) = lower(p_email)) then
    raise exception using errcode = 'P0002', message = 'AUTH_USER_NOT_FOUND', detail = 'Auth account not found.';
  end if;
  if exists (select 1 from public.users where id = p_user_id) then
    raise exception using errcode = '23505', message = 'USER_ALREADY_ASSIGNED', detail = 'This account already belongs to a business.';
  end if;
  begin
    insert into public.users (id, tenant_id, full_name, email, phone, employee_code, role)
    values (p_user_id, v_admin.tenant_id, trim(p_full_name), lower(p_email), coalesce(trim(p_phone), ''),
            upper(trim(p_employee_code)), p_role)
    returning * into v_row;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'EMPLOYEE_CODE_TAKEN', detail = 'Employee code already in use.';
  end;
  return v_row;
end;
$$;

create or replace function public.admin_update_employee(p_user_id uuid, p_full_name text, p_phone text, p_employee_code text)
returns public.users
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_admin public.users := public.require_permission('employees.manage');
  v_target public.users;
  v_row public.users;
begin
  select * into v_target from public.users where id = p_user_id and tenant_id = v_admin.tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Employee not found.';
  end if;
  if v_target.role in ('owner', 'admin') and v_admin.role <> 'owner' and v_target.id <> v_admin.id then
    raise exception using errcode = '42501', message = 'OWNER_ONLY', detail = 'Only the owner can edit administrators.';
  end if;
  begin
    update public.users set full_name = trim(p_full_name), phone = coalesce(trim(p_phone), ''),
      employee_code = upper(trim(p_employee_code))
    where id = p_user_id returning * into v_row;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'EMPLOYEE_CODE_TAKEN', detail = 'Employee code already in use.';
  end;
  return v_row;
end;
$$;

-- Suspend / deactivate / reactivate. The server also bans/unbans the Auth account.
create or replace function public.admin_set_employee_status(p_user_id uuid, p_status public.user_status, p_reason text)
returns public.users
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_admin public.users := public.require_permission('employees.manage');
  v_target public.users;
  v_row public.users;
begin
  select * into v_target from public.users where id = p_user_id and tenant_id = v_admin.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Employee not found.';
  end if;
  if v_target.id = v_admin.id then
    raise exception using errcode = '42501', message = 'SELF_CHANGE_FORBIDDEN', detail = 'You cannot change your own status.';
  end if;
  if v_target.role = 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_PROTECTED', detail = 'The owner account cannot be suspended.';
  end if;
  if v_target.role = 'admin' and v_admin.role <> 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_ONLY', detail = 'Only the owner can change administrators.';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'A reason is required.';
  end if;
  update public.users set status = p_status where id = p_user_id returning * into v_row;
  perform public.write_audit(v_admin.tenant_id, 'employee.status', 'users', p_user_id::text,
    jsonb_build_object('status', v_target.status), jsonb_build_object('status', p_status), jsonb_build_object('reason', p_reason));
  -- Any shift the employee left open stays open until a manager counts and closes it
  -- (Cash Management); require_permission() already blocks every action by an inactive user.
  return v_row;
end;
$$;

-- Password reset by an administrator. The new password is set by the server with
-- the service role; this function first checks that the caller may reset this
-- user's password and records the action in the audit log. Returns the target's email.
create or replace function public.admin_authorize_password_reset(p_user_id uuid)
returns text
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_admin public.users := public.require_permission('employees.manage');
  v_target public.users;
begin
  select * into v_target from public.users where id = p_user_id and tenant_id = v_admin.tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Employee not found.';
  end if;
  if v_target.id = v_admin.id then
    raise exception using errcode = '42501', message = 'SELF_CHANGE_FORBIDDEN', detail = 'Change your own password from My Profile.';
  end if;
  if v_target.role = 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_PROTECTED', detail = 'The owner password cannot be reset by others.';
  end if;
  if v_target.role = 'admin' and v_admin.role <> 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_ONLY', detail = 'Only the owner can reset an administrator password.';
  end if;
  perform public.write_audit(v_admin.tenant_id, 'employee.password_reset', 'users', p_user_id::text, null, null, '{}'::jsonb);
  return v_target.email;
end;
$$;

-- Role / individual permission change. Applied directly by the owner (or when the
-- business does not require approval); otherwise queued for the owner's approval.
-- p_overrides: {"permission.key": true|false|null}  (null removes the override)
create or replace function public.apply_permission_change(p_tenant_id uuid, p_user_id uuid, p_role public.app_role, p_overrides jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_target public.users;
  v_key text;
  v_val jsonb;
begin
  select * into v_target from public.users where id = p_user_id and tenant_id = p_tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Employee not found.';
  end if;
  if v_target.role = 'owner' or p_role = 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_PROTECTED', detail = 'The owner role cannot be assigned or changed.';
  end if;
  if p_role is not null and p_role <> v_target.role then
    update public.users set role = p_role where id = p_user_id;
  end if;
  for v_key, v_val in select * from jsonb_each(coalesce(p_overrides, '{}')) loop
    if not exists (select 1 from public.permissions where key = v_key) then
      raise exception using errcode = '22023', message = 'UNKNOWN_PERMISSION', detail = v_key;
    end if;
    if jsonb_typeof(v_val) = 'null' then
      delete from public.user_permission_overrides where user_id = p_user_id and permission = v_key;
    else
      insert into public.user_permission_overrides (tenant_id, user_id, permission, granted)
      values (p_tenant_id, p_user_id, v_key, (v_val)::text::boolean)
      on conflict (user_id, permission) do update set granted = excluded.granted, created_at = now();
    end if;
  end loop;
  return jsonb_build_object('user_id', p_user_id, 'role', coalesce(p_role, v_target.role));
end;
$$;

create or replace function public.admin_change_permissions(p_user_id uuid, p_role public.app_role, p_overrides jsonb, p_reason text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_admin public.users := public.require_permission('employees.manage');
  v_settings public.tenant_settings;
  v_target public.users;
  v_req public.approval_requests;
begin
  select * into v_target from public.users where id = p_user_id and tenant_id = v_admin.tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Employee not found.';
  end if;
  if v_target.id = v_admin.id then
    raise exception using errcode = '42501', message = 'SELF_CHANGE_FORBIDDEN', detail = 'You cannot change your own permissions.';
  end if;
  if (p_role = 'admin' or v_target.role = 'admin') and v_admin.role <> 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_ONLY', detail = 'Only the owner can change administrators.';
  end if;
  select * into v_settings from public.tenant_settings where tenant_id = v_admin.tenant_id;
  if v_admin.role = 'owner' or not v_settings.require_approval_permission_changes then
    return jsonb_build_object('status', 'executed',
      'result', public.apply_permission_change(v_admin.tenant_id, p_user_id, p_role, p_overrides));
  end if;
  v_req := public.create_approval_request('permission_change', coalesce(p_reason, ''), 'user', p_user_id,
    jsonb_build_object('user_id', p_user_id, 'role', p_role, 'overrides', coalesce(p_overrides, '{}'),
                       'previous_role', v_target.role));
  return jsonb_build_object('status', 'pending_approval', 'approval_request', to_jsonb(v_req));
end;
$$;

create or replace function public.approval_apply_permission_change(p_req public.approval_requests)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  return public.apply_permission_change(p_req.tenant_id, (p_req.payload ->> 'user_id')::uuid,
    nullif(p_req.payload ->> 'role', '')::public.app_role, p_req.payload -> 'overrides');
end;
$$;

-- Owner edits the tenant's role matrix.
create or replace function public.owner_set_role_permission(p_role public.app_role, p_permission text, p_granted boolean)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
begin
  if v_user.role <> 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_ONLY', detail = 'Only the owner can edit the role matrix.';
  end if;
  if p_role = 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_PROTECTED', detail = 'The owner always has every permission.';
  end if;
  if p_granted then
    insert into public.role_permissions (tenant_id, role, permission) values (v_user.tenant_id, p_role, p_permission)
    on conflict do nothing;
  else
    delete from public.role_permissions where tenant_id = v_user.tenant_id and role = p_role and permission = p_permission;
  end if;
end;
$$;

-- Own profile (name, phone).
create or replace function public.update_my_profile(p_full_name text, p_phone text)
returns public.users
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
  v_row public.users;
begin
  update public.users set full_name = trim(p_full_name), phone = coalesce(trim(p_phone), '')
  where id = v_user.id returning * into v_row;
  return v_row;
end;
$$;

-- Login events (success from the app; failures are written by the server with the
-- service role since there is no session).
create or replace function public.log_login_success(p_user_agent text default '')
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
begin
  perform public.write_audit(v_user.tenant_id, 'auth.login', 'users', v_user.id::text, null, null,
    jsonb_build_object('user_agent', left(coalesce(p_user_agent, ''), 300)));
end;
$$;

create or replace function public.log_login_failure(p_email text, p_reason text, p_user_agent text default '')
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
  begin
    insert into public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, metadata)
    select u.tenant_id, null, 'auth.login_failed', 'users', u.id::text,
           jsonb_build_object('email', lower(p_email), 'reason', left(p_reason, 200), 'user_agent', left(coalesce(p_user_agent, ''), 300))
    from (select null::uuid as dummy) d
    left join public.users u on lower(u.email) = lower(p_email);
  end;
$$;
revoke execute on function public.log_login_failure(text, text, text) from public, anon, authenticated;
grant execute on function public.log_login_failure(text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- REPORTING. All figures come from the ledgers; periods are [from, to) in the
-- business time zone. Expenses are dated (no time): an expense counts when its
-- date falls on a business day that overlaps the period. Definitions:
--   gross_sales     Σ grand_total of bills dated in the period (incl. later cancelled)
--   cancellations   Σ refund_amount of cancellations executed in the period
--   refunds         Σ amount of refunds executed in the period
--   net_sales       gross_sales − cancellations − refunds
--   net_taxable     taxable value of gross sales − taxable value reversed (ex-GST revenue)
--   cogs            Σ cost of sale movements − Σ cost of cancelled/restocked returns (weighted average cost)
--   gross_profit    net_taxable − cogs   (estimate; only meaningful when costs are recorded)
--   expenses        Σ active expenses dated in the period
--   net_profit      gross_profit − expenses (estimate)
-- ---------------------------------------------------------------------------
create or replace function public.report_require_financial()
returns public.users
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
begin
  if not (public.has_permission('dashboard.view_financials') or public.has_permission('reports.financial')) then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED', detail = 'Missing permission reports.financial';
  end if;
  return v_user;
end;
$$;

create or replace function public.report_summary(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.report_require_financial();
  t uuid := v_user.tenant_id;
  r jsonb;
  v_gross numeric; v_count int; v_taxable numeric; v_tax numeric; v_discount numeric;
  v_cancel numeric; v_cancel_taxable numeric; v_cancel_count int;
  v_refund numeric; v_refund_taxable numeric; v_refund_count int;
  v_expenses numeric; v_cogs_sales numeric; v_cogs_back numeric;
  v_lines_total int; v_lines_costed int;
  v_inv_value numeric; v_inv_retail numeric;
  v_payments jsonb; v_refund_methods jsonb;
begin
  select coalesce(sum(grand_total), 0), count(*), coalesce(sum(taxable_total), 0), coalesce(sum(tax_total), 0),
         coalesce(sum(discount_total), 0)
    into v_gross, v_count, v_taxable, v_tax, v_discount
    from public.sales where tenant_id = t and sold_at >= p_from and sold_at < p_to;
  select coalesce(sum(refund_amount), 0), coalesce(sum(taxable_value), 0), count(*)
    into v_cancel, v_cancel_taxable, v_cancel_count
    from public.cancellations where tenant_id = t and created_at >= p_from and created_at < p_to;
  select coalesce(sum(amount), 0), coalesce(sum(taxable_value), 0), count(*)
    into v_refund, v_refund_taxable, v_refund_count
    from public.refunds where tenant_id = t and created_at >= p_from and created_at < p_to;
  select coalesce(sum(amount), 0) into v_expenses
    from public.expenses where tenant_id = t and status = 'active'
      and expense_date >= (p_from at time zone 'Asia/Kolkata')::date and expense_date <= ((p_to - interval '1 microsecond') at time zone 'Asia/Kolkata')::date;
  select coalesce(sum(-quantity * coalesce(unit_cost, 0)), 0), count(*), count(*) filter (where coalesce(unit_cost, 0) > 0)
    into v_cogs_sales, v_lines_total, v_lines_costed
    from public.inventory_movements where tenant_id = t and movement_type = 'sale' and created_at >= p_from and created_at < p_to;
  select coalesce(sum(quantity * coalesce(unit_cost, 0)), 0) into v_cogs_back
    from public.inventory_movements where tenant_id = t
      and movement_type in ('sale_cancellation', 'customer_return_restock')
      and created_at >= p_from and created_at < p_to;
  select coalesce(jsonb_agg(x order by x ->> 'method'), '[]') into v_payments from (
    select jsonb_build_object('method', p.method_code, 'kind', p.method_kind, 'amount', sum(p.amount), 'count', count(*)) x
    from public.payments p join public.sales s on s.id = p.sale_id
    where s.tenant_id = t and s.sold_at >= p_from and s.sold_at < p_to
    group by p.method_code, p.method_kind) q;
  select coalesce(jsonb_agg(x), '[]') into v_refund_methods from (
    select jsonb_build_object('kind', kind, 'amount', sum(amt)) x from (
      select refund_method_kind kind, amount amt from public.refunds where tenant_id = t and created_at >= p_from and created_at < p_to
      union all
      select refund_method_kind, refund_amount from public.cancellations where tenant_id = t and created_at >= p_from and created_at < p_to
    ) z group by kind) q;

  r := jsonb_build_object(
    'from', p_from, 'to', p_to,
    'gross_sales', v_gross, 'transaction_count', v_count,
    'average_bill', case when v_count > 0 then round(v_gross / v_count, 2) else 0 end,
    'discounts', v_discount, 'tax_collected', v_tax, 'taxable_sales', v_taxable,
    'cancellations', v_cancel, 'cancellation_count', v_cancel_count,
    'refunds', v_refund, 'refund_count', v_refund_count,
    'net_sales', v_gross - v_cancel - v_refund,
    'net_taxable', v_taxable - v_cancel_taxable - v_refund_taxable,
    'expenses', v_expenses,
    'payments', v_payments, 'refunds_by_method', v_refund_methods,
    'cost_coverage', jsonb_build_object('sale_lines', v_lines_total, 'lines_with_cost', v_lines_costed));
  if public.has_permission('products.view_cost') or public.has_permission('dashboard.view_financials') then
    r := r || jsonb_build_object(
      'cogs', v_cogs_sales - v_cogs_back,
      'gross_profit', (v_taxable - v_cancel_taxable - v_refund_taxable) - (v_cogs_sales - v_cogs_back),
      'net_profit', (v_taxable - v_cancel_taxable - v_refund_taxable) - (v_cogs_sales - v_cogs_back) - v_expenses);
  end if;
  return r;
end;
$$;

-- Time series of sales in buckets ('day' | 'week' | 'month') in business time.
create or replace function public.report_timeseries(p_from timestamptz, p_to timestamptz, p_bucket text)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.report_require_financial();
begin
  if p_bucket not in ('day', 'week', 'month') then
    raise exception using errcode = '22023', message = 'INVALID_BUCKET', detail = 'Bucket must be day, week or month.';
  end if;
  return (
    with buckets as (
      select generate_series(date_trunc(p_bucket, p_from at time zone 'Asia/Kolkata'),
                             date_trunc(p_bucket, (p_to - interval '1 microsecond') at time zone 'Asia/Kolkata'),
                             ('1 ' || p_bucket)::interval) as b
    ), s as (
      select date_trunc(p_bucket, sold_at at time zone 'Asia/Kolkata') b, sum(grand_total) gross, count(*) n
      from public.sales where tenant_id = v_user.tenant_id and sold_at >= p_from and sold_at < p_to group by 1
    ), rv as (
      select date_trunc(p_bucket, created_at at time zone 'Asia/Kolkata') b, sum(amt) amt from (
        select created_at, amount amt from public.refunds where tenant_id = v_user.tenant_id and created_at >= p_from and created_at < p_to
        union all
        select created_at, refund_amount from public.cancellations where tenant_id = v_user.tenant_id and created_at >= p_from and created_at < p_to
      ) z group by 1
    ), e as (
      select date_trunc(p_bucket, expense_date::timestamp) b, sum(amount) amt from public.expenses
      where tenant_id = v_user.tenant_id and status = 'active'
        and expense_date >= (p_from at time zone 'Asia/Kolkata')::date and expense_date <= ((p_to - interval '1 microsecond') at time zone 'Asia/Kolkata')::date
      group by 1
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'bucket', to_char(buckets.b, 'YYYY-MM-DD'),
      'gross_sales', coalesce(s.gross, 0), 'bills', coalesce(s.n, 0),
      'reversals', coalesce(rv.amt, 0), 'net_sales', coalesce(s.gross, 0) - coalesce(rv.amt, 0),
      'expenses', coalesce(e.amt, 0)) order by buckets.b), '[]')
    from buckets left join s on s.b = buckets.b left join rv on rv.b = buckets.b left join e on e.b = buckets.b
  );
end;
$$;

create or replace function public.report_employee_performance(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.report_require_financial();
begin
  return (select coalesce(jsonb_agg(x order by (x ->> 'gross_sales')::numeric desc), '[]') from (
    select jsonb_build_object('user_id', u.id, 'full_name', u.full_name, 'employee_code', u.employee_code,
      'bills', count(s.id), 'gross_sales', coalesce(sum(s.grand_total), 0),
      'average_bill', case when count(s.id) > 0 then round(sum(s.grand_total) / count(s.id), 2) else 0 end,
      'discounts', coalesce(sum(s.discount_total), 0),
      'cancelled_bills', count(s.id) filter (where s.status = 'cancelled')) x
    from public.users u join public.sales s on s.cashier_id = u.id and s.sold_at >= p_from and s.sold_at < p_to
    where u.tenant_id = v_user.tenant_id
    group by u.id) q);
end;
$$;

create or replace function public.report_product_performance(p_from timestamptz, p_to timestamptz, p_limit int default 50)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.report_require_financial();
begin
  return (select coalesce(jsonb_agg(x), '[]') from (
    select jsonb_build_object('product_id', i.product_id, 'sku', min(i.sku), 'name', min(i.product_name),
      'category', min(c.name),
      'net_quantity', sum(i.quantity) - sum(i.returned_qty),
      'quantity_sold', sum(i.quantity), 'quantity_refunded', sum(i.returned_qty),
      'revenue', sum(i.line_total), 'taxable', sum(i.taxable_value)) x
    from public.sale_items i
    join public.sales s on s.id = i.sale_id and s.status <> 'cancelled'
    left join public.products p on p.id = i.product_id
    left join public.product_categories c on c.id = p.category_id
    where s.tenant_id = v_user.tenant_id and s.sold_at >= p_from and s.sold_at < p_to
    group by i.product_id
    order by sum(i.line_total) desc
    limit greatest(1, least(p_limit, 500))) q);
end;
$$;

create or replace function public.report_expense_breakdown(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.report_require_financial();
begin
  return (select coalesce(jsonb_agg(x order by (x ->> 'amount')::numeric desc), '[]') from (
    select jsonb_build_object('category', c.name, 'amount', sum(e.amount), 'count', count(*)) x
    from public.expenses e join public.expense_categories c on c.id = e.category_id
    where e.tenant_id = v_user.tenant_id and e.status = 'active'
      and e.expense_date >= (p_from at time zone 'Asia/Kolkata')::date and e.expense_date <= ((p_to - interval '1 microsecond') at time zone 'Asia/Kolkata')::date
    group by c.name) q);
end;
$$;

-- Dashboard extras: inventory value (cost permission), low stock, open approvals.
create or replace function public.report_operational_status()
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.report_require_financial();
  r jsonb;
begin
  r := jsonb_build_object(
    'low_stock', (select count(*) from public.alerts where tenant_id = v_user.tenant_id and status = 'open' and type = 'low_stock'),
    'out_of_stock', (select count(*) from public.alerts where tenant_id = v_user.tenant_id and status = 'open' and type = 'out_of_stock'),
    'open_alerts', (select count(*) from public.alerts where tenant_id = v_user.tenant_id and status = 'open'),
    'pending_approvals', (select count(*) from public.approval_requests where tenant_id = v_user.tenant_id and status = 'pending'),
    'open_shifts', (select count(*) from public.shifts where tenant_id = v_user.tenant_id and status = 'open'),
    'open_sync_rejections', (select count(*) from public.offline_sync_rejections where tenant_id = v_user.tenant_id and status = 'open'),
    'inventory_retail_value', (select coalesce(sum(i.qty_on_hand * p.selling_price), 0)
                               from public.inventory i join public.products p on p.id = i.product_id
                               where i.tenant_id = v_user.tenant_id and p.track_inventory and p.status = 'active'));
  if public.has_permission('products.view_cost') then
    r := r || jsonb_build_object(
      'inventory_cost_value', (select coalesce(sum(i.qty_on_hand * c.average_cost), 0)
                               from public.inventory i join public.product_costs c on c.product_id = i.product_id
                               join public.products p on p.id = i.product_id
                               where i.tenant_id = v_user.tenant_id and p.track_inventory),
      'products_without_cost', (select count(*) from public.products p join public.product_costs c on c.product_id = p.id
                                where p.tenant_id = v_user.tenant_id and p.status = 'active' and p.track_inventory and c.average_cost = 0));
  end if;
  return r;
end;
$$;

grant execute on function public.admin_register_employee(uuid, text, text, text, public.app_role, text),
                          public.admin_update_employee(uuid, text, text, text),
                          public.admin_set_employee_status(uuid, public.user_status, text),
                          public.admin_authorize_password_reset(uuid),
                          public.admin_change_permissions(uuid, public.app_role, jsonb, text),
                          public.owner_set_role_permission(public.app_role, text, boolean),
                          public.update_my_profile(text, text), public.log_login_success(text),
                          public.report_summary(timestamptz, timestamptz),
                          public.report_timeseries(timestamptz, timestamptz, text),
                          public.report_employee_performance(timestamptz, timestamptz),
                          public.report_product_performance(timestamptz, timestamptz, int),
                          public.report_expense_breakdown(timestamptz, timestamptz),
                          public.report_operational_status()
  to authenticated;

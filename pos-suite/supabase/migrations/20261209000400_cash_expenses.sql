-- =============================================================================
-- 0400 CASH MANAGEMENT, SHIFT CLOSE / RECONCILIATION, EXPENSES (POS-owned)
-- =============================================================================

create table public.cash_movements (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  shift_id    uuid not null,
  type        text not null check (type in ('withdrawal', 'deposit')),
  amount      numeric(14,2) not null check (amount > 0),
  reason      text not null check (length(trim(reason)) between 3 and 500),
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, shift_id) references public.shifts (tenant_id, id),
  foreign key (tenant_id, created_by) references public.users (tenant_id, id)
);
create index cash_movements_shift on public.cash_movements (shift_id);
create trigger cash_movements_append_only before update or delete on public.cash_movements
  for each row execute function public.forbid_mutation();

-- Snapshot taken when a shift is closed. Never overwritten; only the approval
-- status of a discrepancy can change afterwards.
create table public.cash_reconciliations (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null,
  shift_id             uuid not null unique,
  opening_cash         numeric(14,2) not null,
  cash_sales           numeric(14,2) not null,
  cash_refunds         numeric(14,2) not null,
  cash_expenses        numeric(14,2) not null,
  withdrawals          numeric(14,2) not null,
  deposits             numeric(14,2) not null,
  expected_cash        numeric(14,2) not null,
  counted_cash         numeric(14,2) not null check (counted_cash >= 0),
  difference           numeric(14,2) not null,
  explanation          text not null default '',
  status               text not null check (status in ('balanced', 'within_tolerance', 'pending_approval', 'approved', 'disputed')),
  approval_request_id  uuid references public.approval_requests(id),
  created_by           uuid not null,
  created_at           timestamptz not null default now(),
  foreign key (tenant_id, shift_id) references public.shifts (tenant_id, id),
  check (expected_cash = opening_cash + cash_sales - cash_refunds - cash_expenses - withdrawals + deposits),
  check (difference = counted_cash - expected_cash)
);

create or replace function public.guard_reconciliation_update()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if (to_jsonb(new) - 'status') <> (to_jsonb(old) - 'status') then
    raise exception using errcode = '42501', message = 'IMMUTABLE_FINANCIAL_RECORD',
      detail = 'A completed reconciliation cannot be changed.';
  end if;
  if old.status not in ('pending_approval', 'disputed') then
    raise exception using errcode = '42501', message = 'IMMUTABLE_FINANCIAL_RECORD',
      detail = 'Only a discrepancy awaiting approval can change status.';
  end if;
  return new;
end;
$$;
create trigger cash_reconciliations_guard before update on public.cash_reconciliations
  for each row execute function public.guard_reconciliation_update();
create trigger cash_reconciliations_no_delete before delete on public.cash_reconciliations
  for each row execute function public.forbid_mutation();
create trigger audit_cash_reconciliations after insert or update on public.cash_reconciliations
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------------
create table public.expense_categories (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id),
  name              text not null check (length(trim(name)) between 1 and 60),
  employee_allowed  boolean not null default false,   -- cashiers may record expenses in this category
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index expense_categories_name on public.expense_categories (tenant_id, lower(name));
create trigger audit_expense_categories after insert or update on public.expense_categories
  for each row execute function public.audit_row_change();

create table public.expenses (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id),
  title           text not null check (length(trim(title)) between 1 and 120),
  category_id     uuid not null,
  amount          numeric(14,2) not null check (amount > 0),
  expense_date    date not null,
  payment_method  text not null check (payment_method in ('cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other')),
  paid_from_drawer boolean not null default false,  -- cash taken from the open shift's drawer
  description     text not null default '',
  receipt_path    text,
  recorded_by     uuid not null,
  shift_id        uuid,
  status          text not null default 'active' check (status in ('active', 'voided')),
  void_reason     text,
  version         integer not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, category_id) references public.expense_categories (tenant_id, id),
  foreign key (tenant_id, recorded_by) references public.users (tenant_id, id),
  foreign key (tenant_id, shift_id) references public.shifts (tenant_id, id),
  check (not paid_from_drawer or (payment_method = 'cash' and shift_id is not null)),
  check ((status = 'voided') = (void_reason is not null))
);
create index expenses_tenant_date on public.expenses (tenant_id, expense_date desc);
create index expenses_shift on public.expenses (shift_id) where shift_id is not null;

create table public.expense_revisions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  expense_id  uuid not null references public.expenses(id),
  version     integer not null,
  data        jsonb not null,        -- the row as it was BEFORE this change
  changed_by  uuid,
  changed_at  timestamptz not null default now(),
  unique (expense_id, version)
);
create trigger expense_revisions_append_only before update or delete on public.expense_revisions
  for each row execute function public.forbid_mutation();

create or replace function public.expenses_before_update()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.id <> old.id or new.tenant_id <> old.tenant_id or new.recorded_by <> old.recorded_by
     or new.created_at <> old.created_at then
    raise exception using errcode = '42501', message = 'IMMUTABLE_IDENTITY', detail = 'Expense identity fields cannot change.';
  end if;
  if old.status = 'voided' then
    raise exception using errcode = '42501', message = 'EXPENSE_VOIDED', detail = 'A voided expense cannot be edited.';
  end if;
  insert into public.expense_revisions (tenant_id, expense_id, version, data, changed_by)
  values (old.tenant_id, old.id, old.version, to_jsonb(old), auth.uid());
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;
create trigger expenses_before_update before update on public.expenses
  for each row execute function public.expenses_before_update();
create trigger expenses_no_delete before delete on public.expenses
  for each row execute function public.forbid_mutation();
create trigger audit_expenses after insert or update on public.expenses
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Shift cash summary (live for open shifts; frozen in cash_reconciliations on close).
-- Cash refunds come from refunds/cancellations paid in cash during the shift
-- (tables created in 0500; referenced dynamically to keep this function stable).
-- ---------------------------------------------------------------------------
create or replace function public.shift_cash_figures(p_shift_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_shift public.shifts;
  v_cash_sales numeric; v_cash_refunds numeric := 0; v_cash_expenses numeric;
  v_withdrawals numeric; v_deposits numeric;
  v_bills integer; v_sales_total numeric; v_non_cash numeric;
begin
  select * into v_shift from public.shifts where id = p_shift_id;
  select coalesce(sum(p.amount), 0) into v_cash_sales
    from public.payments p join public.sales s on s.id = p.sale_id
   where s.shift_id = p_shift_id and p.method_kind = 'cash';
  select coalesce(sum(p.amount), 0) into v_non_cash
    from public.payments p join public.sales s on s.id = p.sale_id
   where s.shift_id = p_shift_id and p.method_kind <> 'cash';
  select count(*), coalesce(sum(grand_total), 0) into v_bills, v_sales_total
    from public.sales where shift_id = p_shift_id;
  if to_regclass('public.refunds') is not null then
    execute $q$
      select coalesce((select sum(amount) from public.refunds where shift_id = $1 and refund_method_kind = 'cash'), 0)
           + coalesce((select sum(refund_amount) from public.cancellations where shift_id = $1 and refund_method_kind = 'cash'), 0)
    $q$ into v_cash_refunds using p_shift_id;
  end if;
  select coalesce(sum(amount), 0) into v_cash_expenses
    from public.expenses where shift_id = p_shift_id and paid_from_drawer and status = 'active';
  select coalesce(sum(amount) filter (where type = 'withdrawal'), 0),
         coalesce(sum(amount) filter (where type = 'deposit'), 0)
    into v_withdrawals, v_deposits
    from public.cash_movements where shift_id = p_shift_id;
  return jsonb_build_object(
    'shift_id', p_shift_id,
    'opening_cash', v_shift.opening_cash,
    'cash_sales', v_cash_sales,
    'non_cash_sales', v_non_cash,
    'cash_refunds', v_cash_refunds,
    'cash_expenses', v_cash_expenses,
    'withdrawals', v_withdrawals,
    'deposits', v_deposits,
    'expected_cash', v_shift.opening_cash + v_cash_sales - v_cash_refunds - v_cash_expenses - v_withdrawals + v_deposits,
    'bill_count', v_bills,
    'sales_total', v_sales_total);
end;
$$;

-- Shift summary readable by the shift's owner or by shifts.view_all.
create or replace function public.shift_summary(p_shift_id uuid default null)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
  v_shift public.shifts;
  v_rec public.cash_reconciliations;
begin
  if p_shift_id is null then
    select * into v_shift from public.shifts where user_id = v_user.id and status = 'open';
    if not found then
      return null;
    end if;
  else
    select * into v_shift from public.shifts where id = p_shift_id and tenant_id = v_user.tenant_id;
    if not found or (v_shift.user_id <> v_user.id and not public.has_permission('shifts.view_all')) then
      raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Shift not found.';
    end if;
  end if;
  select * into v_rec from public.cash_reconciliations where shift_id = v_shift.id;
  return jsonb_build_object(
    'shift', to_jsonb(v_shift),
    'user', (select jsonb_build_object('id', u.id, 'full_name', u.full_name, 'employee_code', u.employee_code)
             from public.users u where u.id = v_shift.user_id),
    'register', (select jsonb_build_object('id', r.id, 'name', r.name) from public.registers r where r.id = v_shift.register_id),
    'figures', public.shift_cash_figures(v_shift.id),
    'reconciliation', case when v_rec.id is not null then to_jsonb(v_rec) end,
    'duration_minutes', round(extract(epoch from (coalesce(v_shift.closed_at, now()) - v_shift.opened_at)) / 60));
end;
$$;

-- Close a shift: count the drawer, freeze the reconciliation.
-- The shift owner closes their own shift; cash.manage may close anyone's.
create or replace function public.shift_close(p_shift_id uuid, p_counted_cash numeric, p_explanation text default '', p_note text default '')
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
  v_settings public.tenant_settings;
  v_shift public.shifts;
  v_fig jsonb;
  v_expected numeric;
  v_diff numeric;
  v_status text;
  v_req public.approval_requests;
  v_rec_id uuid;
begin
  select * into v_shift from public.shifts where id = p_shift_id and tenant_id = v_user.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Shift not found.';
  end if;
  if v_shift.user_id = v_user.id then
    perform public.require_permission('shifts.own');
  else
    perform public.require_permission('cash.manage');
  end if;
  if v_shift.status <> 'open' then
    raise exception using errcode = '55000', message = 'SHIFT_NOT_OPEN', detail = 'This shift is already closed.';
  end if;
  if p_counted_cash is null or p_counted_cash < 0 or p_counted_cash <> round(p_counted_cash, 2) then
    raise exception using errcode = '22023', message = 'INVALID_AMOUNT', detail = 'Counted cash must be zero or more.';
  end if;
  select * into v_settings from public.tenant_settings where tenant_id = v_user.tenant_id;

  v_fig := public.shift_cash_figures(v_shift.id);
  v_expected := (v_fig ->> 'expected_cash')::numeric;
  v_diff := p_counted_cash - v_expected;

  if v_diff = 0 then
    v_status := 'balanced';
  elsif abs(v_diff) <= v_settings.cash_discrepancy_threshold then
    v_status := 'within_tolerance';
  else
    if length(trim(coalesce(p_explanation, ''))) < 10 then
      raise exception using errcode = '22023', message = 'EXPLANATION_REQUIRED',
        detail = json_build_object('expected_cash', v_expected, 'counted_cash', p_counted_cash, 'difference', v_diff,
                                   'threshold', v_settings.cash_discrepancy_threshold)::text;
    end if;
    v_status := 'pending_approval';
  end if;

  update public.shifts set status = 'closed', closed_at = now(), closing_note = nullif(trim(coalesce(p_note, '')), '')
  where id = v_shift.id;

  v_rec_id := gen_random_uuid();
  if v_status = 'pending_approval' then
    v_req := public.create_approval_request('cash_discrepancy', trim(p_explanation), 'cash_reconciliation', v_rec_id,
      jsonb_build_object('shift_id', v_shift.id, 'expected_cash', v_expected, 'counted_cash', p_counted_cash, 'difference', v_diff),
      v_diff);
    perform public.raise_alert(v_user.tenant_id, 'cash_discrepancy', 'cash_discrepancy:' || v_shift.id,
      'Cash discrepancy on shift close', format('Expected %s, counted %s (difference %s).', v_expected, p_counted_cash, v_diff),
      'shift', v_shift.id, 'critical');
  end if;

  insert into public.cash_reconciliations (
    id, tenant_id, shift_id, opening_cash, cash_sales, cash_refunds, cash_expenses, withdrawals, deposits,
    expected_cash, counted_cash, difference, explanation, status, approval_request_id, created_by)
  values (
    v_rec_id, v_user.tenant_id, v_shift.id, (v_fig ->> 'opening_cash')::numeric, (v_fig ->> 'cash_sales')::numeric,
    (v_fig ->> 'cash_refunds')::numeric, (v_fig ->> 'cash_expenses')::numeric, (v_fig ->> 'withdrawals')::numeric,
    (v_fig ->> 'deposits')::numeric, v_expected, p_counted_cash, v_diff, trim(coalesce(p_explanation, '')), v_status,
    v_req.id, v_user.id);

  return public.shift_summary(v_shift.id);
end;
$$;

create or replace function public.approval_apply_cash_discrepancy(p_req public.approval_requests)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  update public.cash_reconciliations set status = 'approved'
  where approval_request_id = p_req.id and tenant_id = p_req.tenant_id;
  perform public.resolve_alert_key(p_req.tenant_id, 'cash_discrepancy:' || (p_req.payload ->> 'shift_id'));
  return jsonb_build_object('reconciliation_id', p_req.entity_id, 'status', 'approved');
end;
$$;

-- Withdrawals (cash drops to the safe/bank) and deposits (float top-ups).
create or replace function public.cash_record_movement(p_shift_id uuid, p_type text, p_amount numeric, p_reason text)
returns public.cash_movements
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('cash.manage');
  v_shift public.shifts;
  v_row public.cash_movements;
begin
  select * into v_shift from public.shifts where id = p_shift_id and tenant_id = v_user.tenant_id for update;
  if not found or v_shift.status <> 'open' then
    raise exception using errcode = '55000', message = 'SHIFT_NOT_OPEN', detail = 'Cash movements need an open shift.';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception using errcode = '22023', message = 'INVALID_AMOUNT', detail = 'Amount must be positive.';
  end if;
  if p_type = 'withdrawal' and p_amount > (public.shift_cash_figures(p_shift_id) ->> 'expected_cash')::numeric then
    raise exception using errcode = '22023', message = 'INSUFFICIENT_CASH', detail = 'Withdrawal exceeds the expected cash in the drawer.';
  end if;
  insert into public.cash_movements (tenant_id, shift_id, type, amount, reason, created_by)
  values (v_user.tenant_id, p_shift_id, p_type, p_amount, trim(p_reason), v_user.id)
  returning * into v_row;
  perform public.write_audit(v_user.tenant_id, 'cash.' || p_type, 'cash_movements', v_row.id::text, null, to_jsonb(v_row));
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Expense functions
-- ---------------------------------------------------------------------------
create or replace function public.expense_create(p jsonb)
returns public.expenses
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('expenses.create');
  v_cat public.expense_categories;
  v_shift_id uuid;
  v_from_drawer boolean := coalesce((p ->> 'paid_from_drawer')::boolean, false);
  v_row public.expenses;
  v_date date := coalesce(nullif(p ->> 'expense_date', '')::date, (now() at time zone 'Asia/Kolkata')::date);
begin
  select * into v_cat from public.expense_categories
  where id = (p ->> 'category_id')::uuid and tenant_id = v_user.tenant_id and active;
  if not found then
    raise exception using errcode = '22023', message = 'INVALID_CATEGORY', detail = 'Expense category not found.';
  end if;
  if not v_cat.employee_allowed and not public.has_permission('expenses.manage') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED', detail = 'You may not record expenses in this category.';
  end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception using errcode = '22023', message = 'INVALID_DATE', detail = 'Expense date cannot be in the future.';
  end if;
  if v_from_drawer then
    if p ->> 'payment_method' <> 'cash' then
      raise exception using errcode = '22023', message = 'INVALID_PAYMENT_METHOD', detail = 'Only cash can be paid from the drawer.';
    end if;
    select id into v_shift_id from public.shifts where user_id = v_user.id and status = 'open';
    if v_shift_id is null then
      raise exception using errcode = '55000', message = 'SHIFT_REQUIRED', detail = 'Start a shift to pay an expense from the drawer.';
    end if;
  end if;
  insert into public.expenses (tenant_id, title, category_id, amount, expense_date, payment_method, paid_from_drawer,
                               description, receipt_path, recorded_by, shift_id)
  values (v_user.tenant_id, trim(p ->> 'title'), v_cat.id, (p ->> 'amount')::numeric, v_date, p ->> 'payment_method',
          v_from_drawer, coalesce(trim(p ->> 'description'), ''), nullif(p ->> 'receipt_path', ''), v_user.id, v_shift_id)
  returning * into v_row;
  if v_row.amount <> round(v_row.amount, 2) then
    raise exception using errcode = '22023', message = 'INVALID_AMOUNT', detail = 'Amount has more than 2 decimals.';
  end if;
  if v_row.receipt_path is not null and split_part(v_row.receipt_path, '/', 1) <> v_user.tenant_id::text then
    raise exception using errcode = '22023', message = 'INVALID_RECEIPT', detail = 'Receipt must be uploaded to this business folder.';
  end if;
  return v_row;
end;
$$;

create or replace function public.expense_update(p_id uuid, p jsonb)
returns public.expenses
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('expenses.manage');
  v_old public.expenses;
  v_row public.expenses;
  v_shift_closed boolean;
begin
  select * into v_old from public.expenses where id = p_id and tenant_id = v_user.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Expense not found.';
  end if;
  select status = 'closed' into v_shift_closed from public.shifts where id = v_old.shift_id;
  if coalesce(v_shift_closed, false) and v_old.paid_from_drawer
     and ((p ? 'amount' and (p ->> 'amount')::numeric <> v_old.amount)
          or (p ? 'payment_method' and p ->> 'payment_method' <> v_old.payment_method)) then
    raise exception using errcode = '55000', message = 'SHIFT_RECONCILED',
      detail = 'This drawer expense belongs to a reconciled shift. Void it and record a new expense instead.';
  end if;
  if p ? 'category_id' then
    perform 1 from public.expense_categories where id = (p ->> 'category_id')::uuid and tenant_id = v_user.tenant_id;
    if not found then
      raise exception using errcode = '22023', message = 'INVALID_CATEGORY', detail = 'Expense category not found.';
    end if;
  end if;
  update public.expenses set
    title          = coalesce(trim(p ->> 'title'), title),
    category_id    = coalesce((p ->> 'category_id')::uuid, category_id),
    amount         = coalesce((p ->> 'amount')::numeric, amount),
    expense_date   = coalesce((p ->> 'expense_date')::date, expense_date),
    payment_method = coalesce(p ->> 'payment_method', payment_method),
    description    = coalesce(p ->> 'description', description),
    receipt_path   = case when p ? 'receipt_path' then nullif(p ->> 'receipt_path', '') else receipt_path end
  where id = p_id
  returning * into v_row;
  if v_row.amount <> round(v_row.amount, 2) then
    raise exception using errcode = '22023', message = 'INVALID_AMOUNT', detail = 'Amount has more than 2 decimals.';
  end if;
  if v_row.paid_from_drawer and v_row.payment_method <> 'cash' then
    raise exception using errcode = '22023', message = 'INVALID_PAYMENT_METHOD', detail = 'A drawer expense must be cash.';
  end if;
  if v_row.receipt_path is not null and split_part(v_row.receipt_path, '/', 1) <> v_user.tenant_id::text then
    raise exception using errcode = '22023', message = 'INVALID_RECEIPT', detail = 'Receipt must be uploaded to this business folder.';
  end if;
  return v_row;
end;
$$;

create or replace function public.expense_void(p_id uuid, p_reason text)
returns public.expenses
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('expenses.manage');
  v_row public.expenses;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'A reason is required.';
  end if;
  update public.expenses set status = 'voided', void_reason = trim(p_reason)
  where id = p_id and tenant_id = v_user.tenant_id and status = 'active'
  returning * into v_row;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Active expense not found.';
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Storage buckets: expense receipts (private), product images (public read).
-- Object paths must start with the tenant id: '<tenant_id>/<file>'.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('expense-receipts', 'expense-receipts', false, 5242880,
            array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
    on conflict (id) do nothing;
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('product-images', 'product-images', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;

    execute $p$
      create policy expense_receipts_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'expense-receipts'
                  and (storage.foldername(name))[1] = (select public.current_tenant_id())::text
                  and (select public.has_permission('expenses.create')))
    $p$;
    execute $p$
      create policy expense_receipts_select on storage.objects for select to authenticated
      using (bucket_id = 'expense-receipts'
             and (storage.foldername(name))[1] = (select public.current_tenant_id())::text
             and (owner_id = auth.uid()::text or (select public.has_permission('expenses.manage'))))
    $p$;
    execute $p$
      create policy product_images_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'product-images'
                  and (storage.foldername(name))[1] = (select public.current_tenant_id())::text
                  and (select public.has_permission('products.manage')))
    $p$;
    execute $p$
      create policy product_images_update on storage.objects for update to authenticated
      using (bucket_id = 'product-images'
             and (storage.foldername(name))[1] = (select public.current_tenant_id())::text
             and (select public.has_permission('products.manage')))
    $p$;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.cash_movements       enable row level security;
alter table public.cash_reconciliations enable row level security;
alter table public.expense_categories   enable row level security;
alter table public.expenses             enable row level security;
alter table public.expense_revisions    enable row level security;

create policy cash_movements_select on public.cash_movements for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('cash.manage'))
              or exists (select 1 from public.shifts s where s.id = shift_id and s.user_id = auth.uid())));
create policy cash_reconciliations_select on public.cash_reconciliations for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('shifts.view_all'))
              or exists (select 1 from public.shifts s where s.id = shift_id and s.user_id = auth.uid())));

create policy expense_categories_select on public.expense_categories for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy expense_categories_insert on public.expense_categories for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('expenses.manage')));
create policy expense_categories_update on public.expense_categories for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('expenses.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

create policy expenses_select on public.expenses for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (recorded_by = auth.uid() or (select public.has_permission('expenses.manage'))));
create policy expense_revisions_select on public.expense_revisions for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('expenses.manage')));

grant select on public.cash_movements, public.cash_reconciliations, public.expense_categories, public.expenses,
                public.expense_revisions to authenticated;
grant insert (tenant_id, name, employee_allowed, active), update (name, employee_allowed, active)
  on public.expense_categories to authenticated;

-- shift_cash_figures is internal (no grant); clients use shift_summary.
grant execute on function public.shift_summary(uuid), public.shift_close(uuid, numeric, text, text),
                          public.cash_record_movement(uuid, text, numeric, text),
                          public.expense_create(jsonb), public.expense_update(uuid, jsonb), public.expense_void(uuid, text)
  to authenticated;

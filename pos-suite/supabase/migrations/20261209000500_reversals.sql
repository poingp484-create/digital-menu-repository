-- =============================================================================
-- 0500 CANCELLATIONS AND REFUNDS (POS-owned). Completed sales are never edited;
-- reversals are new records with credit-note numbers and reversal movements.
--
-- Stock rules:
--   cancellation                → each 'sale' movement reversed ('sale_cancellation')
--   refund, disposition not_returned → no stock change
--   refund, restock             → +on_hand            ('customer_return_restock')
--   refund, damaged             → +damaged            ('customer_return_damaged')
--   refund, inspection          → +pending_inspection ('customer_return_inspection')
--
-- Who executes directly (no approval queue):
--   owner always; users with approvals.decide when amount <= refund_approval_amount.
-- Everyone else creates an approval request; approval executes it.
-- =============================================================================

create table public.cancellations (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null,
  sale_id              uuid not null unique,
  credit_note_number   text not null,
  reason               text not null,
  requested_by         uuid not null,
  approved_by          uuid,
  approval_request_id  uuid references public.approval_requests(id),
  refund_method_code   text not null,
  refund_method_kind   text not null check (refund_method_kind in ('cash', 'upi', 'card', 'other')),
  refund_amount        numeric(14,2) not null check (refund_amount >= 0),
  taxable_value        numeric(14,2) not null,
  tax_amount           numeric(14,2) not null,
  shift_id             uuid,              -- shift whose drawer paid out (cash)
  created_by           uuid not null,     -- who executed it
  created_at           timestamptz not null default now(),
  unique (tenant_id, credit_note_number),
  foreign key (tenant_id, sale_id) references public.sales (tenant_id, id),
  foreign key (tenant_id, requested_by) references public.users (tenant_id, id),
  foreign key (tenant_id, shift_id) references public.shifts (tenant_id, id)
);
create index cancellations_tenant_time on public.cancellations (tenant_id, created_at desc);
create index cancellations_shift on public.cancellations (shift_id) where shift_id is not null;

create table public.refunds (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null,
  sale_id              uuid not null,
  credit_note_number   text not null,
  reason               text not null,
  requested_by         uuid not null,
  approved_by          uuid,
  approval_request_id  uuid references public.approval_requests(id),
  refund_method_code   text not null,
  refund_method_kind   text not null check (refund_method_kind in ('cash', 'upi', 'card', 'other')),
  amount               numeric(14,2) not null check (amount >= 0),
  taxable_value        numeric(14,2) not null,
  cgst_amount          numeric(14,2) not null,
  sgst_amount          numeric(14,2) not null,
  igst_amount          numeric(14,2) not null,
  round_off            numeric(14,2) not null default 0,
  shift_id             uuid,
  created_by           uuid not null,
  created_at           timestamptz not null default now(),
  unique (tenant_id, credit_note_number),
  unique (tenant_id, id),
  foreign key (tenant_id, sale_id) references public.sales (tenant_id, id),
  foreign key (tenant_id, requested_by) references public.users (tenant_id, id),
  foreign key (tenant_id, shift_id) references public.shifts (tenant_id, id),
  check (amount = taxable_value + cgst_amount + sgst_amount + igst_amount + round_off)
);
create index refunds_sale on public.refunds (sale_id);
create index refunds_tenant_time on public.refunds (tenant_id, created_at desc);
create index refunds_shift on public.refunds (shift_id) where shift_id is not null;

create table public.refund_items (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null,
  refund_id      uuid not null,
  sale_item_id   uuid not null,
  quantity       numeric(14,3) not null check (quantity > 0),
  disposition    text not null check (disposition in ('not_returned', 'restock', 'damaged', 'inspection')),
  amount         numeric(14,2) not null check (amount >= 0),
  taxable_value  numeric(14,2) not null,
  cgst_amount    numeric(14,2) not null,
  sgst_amount    numeric(14,2) not null,
  igst_amount    numeric(14,2) not null,
  foreign key (tenant_id, refund_id) references public.refunds (tenant_id, id),
  foreign key (tenant_id, sale_item_id) references public.sale_items (tenant_id, id),
  check (amount = taxable_value + cgst_amount + sgst_amount + igst_amount)
);
create index refund_items_refund on public.refund_items (refund_id);
create index refund_items_sale_item on public.refund_items (sale_item_id);

create trigger cancellations_append_only before update or delete on public.cancellations
  for each row execute function public.forbid_mutation();
create trigger refunds_append_only before update or delete on public.refunds
  for each row execute function public.forbid_mutation();
create trigger refund_items_append_only before update or delete on public.refund_items
  for each row execute function public.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.reversal_payout_shift(p_tenant_id uuid, p_requester uuid, p_executor uuid)
returns uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  -- Cash is paid from the requester's open drawer, else the executor's, else none.
  select coalesce(
    (select id from public.shifts where tenant_id = p_tenant_id and user_id = p_requester and status = 'open'),
    (select id from public.shifts where tenant_id = p_tenant_id and user_id = p_executor and status = 'open'))
$$;

create or replace function public.resolve_refund_method(p_tenant_id uuid, p_code text)
returns public.payment_methods
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_pm public.payment_methods;
begin
  select * into v_pm from public.payment_methods where tenant_id = p_tenant_id and code = p_code and active;
  if not found then
    raise exception using errcode = '22023', message = 'INVALID_PAYMENT_METHOD',
      detail = format('Refund method %s is not available.', p_code);
  end if;
  return v_pm;
end;
$$;

-- May the current user execute a reversal of this amount without the queue?
create or replace function public.can_execute_reversal(p_amount numeric)
returns boolean
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.app_role := public.current_app_role();
  v_limit numeric;
begin
  if v_role = 'owner' then
    return true;
  end if;
  if not public.has_permission('approvals.decide') then
    return false;
  end if;
  select refund_approval_amount into v_limit from public.tenant_settings where tenant_id = public.current_tenant_id();
  return p_amount <= v_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- Cancellation
-- ---------------------------------------------------------------------------
create or replace function public.execute_sale_cancellation(
  p_sale_id uuid, p_reason text, p_refund_method text, p_requested_by uuid, p_approval_id uuid
) returns public.cancellations
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_executor uuid := auth.uid();
  v_sale public.sales;
  v_biz public.business_profiles;
  v_pm public.payment_methods;
  v_mov record;
  v_row public.cancellations;
  v_cn text;
begin
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Sale not found.';
  end if;
  if v_sale.status <> 'completed' or v_sale.refunded_total <> 0 then
    raise exception using errcode = '55000', message = 'NOT_CANCELLABLE',
      detail = format('Sale is %s; only a completed sale without refunds can be cancelled.', v_sale.status);
  end if;
  v_pm := public.resolve_refund_method(v_sale.tenant_id, p_refund_method);
  select * into v_biz from public.business_profiles where tenant_id = v_sale.tenant_id;

  perform public.lock_inventory_rows(v_sale.location_id,
    array(select product_id from public.inventory_movements where sale_id = v_sale.id and movement_type = 'sale'));

  v_cn := public.next_document_number(v_sale.tenant_id, 'credit_note', v_biz.credit_note_prefix);

  insert into public.cancellations (tenant_id, sale_id, credit_note_number, reason, requested_by, approved_by,
    approval_request_id, refund_method_code, refund_method_kind, refund_amount, taxable_value, tax_amount, shift_id, created_by)
  values (v_sale.tenant_id, v_sale.id, v_cn, p_reason, p_requested_by,
    case when p_approval_id is not null then v_executor end, p_approval_id, v_pm.code, v_pm.kind,
    v_sale.grand_total, v_sale.taxable_total, v_sale.tax_total,
    case when v_pm.kind = 'cash' then public.reversal_payout_shift(v_sale.tenant_id, p_requested_by, v_executor) end,
    v_executor)
  returning * into v_row;

  for v_mov in
    select * from public.inventory_movements where sale_id = v_sale.id and movement_type = 'sale' order by product_id, id
  loop
    perform public.apply_stock_movement(
      v_sale.tenant_id, v_mov.location_id, v_mov.product_id, 'sale_cancellation', 'on_hand', -v_mov.quantity,
      p_reference_type => 'cancellation', p_reference_id => v_row.id, p_reference_number => v_cn,
      p_sale_id => v_sale.id, p_sale_item_id => v_mov.sale_item_id, p_reverses_movement_id => v_mov.id,
      p_approval_request_id => p_approval_id, p_reason => p_reason, p_unit_cost => v_mov.unit_cost);
  end loop;

  perform set_config('app.reversal_in_progress', 'on', true);
  update public.sales set status = 'cancelled', refunded_total = grand_total where id = v_sale.id;
  perform set_config('app.reversal_in_progress', 'off', true);

  perform public.write_audit(v_sale.tenant_id, 'sale.cancel', 'sales', v_sale.id::text,
    jsonb_build_object('status', v_sale.status),
    jsonb_build_object('status', 'cancelled', 'credit_note_number', v_cn, 'refund_amount', v_sale.grand_total),
    jsonb_build_object('reason', p_reason, 'approval_request_id', p_approval_id));
  return v_row;
end;
$$;

create or replace function public.sale_cancel(p_sale_id uuid, p_reason text, p_refund_method text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('sales.cancel_request');
  v_sale public.sales;
  v_req public.approval_requests;
  v_row public.cancellations;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'A reason is required.';
  end if;
  if not public.can_view_sale(p_sale_id) then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Sale not found.';
  end if;
  select * into v_sale from public.sales where id = p_sale_id;
  if v_sale.status <> 'completed' or v_sale.refunded_total <> 0 then
    raise exception using errcode = '55000', message = 'NOT_CANCELLABLE',
      detail = format('Sale is %s; only a completed sale without refunds can be cancelled.', v_sale.status);
  end if;
  perform public.resolve_refund_method(v_user.tenant_id, p_refund_method);

  if public.can_execute_reversal(v_sale.grand_total) then
    v_row := public.execute_sale_cancellation(p_sale_id, trim(p_reason), p_refund_method, v_user.id, null);
    return jsonb_build_object('status', 'executed', 'cancellation', to_jsonb(v_row));
  end if;
  v_req := public.create_approval_request('sale_cancellation', p_reason, 'sale', p_sale_id,
    jsonb_build_object('sale_id', p_sale_id, 'invoice_number', v_sale.invoice_number, 'refund_method', p_refund_method),
    v_sale.grand_total);
  return jsonb_build_object('status', 'pending_approval', 'approval_request', to_jsonb(v_req));
end;
$$;

create or replace function public.approval_apply_sale_cancellation(p_req public.approval_requests)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.cancellations;
begin
  v_row := public.execute_sale_cancellation((p_req.payload ->> 'sale_id')::uuid, p_req.reason,
    p_req.payload ->> 'refund_method', p_req.requested_by, p_req.id);
  return jsonb_build_object('cancellation_id', v_row.id, 'credit_note_number', v_row.credit_note_number);
end;
$$;

-- ---------------------------------------------------------------------------
-- Refunds (partial or full, per item, with disposition)
-- p_items: [{sale_item_id, quantity, disposition}]
-- ---------------------------------------------------------------------------
create or replace function public.compute_refund(p_sale_id uuid, p_items jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_sale public.sales;
  v_it jsonb;
  v_si public.sale_items;
  v_q numeric;
  v_prev record;
  v_final boolean;
  v_amount numeric; v_taxable numeric; v_cgst numeric; v_sgst numeric; v_igst numeric;
  v_lines jsonb := '[]';
  v_total numeric := 0; t_taxable numeric := 0; t_cgst numeric := 0; t_sgst numeric := 0; t_igst numeric := 0;
  v_seen uuid[] := '{}';
  v_all_refunded boolean;
  v_round numeric := 0;
begin
  select * into v_sale from public.sales where id = p_sale_id;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception using errcode = '22023', message = 'EMPTY_REFUND', detail = 'Select at least one item to refund.';
  end if;
  for v_it in select * from jsonb_array_elements(p_items) loop
    select * into v_si from public.sale_items where id = (v_it ->> 'sale_item_id')::uuid and sale_id = p_sale_id;
    if not found then
      raise exception using errcode = '22023', message = 'INVALID_ITEM', detail = 'Item does not belong to this sale.';
    end if;
    if v_si.id = any(v_seen) then
      raise exception using errcode = '22023', message = 'INVALID_ITEM', detail = 'Each item may appear once per refund.';
    end if;
    v_seen := v_seen || v_si.id;
    v_q := (v_it ->> 'quantity')::numeric;
    if v_q is null or v_q <= 0 or v_q <> round(v_q, 3) or v_si.returned_qty + v_q > v_si.quantity then
      raise exception using errcode = '22023', message = 'INVALID_QUANTITY',
        detail = json_build_object('sku', v_si.sku, 'sold', v_si.quantity, 'already_refunded', v_si.returned_qty,
                                   'requested', v_q)::text;
    end if;
    if coalesce(v_it ->> 'disposition', '') not in ('not_returned', 'restock', 'damaged', 'inspection') then
      raise exception using errcode = '22023', message = 'INVALID_DISPOSITION',
        detail = 'Disposition must be not_returned, restock, damaged or inspection.';
    end if;
    -- Amount: proportional; the last remaining quantity takes the exact remainder.
    select coalesce(sum(ri.amount), 0) a, coalesce(sum(ri.taxable_value), 0) t, coalesce(sum(ri.cgst_amount), 0) c,
           coalesce(sum(ri.sgst_amount), 0) s, coalesce(sum(ri.igst_amount), 0) g
      into v_prev
      from public.refund_items ri where ri.sale_item_id = v_si.id;
    v_final := v_si.returned_qty + v_q = v_si.quantity;
    if v_final then
      v_taxable := v_si.taxable_value - v_prev.t;
      v_cgst := v_si.cgst_amount - v_prev.c;
      v_sgst := v_si.sgst_amount - v_prev.s;
      v_igst := v_si.igst_amount - v_prev.g;
    else
      -- Round the refunded amount first, then derive its tax, so a half refund of
      -- a 200.00 line is exactly 100.00 (rounding each tax part separately is not).
      v_amount := round(v_si.line_total * v_q / v_si.quantity, 2);
      v_taxable := least(round(v_si.taxable_value * v_q / v_si.quantity, 2), v_amount);
      if v_si.igst_amount > 0 then
        v_igst := v_amount - v_taxable; v_cgst := 0; v_sgst := 0;
      else
        v_igst := 0;
        v_cgst := round((v_amount - v_taxable) / 2, 2);
        v_sgst := (v_amount - v_taxable) - v_cgst;
      end if;
    end if;
    v_amount := v_taxable + v_cgst + v_sgst + v_igst;
    v_lines := v_lines || jsonb_build_object(
      'sale_item_id', v_si.id, 'product_id', v_si.product_id, 'sku', v_si.sku, 'product_name', v_si.product_name,
      'quantity', v_q, 'disposition', v_it ->> 'disposition', 'amount', v_amount, 'taxable_value', v_taxable,
      'cgst_amount', v_cgst, 'sgst_amount', v_sgst, 'igst_amount', v_igst);
    v_total := v_total + v_amount; t_taxable := t_taxable + v_taxable;
    t_cgst := t_cgst + v_cgst; t_sgst := t_sgst + v_sgst; t_igst := t_igst + v_igst;
  end loop;

  -- If this refund completes the whole bill, include the bill's round-off so that
  -- refunded_total ends exactly at grand_total.
  select bool_and(si.returned_qty + coalesce((
           select (x ->> 'quantity')::numeric from jsonb_array_elements(p_items) x
           where (x ->> 'sale_item_id')::uuid = si.id), 0) = si.quantity)
    into v_all_refunded
    from public.sale_items si where si.sale_id = p_sale_id;
  if v_all_refunded then
    v_round := v_sale.grand_total - v_sale.refunded_total - v_total;
    if abs(v_round) >= 1 then
      raise exception using errcode = 'XX000', message = 'REFUND_INCONSISTENT',
        detail = 'Refund total does not reconcile with the bill total.';
    end if;
  end if;

  return jsonb_build_object('lines', v_lines, 'amount', v_total + v_round, 'taxable_value', t_taxable,
    'cgst_amount', t_cgst, 'sgst_amount', t_sgst, 'igst_amount', t_igst, 'round_off', v_round,
    'completes_sale', coalesce(v_all_refunded, false));
end;
$$;

create or replace function public.execute_refund(
  p_sale_id uuid, p_items jsonb, p_reason text, p_refund_method text, p_requested_by uuid, p_approval_id uuid
) returns public.refunds
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_executor uuid := auth.uid();
  v_sale public.sales;
  v_biz public.business_profiles;
  v_pm public.payment_methods;
  v_calc jsonb;
  v_line jsonb;
  v_row public.refunds;
  v_cn text;
  v_type public.movement_type;
  v_bucket public.stock_bucket;
  v_sale_mov public.inventory_movements;
  v_track boolean;
begin
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Sale not found.';
  end if;
  if v_sale.status not in ('completed', 'partially_refunded') then
    raise exception using errcode = '55000', message = 'NOT_REFUNDABLE', detail = format('Sale is %s.', v_sale.status);
  end if;
  v_pm := public.resolve_refund_method(v_sale.tenant_id, p_refund_method);
  select * into v_biz from public.business_profiles where tenant_id = v_sale.tenant_id;
  v_calc := public.compute_refund(p_sale_id, p_items);

  perform public.lock_inventory_rows(v_sale.location_id,
    array(select (l ->> 'product_id')::uuid from jsonb_array_elements(v_calc -> 'lines') l
          where l ->> 'disposition' <> 'not_returned'));

  v_cn := public.next_document_number(v_sale.tenant_id, 'credit_note', v_biz.credit_note_prefix);
  insert into public.refunds (tenant_id, sale_id, credit_note_number, reason, requested_by, approved_by, approval_request_id,
    refund_method_code, refund_method_kind, amount, taxable_value, cgst_amount, sgst_amount, igst_amount, round_off,
    shift_id, created_by)
  values (v_sale.tenant_id, v_sale.id, v_cn, p_reason, p_requested_by,
    case when p_approval_id is not null then v_executor end, p_approval_id, v_pm.code, v_pm.kind,
    (v_calc ->> 'amount')::numeric, (v_calc ->> 'taxable_value')::numeric, (v_calc ->> 'cgst_amount')::numeric,
    (v_calc ->> 'sgst_amount')::numeric, (v_calc ->> 'igst_amount')::numeric, (v_calc ->> 'round_off')::numeric,
    case when v_pm.kind = 'cash' then public.reversal_payout_shift(v_sale.tenant_id, p_requested_by, v_executor) end,
    v_executor)
  returning * into v_row;

  perform set_config('app.reversal_in_progress', 'on', true);
  for v_line in select * from jsonb_array_elements(v_calc -> 'lines') loop
    insert into public.refund_items (tenant_id, refund_id, sale_item_id, quantity, disposition, amount, taxable_value,
                                     cgst_amount, sgst_amount, igst_amount)
    values (v_sale.tenant_id, v_row.id, (v_line ->> 'sale_item_id')::uuid, (v_line ->> 'quantity')::numeric,
            v_line ->> 'disposition', (v_line ->> 'amount')::numeric, (v_line ->> 'taxable_value')::numeric,
            (v_line ->> 'cgst_amount')::numeric, (v_line ->> 'sgst_amount')::numeric, (v_line ->> 'igst_amount')::numeric);
    update public.sale_items set returned_qty = returned_qty + (v_line ->> 'quantity')::numeric
    where id = (v_line ->> 'sale_item_id')::uuid;

    if v_line ->> 'disposition' <> 'not_returned' then
      -- Only goods that were deducted from stock go back into stock.
      select * into v_sale_mov from public.inventory_movements
      where sale_item_id = (v_line ->> 'sale_item_id')::uuid and movement_type = 'sale';
      v_track := found;
      if v_track then
        v_type := case v_line ->> 'disposition'
                    when 'restock' then 'customer_return_restock'
                    when 'damaged' then 'customer_return_damaged'
                    else 'customer_return_inspection' end;
        v_bucket := case v_line ->> 'disposition'
                    when 'restock' then 'on_hand'
                    when 'damaged' then 'damaged'
                    else 'pending_inspection' end;
        perform public.apply_stock_movement(
          v_sale.tenant_id, v_sale.location_id, (v_line ->> 'product_id')::uuid, v_type, v_bucket,
          (v_line ->> 'quantity')::numeric,
          p_reference_type => 'refund', p_reference_id => v_row.id, p_reference_number => v_cn,
          p_sale_id => v_sale.id, p_sale_item_id => (v_line ->> 'sale_item_id')::uuid,
          p_approval_request_id => p_approval_id, p_reason => p_reason, p_unit_cost => v_sale_mov.unit_cost);
      end if;
    end if;
  end loop;

  update public.sales set
    refunded_total = refunded_total + v_row.amount,
    status = case when (v_calc ->> 'completes_sale')::boolean then 'refunded' else 'partially_refunded' end
  where id = v_sale.id;
  perform set_config('app.reversal_in_progress', 'off', true);

  perform public.write_audit(v_sale.tenant_id, 'sale.refund', 'refunds', v_row.id::text, null, to_jsonb(v_row),
    jsonb_build_object('sale_id', v_sale.id, 'invoice_number', v_sale.invoice_number, 'items', v_calc -> 'lines',
                       'approval_request_id', p_approval_id));
  return v_row;
end;
$$;

-- Preview a refund (amounts) without executing it.
create or replace function public.refund_preview(p_sale_id uuid, p_items jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('refunds.request');
  if not public.can_view_sale(p_sale_id) then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Sale not found.';
  end if;
  return public.compute_refund(p_sale_id, p_items);
end;
$$;

create or replace function public.refund_request(p_sale_id uuid, p_items jsonb, p_reason text, p_refund_method text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('refunds.request');
  v_sale public.sales;
  v_calc jsonb;
  v_req public.approval_requests;
  v_row public.refunds;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'A reason is required.';
  end if;
  if not public.can_view_sale(p_sale_id) then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Sale not found.';
  end if;
  select * into v_sale from public.sales where id = p_sale_id;
  if v_sale.status not in ('completed', 'partially_refunded') then
    raise exception using errcode = '55000', message = 'NOT_REFUNDABLE', detail = format('Sale is %s.', v_sale.status);
  end if;
  perform public.resolve_refund_method(v_user.tenant_id, p_refund_method);
  v_calc := public.compute_refund(p_sale_id, p_items);

  if public.can_execute_reversal((v_calc ->> 'amount')::numeric) then
    v_row := public.execute_refund(p_sale_id, p_items, trim(p_reason), p_refund_method, v_user.id, null);
    return jsonb_build_object('status', 'executed', 'refund', to_jsonb(v_row));
  end if;
  v_req := public.create_approval_request('refund', p_reason, 'sale', p_sale_id,
    jsonb_build_object('sale_id', p_sale_id, 'invoice_number', v_sale.invoice_number, 'items', p_items,
                       'refund_method', p_refund_method, 'preview', v_calc),
    (v_calc ->> 'amount')::numeric);
  return jsonb_build_object('status', 'pending_approval', 'approval_request', to_jsonb(v_req));
end;
$$;

create or replace function public.approval_apply_refund(p_req public.approval_requests)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.refunds;
begin
  -- Re-validated at execution time (quantities may have changed since the request).
  v_row := public.execute_refund((p_req.payload ->> 'sale_id')::uuid, p_req.payload -> 'items', p_req.reason,
    p_req.payload ->> 'refund_method', p_req.requested_by, p_req.id);
  return jsonb_build_object('refund_id', v_row.id, 'credit_note_number', v_row.credit_note_number, 'amount', v_row.amount);
end;
$$;

-- Discount approval request (cashier asks before completing a bill).
create or replace function public.discount_request(p_max_discount_amount numeric, p_reason text, p_cart_summary jsonb default '{}')
returns public.approval_requests
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('sales.create');
  if p_max_discount_amount is null or p_max_discount_amount <= 0 then
    raise exception using errcode = '22023', message = 'INVALID_AMOUNT', detail = 'Discount amount must be positive.';
  end if;
  return public.create_approval_request('discount', p_reason, null, null,
    jsonb_build_object('max_discount_amount', round(p_max_discount_amount, 2), 'cart', coalesce(p_cart_summary, '{}')),
    round(p_max_discount_amount, 2));
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.cancellations enable row level security;
alter table public.refunds       enable row level security;
alter table public.refund_items  enable row level security;

create policy cancellations_select on public.cancellations for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and public.can_view_sale(sale_id));
create policy refunds_select on public.refunds for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and public.can_view_sale(sale_id));
create policy refund_items_select on public.refund_items for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and exists (select 1 from public.refunds r where r.id = refund_id));

grant select on public.cancellations, public.refunds, public.refund_items to authenticated;
grant execute on function public.sale_cancel(uuid, text, text), public.refund_preview(uuid, jsonb),
                          public.refund_request(uuid, jsonb, text, text),
                          public.discount_request(numeric, text, jsonb)
  to authenticated;

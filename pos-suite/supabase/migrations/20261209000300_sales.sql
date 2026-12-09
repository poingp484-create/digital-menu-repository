-- =============================================================================
-- 0300 SALES — payment methods, shifts, sales, sale_items, payments,
-- server-authoritative GST calculation and the atomic pos_create_sale().
-- Owned by the POS application. Inventory app reads sales/sale_items.
-- =============================================================================

create table public.payment_methods (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id),
  code                text not null check (code ~ '^[a-z0-9_]{2,20}$'),
  name                text not null check (length(trim(name)) between 1 and 40),
  kind                text not null check (kind in ('cash', 'upi', 'card', 'other')),
  requires_reference  boolean not null default false,
  active              boolean not null default true,
  sort_order          integer not null default 0,
  created_at          timestamptz not null default now(),
  unique (tenant_id, code)
);
create trigger audit_payment_methods after insert or update on public.payment_methods
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Shifts. One open shift per user and per register.
-- ---------------------------------------------------------------------------
create table public.shifts (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id),
  location_id        uuid not null,
  register_id        uuid,
  user_id            uuid not null,
  status             text not null default 'open' check (status in ('open', 'closed')),
  opening_cash       numeric(14,2) not null check (opening_cash >= 0),
  opened_at          timestamptz not null default now(),
  closed_at          timestamptz,
  closing_note       text,
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references public.users (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  foreign key (tenant_id, register_id) references public.registers (tenant_id, id),
  check ((status = 'closed') = (closed_at is not null))
);
create unique index shifts_one_open_per_user on public.shifts (user_id) where status = 'open';
create unique index shifts_one_open_per_register on public.shifts (register_id) where status = 'open' and register_id is not null;
create index shifts_tenant_time on public.shifts (tenant_id, opened_at desc);
create trigger shifts_identity before update on public.shifts
  for each row execute function public.forbid_identity_change();
create trigger shifts_no_delete before delete on public.shifts
  for each row execute function public.forbid_mutation();
create trigger audit_shifts after insert or update on public.shifts
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Sales (completed bills). Never deleted; only status / refunded_total change,
-- and only through the cancellation and refund functions.
-- ---------------------------------------------------------------------------
create table public.sales (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references public.tenants(id),
  location_id               uuid not null,
  register_id               uuid,
  shift_id                  uuid,
  cashier_id                uuid not null,
  invoice_number            text not null,
  client_txn_id             uuid not null,                 -- idempotency key from the device
  document_type             text not null check (document_type in ('tax_invoice', 'bill_of_supply')),
  status                    text not null default 'completed'
                            check (status in ('completed', 'cancelled', 'partially_refunded', 'refunded')),
  customer_name             text not null default '',
  customer_phone            text not null default '',
  customer_gstin            text check (customer_gstin is null or customer_gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  place_of_supply           text not null check (place_of_supply ~ '^[0-9]{2}$'),
  is_inter_state            boolean not null,
  gross_total               numeric(14,2) not null check (gross_total >= 0),
  line_discount_total       numeric(14,2) not null check (line_discount_total >= 0),
  bill_discount_type        text check (bill_discount_type in ('amount', 'percent')),
  bill_discount_value       numeric(14,2) not null default 0 check (bill_discount_value >= 0),
  bill_discount_amount      numeric(14,2) not null check (bill_discount_amount >= 0),
  discount_total            numeric(14,2) not null check (discount_total >= 0),
  taxable_total             numeric(14,2) not null check (taxable_total >= 0),
  cgst_total                numeric(14,2) not null check (cgst_total >= 0),
  sgst_total                numeric(14,2) not null check (sgst_total >= 0),
  igst_total                numeric(14,2) not null check (igst_total >= 0),
  tax_total                 numeric(14,2) not null check (tax_total >= 0),
  round_off                 numeric(14,2) not null check (round_off > -1 and round_off < 1),
  grand_total               numeric(14,2) not null check (grand_total >= 0),
  amount_paid               numeric(14,2) not null check (amount_paid >= 0),
  change_given              numeric(14,2) not null default 0 check (change_given >= 0),
  refunded_total            numeric(14,2) not null default 0 check (refunded_total >= 0),
  notes                     text not null default '',
  source                    text not null default 'online' check (source in ('online', 'offline')),
  device_id                 text,
  sold_at                   timestamptz not null default now(),   -- business time of the sale
  client_created_at         timestamptz,                          -- device clock (offline)
  synced_after_shift_close  boolean not null default false,
  discount_approval_id      uuid references public.approval_requests(id),
  created_at                timestamptz not null default now(),   -- server confirmation time
  unique (tenant_id, invoice_number),
  unique (tenant_id, client_txn_id),
  unique (tenant_id, id),
  foreign key (tenant_id, cashier_id) references public.users (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  foreign key (tenant_id, register_id) references public.registers (tenant_id, id),
  foreign key (tenant_id, shift_id) references public.shifts (tenant_id, id),
  check (refunded_total <= grand_total),
  check (amount_paid = grand_total),
  check (grand_total = taxable_total + tax_total + round_off),
  check (tax_total = cgst_total + sgst_total + igst_total),
  check (discount_total = line_discount_total + bill_discount_amount)
);
create index sales_tenant_sold_at on public.sales (tenant_id, sold_at desc);
create index sales_cashier_sold_at on public.sales (tenant_id, cashier_id, sold_at desc);
create index sales_shift on public.sales (shift_id);
create index sales_status on public.sales (tenant_id, status);

create table public.sale_items (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null,
  sale_id              uuid not null,
  line_no              integer not null check (line_no > 0),
  product_id           uuid not null,
  sku                  text not null,
  product_name         text not null,
  hsn_sac              text,
  unit                 text not null,
  quantity             numeric(14,3) not null check (quantity > 0),
  unit_price           numeric(14,2) not null check (unit_price >= 0),  -- price at time of sale
  price_includes_tax   boolean not null,
  gst_rate             numeric(5,2) not null,
  gross_amount         numeric(14,2) not null,
  line_discount        numeric(14,2) not null check (line_discount >= 0),
  bill_discount_share  numeric(14,2) not null check (bill_discount_share >= 0),
  taxable_value        numeric(14,2) not null check (taxable_value >= 0),
  cgst_amount          numeric(14,2) not null check (cgst_amount >= 0),
  sgst_amount          numeric(14,2) not null check (sgst_amount >= 0),
  igst_amount          numeric(14,2) not null check (igst_amount >= 0),
  tax_amount           numeric(14,2) not null check (tax_amount >= 0),
  line_total           numeric(14,2) not null check (line_total >= 0),
  returned_qty         numeric(14,3) not null default 0 check (returned_qty >= 0),
  price_source         text not null default 'catalog' check (price_source in ('catalog', 'offline_client')),
  unique (sale_id, line_no),
  unique (tenant_id, id),
  foreign key (tenant_id, sale_id) references public.sales (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  check (returned_qty <= quantity),
  check (line_total = taxable_value + tax_amount),
  check (tax_amount = cgst_amount + sgst_amount + igst_amount),
  check (gross_amount - line_discount - bill_discount_share >= 0)
);
create index sale_items_sale on public.sale_items (sale_id);
create index sale_items_product on public.sale_items (tenant_id, product_id);

alter table public.inventory_movements
  add constraint inventory_movements_sale_fk foreign key (tenant_id, sale_id) references public.sales (tenant_id, id),
  add constraint inventory_movements_sale_item_fk foreign key (tenant_id, sale_item_id) references public.sale_items (tenant_id, id);

create table public.payments (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  sale_id       uuid not null,
  method_code   text not null,
  method_kind   text not null check (method_kind in ('cash', 'upi', 'card', 'other')),
  amount        numeric(14,2) not null check (amount > 0),   -- applied to the bill
  tendered      numeric(14,2),                               -- cash handed over
  change_given  numeric(14,2) not null default 0 check (change_given >= 0),
  reference     text not null default '',
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, sale_id) references public.sales (tenant_id, id),
  check (tendered is null or tendered = amount + change_given),
  check (method_kind = 'cash' or change_given = 0)
);
create index payments_sale on public.payments (sale_id);
create index payments_tenant_kind on public.payments (tenant_id, method_kind, created_at);

-- Completed financial rows are immutable. Only the reversal functions may change
-- sales.status / sales.refunded_total / sale_items.returned_qty (they set a flag).
create or replace function public.guard_sales_update()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('app.reversal_in_progress', true), '') <> 'on' then
    raise exception using errcode = '42501', message = 'IMMUTABLE_FINANCIAL_RECORD',
      detail = format('%s rows can only change through cancellation or refund.', tg_table_name);
  end if;
  if tg_table_name = 'sales' then
    if (to_jsonb(new) - 'status' - 'refunded_total') <> (to_jsonb(old) - 'status' - 'refunded_total') then
      raise exception using errcode = '42501', message = 'IMMUTABLE_FINANCIAL_RECORD',
        detail = 'Only status and refunded_total of a sale can change.';
    end if;
  elsif tg_table_name = 'sale_items' then
    if (to_jsonb(new) - 'returned_qty') <> (to_jsonb(old) - 'returned_qty') then
      raise exception using errcode = '42501', message = 'IMMUTABLE_FINANCIAL_RECORD',
        detail = 'Only returned_qty of a sale item can change.';
    end if;
  end if;
  return new;
end;
$$;
create trigger sales_guard_update before update on public.sales
  for each row execute function public.guard_sales_update();
create trigger sale_items_guard_update before update on public.sale_items
  for each row execute function public.guard_sales_update();
create trigger sales_no_delete before delete on public.sales
  for each row execute function public.forbid_mutation();
create trigger sale_items_no_delete before delete on public.sale_items
  for each row execute function public.forbid_mutation();
create trigger payments_append_only before update or delete on public.payments
  for each row execute function public.forbid_mutation();
create trigger sales_no_truncate before truncate on public.sales
  for each statement execute function public.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Bill calculation. Pure function; packages/shared/src/tax.ts mirrors it exactly
-- and a parity test checks both produce identical results.
--
-- p_lines: [{unit_price, quantity, price_includes_tax, gst_rate,
--            discount_amount?, discount_percent?}]
-- Per line:  gross = round(price × qty, 2)
--            line_discount = percent ? round(gross × pct / 100, 2) : amount
--            net = gross − line_discount
-- Bill discount: amount, or round(Σnet × pct / 100, 2); allocated to lines in
--   proportion to net (round 2), rounding remainder to the largest line.
-- Tax (rate = 0 when tax disabled):
--   inclusive: taxable = round(amount × 100 / (100 + rate), 2); tax = amount − taxable
--   exclusive: taxable = amount; tax = round(amount × rate / 100, 2)
--   intra-state: cgst = round(tax / 2, 2), sgst = tax − cgst; inter-state: igst = tax
-- Grand total = Σ(taxable + tax), rounded to the rupee if enabled (round_off).
-- ---------------------------------------------------------------------------
create or replace function public.calc_bill(
  p_lines jsonb, p_bill_discount_type text, p_bill_discount_value numeric,
  p_inter_state boolean, p_tax_enabled boolean, p_round_to_rupee boolean
) returns jsonb
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  n int := jsonb_array_length(p_lines);
  i int;
  l jsonb;
  gross numeric[] := '{}';
  ldisc numeric[] := '{}';
  net numeric[] := '{}';
  alloc numeric[] := '{}';
  v_sum_net numeric := 0;
  v_bd numeric := 0;
  v_alloc_sum numeric := 0;
  v_max_idx int := 1;
  v_price numeric; v_qty numeric; v_pct numeric; v_amt numeric; v_rate numeric;
  v_amount numeric; v_taxable numeric; v_tax numeric; v_cgst numeric; v_sgst numeric; v_igst numeric;
  out_lines jsonb := '[]';
  t_gross numeric := 0; t_ldisc numeric := 0; t_taxable numeric := 0;
  t_cgst numeric := 0; t_sgst numeric := 0; t_igst numeric := 0; t_raw numeric := 0;
  v_grand numeric;
begin
  if n is null or n = 0 then
    raise exception using errcode = '22023', message = 'EMPTY_CART', detail = 'A bill needs at least one item.';
  end if;
  for i in 1..n loop
    l := p_lines -> (i - 1);
    v_price := (l ->> 'unit_price')::numeric;
    v_qty := (l ->> 'quantity')::numeric;
    if v_price is null or v_price < 0 or v_qty is null or v_qty <= 0 then
      raise exception using errcode = '22023', message = 'INVALID_LINE', detail = format('Line %s has an invalid price or quantity.', i);
    end if;
    gross[i] := round(v_price * v_qty, 2);
    v_pct := nullif(l ->> 'discount_percent', '')::numeric;
    v_amt := coalesce(nullif(l ->> 'discount_amount', '')::numeric, 0);
    if v_pct is not null and v_pct <> 0 then
      if v_pct < 0 or v_pct > 100 then
        raise exception using errcode = '22023', message = 'INVALID_DISCOUNT', detail = format('Line %s discount %% must be 0–100.', i);
      end if;
      ldisc[i] := round(gross[i] * v_pct / 100, 2);
    else
      if v_amt < 0 or v_amt <> round(v_amt, 2) then
        raise exception using errcode = '22023', message = 'INVALID_DISCOUNT', detail = format('Line %s discount is invalid.', i);
      end if;
      ldisc[i] := v_amt;
    end if;
    if ldisc[i] > gross[i] then
      raise exception using errcode = '22023', message = 'INVALID_DISCOUNT', detail = format('Line %s discount exceeds the line amount.', i);
    end if;
    net[i] := gross[i] - ldisc[i];
    v_sum_net := v_sum_net + net[i];
    if net[i] > net[v_max_idx] then v_max_idx := i; end if;
  end loop;

  if coalesce(p_bill_discount_value, 0) <> 0 then
    if p_bill_discount_value < 0 then
      raise exception using errcode = '22023', message = 'INVALID_DISCOUNT', detail = 'Bill discount cannot be negative.';
    end if;
    if p_bill_discount_type = 'percent' then
      if p_bill_discount_value > 100 then
        raise exception using errcode = '22023', message = 'INVALID_DISCOUNT', detail = 'Bill discount % must be 0–100.';
      end if;
      v_bd := round(v_sum_net * p_bill_discount_value / 100, 2);
    elsif p_bill_discount_type = 'amount' then
      if p_bill_discount_value <> round(p_bill_discount_value, 2) then
        raise exception using errcode = '22023', message = 'INVALID_DISCOUNT', detail = 'Bill discount has more than 2 decimals.';
      end if;
      v_bd := p_bill_discount_value;
    else
      raise exception using errcode = '22023', message = 'INVALID_DISCOUNT', detail = 'Bill discount type must be amount or percent.';
    end if;
  end if;
  if v_bd > v_sum_net then
    raise exception using errcode = '22023', message = 'INVALID_DISCOUNT', detail = 'Bill discount exceeds the bill amount.';
  end if;

  for i in 1..n loop
    alloc[i] := case when v_sum_net > 0 then round(v_bd * net[i] / v_sum_net, 2) else 0 end;
    v_alloc_sum := v_alloc_sum + alloc[i];
  end loop;
  alloc[v_max_idx] := alloc[v_max_idx] + (v_bd - v_alloc_sum);

  for i in 1..n loop
    l := p_lines -> (i - 1);
    v_rate := case when p_tax_enabled then coalesce((l ->> 'gst_rate')::numeric, 0) else 0 end;
    v_amount := net[i] - alloc[i];
    if coalesce((l ->> 'price_includes_tax')::boolean, true) then
      v_taxable := round(v_amount * 100 / (100 + v_rate), 2);
      v_tax := v_amount - v_taxable;
    else
      v_taxable := v_amount;
      v_tax := round(v_amount * v_rate / 100, 2);
    end if;
    if p_inter_state then
      v_igst := v_tax; v_cgst := 0; v_sgst := 0;
    else
      v_igst := 0; v_cgst := round(v_tax / 2, 2); v_sgst := v_tax - v_cgst;
    end if;
    out_lines := out_lines || jsonb_build_object(
      'gross_amount', gross[i], 'line_discount', ldisc[i], 'bill_discount_share', alloc[i],
      'taxable_value', v_taxable, 'gst_rate', v_rate, 'cgst_amount', v_cgst, 'sgst_amount', v_sgst,
      'igst_amount', v_igst, 'tax_amount', v_tax, 'line_total', v_taxable + v_tax);
    t_gross := t_gross + gross[i]; t_ldisc := t_ldisc + ldisc[i]; t_taxable := t_taxable + v_taxable;
    t_cgst := t_cgst + v_cgst; t_sgst := t_sgst + v_sgst; t_igst := t_igst + v_igst;
    t_raw := t_raw + v_taxable + v_tax;
  end loop;

  v_grand := case when p_round_to_rupee then round(t_raw, 0) else t_raw end;
  return jsonb_build_object(
    'lines', out_lines,
    'gross_total', t_gross, 'line_discount_total', t_ldisc, 'bill_discount_amount', v_bd,
    'discount_total', t_ldisc + v_bd, 'taxable_total', t_taxable,
    'cgst_total', t_cgst, 'sgst_total', t_sgst, 'igst_total', t_igst, 'tax_total', t_cgst + t_sgst + t_igst,
    'round_off', v_grand - t_raw, 'grand_total', v_grand);
end;
$$;

-- ---------------------------------------------------------------------------
-- Visibility helper for sale-related rows.
-- ---------------------------------------------------------------------------
create or replace function public.can_view_sale(p_sale_id uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.sales s
    where s.id = p_sale_id and s.tenant_id = public.current_tenant_id()
      and (public.has_permission('sales.view_all')
           or (s.cashier_id = auth.uid() and public.has_permission('sales.view_own')))
  )
$$;

-- Full invoice document (sale + lines + payments + business + cashier).
create or replace function public.sale_document(p_sale_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_doc jsonb;
begin
  if not public.can_view_sale(p_sale_id) then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Sale not found.';
  end if;
  select jsonb_build_object(
    'sale', to_jsonb(s),
    'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.line_no), '[]') from public.sale_items i where i.sale_id = s.id),
    'payments', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at, p.id), '[]') from public.payments p where p.sale_id = s.id),
    'business', (select to_jsonb(b) from public.business_profiles b where b.tenant_id = s.tenant_id),
    'cashier', (select jsonb_build_object('id', u.id, 'full_name', u.full_name, 'employee_code', u.employee_code)
                from public.users u where u.id = s.cashier_id))
  into v_doc
  from public.sales s where s.id = p_sale_id;
  return v_doc;
end;
$$;

-- ---------------------------------------------------------------------------
-- pos_create_sale: THE way a bill is created. One transaction:
-- validate → lock stock → compute → number → insert sale/items/payments →
-- deduct stock + ledger → audit. Any error rolls everything back.
--
-- Payload:
-- { client_txn_id: uuid, register_id?: uuid, location_id?: uuid,
--   items: [{product_id, quantity, discount_amount?, discount_percent?, unit_price?}],
--   bill_discount?: {type: 'amount'|'percent', value},
--   payments: [{method: code, amount, tendered?, reference?}],
--   customer?: {name, phone, gstin, state_code}, notes?, discount_approval_id?,
--   offline?: {device_id, created_at, shift_id} }
-- ---------------------------------------------------------------------------
create or replace function public.pos_create_sale(p_payload jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('sales.create');
  v_settings public.tenant_settings;
  v_biz public.business_profiles;
  v_txn uuid;
  v_existing public.sales;
  v_is_offline boolean := p_payload ? 'offline' and jsonb_typeof(p_payload -> 'offline') = 'object';
  v_location uuid;
  v_register uuid;
  v_shift public.shifts;
  v_shift_id uuid;
  v_late boolean := false;
  v_items jsonb := coalesce(p_payload -> 'items', '[]');
  v_n int;
  v_item jsonb;
  v_prod public.products;
  v_calc_lines jsonb := '[]';
  v_meta jsonb := '[]';
  v_calc jsonb;
  v_line jsonb;
  v_need record;
  v_inv public.inventory;
  v_pos text;
  v_customer_gstin text;
  v_inter boolean;
  v_tax_enabled boolean;
  v_bd_type text;
  v_bd_value numeric;
  v_disc_pct numeric;
  v_approval public.approval_requests;
  v_pay jsonb;
  v_pm public.payment_methods;
  v_pay_total numeric := 0;
  v_change_total numeric := 0;
  v_amount numeric;
  v_tendered numeric;
  v_change numeric;
  v_sale public.sales;
  v_item_id uuid;
  v_price numeric;
  v_price_source text;
  v_price_mismatch boolean := false;
  v_sold_at timestamptz := now();
  v_client_at timestamptz;
  i int;
  v_stock jsonb := '[]';
begin
  -- 1. Idempotency ------------------------------------------------------------
  begin
    v_txn := (p_payload ->> 'client_txn_id')::uuid;
  exception when others then
    v_txn := null;
  end;
  if v_txn is null then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'client_txn_id (uuid) is required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user.tenant_id::text || ':' || v_txn::text, 0));
  select * into v_existing from public.sales where tenant_id = v_user.tenant_id and client_txn_id = v_txn;
  if found then
    if v_existing.cashier_id <> v_user.id then
      raise exception using errcode = '23505', message = 'DUPLICATE_TRANSACTION_ID',
        detail = 'This transaction id belongs to another user.';
    end if;
    return jsonb_build_object('replayed', true, 'document', public.sale_document(v_existing.id), 'stock', '[]'::jsonb);
  end if;

  select * into v_settings from public.tenant_settings where tenant_id = v_user.tenant_id;
  select * into v_biz from public.business_profiles where tenant_id = v_user.tenant_id;

  if v_is_offline and not v_settings.offline_billing_enabled then
    raise exception using errcode = '42501', message = 'OFFLINE_DISABLED', detail = 'Offline billing is disabled for this business.';
  end if;

  -- 2. Location, register, shift ---------------------------------------------
  v_register := nullif(p_payload ->> 'register_id', '')::uuid;
  if v_register is not null then
    select location_id into v_location from public.registers
    where id = v_register and tenant_id = v_user.tenant_id and active;
    if not found then
      raise exception using errcode = '22023', message = 'INVALID_REGISTER', detail = 'Register not found or inactive.';
    end if;
  else
    v_location := nullif(p_payload ->> 'location_id', '')::uuid;
    if v_location is null then
      select id into v_location from public.locations where tenant_id = v_user.tenant_id and is_default;
    end if;
  end if;
  perform 1 from public.locations where id = v_location and tenant_id = v_user.tenant_id and active;
  if not found then
    raise exception using errcode = '22023', message = 'INVALID_LOCATION', detail = 'Location not found or inactive.';
  end if;

  if v_is_offline then
    v_shift_id := nullif(p_payload -> 'offline' ->> 'shift_id', '')::uuid;
    if v_shift_id is not null then
      select * into v_shift from public.shifts where id = v_shift_id and tenant_id = v_user.tenant_id and user_id = v_user.id;
      if not found then
        raise exception using errcode = '22023', message = 'INVALID_SHIFT', detail = 'Offline sale refers to an unknown shift.';
      end if;
      v_late := v_shift.status = 'closed';
    end if;
    begin
      v_client_at := (p_payload -> 'offline' ->> 'created_at')::timestamptz;
    exception when others then
      v_client_at := null;
    end;
    -- Accept the device time as the sale time only if plausible (≤ 5 min in the future, ≤ 7 days old).
    if v_client_at is not null and v_client_at <= now() + interval '5 minutes' and v_client_at >= now() - interval '7 days' then
      v_sold_at := least(v_client_at, now());
    end if;
  else
    select * into v_shift from public.shifts where user_id = v_user.id and status = 'open';
    if found then
      v_shift_id := v_shift.id;
      if v_register is null then v_register := v_shift.register_id; end if;
    elsif v_settings.require_shift_for_billing then
      raise exception using errcode = '55000', message = 'SHIFT_REQUIRED', detail = 'Start a shift before billing.';
    end if;
  end if;

  -- 3. Items: load products, build calculation lines -----------------------
  if jsonb_typeof(v_items) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'items must be an array.';
  end if;
  v_n := jsonb_array_length(v_items);
  if v_n = 0 then
    raise exception using errcode = '22023', message = 'EMPTY_CART', detail = 'A bill needs at least one item.';
  end if;
  if v_n > 500 then
    raise exception using errcode = '22023', message = 'TOO_MANY_LINES', detail = 'At most 500 lines per bill.';
  end if;

  -- Lock stock rows for every tracked product in the cart, ordered by product id.
  perform public.lock_inventory_rows(v_location,
    array(select distinct (x ->> 'product_id')::uuid from jsonb_array_elements(v_items) x));

  for i in 0..v_n - 1 loop
    v_item := v_items -> i;
    select * into v_prod from public.products
    where id = (v_item ->> 'product_id')::uuid and tenant_id = v_user.tenant_id;
    if not found then
      raise exception using errcode = '22023', message = 'UNKNOWN_PRODUCT',
        detail = json_build_object('line', i + 1, 'product_id', v_item ->> 'product_id')::text;
    end if;
    if v_prod.status <> 'active' and not v_is_offline then
      raise exception using errcode = '22023', message = 'PRODUCT_INACTIVE',
        detail = json_build_object('line', i + 1, 'sku', v_prod.sku)::text;
    end if;
    if (v_item ->> 'quantity')::numeric is null or (v_item ->> 'quantity')::numeric <= 0
       or (v_item ->> 'quantity')::numeric <> round((v_item ->> 'quantity')::numeric, 3)
       or (not v_prod.allow_fractional_qty and (v_item ->> 'quantity')::numeric <> trunc((v_item ->> 'quantity')::numeric)) then
      raise exception using errcode = '22023', message = 'INVALID_QUANTITY',
        detail = json_build_object('line', i + 1, 'sku', v_prod.sku)::text;
    end if;

    v_price := v_prod.selling_price;
    v_price_source := 'catalog';
    if v_is_offline and v_item ? 'unit_price' and (v_item ->> 'unit_price')::numeric is distinct from v_prod.selling_price then
      -- The customer already paid the price shown offline; keep it, but flag it.
      v_price := round((v_item ->> 'unit_price')::numeric, 2);
      if v_price < 0 then
        raise exception using errcode = '22023', message = 'INVALID_LINE', detail = 'Negative price.';
      end if;
      v_price_source := 'offline_client';
      v_price_mismatch := true;
    end if;

    v_calc_lines := v_calc_lines || jsonb_build_object(
      'unit_price', v_price, 'quantity', (v_item ->> 'quantity')::numeric,
      'price_includes_tax', v_prod.price_includes_tax, 'gst_rate', v_prod.gst_rate,
      'discount_amount', coalesce(v_item -> 'discount_amount', '0'::jsonb),
      'discount_percent', v_item -> 'discount_percent');
    v_meta := v_meta || jsonb_build_object(
      'product_id', v_prod.id, 'sku', v_prod.sku, 'name', v_prod.name, 'hsn_sac', v_prod.hsn_sac,
      'unit', v_prod.unit, 'unit_price', v_price, 'price_includes_tax', v_prod.price_includes_tax,
      'track_inventory', v_prod.track_inventory, 'quantity', (v_item ->> 'quantity')::numeric,
      'price_source', v_price_source);
  end loop;

  -- 4. Stock availability (aggregated per product) -------------------------
  for v_need in
    select (m ->> 'product_id')::uuid as product_id, min(m ->> 'sku') as sku, sum((m ->> 'quantity')::numeric) as qty
    from jsonb_array_elements(v_meta) m
    where (m ->> 'track_inventory')::boolean
    group by 1 order by 1
  loop
    select * into v_inv from public.inventory where location_id = v_location and product_id = v_need.product_id;
    if not found or v_inv.qty_available < v_need.qty then
      raise exception using errcode = 'P0001', message = 'INSUFFICIENT_STOCK',
        detail = json_build_object('product_id', v_need.product_id, 'sku', v_need.sku,
                                   'available', coalesce(v_inv.qty_available, 0), 'requested', v_need.qty)::text;
    end if;
  end loop;

  -- 5. Tax context and calculation ------------------------------------------
  v_customer_gstin := nullif(upper(trim(coalesce(p_payload -> 'customer' ->> 'gstin', ''))), '');
  if v_customer_gstin is not null and v_customer_gstin !~ '^[0-9]{2}[A-Z0-9]{13}$' then
    raise exception using errcode = '22023', message = 'INVALID_GSTIN', detail = 'Customer GSTIN format is invalid.';
  end if;
  v_pos := coalesce(nullif(p_payload -> 'customer' ->> 'state_code', ''), substr(v_customer_gstin, 1, 2), v_biz.state_code);
  if v_pos !~ '^[0-9]{2}$' then
    raise exception using errcode = '22023', message = 'INVALID_STATE_CODE', detail = 'Place of supply must be a 2-digit state code.';
  end if;
  v_tax_enabled := v_biz.gst_registered;
  v_inter := v_tax_enabled and v_pos <> v_biz.state_code;

  v_bd_type := nullif(p_payload -> 'bill_discount' ->> 'type', '');
  v_bd_value := coalesce(nullif(p_payload -> 'bill_discount' ->> 'value', '')::numeric, 0);
  v_calc := public.calc_bill(v_calc_lines, v_bd_type, v_bd_value, v_inter, v_tax_enabled, v_biz.round_to_rupee);

  -- 6. Discount threshold ----------------------------------------------------
  if (v_calc ->> 'gross_total')::numeric > 0 then
    v_disc_pct := (v_calc ->> 'discount_total')::numeric * 100 / (v_calc ->> 'gross_total')::numeric;
  else
    v_disc_pct := 0;
  end if;
  if v_disc_pct > v_settings.discount_approval_percent and not public.has_permission('sales.discount_override') then
    if nullif(p_payload ->> 'discount_approval_id', '') is null then
      raise exception using errcode = 'P0001', message = 'DISCOUNT_APPROVAL_REQUIRED',
        detail = json_build_object('discount_total', v_calc -> 'discount_total', 'discount_percent', round(v_disc_pct, 2),
                                   'threshold_percent', v_settings.discount_approval_percent)::text;
    end if;
    select * into v_approval from public.approval_requests
    where id = (p_payload ->> 'discount_approval_id')::uuid and tenant_id = v_user.tenant_id
      and type = 'discount' and requested_by = v_user.id
    for update;
    if not found or v_approval.status <> 'approved' or v_approval.consumed_at is not null
       or v_approval.created_at < now() - interval '1 day'
       or (v_calc ->> 'discount_total')::numeric > coalesce((v_approval.payload ->> 'max_discount_amount')::numeric, -1) then
      raise exception using errcode = 'P0001', message = 'DISCOUNT_APPROVAL_INVALID',
        detail = 'The discount approval is missing, already used, expired, or lower than this discount.';
    end if;
  end if;

  -- 7. Payments ------------------------------------------------------------
  if jsonb_typeof(coalesce(p_payload -> 'payments', '[]')) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'payments must be an array.';
  end if;
  for v_pay in select * from jsonb_array_elements(coalesce(p_payload -> 'payments', '[]')) loop
    select * into v_pm from public.payment_methods
    where tenant_id = v_user.tenant_id and code = v_pay ->> 'method' and active;
    if not found then
      raise exception using errcode = '22023', message = 'INVALID_PAYMENT_METHOD',
        detail = format('Payment method %s is not available.', v_pay ->> 'method');
    end if;
    v_amount := (v_pay ->> 'amount')::numeric;
    if v_amount is null or v_amount <= 0 or v_amount <> round(v_amount, 2) then
      raise exception using errcode = '22023', message = 'INVALID_PAYMENT_AMOUNT', detail = 'Payment amounts must be positive with at most 2 decimals.';
    end if;
    if v_pm.requires_reference and length(trim(coalesce(v_pay ->> 'reference', ''))) = 0 then
      raise exception using errcode = '22023', message = 'PAYMENT_REFERENCE_REQUIRED',
        detail = format('%s needs a transaction reference.', v_pm.name);
    end if;
    v_tendered := nullif(v_pay ->> 'tendered', '')::numeric;
    if v_pm.kind = 'cash' and v_tendered is not null then
      if v_tendered < v_amount then
        raise exception using errcode = '22023', message = 'INVALID_PAYMENT_AMOUNT', detail = 'Cash tendered is less than the amount.';
      end if;
      v_change_total := v_change_total + (v_tendered - v_amount);
    end if;
    v_pay_total := v_pay_total + v_amount;
  end loop;
  if v_pay_total <> (v_calc ->> 'grand_total')::numeric then
    raise exception using errcode = 'P0001', message = 'PAYMENT_MISMATCH',
      detail = json_build_object('payable', v_calc -> 'grand_total', 'paid', v_pay_total)::text;
  end if;

  -- 8. Insert sale ------------------------------------------------------------
  insert into public.sales (
    tenant_id, location_id, register_id, shift_id, cashier_id, invoice_number, client_txn_id, document_type,
    customer_name, customer_phone, customer_gstin, place_of_supply, is_inter_state,
    gross_total, line_discount_total, bill_discount_type, bill_discount_value, bill_discount_amount, discount_total,
    taxable_total, cgst_total, sgst_total, igst_total, tax_total, round_off, grand_total, amount_paid, change_given,
    notes, source, device_id, sold_at, client_created_at, synced_after_shift_close, discount_approval_id)
  values (
    v_user.tenant_id, v_location, v_register, v_shift_id, v_user.id,
    public.next_document_number(v_user.tenant_id, 'invoice', v_biz.invoice_prefix), v_txn,
    case when v_tax_enabled then 'tax_invoice' else 'bill_of_supply' end,
    left(trim(coalesce(p_payload -> 'customer' ->> 'name', '')), 120),
    left(trim(coalesce(p_payload -> 'customer' ->> 'phone', '')), 20),
    v_customer_gstin, v_pos, v_inter,
    (v_calc ->> 'gross_total')::numeric, (v_calc ->> 'line_discount_total')::numeric,
    case when v_bd_value <> 0 then v_bd_type end, v_bd_value, (v_calc ->> 'bill_discount_amount')::numeric,
    (v_calc ->> 'discount_total')::numeric, (v_calc ->> 'taxable_total')::numeric,
    (v_calc ->> 'cgst_total')::numeric, (v_calc ->> 'sgst_total')::numeric, (v_calc ->> 'igst_total')::numeric,
    (v_calc ->> 'tax_total')::numeric, (v_calc ->> 'round_off')::numeric, (v_calc ->> 'grand_total')::numeric,
    v_pay_total, v_change_total,
    left(coalesce(p_payload ->> 'notes', ''), 500),
    case when v_is_offline then 'offline' else 'online' end,
    left(p_payload -> 'offline' ->> 'device_id', 100),
    v_sold_at, v_client_at, v_late,
    case when v_approval.id is not null then v_approval.id end)
  returning * into v_sale;

  -- 9. Items + stock deduction -------------------------------------------------
  for i in 0..v_n - 1 loop
    v_line := v_calc -> 'lines' -> i;
    v_item := v_meta -> i;
    insert into public.sale_items (
      tenant_id, sale_id, line_no, product_id, sku, product_name, hsn_sac, unit, quantity, unit_price,
      price_includes_tax, gst_rate, gross_amount, line_discount, bill_discount_share, taxable_value,
      cgst_amount, sgst_amount, igst_amount, tax_amount, line_total, price_source)
    values (
      v_user.tenant_id, v_sale.id, i + 1, (v_item ->> 'product_id')::uuid, v_item ->> 'sku', v_item ->> 'name',
      v_item ->> 'hsn_sac', v_item ->> 'unit', (v_item ->> 'quantity')::numeric, (v_item ->> 'unit_price')::numeric,
      (v_item ->> 'price_includes_tax')::boolean, (v_line ->> 'gst_rate')::numeric,
      (v_line ->> 'gross_amount')::numeric, (v_line ->> 'line_discount')::numeric,
      (v_line ->> 'bill_discount_share')::numeric, (v_line ->> 'taxable_value')::numeric,
      (v_line ->> 'cgst_amount')::numeric, (v_line ->> 'sgst_amount')::numeric, (v_line ->> 'igst_amount')::numeric,
      (v_line ->> 'tax_amount')::numeric, (v_line ->> 'line_total')::numeric, v_item ->> 'price_source')
    returning id into v_item_id;

    if (v_item ->> 'track_inventory')::boolean then
      perform public.apply_stock_movement(
        v_user.tenant_id, v_location, (v_item ->> 'product_id')::uuid, 'sale', 'on_hand',
        -((v_item ->> 'quantity')::numeric),
        p_reference_type => 'sale', p_reference_id => v_sale.id, p_reference_number => v_sale.invoice_number,
        p_sale_id => v_sale.id, p_sale_item_id => v_item_id);
    end if;
  end loop;

  -- 10. Payments ---------------------------------------------------------------
  for v_pay in select * from jsonb_array_elements(coalesce(p_payload -> 'payments', '[]')) loop
    select * into v_pm from public.payment_methods where tenant_id = v_user.tenant_id and code = v_pay ->> 'method';
    v_amount := (v_pay ->> 'amount')::numeric;
    v_tendered := case when v_pm.kind = 'cash' then nullif(v_pay ->> 'tendered', '')::numeric end;
    v_change := case when v_tendered is not null then v_tendered - v_amount else 0 end;
    insert into public.payments (tenant_id, sale_id, method_code, method_kind, amount, tendered, change_given, reference)
    values (v_user.tenant_id, v_sale.id, v_pm.code, v_pm.kind, v_amount, v_tendered, v_change,
            left(trim(coalesce(v_pay ->> 'reference', '')), 80));
  end loop;

  -- 11. Approval consumption, alerts, audit -----------------------------------
  if v_approval.id is not null then
    update public.approval_requests set consumed_at = now(),
      result = jsonb_build_object('sale_id', v_sale.id, 'invoice_number', v_sale.invoice_number)
    where id = v_approval.id;
    insert into public.approval_actions (tenant_id, approval_request_id, action, actor_id, note)
    values (v_user.tenant_id, v_approval.id, 'consumed', v_user.id, v_sale.invoice_number);
  end if;
  if v_late then
    perform public.raise_alert(v_user.tenant_id, 'late_offline_sync', 'late_offline_sync:' || v_sale.id,
      'Offline bill synced after shift closed', format('Invoice %s (%s) belongs to a shift that was already reconciled.',
      v_sale.invoice_number, v_sale.grand_total), 'sale', v_sale.id, 'warning');
  end if;
  if v_price_mismatch then
    perform public.raise_alert(v_user.tenant_id, 'offline_price_mismatch', 'offline_price_mismatch:' || v_sale.id,
      'Offline bill used an outdated price', format('Invoice %s was billed offline at a price different from the current catalogue.',
      v_sale.invoice_number), 'sale', v_sale.id, 'warning');
  end if;
  perform public.write_audit(v_user.tenant_id, 'sale.create', 'sales', v_sale.id::text, null,
    jsonb_build_object('invoice_number', v_sale.invoice_number, 'grand_total', v_sale.grand_total,
                       'source', v_sale.source, 'client_txn_id', v_txn));

  select coalesce(jsonb_agg(jsonb_build_object('product_id', inv.product_id, 'qty_available', inv.qty_available)), '[]')
  into v_stock
  from public.inventory inv
  where inv.location_id = v_location
    and inv.product_id in (select (m ->> 'product_id')::uuid from jsonb_array_elements(v_meta) m);

  return jsonb_build_object('replayed', false, 'document', public.sale_document(v_sale.id), 'stock', v_stock);
end;
$$;

-- Records a rejected offline sale so it is never silently lost (called after a failed sync).
create table public.offline_sync_rejections (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id),
  user_id        uuid not null,
  client_txn_id  uuid not null,
  device_id      text,
  payload        jsonb not null,
  error_code     text not null,
  error_detail   text,
  status         text not null default 'open' check (status in ('open', 'resolved')),
  resolution     text,
  resolved_by    uuid,
  resolved_at    timestamptz,
  created_at     timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  attempts       integer not null default 1,
  unique (tenant_id, client_txn_id),
  foreign key (tenant_id, user_id) references public.users (tenant_id, id)
);

create or replace function public.pos_record_offline_rejection(p_payload jsonb, p_error_code text, p_error_detail text)
returns public.offline_sync_rejections
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('sales.create');
  v_row public.offline_sync_rejections;
  v_txn uuid := (p_payload ->> 'client_txn_id')::uuid;
begin
  if exists (select 1 from public.sales where tenant_id = v_user.tenant_id and client_txn_id = v_txn) then
    raise exception using errcode = '55000', message = 'ALREADY_SYNCED', detail = 'This transaction was confirmed by the server.';
  end if;
  insert into public.offline_sync_rejections (tenant_id, user_id, client_txn_id, device_id, payload, error_code, error_detail)
  values (v_user.tenant_id, v_user.id, v_txn, left(p_payload -> 'offline' ->> 'device_id', 100), p_payload,
          left(p_error_code, 60), left(p_error_detail, 2000))
  on conflict (tenant_id, client_txn_id) do update
    set error_code = excluded.error_code, error_detail = excluded.error_detail,
        payload = excluded.payload, last_seen_at = now(),
        attempts = public.offline_sync_rejections.attempts + 1
    where public.offline_sync_rejections.user_id = v_user.id
  returning * into v_row;
  if v_row.id is null then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED', detail = 'Transaction belongs to another user.';
  end if;
  perform public.raise_alert(v_user.tenant_id, 'offline_sync_rejected', 'offline_sync_rejected:' || v_txn,
    'Offline bill could not be synced', format('%s: %s', p_error_code, left(coalesce(p_error_detail, ''), 200)),
    'offline_sync_rejection', v_row.id, 'critical');
  return v_row;
end;
$$;

-- Admin marks a rejection resolved (e.g. after receiving stock and re-syncing, or
-- after recording the sale differently). The original payload is kept forever.
create or replace function public.pos_resolve_offline_rejection(p_id uuid, p_resolution text)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('sales.view_all');
begin
  if length(trim(coalesce(p_resolution, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Describe how it was resolved.';
  end if;
  update public.offline_sync_rejections set status = 'resolved', resolution = trim(p_resolution),
    resolved_by = v_user.id, resolved_at = now()
  where id = p_id and tenant_id = v_user.tenant_id and status = 'open';
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Open rejection not found.';
  end if;
  perform public.resolve_alert_key(v_user.tenant_id,
    'offline_sync_rejected:' || (select client_txn_id from public.offline_sync_rejections where id = p_id));
  perform public.write_audit(v_user.tenant_id, 'offline_rejection.resolve', 'offline_sync_rejections', p_id::text,
    null, jsonb_build_object('resolution', p_resolution));
end;
$$;

-- ---------------------------------------------------------------------------
-- Shift start (close + reconciliation are in 0400_cash_expenses).
-- ---------------------------------------------------------------------------
create or replace function public.shift_start(p_opening_cash numeric, p_register_id uuid default null)
returns public.shifts
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('shifts.own');
  v_location uuid;
  v_shift public.shifts;
begin
  if p_opening_cash is null or p_opening_cash < 0 or p_opening_cash <> round(p_opening_cash, 2) then
    raise exception using errcode = '22023', message = 'INVALID_AMOUNT', detail = 'Opening cash must be zero or more.';
  end if;
  if p_register_id is not null then
    select location_id into v_location from public.registers where id = p_register_id and tenant_id = v_user.tenant_id and active;
    if not found then
      raise exception using errcode = '22023', message = 'INVALID_REGISTER', detail = 'Register not found or inactive.';
    end if;
  else
    select id into v_location from public.locations where tenant_id = v_user.tenant_id and is_default;
  end if;
  begin
    insert into public.shifts (tenant_id, location_id, register_id, user_id, opening_cash)
    values (v_user.tenant_id, v_location, p_register_id, v_user.id, p_opening_cash)
    returning * into v_shift;
  exception when unique_violation then
    if exists (select 1 from public.shifts where user_id = v_user.id and status = 'open') then
      raise exception using errcode = '23505', message = 'SHIFT_ALREADY_OPEN', detail = 'You already have an open shift.';
    end if;
    raise exception using errcode = '23505', message = 'REGISTER_IN_USE', detail = 'Another shift is open on this register.';
  end;
  return v_shift;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.payment_methods         enable row level security;
alter table public.shifts                  enable row level security;
alter table public.sales                   enable row level security;
alter table public.sale_items              enable row level security;
alter table public.payments                enable row level security;
alter table public.offline_sync_rejections enable row level security;

create policy payment_methods_select on public.payment_methods for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy payment_methods_insert on public.payment_methods for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('settings.manage')));
create policy payment_methods_update on public.payment_methods for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('settings.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

create policy shifts_select on public.shifts for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (user_id = auth.uid() or (select public.has_permission('shifts.view_all'))));

create policy sales_select on public.sales for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('sales.view_all'))
              or (cashier_id = auth.uid() and (select public.has_permission('sales.view_own')))));
create policy sale_items_select on public.sale_items for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and public.can_view_sale(sale_id));
create policy payments_select on public.payments for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and public.can_view_sale(sale_id));

create policy offline_sync_rejections_select on public.offline_sync_rejections for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (user_id = auth.uid() or (select public.has_permission('sales.view_all'))));

grant select on public.payment_methods, public.shifts, public.sales, public.sale_items, public.payments,
                public.offline_sync_rejections to authenticated;
grant insert (tenant_id, code, name, kind, requires_reference, active, sort_order),
      update (name, requires_reference, active, sort_order) on public.payment_methods to authenticated;

grant execute on function public.calc_bill(jsonb, text, numeric, boolean, boolean, boolean),
                          public.can_view_sale(uuid), public.sale_document(uuid),
                          public.pos_create_sale(jsonb), public.pos_record_offline_rejection(jsonb, text, text),
                          public.pos_resolve_offline_rejection(uuid, text), public.shift_start(numeric, uuid)
  to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.sales;
  end if;
end $$;

-- =============================================================================
-- 1100 INVENTORY APPLICATION — tables (shared contract §8, reserved names)
-- Suppliers, purchasing, receiving, supplier returns, adjustments, damaged goods,
-- physical counts and cost history. No existing table changes meaning; stock is
-- still changed only by apply_stock_movement() called from the functions in 1200/1300.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Settings used by the Inventory application
-- ---------------------------------------------------------------------------
alter table public.tenant_settings
  add column supplier_return_requires_approval boolean not null default true,
  add column cost_change_requires_approval     boolean not null default true,
  -- reorder suggestion: keep enough stock for this many days of average sales
  add column reorder_cover_days                integer not null default 14 check (reorder_cover_days between 1 and 365),
  -- "unusual sales" alert: today's units above this multiple of the 28-day daily average
  add column unusual_sales_multiplier          numeric(5,2) not null default 3 check (unusual_sales_multiplier between 1.5 and 50);

grant update (supplier_return_requires_approval, cost_change_requires_approval, reorder_cover_days, unusual_sales_multiplier)
  on public.tenant_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Cost history (weighted average cost over time) — append-only.
-- Every change of product_costs.average_cost is recorded by trigger; the source is
-- set by the calling function with set_config('app.cost_source', ..., true).
-- ---------------------------------------------------------------------------
create table public.product_cost_history (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null,
  product_id       uuid not null,
  previous_cost    numeric(14,4),
  new_cost         numeric(14,4) not null,
  source           text not null,          -- product_created, opening_stock, purchase_receipt, manual, approval
  reference_type   text,
  reference_id     uuid,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id)
);
create index product_cost_history_product_time on public.product_cost_history (tenant_id, product_id, created_at desc);
create trigger product_cost_history_append_only before update or delete on public.product_cost_history
  for each row execute function public.forbid_mutation();

create or replace function public.product_costs_history()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.average_cost is not distinct from old.average_cost then
    return new;
  end if;
  insert into public.product_cost_history (tenant_id, product_id, previous_cost, new_cost, source,
                                           reference_type, reference_id, created_by)
  values (new.tenant_id, new.product_id, case when tg_op = 'UPDATE' then old.average_cost end, new.average_cost,
          coalesce(nullif(current_setting('app.cost_source', true), ''),
                   case when tg_op = 'INSERT' then 'product_created' else 'manual' end),
          nullif(current_setting('app.cost_ref_type', true), ''),
          nullif(current_setting('app.cost_ref_id', true), '')::uuid,
          auth.uid());
  return new;
end;
$$;
create trigger product_costs_history after insert or update on public.product_costs
  for each row execute function public.product_costs_history();

-- Existing products: record their current cost as the starting point.
insert into public.product_cost_history (tenant_id, product_id, previous_cost, new_cost, source, created_at)
select c.tenant_id, c.product_id, null, c.average_cost, 'product_created', p.created_at
from public.product_costs c join public.products p on p.id = c.product_id;

-- ---------------------------------------------------------------------------
-- Suppliers
-- ---------------------------------------------------------------------------
create table public.suppliers (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id),
  name            text not null check (length(trim(name)) between 1 and 200),
  contact_person  text not null default '' check (length(contact_person) <= 120),
  phone           text not null default '' check (length(phone) <= 20),
  email           text not null default '' check (email = '' or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  address         text not null default '' check (length(address) <= 500),
  state_code      text check (state_code is null or state_code ~ '^[0-9]{2}$'),
  gstin           text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
  notes           text not null default '' check (length(notes) <= 2000),
  active          boolean not null default true,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  check (gstin is null or state_code is null or left(gstin, 2) = state_code)
);
create unique index suppliers_name on public.suppliers (tenant_id, lower(name));

create table public.product_suppliers (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  product_id    uuid not null,
  supplier_id   uuid not null,
  supplier_sku  text not null default '' check (length(supplier_sku) <= 60),
  is_preferred  boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (tenant_id, product_id, supplier_id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id)
);
create unique index product_suppliers_one_preferred on public.product_suppliers (product_id) where is_preferred;

-- ---------------------------------------------------------------------------
-- Purchase orders (never change stock)
-- ---------------------------------------------------------------------------
create table public.purchase_orders (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id),
  po_number       text not null,
  supplier_id     uuid not null,
  location_id     uuid not null,
  status          text not null default 'draft'
                  check (status in ('draft', 'ordered', 'partially_received', 'received', 'closed', 'cancelled')),
  order_date      date not null default (now() at time zone 'Asia/Kolkata')::date,
  expected_date   date,
  notes           text not null default '' check (length(notes) <= 2000),
  created_by      uuid not null,
  ordered_at      timestamptz,
  closed_at       timestamptz,
  close_reason    text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, po_number),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  check (expected_date is null or expected_date >= order_date)
);
create index purchase_orders_status on public.purchase_orders (tenant_id, status, expected_date);
create index purchase_orders_supplier on public.purchase_orders (tenant_id, supplier_id, created_at desc);

create table public.purchase_order_items (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null,
  purchase_order_id  uuid not null,
  line_no            integer not null check (line_no > 0),
  product_id         uuid not null,
  ordered_qty        numeric(14,3) not null check (ordered_qty > 0),
  unit_cost          numeric(14,4) not null check (unit_cost >= 0),   -- excluding GST
  gst_rate           numeric(5,2) not null default 0 check (gst_rate between 0 and 100),
  received_qty       numeric(14,3) not null default 0 check (received_qty >= 0),  -- accepted into stock
  rejected_qty       numeric(14,3) not null default 0 check (rejected_qty >= 0),
  unique (purchase_order_id, line_no),
  unique (purchase_order_id, product_id),
  unique (tenant_id, id),
  foreign key (tenant_id, purchase_order_id) references public.purchase_orders (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  check (received_qty <= ordered_qty)
);

-- ---------------------------------------------------------------------------
-- Goods receipts (the only purchase document that changes stock)
-- ---------------------------------------------------------------------------
create table public.goods_receipts (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references public.tenants(id),
  grn_number               text not null,
  client_txn_id            uuid not null,
  supplier_id              uuid not null,
  purchase_order_id        uuid,
  location_id              uuid not null,
  supplier_invoice_number  text not null default '' check (length(supplier_invoice_number) <= 60),
  supplier_invoice_date    date,
  attachment_path          text,
  notes                    text not null default '' check (length(notes) <= 2000),
  subtotal                 numeric(14,2) not null default 0 check (subtotal >= 0),   -- accepted value excl. GST
  tax_total                numeric(14,2) not null default 0 check (tax_total >= 0),
  grand_total              numeric(14,2) not null default 0 check (grand_total >= 0),
  amount_paid              numeric(14,2) not null default 0 check (amount_paid >= 0),
  payment_status           text not null default 'unpaid' check (payment_status in ('unpaid', 'partial', 'paid')),
  received_by              uuid not null,
  received_at              timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, grn_number),
  unique (tenant_id, client_txn_id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id),
  foreign key (tenant_id, purchase_order_id) references public.purchase_orders (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  check (grand_total = subtotal + tax_total),
  check (amount_paid <= grand_total)
);
create index goods_receipts_supplier on public.goods_receipts (tenant_id, supplier_id, received_at desc);
create index goods_receipts_time on public.goods_receipts (tenant_id, received_at desc);
create index goods_receipts_po on public.goods_receipts (tenant_id, purchase_order_id);

create table public.goods_receipt_items (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null,
  goods_receipt_id     uuid not null,
  line_no              integer not null check (line_no > 0),
  product_id           uuid not null,
  po_item_id           uuid,
  received_qty         numeric(14,3) not null check (received_qty > 0),
  accepted_qty         numeric(14,3) not null check (accepted_qty >= 0),
  rejected_qty         numeric(14,3) not null check (rejected_qty >= 0),
  reject_reason        text,
  unit_cost            numeric(14,4) not null check (unit_cost >= 0),
  gst_rate             numeric(5,2) not null check (gst_rate between 0 and 100),
  line_value           numeric(14,2) not null check (line_value >= 0),   -- accepted × cost
  line_tax             numeric(14,2) not null check (line_tax >= 0),
  movement_id          uuid references public.inventory_movements(id),
  unique (goods_receipt_id, line_no),
  unique (tenant_id, id),
  foreign key (tenant_id, goods_receipt_id) references public.goods_receipts (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, po_item_id) references public.purchase_order_items (tenant_id, id),
  check (received_qty = accepted_qty + rejected_qty),
  check (rejected_qty = 0 or length(trim(coalesce(reject_reason, ''))) >= 3)
);
create index goods_receipt_items_product on public.goods_receipt_items (tenant_id, product_id);

create table public.supplier_payments (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null,
  goods_receipt_id  uuid not null,
  amount            numeric(14,2) not null check (amount > 0),
  method            text not null check (method in ('cash', 'bank_transfer', 'upi', 'cheque', 'card', 'other')),
  reference         text not null default '' check (length(reference) <= 80),
  paid_on           date not null,
  note              text not null default '' check (length(note) <= 500),
  created_by        uuid not null,
  created_at        timestamptz not null default now(),
  foreign key (tenant_id, goods_receipt_id) references public.goods_receipts (tenant_id, id)
);
create index supplier_payments_grn on public.supplier_payments (tenant_id, goods_receipt_id);

-- ---------------------------------------------------------------------------
-- Supplier returns
-- ---------------------------------------------------------------------------
create table public.supplier_returns (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id),
  return_number        text not null,
  client_txn_id        uuid not null,
  supplier_id          uuid not null,
  goods_receipt_id     uuid,
  location_id          uuid not null,
  reason               text not null check (length(trim(reason)) between 3 and 1000),
  status               text not null default 'pending_approval'
                       check (status in ('pending_approval', 'completed', 'rejected', 'cancelled')),
  credit_value         numeric(14,2),        -- quantity × average cost when completed
  approval_request_id  uuid references public.approval_requests(id),
  requested_by         uuid not null,
  completed_at         timestamptz,
  created_at           timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, return_number),
  unique (tenant_id, client_txn_id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id),
  foreign key (tenant_id, goods_receipt_id) references public.goods_receipts (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id)
);
create index supplier_returns_supplier on public.supplier_returns (tenant_id, supplier_id, created_at desc);

create table public.supplier_return_items (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null,
  supplier_return_id  uuid not null,
  line_no             integer not null check (line_no > 0),
  product_id          uuid not null,
  quantity            numeric(14,3) not null check (quantity > 0),
  bucket              public.stock_bucket not null check (bucket in ('on_hand', 'damaged')),
  unit_cost           numeric(14,4),         -- average cost when completed
  movement_id         uuid references public.inventory_movements(id),
  unique (supplier_return_id, line_no),
  unique (supplier_return_id, product_id, bucket),
  foreign key (tenant_id, supplier_return_id) references public.supplier_returns (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id)
);

-- ---------------------------------------------------------------------------
-- Stock adjustments
-- ---------------------------------------------------------------------------
create table public.stock_adjustments (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id),
  adjustment_number    text not null,
  location_id          uuid not null,
  product_id           uuid not null,
  bucket               public.stock_bucket not null default 'on_hand' check (bucket in ('on_hand', 'damaged')),
  quantity             numeric(14,3) not null check (quantity <> 0),     -- signed change
  reason_code          text not null check (reason_code in ('correction', 'found', 'missing', 'theft', 'data_entry_error', 'other')),
  reason               text not null check (length(trim(reason)) between 3 and 1000),
  previous_qty         numeric(14,3) not null,       -- at request
  proposed_qty         numeric(14,3) not null,       -- at request
  applied_previous_qty numeric(14,3),                -- at application
  applied_resulting_qty numeric(14,3),
  status               text not null default 'pending_approval'
                       check (status in ('pending_approval', 'applied', 'rejected', 'cancelled')),
  approval_request_id  uuid references public.approval_requests(id),
  movement_id          uuid references public.inventory_movements(id),
  requested_by         uuid not null,
  applied_by           uuid,
  applied_at           timestamptz,
  created_at           timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, adjustment_number),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id)
);
create index stock_adjustments_status on public.stock_adjustments (tenant_id, status, created_at desc);
create index stock_adjustments_product on public.stock_adjustments (tenant_id, product_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Damaged, expired and lost goods
-- ---------------------------------------------------------------------------
create table public.damaged_goods (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id),
  damage_number        text not null,
  location_id          uuid not null,
  product_id           uuid not null,
  quantity             numeric(14,3) not null check (quantity > 0),
  category             text not null check (category in ('damaged', 'expired', 'lost')),
  description          text not null check (length(trim(description)) between 3 and 2000),
  image_paths          text[] not null default '{}' check (cardinality(image_paths) <= 5),
  responsible_user_id  uuid,
  value_at_cost        numeric(14,2),          -- quantity × average cost (cost-permitted readers only)
  status               text not null default 'pending_approval'
                       check (status in ('pending_approval', 'recorded', 'rejected', 'cancelled')),
  approval_request_id  uuid references public.approval_requests(id),
  group_id             uuid,                   -- the ledger movements written for this record
  reported_by          uuid not null,
  recorded_at          timestamptz,
  created_at           timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, damage_number),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  foreign key (tenant_id, responsible_user_id) references public.users (tenant_id, id)
);
create index damaged_goods_time on public.damaged_goods (tenant_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Physical stock counts (movement-aware: each line stores the system quantity at
-- the moment it was counted, rebuilt from the ledger)
-- ---------------------------------------------------------------------------
create table public.stock_counts (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id),
  count_number     text not null,
  location_id      uuid not null,
  scope            text not null check (scope in ('all', 'category', 'products')),
  category_id      uuid,
  status           text not null default 'open' check (status in ('open', 'submitted', 'completed', 'cancelled')),
  note             text not null default '' check (length(note) <= 1000),
  approval_request_id uuid references public.approval_requests(id),
  started_by       uuid not null,
  started_at       timestamptz not null default now(),
  submitted_by     uuid,
  submitted_at     timestamptz,
  completed_at     timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, count_number),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  foreign key (tenant_id, category_id) references public.product_categories (tenant_id, id),
  check ((scope = 'category') = (category_id is not null))
);
create index stock_counts_status on public.stock_counts (tenant_id, status, started_at desc);

create table public.stock_count_items (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null,
  stock_count_id   uuid not null,
  location_id      uuid not null,
  product_id       uuid not null,
  counted_qty      numeric(14,3) check (counted_qty is null or counted_qty >= 0),
  system_qty       numeric(14,3),            -- on-hand at counted_at (from the ledger)
  variance         numeric(14,3) generated always as (counted_qty - system_qty) stored,
  counted_at       timestamptz,
  counted_by       uuid,
  conflict         boolean not null default false,
  explanation      text,
  status           text not null default 'pending'
                   check (status in ('pending', 'matched', 'applied', 'awaiting_approval', 'rejected', 'not_counted', 'cancelled')),
  is_active        boolean not null default true,   -- part of an open or submitted count
  movement_id      uuid references public.inventory_movements(id),
  unique (stock_count_id, product_id),
  unique (tenant_id, id),
  foreign key (tenant_id, stock_count_id) references public.stock_counts (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  check ((counted_qty is null) = (system_qty is null))
);
-- A product can be in only one active count per location, so a variance is never applied twice.
create unique index stock_count_items_one_active on public.stock_count_items (location_id, product_id) where is_active;

create table public.stock_count_entries (
  id               uuid primary key,          -- generated by the device: idempotent re-sends
  tenant_id        uuid not null,
  stock_count_id   uuid not null,
  item_id          uuid not null,
  counted_qty      numeric(14,3) not null check (counted_qty >= 0),
  counted_at       timestamptz not null,      -- when the person counted (device time, bounded)
  device_time      timestamptz,               -- as sent by the device
  system_qty       numeric(14,3) not null,
  is_resolution    boolean not null default false,
  device_id        text,
  entered_by       uuid not null,
  received_at      timestamptz not null default now(),
  foreign key (tenant_id, stock_count_id) references public.stock_counts (tenant_id, id),
  foreign key (tenant_id, item_id) references public.stock_count_items (tenant_id, id)
);
create index stock_count_entries_item on public.stock_count_entries (item_id, received_at);
create trigger stock_count_entries_append_only before update or delete on public.stock_count_entries
  for each row execute function public.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Common protections: no deletes, identity fixed, timestamps, audit
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['suppliers', 'product_suppliers', 'purchase_orders', 'purchase_order_items', 'goods_receipts',
                           'goods_receipt_items', 'supplier_payments', 'supplier_returns', 'supplier_return_items',
                           'stock_adjustments', 'damaged_goods', 'stock_counts', 'stock_count_items']
  loop
    if t not in ('product_suppliers', 'purchase_order_items') then
      execute format('create trigger %I before delete on public.%I for each row execute function public.forbid_mutation()',
                     t || '_no_delete', t);
    end if;
    execute format('create trigger %I after insert or update on public.%I for each row execute function public.audit_row_change()',
                   'audit_' || t, t);
  end loop;
end $$;
-- product_suppliers rows may be removed by product_suppliers_set() (an association, not a record); audited.
create trigger audit_product_suppliers_delete after delete on public.product_suppliers
  for each row execute function public.audit_row_change();
-- Purchase order lines can be replaced only while the order is a draft; afterwards only
-- the received / rejected quantities change (by goods receiving).
create or replace function public.guard_purchase_order_item()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_status text;
begin
  select status into v_status from public.purchase_orders where id = coalesce(old.purchase_order_id, new.purchase_order_id);
  if tg_op = 'DELETE' then
    if v_status <> 'draft' then
      raise exception using errcode = '42501', message = 'IMMUTABLE_RECORD', detail = 'Lines of an ordered purchase order cannot be removed.';
    end if;
    return old;
  end if;
  if v_status <> 'draft' and (to_jsonb(new) - 'received_qty' - 'rejected_qty') <> (to_jsonb(old) - 'received_qty' - 'rejected_qty') then
    raise exception using errcode = '42501', message = 'IMMUTABLE_RECORD', detail = 'Lines of an ordered purchase order cannot be changed.';
  end if;
  return new;
end;
$$;
create trigger purchase_order_items_guard before update or delete on public.purchase_order_items
  for each row execute function public.guard_purchase_order_item();
create trigger audit_purchase_order_items_delete after delete on public.purchase_order_items
  for each row execute function public.audit_row_change();
create trigger supplier_payments_append_only before update on public.supplier_payments
  for each row execute function public.forbid_mutation();
create trigger goods_receipt_items_append_only before update on public.goods_receipt_items
  for each row execute function public.forbid_mutation();
create trigger suppliers_touch before update on public.suppliers for each row execute function public.touch_updated_at();
create trigger purchase_orders_touch before update on public.purchase_orders for each row execute function public.touch_updated_at();
create trigger suppliers_identity before update on public.suppliers for each row execute function public.forbid_identity_change();

create or replace function public.suppliers_before_insert()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.created_by := auth.uid();
  new.name := trim(new.name);
  new.gstin := nullif(upper(trim(coalesce(new.gstin, ''))), '');
  if new.gstin is not null and new.state_code is null then
    new.state_code := left(new.gstin, 2);
  end if;
  return new;
end;
$$;
create trigger suppliers_before_insert before insert on public.suppliers
  for each row execute function public.suppliers_before_insert();

-- Goods receipts may only change their payment fields after creation.
create or replace function public.guard_goods_receipt_update()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if (to_jsonb(new) - 'amount_paid' - 'payment_status') <> (to_jsonb(old) - 'amount_paid' - 'payment_status') then
    raise exception using errcode = '42501', message = 'IMMUTABLE_RECORD',
      detail = 'A goods receipt cannot be changed after it is recorded; record a supplier return instead.';
  end if;
  return new;
end;
$$;
create trigger goods_receipts_guard before update on public.goods_receipts
  for each row execute function public.guard_goods_receipt_update();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.product_cost_history  enable row level security;
alter table public.suppliers             enable row level security;
alter table public.product_suppliers     enable row level security;
alter table public.purchase_orders       enable row level security;
alter table public.purchase_order_items  enable row level security;
alter table public.goods_receipts        enable row level security;
alter table public.goods_receipt_items   enable row level security;
alter table public.supplier_payments     enable row level security;
alter table public.supplier_returns      enable row level security;
alter table public.supplier_return_items enable row level security;
alter table public.stock_adjustments     enable row level security;
alter table public.damaged_goods         enable row level security;
alter table public.stock_counts          enable row level security;
alter table public.stock_count_items     enable row level security;
alter table public.stock_count_entries   enable row level security;

create policy product_cost_history_select on public.product_cost_history for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('products.view_cost')));

create policy suppliers_select on public.suppliers for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('suppliers.manage')) or (select public.has_permission('purchases.manage'))));
create policy suppliers_insert on public.suppliers for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('suppliers.manage')));
create policy suppliers_update on public.suppliers for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('suppliers.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

create policy product_suppliers_select on public.product_suppliers for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('suppliers.manage')) or (select public.has_permission('purchases.manage'))));
-- product_suppliers is written only by product_suppliers_set() (1200).

-- Purchase documents contain purchase costs: purchases.manage only. Receiving clerks
-- use the receiving_* functions, which return no costs.
do $$
declare t text;
begin
  foreach t in array array['purchase_orders', 'purchase_order_items', 'goods_receipts', 'goods_receipt_items',
                           'supplier_payments', 'supplier_returns', 'supplier_return_items']
  loop
    execute format($f$create policy %I on public.%I for select to authenticated
      using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('purchases.manage')))$f$,
      t || '_select', t);
  end loop;
end $$;

create policy stock_adjustments_select on public.stock_adjustments for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (requested_by = auth.uid() or (select public.has_permission('inventory.view_movements'))
              or (select public.has_permission('approvals.decide'))));
create policy damaged_goods_select on public.damaged_goods for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (reported_by = auth.uid() or (select public.has_permission('inventory.view_movements'))
              or (select public.has_permission('approvals.decide'))));
create policy stock_counts_select on public.stock_counts for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('inventory.count')) or (select public.has_permission('inventory.view_movements'))
              or (select public.has_permission('approvals.decide'))));
create policy stock_count_items_select on public.stock_count_items for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('inventory.count')) or (select public.has_permission('inventory.view_movements'))
              or (select public.has_permission('approvals.decide'))));
create policy stock_count_entries_select on public.stock_count_entries for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('inventory.count')) or (select public.has_permission('inventory.view_movements'))
              or (select public.has_permission('approvals.decide'))));

-- Grants: reads per RLS above; direct writes only where a function is not needed.
grant select on public.product_cost_history, public.suppliers, public.product_suppliers, public.purchase_orders,
                public.purchase_order_items, public.goods_receipts, public.goods_receipt_items, public.supplier_payments,
                public.supplier_returns, public.supplier_return_items, public.stock_adjustments,
                public.stock_counts, public.stock_count_items, public.stock_count_entries
  to authenticated;
-- damaged_goods.value_at_cost is a cost: not granted; cost-permitted users read damaged_goods_costs.
grant select (id, tenant_id, damage_number, location_id, product_id, quantity, category, description, image_paths,
              responsible_user_id, status, approval_request_id, group_id, reported_by, recorded_at, created_at)
  on public.damaged_goods to authenticated;
create view public.damaged_goods_costs with (security_barrier = true) as
  select d.id, d.tenant_id, d.value_at_cost
  from public.damaged_goods d
  where d.tenant_id = public.current_tenant_id() and public.has_permission('products.view_cost');
grant select on public.damaged_goods_costs to authenticated;

grant insert (tenant_id, name, contact_person, phone, email, address, state_code, gstin, notes, active),
      update (name, contact_person, phone, email, address, state_code, gstin, notes, active)
  on public.suppliers to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: supplier invoices (private) and damage photos (private)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('purchase-invoices', 'purchase-invoices', false, 10485760,
            array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('damage-photos', 'damage-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;

    execute $p$
      create policy purchase_invoices_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'purchase-invoices'
                  and (storage.foldername(name))[1] = (select public.current_tenant_id())::text
                  and ((select public.has_permission('inventory.receive')) or (select public.has_permission('purchases.manage'))))
    $p$;
    execute $p$
      create policy purchase_invoices_select on storage.objects for select to authenticated
      using (bucket_id = 'purchase-invoices'
             and (storage.foldername(name))[1] = (select public.current_tenant_id())::text
             and ((select public.has_permission('purchases.manage')) or owner_id = auth.uid()::text))
    $p$;
    execute $p$
      create policy damage_photos_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'damage-photos'
                  and (storage.foldername(name))[1] = (select public.current_tenant_id())::text
                  and (select public.has_permission('inventory.damage_report')))
    $p$;
    execute $p$
      create policy damage_photos_select on storage.objects for select to authenticated
      using (bucket_id = 'damage-photos'
             and (storage.foldername(name))[1] = (select public.current_tenant_id())::text
             and (owner_id = auth.uid()::text or (select public.has_permission('inventory.view_movements'))
                  or (select public.has_permission('approvals.decide'))))
    $p$;
  end if;
end $$;

-- Realtime: inventory screens refresh when stock documents change.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.stock_counts, public.stock_count_items;
  end if;
end $$;

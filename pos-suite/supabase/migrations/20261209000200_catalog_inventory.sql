-- =============================================================================
-- 0200 CATALOGUE AND INVENTORY LEDGER — shared contract v1
-- products / product_categories / product_costs / inventory / inventory_movements
-- Stock quantities change ONLY through apply_stock_movement() called from
-- SECURITY DEFINER business functions. No client can write inventory directly.
-- =============================================================================

create type public.product_status as enum ('active', 'archived');

create type public.stock_bucket as enum ('on_hand', 'reserved', 'damaged', 'pending_inspection');

create type public.movement_type as enum (
  'opening_stock',            -- Inventory app: initial quantity
  'purchase_receipt',         -- Inventory app: goods received and accepted
  'sale',                     -- POS: completed sale (exactly one per sale item)
  'sale_cancellation',        -- POS: reversal of a 'sale' movement (exactly one per sale item)
  'customer_return_restock',  -- POS: accepted sellable return
  'customer_return_damaged',  -- POS: returned goods that are damaged (into damaged bucket)
  'customer_return_inspection', -- POS: returned goods awaiting inspection
  'inspection_release',       -- Inventory app: inspection result moves stock between buckets
  'damage_writeoff',          -- Inventory app: sellable → damaged / lost
  'damaged_disposal',         -- Inventory app: damaged stock disposed
  'adjustment_increase',      -- Inventory app: approved adjustment
  'adjustment_decrease',      -- Inventory app: approved adjustment
  'count_adjustment',         -- Inventory app: physical count variance applied
  'supplier_return',          -- Inventory app: goods returned to supplier
  'reservation',              -- reserve available stock
  'reservation_release',
  'transfer_out',             -- future multi-location
  'transfer_in',
  'correction_reversal'       -- reversal of an erroneous movement
);

-- ---------------------------------------------------------------------------
create table public.product_categories (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id),
  name        text not null check (length(trim(name)) between 1 and 80),
  parent_id   uuid,
  active      boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, parent_id) references public.product_categories (tenant_id, id),
  check (parent_id is null or parent_id <> id)
);
create unique index product_categories_name on public.product_categories (tenant_id, lower(name));

create table public.products (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id),
  sku                 text not null check (sku ~ '^[A-Za-z0-9._/-]{1,40}$'),
  barcode             text check (barcode is null or barcode ~ '^[A-Za-z0-9-]{4,48}$'),
  name                text not null check (length(trim(name)) between 1 and 200),
  description         text not null default '',
  category_id         uuid,
  brand               text not null default '',
  image_path          text,                                  -- storage object path
  unit                text not null default 'pcs' check (unit in ('pcs','kg','g','l','ml','m','cm','box','pack','pair','dozen','set')),
  allow_fractional_qty boolean not null default false,
  selling_price       numeric(14,2) not null check (selling_price >= 0),
  price_includes_tax  boolean not null default true,
  gst_rate            numeric(5,2) not null default 0 check (gst_rate >= 0 and gst_rate <= 100),
  hsn_sac             text check (hsn_sac is null or hsn_sac ~ '^[0-9]{4,8}$'),
  track_inventory     boolean not null default true,        -- false for services
  min_stock_level     numeric(14,3) not null default 0 check (min_stock_level >= 0),
  reorder_quantity    numeric(14,3) not null default 0 check (reorder_quantity >= 0),
  status              public.product_status not null default 'active',
  created_by          uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, category_id) references public.product_categories (tenant_id, id)
);
create unique index products_sku on public.products (tenant_id, lower(sku));
create unique index products_barcode on public.products (tenant_id, barcode) where barcode is not null;
create index products_tenant_status on public.products (tenant_id, status);
create index products_category on public.products (tenant_id, category_id);
create index products_name_search on public.products using gin (to_tsvector('simple', name));

-- Purchase cost is sensitive: kept in its own table so RLS can hide it from staff.
-- average_cost is the weighted average cost of stock on hand (valuation method).
create table public.product_costs (
  product_id          uuid primary key,
  tenant_id           uuid not null,
  average_cost        numeric(14,4) not null default 0 check (average_cost >= 0),
  last_purchase_cost  numeric(14,4) check (last_purchase_cost is null or last_purchase_cost >= 0),
  updated_at          timestamptz not null default now(),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id)
);

-- One row per (location, product).
--   qty_on_hand            physical, sellable units held at the location
--   qty_reserved           part of on_hand held for a pending order (not for sale)
--   qty_available          on_hand − reserved  (what POS may sell)
--   qty_damaged            physical damaged/unsellable units, NOT part of on_hand
--   qty_pending_inspection returned units awaiting inspection, NOT part of on_hand
create table public.inventory (
  id                      uuid primary key default gen_random_uuid(),
  tenant_id               uuid not null,
  location_id             uuid not null,
  product_id              uuid not null,
  qty_on_hand             numeric(14,3) not null default 0 check (qty_on_hand >= 0),
  qty_reserved            numeric(14,3) not null default 0 check (qty_reserved >= 0),
  qty_damaged             numeric(14,3) not null default 0 check (qty_damaged >= 0),
  qty_pending_inspection  numeric(14,3) not null default 0 check (qty_pending_inspection >= 0),
  qty_available           numeric(14,3) generated always as (qty_on_hand - qty_reserved) stored,
  updated_at              timestamptz not null default now(),
  unique (location_id, product_id),
  check (qty_reserved <= qty_on_hand),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id)
);
create index inventory_tenant_product on public.inventory (tenant_id, product_id);

-- Append-only stock ledger.
create table public.inventory_movements (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null,
  location_id           uuid not null,
  product_id            uuid not null,
  movement_type         public.movement_type not null,
  bucket                public.stock_bucket not null default 'on_hand',
  quantity              numeric(14,3) not null check (quantity <> 0),  -- signed change of the bucket
  previous_qty          numeric(14,3) not null,
  resulting_qty         numeric(14,3) not null check (resulting_qty >= 0),
  unit_cost             numeric(14,4),          -- weighted average cost at the time (valuation)
  group_id              uuid,                   -- links paired movements (e.g. on_hand → damaged)
  reference_type        text,                   -- 'sale','refund','cancellation','goods_receipt',…
  reference_id          uuid,
  reference_number      text,                   -- invoice / GRN / credit-note number for display
  sale_id               uuid,
  sale_item_id          uuid,
  reverses_movement_id  uuid references public.inventory_movements(id),
  approval_request_id   uuid references public.approval_requests(id),
  reason                text,
  created_by            uuid,
  created_at            timestamptz not null default now(),
  check (resulting_qty = previous_qty + quantity),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id)
);
create index inventory_movements_product_time on public.inventory_movements (tenant_id, product_id, created_at desc);
create index inventory_movements_time on public.inventory_movements (tenant_id, created_at desc);
create index inventory_movements_reference on public.inventory_movements (tenant_id, reference_type, reference_id);
create index inventory_movements_sale on public.inventory_movements (sale_id) where sale_id is not null;
-- A sale item is deducted at most once and cancelled at most once.
create unique index inventory_movements_one_sale_deduction
  on public.inventory_movements (sale_item_id) where movement_type = 'sale';
create unique index inventory_movements_one_sale_cancellation
  on public.inventory_movements (sale_item_id) where movement_type = 'sale_cancellation';
-- A movement is reversed at most once.
create unique index inventory_movements_one_reversal
  on public.inventory_movements (reverses_movement_id) where reverses_movement_id is not null;

create trigger inventory_movements_append_only before update or delete on public.inventory_movements
  for each row execute function public.forbid_mutation();
create trigger inventory_movements_no_truncate before truncate on public.inventory_movements
  for each statement execute function public.forbid_mutation();

create trigger product_categories_touch before update on public.product_categories
  for each row execute function public.touch_updated_at();
create trigger products_touch before update on public.products
  for each row execute function public.touch_updated_at();
create trigger products_identity before update on public.products
  for each row execute function public.forbid_identity_change();
create trigger product_categories_identity before update on public.product_categories
  for each row execute function public.forbid_identity_change();
create trigger products_no_delete before delete on public.products
  for each row execute function public.forbid_mutation();
create trigger inventory_no_delete before delete on public.inventory
  for each row execute function public.forbid_mutation();

create trigger audit_products after insert or update on public.products
  for each row execute function public.audit_row_change();
create trigger audit_product_categories after insert or update on public.product_categories
  for each row execute function public.audit_row_change();
create trigger audit_product_costs after insert or update on public.product_costs
  for each row execute function public.audit_row_change();

-- New product → cost row + an inventory row (0) at every active location.
create or replace function public.products_after_insert()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.product_costs (product_id, tenant_id) values (new.id, new.tenant_id)
  on conflict (product_id) do nothing;
  insert into public.inventory (tenant_id, location_id, product_id)
  select new.tenant_id, l.id, new.id from public.locations l where l.tenant_id = new.tenant_id
  on conflict (location_id, product_id) do nothing;
  return new;
end;
$$;
create trigger products_after_insert after insert on public.products
  for each row execute function public.products_after_insert();

-- New location → inventory rows for existing products.
create or replace function public.locations_after_insert()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.inventory (tenant_id, location_id, product_id)
  select new.tenant_id, new.id, p.id from public.products p where p.tenant_id = new.tenant_id
  on conflict (location_id, product_id) do nothing;
  return new;
end;
$$;
create trigger locations_after_insert after insert on public.locations
  for each row execute function public.locations_after_insert();

-- Category and product must not reference a category of another tenant (FK covers),
-- and the creator is always the session user.
create or replace function public.products_before_insert()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.created_by := auth.uid();
  new.sku := trim(new.sku);
  new.name := trim(new.name);
  if new.barcode is not null then new.barcode := nullif(trim(new.barcode), ''); end if;
  return new;
end;
$$;
create trigger products_before_insert before insert on public.products
  for each row execute function public.products_before_insert();

-- ---------------------------------------------------------------------------
-- THE stock primitive. Caller must already hold the inventory row lock
-- (lock_inventory_rows) inside the same transaction. Writes the bucket and the
-- ledger row together; the CHECK constraints reject negative stock.
-- ---------------------------------------------------------------------------
create or replace function public.apply_stock_movement(
  p_tenant_id uuid, p_location_id uuid, p_product_id uuid,
  p_type public.movement_type, p_bucket public.stock_bucket, p_quantity numeric,
  p_reference_type text default null, p_reference_id uuid default null, p_reference_number text default null,
  p_sale_id uuid default null, p_sale_item_id uuid default null,
  p_reverses_movement_id uuid default null, p_approval_request_id uuid default null,
  p_reason text default null, p_group_id uuid default null, p_unit_cost numeric default null
) returns public.inventory_movements
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_inv public.inventory;
  v_prev numeric;
  v_mov public.inventory_movements;
  v_cost numeric;
begin
  if p_quantity is null or p_quantity = 0 then
    raise exception using errcode = '22023', message = 'INVALID_QUANTITY', detail = 'Movement quantity must be non-zero.';
  end if;

  select * into v_inv from public.inventory
  where location_id = p_location_id and product_id = p_product_id and tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'INVENTORY_ROW_MISSING',
      detail = format('No inventory row for product %s at location %s', p_product_id, p_location_id);
  end if;

  v_prev := case p_bucket
    when 'on_hand' then v_inv.qty_on_hand
    when 'reserved' then v_inv.qty_reserved
    when 'damaged' then v_inv.qty_damaged
    when 'pending_inspection' then v_inv.qty_pending_inspection end;

  if v_prev + p_quantity < 0 then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_STOCK',
      detail = json_build_object('product_id', p_product_id, 'bucket', p_bucket,
                                 'available', v_prev, 'requested', -p_quantity)::text;
  end if;
  if p_bucket = 'on_hand' and v_inv.qty_on_hand + p_quantity < v_inv.qty_reserved then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_STOCK',
      detail = json_build_object('product_id', p_product_id, 'bucket', 'available',
                                 'available', v_inv.qty_available, 'requested', -p_quantity)::text;
  end if;

  update public.inventory set
    qty_on_hand            = qty_on_hand + case when p_bucket = 'on_hand' then p_quantity else 0 end,
    qty_reserved           = qty_reserved + case when p_bucket = 'reserved' then p_quantity else 0 end,
    qty_damaged            = qty_damaged + case when p_bucket = 'damaged' then p_quantity else 0 end,
    qty_pending_inspection = qty_pending_inspection + case when p_bucket = 'pending_inspection' then p_quantity else 0 end,
    updated_at = now()
  where id = v_inv.id;

  v_cost := p_unit_cost;
  if v_cost is null then
    select average_cost into v_cost from public.product_costs where product_id = p_product_id;
  end if;

  insert into public.inventory_movements (
    tenant_id, location_id, product_id, movement_type, bucket, quantity, previous_qty, resulting_qty,
    unit_cost, group_id, reference_type, reference_id, reference_number, sale_id, sale_item_id,
    reverses_movement_id, approval_request_id, reason, created_by)
  values (
    p_tenant_id, p_location_id, p_product_id, p_type, p_bucket, p_quantity, v_prev, v_prev + p_quantity,
    v_cost, p_group_id, p_reference_type, p_reference_id, p_reference_number, p_sale_id, p_sale_item_id,
    p_reverses_movement_id, p_approval_request_id, p_reason, auth.uid())
  returning * into v_mov;
  return v_mov;
end;
$$;

-- Lock inventory rows in a deterministic order (product_id) to avoid deadlocks.
-- (plpgsql PERFORM runs the query to completion, so every matching row is locked.)
create or replace function public.lock_inventory_rows(p_location_id uuid, p_product_ids uuid[])
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform 1 from public.inventory
  where location_id = p_location_id and product_id = any(p_product_ids)
  order by product_id
  for update;
end;
$$;

-- Low-stock / out-of-stock alerts follow every inventory change (deduplicated).
create or replace function public.inventory_stock_alerts()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_p public.products;
begin
  if new.qty_available is not distinct from old.qty_available then
    return new;
  end if;
  select * into v_p from public.products where id = new.product_id;
  if not v_p.track_inventory or v_p.status <> 'active' then
    return new;
  end if;
  if new.qty_available <= 0 then
    perform public.resolve_alert_key(new.tenant_id, 'low_stock:' || new.location_id || ':' || new.product_id);
    perform public.raise_alert(new.tenant_id, 'out_of_stock', 'out_of_stock:' || new.location_id || ':' || new.product_id,
      'Out of stock: ' || v_p.name, 'SKU ' || v_p.sku || ' has no available stock.', 'product', v_p.id, 'critical');
  elsif new.qty_available <= v_p.min_stock_level then
    perform public.resolve_alert_key(new.tenant_id, 'out_of_stock:' || new.location_id || ':' || new.product_id);
    perform public.raise_alert(new.tenant_id, 'low_stock', 'low_stock:' || new.location_id || ':' || new.product_id,
      'Low stock: ' || v_p.name,
      format('SKU %s: %s available, minimum %s.', v_p.sku, trim_scale(new.qty_available), trim_scale(v_p.min_stock_level)),
      'product', v_p.id, 'warning');
  else
    perform public.resolve_alert_key(new.tenant_id, 'out_of_stock:' || new.location_id || ':' || new.product_id);
    perform public.resolve_alert_key(new.tenant_id, 'low_stock:' || new.location_id || ':' || new.product_id);
  end if;
  return new;
end;
$$;
create trigger inventory_stock_alerts after update on public.inventory
  for each row execute function public.inventory_stock_alerts();

-- ---------------------------------------------------------------------------
-- Cost maintenance (weighted average). Only through functions.
-- ---------------------------------------------------------------------------
-- Owner/admin sets an initial or corrected cost directly (no stock change).
-- Application 2 may route this through a 'cost_change' approval.
create or replace function public.product_set_cost(p_product_id uuid, p_cost numeric, p_reason text)
returns public.product_costs
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('products.manage');
  v_row public.product_costs;
begin
  if not public.has_permission('products.view_cost') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED', detail = 'Missing permission products.view_cost';
  end if;
  if p_cost is null or p_cost < 0 then
    raise exception using errcode = '22023', message = 'INVALID_COST', detail = 'Cost must be zero or more.';
  end if;
  update public.product_costs set average_cost = round(p_cost, 4), updated_at = now()
  where product_id = p_product_id and tenant_id = v_user.tenant_id
  returning * into v_row;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Product not found.';
  end if;
  perform public.write_audit(v_user.tenant_id, 'product.cost_set', 'products', p_product_id::text,
    null, jsonb_build_object('average_cost', v_row.average_cost), jsonb_build_object('reason', p_reason));
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.product_categories  enable row level security;
alter table public.products            enable row level security;
alter table public.product_costs       enable row level security;
alter table public.inventory           enable row level security;
alter table public.inventory_movements enable row level security;

create policy product_categories_select on public.product_categories for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy product_categories_insert on public.product_categories for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('products.manage')));
create policy product_categories_update on public.product_categories for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('products.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

create policy products_select on public.products for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy products_insert on public.products for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('products.manage')));
create policy products_update on public.products for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('products.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

create policy product_costs_select on public.product_costs for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('products.view_cost')));

create policy inventory_select on public.inventory for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and ((select public.has_permission('inventory.view')) or (select public.has_permission('sales.create'))));

create policy inventory_movements_select on public.inventory_movements for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('inventory.view_movements')));

grant select on public.product_categories, public.products, public.product_costs, public.inventory
  to authenticated;
-- unit_cost is sensitive: not granted. Cost-permitted users read it via inventory_movement_costs.
grant select (id, tenant_id, location_id, product_id, movement_type, bucket, quantity, previous_qty, resulting_qty,
              group_id, reference_type, reference_id, reference_number, sale_id, sale_item_id,
              reverses_movement_id, approval_request_id, reason, created_by, created_at)
  on public.inventory_movements to authenticated;

create view public.inventory_movement_costs with (security_barrier = true) as
  select m.id, m.tenant_id, m.product_id, m.movement_type, m.quantity, m.unit_cost, m.created_at
  from public.inventory_movements m
  where m.tenant_id = public.current_tenant_id()
    and public.has_permission('products.view_cost')
    and public.has_permission('inventory.view_movements');
grant select on public.inventory_movement_costs to authenticated;
grant insert (tenant_id, name, parent_id, active, sort_order),
      update (name, parent_id, active, sort_order) on public.product_categories to authenticated;
-- No grant on created_by/created_at/updated_at/id: set by the database.
grant insert (tenant_id, sku, barcode, name, description, category_id, brand, image_path, unit, allow_fractional_qty,
              selling_price, price_includes_tax, gst_rate, hsn_sac, track_inventory, min_stock_level,
              reorder_quantity, status),
      update (sku, barcode, name, description, category_id, brand, image_path, unit, allow_fractional_qty,
              selling_price, price_includes_tax, gst_rate, hsn_sac, track_inventory, min_stock_level,
              reorder_quantity, status)
  on public.products to authenticated;

grant execute on function public.product_set_cost(uuid, numeric, text) to authenticated;
-- apply_stock_movement / lock_inventory_rows are internal: no grant to clients.

-- Realtime: both apps listen for stock and catalogue changes (RLS still applies).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.inventory, public.products;
  end if;
end $$;

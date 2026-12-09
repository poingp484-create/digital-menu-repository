-- =============================================================================
-- 1200 INVENTORY APPLICATION — helpers, purchasing, receiving, supplier returns
-- Lock order (shared contract §4): inventory rows → document sequence → other rows.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Internal helpers (no client grants)
-- ---------------------------------------------------------------------------
create or replace function public.inv_default_location(p_tenant_id uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp
as $$
  select id from public.locations where tenant_id = p_tenant_id and is_default and active limit 1;
$$;

-- One approval rule for every inventory request:
--   owner → never; without approvals.decide → always;
--   otherwise above the configured threshold (0 = always) or when the setting requires it.
create or replace function public.inv_needs_approval(p_kind text, p_size numeric default 0)
returns boolean language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_s public.tenant_settings;
begin
  if public.current_app_role() = 'owner' then
    return false;
  end if;
  if not public.has_permission('approvals.decide') then
    return true;
  end if;
  select * into v_s from public.tenant_settings where tenant_id = public.current_tenant_id();
  return case p_kind
    when 'quantity'        then abs(p_size) > v_s.stock_adjustment_approval_qty or v_s.stock_adjustment_approval_qty = 0
    when 'damage_value'    then p_size > v_s.damage_writeoff_approval_value or v_s.damage_writeoff_approval_value = 0
    when 'supplier_return' then v_s.supplier_return_requires_approval
    when 'cost_change'     then v_s.cost_change_requires_approval
    else true end;
end;
$$;

-- Validates a quantity for a product (positive, ≤ 3 decimals, whole units unless the product allows fractions).
create or replace function public.inv_check_qty(p_product public.products, p_qty numeric, p_allow_zero boolean default false)
returns void language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if p_qty is null or p_qty < 0 or (p_qty = 0 and not p_allow_zero) or p_qty > 10000000
     or p_qty <> round(p_qty, 3) or (not p_product.allow_fractional_qty and p_qty <> trunc(p_qty)) then
    raise exception using errcode = '22023', message = 'INVALID_QUANTITY',
      detail = json_build_object('product_id', p_product.id, 'sku', p_product.sku, 'quantity', p_qty)::text;
  end if;
end;
$$;

-- Loads a stock-tracked, active product of the caller's tenant.
create or replace function public.inv_product(p_tenant_id uuid, p_product_id uuid, p_allow_archived boolean default false)
returns public.products language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_p public.products;
begin
  select * into v_p from public.products where id = p_product_id and tenant_id = p_tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = json_build_object('product_id', p_product_id)::text;
  end if;
  if not v_p.track_inventory then
    raise exception using errcode = '22023', message = 'NOT_TRACKED', detail = json_build_object('sku', v_p.sku)::text;
  end if;
  if v_p.status <> 'active' and not p_allow_archived then
    raise exception using errcode = '22023', message = 'PRODUCT_ARCHIVED', detail = json_build_object('sku', v_p.sku)::text;
  end if;
  return v_p;
end;
$$;

-- Weighted average cost on receipt. Caller holds the inventory row lock.
--   new_avg = (Q × avg + q × c) / (Q + q); Q = all physical units (on hand + damaged + pending inspection).
create or replace function public.inv_receive_cost(
  p_tenant_id uuid, p_product_id uuid, p_qty numeric, p_cost numeric, p_ref_type text, p_ref_id uuid
) returns numeric language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_c public.product_costs;
  v_q numeric;
  v_new numeric;
begin
  select * into v_c from public.product_costs where product_id = p_product_id and tenant_id = p_tenant_id for update;
  select coalesce(sum(qty_on_hand + qty_damaged + qty_pending_inspection), 0) into v_q
  from public.inventory where tenant_id = p_tenant_id and product_id = p_product_id;
  if v_q <= 0 then
    v_new := p_cost;
  else
    v_new := (v_q * v_c.average_cost + p_qty * p_cost) / (v_q + p_qty);
  end if;
  perform set_config('app.cost_source', 'purchase_receipt', true);
  perform set_config('app.cost_ref_type', coalesce(p_ref_type, ''), true);
  perform set_config('app.cost_ref_id', coalesce(p_ref_id::text, ''), true);
  update public.product_costs
     set average_cost = round(v_new, 4), last_purchase_cost = round(p_cost, 4), updated_at = now()
   where product_id = p_product_id;
  perform set_config('app.cost_source', '', true);
  perform set_config('app.cost_ref_type', '', true);
  perform set_config('app.cost_ref_id', '', true);
  return round(v_new, 4);
end;
$$;

-- ---------------------------------------------------------------------------
-- Product ↔ supplier links
-- ---------------------------------------------------------------------------
create or replace function public.product_suppliers_set(p_product_id uuid, p_links jsonb)
returns integer language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('suppliers.manage');
  v_link jsonb;
  v_ids uuid[] := '{}';
  v_pref integer := 0;
begin
  perform 1 from public.products where id = p_product_id and tenant_id = v_user.tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Product not found.';
  end if;
  if jsonb_typeof(coalesce(p_links, '[]')) <> 'array' or jsonb_array_length(coalesce(p_links, '[]')) > 20 then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'Up to 20 suppliers per product.';
  end if;
  for v_link in select * from jsonb_array_elements(coalesce(p_links, '[]')) loop
    perform 1 from public.suppliers where id = (v_link ->> 'supplier_id')::uuid and tenant_id = v_user.tenant_id;
    if not found then
      raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Supplier not found.';
    end if;
    if (v_link ->> 'supplier_id')::uuid = any(v_ids) then
      raise exception using errcode = '22023', message = 'DUPLICATE_SUPPLIER', detail = 'A supplier is listed twice.';
    end if;
    v_ids := v_ids || (v_link ->> 'supplier_id')::uuid;
    v_pref := v_pref + case when coalesce((v_link ->> 'is_preferred')::boolean, false) then 1 else 0 end;
  end loop;
  if v_pref > 1 then
    raise exception using errcode = '22023', message = 'ONE_PREFERRED_SUPPLIER', detail = 'Only one supplier can be preferred.';
  end if;

  delete from public.product_suppliers where product_id = p_product_id and not (supplier_id = any(v_ids));
  update public.product_suppliers set is_preferred = false where product_id = p_product_id and is_preferred;
  for v_link in select * from jsonb_array_elements(coalesce(p_links, '[]')) loop
    insert into public.product_suppliers (tenant_id, product_id, supplier_id, supplier_sku, is_preferred)
    values (v_user.tenant_id, p_product_id, (v_link ->> 'supplier_id')::uuid,
            left(trim(coalesce(v_link ->> 'supplier_sku', '')), 60), coalesce((v_link ->> 'is_preferred')::boolean, false))
    on conflict (tenant_id, product_id, supplier_id)
    do update set supplier_sku = excluded.supplier_sku, is_preferred = excluded.is_preferred;
  end loop;
  return cardinality(v_ids);
end;
$$;

-- ---------------------------------------------------------------------------
-- Purchase orders
-- ---------------------------------------------------------------------------
-- Create or update a DRAFT order: {id?, supplier_id, expected_date?, notes?, items:[{product_id, quantity, unit_cost, gst_rate?}]}
create or replace function public.purchase_order_save(p jsonb)
returns public.purchase_orders language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('purchases.manage');
  v_po public.purchase_orders;
  v_item jsonb;
  v_prod public.products;
  v_line integer := 0;
  v_cost numeric;
  v_gst numeric;
  v_seen uuid[] := '{}';
  v_expected date := nullif(p ->> 'expected_date', '')::date;
begin
  if not public.has_permission('products.view_cost') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED', detail = 'Missing permission products.view_cost';
  end if;
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') not between 1 and 200 then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'An order needs 1 to 200 lines.';
  end if;
  perform 1 from public.suppliers where id = (p ->> 'supplier_id')::uuid and tenant_id = v_user.tenant_id and active;
  if not found then
    raise exception using errcode = 'P0002', message = 'SUPPLIER_NOT_FOUND', detail = 'Choose an active supplier.';
  end if;
  if v_expected is not null and v_expected < (now() at time zone 'Asia/Kolkata')::date then
    raise exception using errcode = '22023', message = 'INVALID_DATE', detail = 'The expected delivery date is in the past.';
  end if;

  if nullif(p ->> 'id', '') is null then
    insert into public.purchase_orders (tenant_id, po_number, supplier_id, location_id, expected_date, notes, created_by)
    values (v_user.tenant_id, public.next_document_number(v_user.tenant_id, 'purchase_order', 'PO'),
            (p ->> 'supplier_id')::uuid, public.inv_default_location(v_user.tenant_id), v_expected,
            left(coalesce(p ->> 'notes', ''), 2000), v_user.id)
    returning * into v_po;
  else
    select * into v_po from public.purchase_orders where id = (p ->> 'id')::uuid and tenant_id = v_user.tenant_id for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Purchase order not found.';
    end if;
    if v_po.status <> 'draft' then
      raise exception using errcode = '55000', message = 'NOT_DRAFT', detail = 'Only a draft order can be edited.';
    end if;
    update public.purchase_orders set supplier_id = (p ->> 'supplier_id')::uuid, expected_date = v_expected,
           notes = left(coalesce(p ->> 'notes', ''), 2000)
     where id = v_po.id returning * into v_po;
    delete from public.purchase_order_items where purchase_order_id = v_po.id;
  end if;

  for v_item in select * from jsonb_array_elements(p -> 'items') loop
    v_prod := public.inv_product(v_user.tenant_id, (v_item ->> 'product_id')::uuid);
    if v_prod.id = any(v_seen) then
      raise exception using errcode = '22023', message = 'DUPLICATE_PRODUCT', detail = json_build_object('sku', v_prod.sku)::text;
    end if;
    v_seen := v_seen || v_prod.id;
    perform public.inv_check_qty(v_prod, (v_item ->> 'quantity')::numeric);
    v_cost := (v_item ->> 'unit_cost')::numeric;
    v_gst := coalesce((v_item ->> 'gst_rate')::numeric, v_prod.gst_rate);
    if v_cost is null or v_cost < 0 or v_cost > 100000000 or v_gst < 0 or v_gst > 100 then
      raise exception using errcode = '22023', message = 'INVALID_COST', detail = json_build_object('sku', v_prod.sku)::text;
    end if;
    v_line := v_line + 1;
    insert into public.purchase_order_items (tenant_id, purchase_order_id, line_no, product_id, ordered_qty, unit_cost, gst_rate)
    values (v_user.tenant_id, v_po.id, v_line, v_prod.id, (v_item ->> 'quantity')::numeric, round(v_cost, 4), round(v_gst, 2));
  end loop;
  return v_po;
end;
$$;

-- order | cancel | close
create or replace function public.purchase_order_set_status(p_id uuid, p_action text, p_reason text default null)
returns public.purchase_orders language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('purchases.manage');
  v_po public.purchase_orders;
  v_received numeric;
begin
  select * into v_po from public.purchase_orders where id = p_id and tenant_id = v_user.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Purchase order not found.';
  end if;
  select coalesce(sum(received_qty + rejected_qty), 0) into v_received from public.purchase_order_items where purchase_order_id = p_id;

  if p_action = 'order' then
    if v_po.status <> 'draft' then
      raise exception using errcode = '55000', message = 'NOT_DRAFT', detail = 'Only a draft order can be placed.';
    end if;
    perform 1 from public.suppliers where id = v_po.supplier_id and active;
    if not found then
      raise exception using errcode = '55000', message = 'SUPPLIER_ARCHIVED', detail = 'The supplier is archived.';
    end if;
    update public.purchase_orders set status = 'ordered', ordered_at = now() where id = p_id returning * into v_po;
  elsif p_action = 'cancel' then
    if v_po.status not in ('draft', 'ordered') or v_received > 0
       or exists (select 1 from public.goods_receipts where purchase_order_id = p_id) then
      raise exception using errcode = '55000', message = 'CANNOT_CANCEL',
        detail = 'Goods were already received against this order. Close it instead.';
    end if;
    if v_po.status <> 'draft' and length(trim(coalesce(p_reason, ''))) < 3 then
      raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Give a reason for cancelling.';
    end if;
    update public.purchase_orders set status = 'cancelled', closed_at = now(), close_reason = nullif(trim(coalesce(p_reason, '')), '')
     where id = p_id returning * into v_po;
  elsif p_action = 'close' then
    -- A partly received order, or an ordered one whose deliveries were all rejected, can be closed.
    if not (v_po.status = 'partially_received'
            or (v_po.status = 'ordered' and exists (select 1 from public.goods_receipts where purchase_order_id = p_id))) then
      raise exception using errcode = '55000', message = 'CANNOT_CLOSE', detail = 'Only an order with at least one delivery can be closed.';
    end if;
    if length(trim(coalesce(p_reason, ''))) < 3 then
      raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Give a reason for closing.';
    end if;
    update public.purchase_orders set status = 'closed', closed_at = now(), close_reason = trim(p_reason)
     where id = p_id returning * into v_po;
  else
    raise exception using errcode = '22023', message = 'INVALID_ACTION', detail = 'Action must be order, cancel or close.';
  end if;
  if v_po.status in ('cancelled', 'closed') then
    perform public.resolve_alert_key(v_user.tenant_id, 'overdue_delivery:' || v_po.id);
  end if;
  return v_po;
end;
$$;

-- Receiving clerks: open orders and remaining quantities, without costs.
create or replace function public.receiving_open_orders()
returns table (id uuid, po_number text, supplier_id uuid, supplier_name text, status text, order_date date,
               expected_date date, open_lines integer)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.receive');
begin
  return query
  select po.id, po.po_number, po.supplier_id, s.name, po.status, po.order_date, po.expected_date,
         (select count(*)::integer from public.purchase_order_items i where i.purchase_order_id = po.id and i.received_qty < i.ordered_qty)
  from public.purchase_orders po join public.suppliers s on s.id = po.supplier_id
  where po.tenant_id = v_user.tenant_id and po.status in ('ordered', 'partially_received')
  order by po.expected_date nulls last, po.po_number;
end;
$$;

create or replace function public.receiving_order_lines(p_po_id uuid)
returns table (po_item_id uuid, product_id uuid, sku text, barcode text, name text, unit text, allow_fractional_qty boolean,
               ordered_qty numeric, received_qty numeric, rejected_qty numeric, remaining_qty numeric)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.receive');
begin
  perform 1 from public.purchase_orders where id = p_po_id and tenant_id = v_user.tenant_id and status in ('ordered', 'partially_received');
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'No open purchase order with this id.';
  end if;
  return query
  select i.id, p.id, p.sku, p.barcode, p.name, p.unit, p.allow_fractional_qty, i.ordered_qty, i.received_qty, i.rejected_qty,
         greatest(i.ordered_qty - i.received_qty, 0)
  from public.purchase_order_items i join public.products p on p.id = i.product_id
  where i.purchase_order_id = p_po_id
  order by i.line_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Goods receiving — the only purchase step that changes stock.
-- p: {client_txn_id, purchase_order_id?, supplier_id?, supplier_invoice_number?, supplier_invoice_date?,
--     attachment_path?, notes?, items:[{product_id, po_item_id?, received_qty, rejected_qty?, reject_reason?,
--     unit_cost?, gst_rate?}]}
-- Against a purchase order the cost comes from the order (receiving clerks never send or see costs);
-- a receipt without an order needs purchases.manage and costs on every line.
-- ---------------------------------------------------------------------------
create or replace function public.goods_receipt_create(p jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.receive');
  v_purch boolean := public.has_permission('purchases.manage');
  v_txn uuid;
  v_grn public.goods_receipts;
  v_po public.purchase_orders;
  v_supplier uuid;
  v_location uuid;
  v_item jsonb;
  v_prod public.products;
  v_poi public.purchase_order_items;
  v_lines jsonb := '[]'::jsonb;
  v_line jsonb;
  v_ids uuid[] := '{}';
  v_received numeric; v_rejected numeric; v_accepted numeric; v_cost numeric; v_gst numeric;
  v_value numeric; v_tax numeric; v_sub numeric := 0; v_taxsum numeric := 0;
  v_mov public.inventory_movements;
  v_n integer := 0;
  v_inv_date date := nullif(p ->> 'supplier_invoice_date', '')::date;
  v_open integer;
begin
  begin
    v_txn := (p ->> 'client_txn_id')::uuid;
  exception when others then
    v_txn := null;
  end;
  if v_txn is null then
    raise exception using errcode = '22023', message = 'CLIENT_TXN_ID_REQUIRED', detail = 'client_txn_id (uuid) is required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user.tenant_id::text || ':grn:' || v_txn::text, 0));
  select * into v_grn from public.goods_receipts where tenant_id = v_user.tenant_id and client_txn_id = v_txn;
  if found then
    if v_grn.received_by <> v_user.id then
      raise exception using errcode = '42501', message = 'TXN_ID_CONFLICT', detail = 'This receipt id belongs to another user.';
    end if;
    return jsonb_build_object('replayed', true, 'goods_receipt_id', v_grn.id, 'grn_number', v_grn.grn_number);
  end if;

  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') not between 1 and 300 then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'A receipt needs 1 to 300 lines.';
  end if;
  if v_inv_date is not null and v_inv_date > (now() at time zone 'Asia/Kolkata')::date + 1 then
    raise exception using errcode = '22023', message = 'INVALID_DATE', detail = 'The supplier invoice date is in the future.';
  end if;
  if nullif(p ->> 'attachment_path', '') is not null and split_part(p ->> 'attachment_path', '/', 1) <> v_user.tenant_id::text then
    raise exception using errcode = '42501', message = 'INVALID_ATTACHMENT', detail = 'Attachment is outside this business''s folder.';
  end if;

  if nullif(p ->> 'purchase_order_id', '') is not null then
    select * into v_po from public.purchase_orders where id = (p ->> 'purchase_order_id')::uuid and tenant_id = v_user.tenant_id;
    if not found then
      raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Purchase order not found.';
    end if;
    v_supplier := v_po.supplier_id;
    v_location := v_po.location_id;
  else
    if not v_purch or not public.has_permission('products.view_cost') then
      raise exception using errcode = '42501', message = 'PERMISSION_DENIED',
        detail = 'Receiving without a purchase order needs purchase permission (it records costs).';
    end if;
    select id into v_supplier from public.suppliers where id = (p ->> 'supplier_id')::uuid and tenant_id = v_user.tenant_id;
    if v_supplier is null then
      raise exception using errcode = 'P0002', message = 'SUPPLIER_NOT_FOUND', detail = 'Choose a supplier.';
    end if;
    v_location := public.inv_default_location(v_user.tenant_id);
  end if;

  -- Lock every affected inventory row first (deterministic order), then the order.
  select array_agg(distinct (e ->> 'product_id')::uuid) into v_ids from jsonb_array_elements(p -> 'items') e;
  perform public.lock_inventory_rows(v_location, v_ids);
  if v_po.id is not null then
    select * into v_po from public.purchase_orders where id = v_po.id for update;
    if v_po.status not in ('ordered', 'partially_received') then
      raise exception using errcode = '55000', message = 'ORDER_NOT_OPEN', detail = format('The order is %s.', v_po.status);
    end if;
  end if;

  -- Validate every line before writing anything.
  v_ids := '{}';
  for v_item in select * from jsonb_array_elements(p -> 'items') loop
    v_prod := public.inv_product(v_user.tenant_id, (v_item ->> 'product_id')::uuid);
    if v_prod.id = any(v_ids) then
      raise exception using errcode = '22023', message = 'DUPLICATE_PRODUCT', detail = json_build_object('sku', v_prod.sku)::text;
    end if;
    v_ids := v_ids || v_prod.id;
    v_received := (v_item ->> 'received_qty')::numeric;
    v_rejected := coalesce((v_item ->> 'rejected_qty')::numeric, 0);
    perform public.inv_check_qty(v_prod, v_received);
    perform public.inv_check_qty(v_prod, v_rejected, true);
    v_accepted := v_received - v_rejected;
    if v_accepted < 0 then
      raise exception using errcode = '22023', message = 'INVALID_QUANTITY',
        detail = json_build_object('sku', v_prod.sku, 'message', 'Rejected is more than received')::text;
    end if;
    if v_rejected > 0 and length(trim(coalesce(v_item ->> 'reject_reason', ''))) < 3 then
      raise exception using errcode = '22023', message = 'REJECT_REASON_REQUIRED', detail = json_build_object('sku', v_prod.sku)::text;
    end if;

    v_poi := null;
    if v_po.id is not null then
      select * into v_poi from public.purchase_order_items
      where purchase_order_id = v_po.id and product_id = v_prod.id for update;
      if not found then
        raise exception using errcode = '22023', message = 'NOT_ON_ORDER', detail = json_build_object('sku', v_prod.sku)::text;
      end if;
      if v_poi.received_qty + v_accepted > v_poi.ordered_qty then
        raise exception using errcode = '22023', message = 'OVER_RECEIPT',
          detail = json_build_object('sku', v_prod.sku, 'ordered', v_poi.ordered_qty, 'already_received', v_poi.received_qty,
                                     'accepting', v_accepted)::text;
      end if;
      v_cost := v_poi.unit_cost;
      v_gst := v_poi.gst_rate;
      if v_purch and (v_item ->> 'unit_cost') is not null then
        v_cost := (v_item ->> 'unit_cost')::numeric;     -- invoice price differs from the order
      end if;
    else
      v_cost := (v_item ->> 'unit_cost')::numeric;
      v_gst := coalesce((v_item ->> 'gst_rate')::numeric, v_prod.gst_rate);
    end if;
    if v_cost is null or v_cost < 0 or v_cost > 100000000 or v_gst < 0 or v_gst > 100 then
      raise exception using errcode = '22023', message = 'INVALID_COST', detail = json_build_object('sku', v_prod.sku)::text;
    end if;
    v_value := round(v_accepted * v_cost, 2);
    v_tax := round(v_value * v_gst / 100, 2);
    v_sub := v_sub + v_value;
    v_taxsum := v_taxsum + v_tax;
    v_lines := v_lines || jsonb_build_object('product_id', v_prod.id, 'po_item_id', v_poi.id, 'received', v_received,
      'rejected', v_rejected, 'accepted', v_accepted, 'reason', nullif(trim(coalesce(v_item ->> 'reject_reason', '')), ''),
      'cost', round(v_cost, 4), 'gst', round(v_gst, 2), 'value', v_value, 'tax', v_tax);
  end loop;

  insert into public.goods_receipts (tenant_id, grn_number, client_txn_id, supplier_id, purchase_order_id, location_id,
    supplier_invoice_number, supplier_invoice_date, attachment_path, notes, subtotal, tax_total, grand_total, received_by)
  values (v_user.tenant_id, public.next_document_number(v_user.tenant_id, 'goods_receipt', 'GRN'), v_txn, v_supplier, v_po.id,
    v_location, left(trim(coalesce(p ->> 'supplier_invoice_number', '')), 60), v_inv_date, nullif(p ->> 'attachment_path', ''),
    left(coalesce(p ->> 'notes', ''), 2000), v_sub, v_taxsum, v_sub + v_taxsum, v_user.id)
  returning * into v_grn;

  for v_line in select * from jsonb_array_elements(v_lines) loop
    v_n := v_n + 1;
    v_mov := null;
    if (v_line ->> 'accepted')::numeric > 0 then
      perform public.inv_receive_cost(v_user.tenant_id, (v_line ->> 'product_id')::uuid, (v_line ->> 'accepted')::numeric,
                                      (v_line ->> 'cost')::numeric, 'goods_receipt', v_grn.id);
      v_mov := public.apply_stock_movement(v_user.tenant_id, v_location, (v_line ->> 'product_id')::uuid, 'purchase_receipt',
        'on_hand', (v_line ->> 'accepted')::numeric, p_reference_type => 'goods_receipt', p_reference_id => v_grn.id,
        p_reference_number => v_grn.grn_number, p_reason => 'Goods received', p_unit_cost => (v_line ->> 'cost')::numeric);
    end if;
    insert into public.goods_receipt_items (tenant_id, goods_receipt_id, line_no, product_id, po_item_id, received_qty,
      accepted_qty, rejected_qty, reject_reason, unit_cost, gst_rate, line_value, line_tax, movement_id)
    values (v_user.tenant_id, v_grn.id, v_n, (v_line ->> 'product_id')::uuid, nullif(v_line ->> 'po_item_id', '')::uuid,
      (v_line ->> 'received')::numeric, (v_line ->> 'accepted')::numeric, (v_line ->> 'rejected')::numeric, v_line ->> 'reason',
      (v_line ->> 'cost')::numeric, (v_line ->> 'gst')::numeric, (v_line ->> 'value')::numeric, (v_line ->> 'tax')::numeric, v_mov.id);
    if nullif(v_line ->> 'po_item_id', '') is not null then
      update public.purchase_order_items
         set received_qty = received_qty + (v_line ->> 'accepted')::numeric,
             rejected_qty = rejected_qty + (v_line ->> 'rejected')::numeric
       where id = (v_line ->> 'po_item_id')::uuid;
    end if;
  end loop;

  if v_po.id is not null then
    select count(*) into v_open from public.purchase_order_items where purchase_order_id = v_po.id and received_qty < ordered_qty;
    -- A delivery that was entirely rejected leaves the order as it was.
    update public.purchase_orders
       set status = case when v_open = 0 then 'received'
                         when exists (select 1 from public.purchase_order_items i
                                      where i.purchase_order_id = v_po.id and i.received_qty > 0) then 'partially_received'
                         else status end
     where id = v_po.id returning * into v_po;
    if v_po.status = 'received' then
      perform public.resolve_alert_key(v_user.tenant_id, 'overdue_delivery:' || v_po.id);
    end if;
  end if;

  return jsonb_build_object('replayed', false, 'goods_receipt_id', v_grn.id, 'grn_number', v_grn.grn_number,
    'purchase_order_status', v_po.status, 'lines', v_n);
end;
$$;

create or replace function public.goods_receipt_record_payment(
  p_goods_receipt_id uuid, p_amount numeric, p_method text, p_reference text, p_paid_on date, p_note text default ''
) returns public.goods_receipts language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('purchases.manage');
  v_grn public.goods_receipts;
begin
  select * into v_grn from public.goods_receipts where id = p_goods_receipt_id and tenant_id = v_user.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Goods receipt not found.';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > v_grn.grand_total - v_grn.amount_paid then
    raise exception using errcode = '22023', message = 'INVALID_AMOUNT',
      detail = json_build_object('outstanding', v_grn.grand_total - v_grn.amount_paid)::text;
  end if;
  if p_paid_on is null or p_paid_on > (now() at time zone 'Asia/Kolkata')::date + 1 then
    raise exception using errcode = '22023', message = 'INVALID_DATE', detail = 'Enter the payment date.';
  end if;
  insert into public.supplier_payments (tenant_id, goods_receipt_id, amount, method, reference, paid_on, note, created_by)
  values (v_user.tenant_id, v_grn.id, p_amount, p_method, left(trim(coalesce(p_reference, '')), 80), p_paid_on,
          left(coalesce(p_note, ''), 500), v_user.id);
  update public.goods_receipts
     set amount_paid = amount_paid + p_amount,
         payment_status = case when amount_paid + p_amount >= grand_total then 'paid' else 'partial' end
   where id = v_grn.id returning * into v_grn;
  return v_grn;
end;
$$;

-- ---------------------------------------------------------------------------
-- Supplier returns
-- ---------------------------------------------------------------------------
create or replace function public.inv_apply_supplier_return(p_id uuid, p_approval_id uuid)
returns public.supplier_returns language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_ret public.supplier_returns;
  v_item public.supplier_return_items;
  v_mov public.inventory_movements;
  v_credit numeric := 0;
  v_ids uuid[];
begin
  select * into v_ret from public.supplier_returns where id = p_id;
  select array_agg(product_id) into v_ids from public.supplier_return_items where supplier_return_id = p_id;
  perform public.lock_inventory_rows(v_ret.location_id, v_ids);
  select * into v_ret from public.supplier_returns where id = p_id for update;
  if v_ret.status <> 'pending_approval' then
    raise exception using errcode = '55000', message = 'ALREADY_DECIDED', detail = format('The return is %s.', v_ret.status);
  end if;
  for v_item in select * from public.supplier_return_items where supplier_return_id = p_id order by line_no loop
    v_mov := public.apply_stock_movement(v_ret.tenant_id, v_ret.location_id, v_item.product_id, 'supplier_return', v_item.bucket,
      -v_item.quantity, p_reference_type => 'supplier_return', p_reference_id => v_ret.id,
      p_reference_number => v_ret.return_number, p_approval_request_id => p_approval_id, p_reason => v_ret.reason);
    update public.supplier_return_items set unit_cost = v_mov.unit_cost, movement_id = v_mov.id where id = v_item.id;
    v_credit := v_credit + round(v_item.quantity * coalesce(v_mov.unit_cost, 0), 2);
  end loop;
  update public.supplier_returns set status = 'completed', completed_at = now(), credit_value = v_credit
   where id = p_id returning * into v_ret;
  return v_ret;
end;
$$;

-- p: {client_txn_id, supplier_id, goods_receipt_id?, reason, items:[{product_id, quantity, bucket?}]}
create or replace function public.supplier_return_create(p jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('purchases.manage');
  v_txn uuid;
  v_ret public.supplier_returns;
  v_item jsonb;
  v_prod public.products;
  v_bucket public.stock_bucket;
  v_location uuid := public.inv_default_location(v_user.tenant_id);
  v_ids uuid[];
  v_seen text[] := '{}';
  v_n integer := 0;
  v_have numeric;
  v_req public.approval_requests;
begin
  begin
    v_txn := (p ->> 'client_txn_id')::uuid;
  exception when others then
    v_txn := null;
  end;
  if v_txn is null then
    raise exception using errcode = '22023', message = 'CLIENT_TXN_ID_REQUIRED', detail = 'client_txn_id (uuid) is required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user.tenant_id::text || ':srn:' || v_txn::text, 0));
  select * into v_ret from public.supplier_returns where tenant_id = v_user.tenant_id and client_txn_id = v_txn;
  if found then
    return jsonb_build_object('replayed', true, 'supplier_return_id', v_ret.id, 'return_number', v_ret.return_number,
                              'status', v_ret.status, 'approval_request_id', v_ret.approval_request_id);
  end if;
  if length(trim(coalesce(p ->> 'reason', ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Give a reason for the return.';
  end if;
  perform 1 from public.suppliers where id = (p ->> 'supplier_id')::uuid and tenant_id = v_user.tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'SUPPLIER_NOT_FOUND', detail = 'Choose a supplier.';
  end if;
  if nullif(p ->> 'goods_receipt_id', '') is not null then
    perform 1 from public.goods_receipts where id = (p ->> 'goods_receipt_id')::uuid and tenant_id = v_user.tenant_id
      and supplier_id = (p ->> 'supplier_id')::uuid;
    if not found then
      raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'That goods receipt is not from this supplier.';
    end if;
  end if;
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') not between 1 and 100 then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'A return needs 1 to 100 lines.';
  end if;

  select array_agg(distinct (e ->> 'product_id')::uuid) into v_ids from jsonb_array_elements(p -> 'items') e;
  perform public.lock_inventory_rows(v_location, v_ids);

  insert into public.supplier_returns (tenant_id, return_number, client_txn_id, supplier_id, goods_receipt_id, location_id,
                                       reason, requested_by)
  values (v_user.tenant_id, public.next_document_number(v_user.tenant_id, 'supplier_return', 'SRN'), v_txn,
          (p ->> 'supplier_id')::uuid, nullif(p ->> 'goods_receipt_id', '')::uuid, v_location, trim(p ->> 'reason'), v_user.id)
  returning * into v_ret;

  for v_item in select * from jsonb_array_elements(p -> 'items') loop
    v_prod := public.inv_product(v_user.tenant_id, (v_item ->> 'product_id')::uuid, true);
    v_bucket := coalesce(nullif(v_item ->> 'bucket', ''), 'on_hand')::public.stock_bucket;
    if v_bucket not in ('on_hand', 'damaged') then
      raise exception using errcode = '22023', message = 'INVALID_BUCKET', detail = 'Return sellable or damaged stock.';
    end if;
    if (v_prod.id::text || v_bucket::text) = any(v_seen) then
      raise exception using errcode = '22023', message = 'DUPLICATE_PRODUCT', detail = json_build_object('sku', v_prod.sku)::text;
    end if;
    v_seen := v_seen || (v_prod.id::text || v_bucket::text);
    perform public.inv_check_qty(v_prod, (v_item ->> 'quantity')::numeric);
    select case when v_bucket = 'on_hand' then qty_available else qty_damaged end into v_have
    from public.inventory where location_id = v_location and product_id = v_prod.id;
    if (v_item ->> 'quantity')::numeric > v_have then
      raise exception using errcode = 'P0001', message = 'INSUFFICIENT_STOCK',
        detail = json_build_object('product_id', v_prod.id, 'sku', v_prod.sku, 'bucket', v_bucket, 'available', v_have,
                                   'requested', (v_item ->> 'quantity')::numeric)::text;
    end if;
    v_n := v_n + 1;
    insert into public.supplier_return_items (tenant_id, supplier_return_id, line_no, product_id, quantity, bucket)
    values (v_user.tenant_id, v_ret.id, v_n, v_prod.id, (v_item ->> 'quantity')::numeric, v_bucket);
  end loop;

  if public.inv_needs_approval('supplier_return') then
    -- The request shows what goes back, never its cost: approvers may not have cost permission.
    v_req := public.create_approval_request('supplier_return', trim(p ->> 'reason'), 'supplier_return', v_ret.id,
      jsonb_build_object('supplier_return_id', v_ret.id, 'return_number', v_ret.return_number,
        'supplier', (select name from public.suppliers where id = v_ret.supplier_id),
        'lines', (select jsonb_agg(jsonb_build_object('product_id', i.product_id, 'sku', pr.sku, 'name', pr.name,
                                                      'quantity', i.quantity, 'bucket', i.bucket) order by i.line_no)
                  from public.supplier_return_items i join public.products pr on pr.id = i.product_id
                  where i.supplier_return_id = v_ret.id)));
    update public.supplier_returns set approval_request_id = v_req.id where id = v_ret.id returning * into v_ret;
    return jsonb_build_object('replayed', false, 'applied', false, 'supplier_return_id', v_ret.id,
                              'return_number', v_ret.return_number, 'status', v_ret.status, 'approval_request_id', v_req.id);
  end if;
  v_ret := public.inv_apply_supplier_return(v_ret.id, null);
  return jsonb_build_object('replayed', false, 'applied', true, 'supplier_return_id', v_ret.id,
                            'return_number', v_ret.return_number, 'status', v_ret.status);
end;
$$;

create or replace function public.approval_apply_supplier_return(p_req public.approval_requests)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_ret public.supplier_returns;
begin
  v_ret := public.inv_apply_supplier_return((p_req.payload ->> 'supplier_return_id')::uuid, p_req.id);
  return jsonb_build_object('supplier_return_id', v_ret.id, 'return_number', v_ret.return_number);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant execute on function public.product_suppliers_set(uuid, jsonb), public.purchase_order_save(jsonb),
  public.purchase_order_set_status(uuid, text, text), public.receiving_open_orders(),
  public.receiving_order_lines(uuid), public.goods_receipt_create(jsonb),
  public.goods_receipt_record_payment(uuid, numeric, text, text, date, text), public.supplier_return_create(jsonb)
  to authenticated;

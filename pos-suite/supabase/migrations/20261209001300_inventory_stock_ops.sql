-- =============================================================================
-- 1300 INVENTORY APPLICATION — adjustments, damage, inspection, counts, cost changes
-- Every function: permission check → inventory row locks → ledger via apply_stock_movement.
-- Approvals use the shared queue; approval_decide() calls approval_apply_<type>().
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Stock adjustments
-- ---------------------------------------------------------------------------
create or replace function public.inv_apply_adjustment(p_id uuid, p_approval_id uuid)
returns public.stock_adjustments language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_adj public.stock_adjustments;
  v_mov public.inventory_movements;
begin
  select * into v_adj from public.stock_adjustments where id = p_id;
  perform public.lock_inventory_rows(v_adj.location_id, array[v_adj.product_id]);
  select * into v_adj from public.stock_adjustments where id = p_id for update;
  if v_adj.status <> 'pending_approval' then
    raise exception using errcode = '55000', message = 'ALREADY_DECIDED', detail = format('The adjustment is %s.', v_adj.status);
  end if;
  v_mov := public.apply_stock_movement(v_adj.tenant_id, v_adj.location_id, v_adj.product_id,
    case when v_adj.quantity > 0 then 'adjustment_increase' else 'adjustment_decrease' end::public.movement_type,
    v_adj.bucket, v_adj.quantity, p_reference_type => 'stock_adjustment', p_reference_id => v_adj.id,
    p_reference_number => v_adj.adjustment_number, p_approval_request_id => p_approval_id,
    p_reason => v_adj.reason_code || ': ' || v_adj.reason);
  update public.stock_adjustments
     set status = 'applied', applied_by = auth.uid(), applied_at = now(), movement_id = v_mov.id,
         applied_previous_qty = v_mov.previous_qty, applied_resulting_qty = v_mov.resulting_qty
   where id = p_id returning * into v_adj;
  return v_adj;
end;
$$;

create or replace function public.stock_adjustment_request(
  p_product_id uuid, p_quantity numeric, p_reason_code text, p_reason text, p_bucket text default 'on_hand'
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.adjust_request');
  v_prod public.products := public.inv_product(v_user.tenant_id, p_product_id, true);
  v_location uuid := public.inv_default_location(v_user.tenant_id);
  v_bucket public.stock_bucket;
  v_inv public.inventory;
  v_prev numeric;
  v_adj public.stock_adjustments;
  v_req public.approval_requests;
begin
  if p_quantity is null or p_quantity = 0 then
    raise exception using errcode = '22023', message = 'INVALID_QUANTITY', detail = 'Enter the change, e.g. +5 or -2.';
  end if;
  perform public.inv_check_qty(v_prod, abs(p_quantity));
  if p_bucket not in ('on_hand', 'damaged') then
    raise exception using errcode = '22023', message = 'INVALID_BUCKET', detail = 'Adjust sellable or damaged stock.';
  end if;
  v_bucket := p_bucket::public.stock_bucket;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Explain the adjustment.';
  end if;
  if coalesce(p_reason_code, '') not in ('correction', 'found', 'missing', 'theft', 'data_entry_error', 'other') then
    raise exception using errcode = '22023', message = 'INVALID_REASON_CODE',
      detail = 'Reason must be correction, found, missing, theft, data_entry_error or other.';
  end if;

  perform public.lock_inventory_rows(v_location, array[p_product_id]);
  if exists (select 1 from public.stock_count_items where location_id = v_location and product_id = p_product_id and is_active) then
    raise exception using errcode = '55000', message = 'COUNT_IN_PROGRESS',
      detail = 'This product is in an open stock count. Finish or cancel the count first.';
  end if;
  select * into v_inv from public.inventory where location_id = v_location and product_id = p_product_id;
  v_prev := case when v_bucket = 'on_hand' then v_inv.qty_on_hand else v_inv.qty_damaged end;
  if v_prev + p_quantity < 0 or (v_bucket = 'on_hand' and v_inv.qty_available + p_quantity < 0) then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_STOCK',
      detail = json_build_object('product_id', p_product_id, 'sku', v_prod.sku, 'available',
                                 case when v_bucket = 'on_hand' then v_inv.qty_available else v_prev end,
                                 'requested', -p_quantity)::text;
  end if;

  insert into public.stock_adjustments (tenant_id, adjustment_number, location_id, product_id, bucket, quantity, reason_code,
                                        reason, previous_qty, proposed_qty, requested_by)
  values (v_user.tenant_id, public.next_document_number(v_user.tenant_id, 'stock_adjustment', 'ADJ'), v_location, p_product_id,
          v_bucket, p_quantity, p_reason_code, trim(p_reason), v_prev, v_prev + p_quantity, v_user.id)
  returning * into v_adj;

  if public.inv_needs_approval('quantity', abs(p_quantity)) then
    v_req := public.create_approval_request('stock_adjustment', trim(p_reason), 'stock_adjustment', v_adj.id,
      jsonb_build_object('adjustment_id', v_adj.id, 'adjustment_number', v_adj.adjustment_number, 'product_id', p_product_id,
                         'sku', v_prod.sku, 'name', v_prod.name, 'bucket', v_bucket, 'quantity', p_quantity,
                         'previous_qty', v_prev, 'proposed_qty', v_prev + p_quantity));
    update public.stock_adjustments set approval_request_id = v_req.id where id = v_adj.id returning * into v_adj;
    return jsonb_build_object('applied', false, 'adjustment_id', v_adj.id, 'adjustment_number', v_adj.adjustment_number,
                              'approval_request_id', v_req.id);
  end if;
  v_adj := public.inv_apply_adjustment(v_adj.id, null);
  return jsonb_build_object('applied', true, 'adjustment_id', v_adj.id, 'adjustment_number', v_adj.adjustment_number,
                            'resulting_qty', v_adj.applied_resulting_qty);
end;
$$;

create or replace function public.approval_apply_stock_adjustment(p_req public.approval_requests)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_adj public.stock_adjustments := public.inv_apply_adjustment((p_req.payload ->> 'adjustment_id')::uuid, p_req.id);
begin
  return jsonb_build_object('adjustment_number', v_adj.adjustment_number, 'previous_qty', v_adj.applied_previous_qty,
                            'resulting_qty', v_adj.applied_resulting_qty);
end;
$$;

-- ---------------------------------------------------------------------------
-- Damaged, expired and lost goods
--   damaged / expired: on_hand → damaged (paired movements, one group)
--   lost (missing):    on_hand decreases (nothing physical left to hold)
-- ---------------------------------------------------------------------------
create or replace function public.inv_apply_damage(p_id uuid, p_approval_id uuid)
returns public.damaged_goods language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_d public.damaged_goods;
  v_out public.inventory_movements;
  v_group uuid := gen_random_uuid();
begin
  select * into v_d from public.damaged_goods where id = p_id;
  perform public.lock_inventory_rows(v_d.location_id, array[v_d.product_id]);
  select * into v_d from public.damaged_goods where id = p_id for update;
  if v_d.status <> 'pending_approval' then
    raise exception using errcode = '55000', message = 'ALREADY_DECIDED', detail = format('The report is %s.', v_d.status);
  end if;
  v_out := public.apply_stock_movement(v_d.tenant_id, v_d.location_id, v_d.product_id, 'damage_writeoff', 'on_hand',
    -v_d.quantity, p_reference_type => 'damaged_goods', p_reference_id => v_d.id, p_reference_number => v_d.damage_number,
    p_approval_request_id => p_approval_id, p_reason => v_d.category || ': ' || v_d.description, p_group_id => v_group);
  if v_d.category in ('damaged', 'expired') then
    perform public.apply_stock_movement(v_d.tenant_id, v_d.location_id, v_d.product_id, 'damage_writeoff', 'damaged',
      v_d.quantity, p_reference_type => 'damaged_goods', p_reference_id => v_d.id, p_reference_number => v_d.damage_number,
      p_approval_request_id => p_approval_id, p_reason => v_d.category || ': ' || v_d.description, p_group_id => v_group,
      p_unit_cost => v_out.unit_cost);
  end if;
  update public.damaged_goods
     set status = 'recorded', recorded_at = now(), group_id = v_group,
         value_at_cost = round(v_d.quantity * coalesce(v_out.unit_cost, 0), 2)
   where id = p_id returning * into v_d;
  return v_d;
end;
$$;

-- p: {product_id, quantity, category, description, image_paths?, responsible_user_id?}
create or replace function public.damage_report(p jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.damage_report');
  v_prod public.products := public.inv_product(v_user.tenant_id, (p ->> 'product_id')::uuid, true);
  v_location uuid := public.inv_default_location(v_user.tenant_id);
  v_qty numeric := (p ->> 'quantity')::numeric;
  v_paths text[] := coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'image_paths', '[]'))), '{}');
  v_path text;
  v_inv public.inventory;
  v_value numeric;
  v_d public.damaged_goods;
  v_req public.approval_requests;
begin
  perform public.inv_check_qty(v_prod, v_qty);
  if coalesce(p ->> 'category', '') not in ('damaged', 'expired', 'lost') then
    raise exception using errcode = '22023', message = 'INVALID_CATEGORY', detail = 'Category must be damaged, expired or lost.';
  end if;
  if length(trim(coalesce(p ->> 'description', ''))) < 3 then
    raise exception using errcode = '22023', message = 'DESCRIPTION_REQUIRED', detail = 'Describe what happened.';
  end if;
  foreach v_path in array v_paths loop
    if split_part(v_path, '/', 1) <> v_user.tenant_id::text then
      raise exception using errcode = '42501', message = 'INVALID_ATTACHMENT', detail = 'Photo is outside this business''s folder.';
    end if;
  end loop;
  if nullif(p ->> 'responsible_user_id', '') is not null then
    perform 1 from public.users where id = (p ->> 'responsible_user_id')::uuid and tenant_id = v_user.tenant_id;
    if not found then
      raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Responsible employee not found.';
    end if;
  end if;

  perform public.lock_inventory_rows(v_location, array[v_prod.id]);
  select * into v_inv from public.inventory where location_id = v_location and product_id = v_prod.id;
  if v_qty > v_inv.qty_available then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_STOCK',
      detail = json_build_object('product_id', v_prod.id, 'sku', v_prod.sku, 'available', v_inv.qty_available, 'requested', v_qty)::text;
  end if;
  v_value := round(v_qty * coalesce((select average_cost from public.product_costs where product_id = v_prod.id), 0), 2);

  insert into public.damaged_goods (tenant_id, damage_number, location_id, product_id, quantity, category, description,
                                    image_paths, responsible_user_id, value_at_cost, reported_by)
  values (v_user.tenant_id, public.next_document_number(v_user.tenant_id, 'damaged_goods', 'DMG'), v_location, v_prod.id, v_qty,
          p ->> 'category', trim(p ->> 'description'), v_paths, nullif(p ->> 'responsible_user_id', '')::uuid, v_value, v_user.id)
  returning * into v_d;

  if public.inv_needs_approval('damage_value', v_value) then
    v_req := public.create_approval_request('damage_writeoff', trim(p ->> 'description'), 'damaged_goods', v_d.id,
      jsonb_build_object('damage_id', v_d.id, 'damage_number', v_d.damage_number, 'product_id', v_prod.id, 'sku', v_prod.sku,
                         'name', v_prod.name, 'category', v_d.category, 'quantity', v_qty,
                         'previous_qty', v_inv.qty_on_hand, 'proposed_qty', v_inv.qty_on_hand - v_qty));
      -- No value on the request: it is a cost, and approvers may not have cost permission.
      -- Cost-permitted approvers see it on the report (damaged_goods_costs).
    update public.damaged_goods set approval_request_id = v_req.id where id = v_d.id;
    return jsonb_build_object('applied', false, 'damage_id', v_d.id, 'damage_number', v_d.damage_number,
                              'approval_request_id', v_req.id);
  end if;
  v_d := public.inv_apply_damage(v_d.id, null);
  return jsonb_build_object('applied', true, 'damage_id', v_d.id, 'damage_number', v_d.damage_number);
end;
$$;

create or replace function public.approval_apply_damage_writeoff(p_req public.approval_requests)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_d public.damaged_goods := public.inv_apply_damage((p_req.payload ->> 'damage_id')::uuid, p_req.id);
begin
  return jsonb_build_object('damage_number', v_d.damage_number);
end;
$$;

-- Damaged units that are thrown away / destroyed (already written off from sellable stock).
create or replace function public.damaged_dispose(p_product_id uuid, p_quantity numeric, p_reason text)
returns public.inventory_movements language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('approvals.decide');
  v_prod public.products := public.inv_product(v_user.tenant_id, p_product_id, true);
  v_location uuid := public.inv_default_location(v_user.tenant_id);
begin
  perform public.inv_check_qty(v_prod, p_quantity);
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Say how the goods were disposed of.';
  end if;
  perform public.lock_inventory_rows(v_location, array[p_product_id]);
  return public.apply_stock_movement(v_user.tenant_id, v_location, p_product_id, 'damaged_disposal', 'damaged', -p_quantity,
    p_reference_type => 'disposal', p_reason => trim(p_reason));
end;
$$;

-- Customer returns waiting for inspection (from the POS) → sellable or damaged.
create or replace function public.inspection_release(p_product_id uuid, p_quantity numeric, p_to text, p_note text default null)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.receive');
  v_prod public.products := public.inv_product(v_user.tenant_id, p_product_id, true);
  v_location uuid := public.inv_default_location(v_user.tenant_id);
  v_group uuid := gen_random_uuid();
  v_in public.inventory_movements;
begin
  perform public.inv_check_qty(v_prod, p_quantity);
  if p_to not in ('on_hand', 'damaged') then
    raise exception using errcode = '22023', message = 'INVALID_BUCKET', detail = 'Release to sellable or damaged stock.';
  end if;
  perform public.lock_inventory_rows(v_location, array[p_product_id]);
  perform public.apply_stock_movement(v_user.tenant_id, v_location, p_product_id, 'inspection_release', 'pending_inspection',
    -p_quantity, p_reference_type => 'inspection', p_reason => coalesce(nullif(trim(p_note), ''), 'Inspection result'),
    p_group_id => v_group);
  v_in := public.apply_stock_movement(v_user.tenant_id, v_location, p_product_id, 'inspection_release', p_to::public.stock_bucket,
    p_quantity, p_reference_type => 'inspection', p_reason => coalesce(nullif(trim(p_note), ''), 'Inspection result'),
    p_group_id => v_group);
  return jsonb_build_object('group_id', v_group, 'to', p_to, 'resulting_qty', v_in.resulting_qty);
end;
$$;

-- ---------------------------------------------------------------------------
-- Physical stock counts
-- ---------------------------------------------------------------------------
create or replace function public.stock_count_start(
  p_scope text, p_category_id uuid default null, p_product_ids uuid[] default null, p_note text default ''
) returns public.stock_counts language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.count');
  v_location uuid := public.inv_default_location(v_user.tenant_id);
  v_ids uuid[];
  v_busy text;
  v_count public.stock_counts;
begin
  if p_scope = 'all' then
    select array_agg(id order by id) into v_ids from public.products
    where tenant_id = v_user.tenant_id and status = 'active' and track_inventory;
  elsif p_scope = 'category' then
    perform 1 from public.product_categories where id = p_category_id and tenant_id = v_user.tenant_id;
    if not found then
      raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Category not found.';
    end if;
    select array_agg(p.id order by p.id) into v_ids from public.products p
    where p.tenant_id = v_user.tenant_id and p.status = 'active' and p.track_inventory
      and p.category_id in (select c.id from public.product_categories c
                            where c.tenant_id = v_user.tenant_id and (c.id = p_category_id or c.parent_id = p_category_id));
  elsif p_scope = 'products' then
    if p_product_ids is null or cardinality(p_product_ids) not between 1 and 2000 then
      raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'Choose 1 to 2000 products.';
    end if;
    select array_agg(p.id order by p.id) into v_ids from public.products p
    where p.tenant_id = v_user.tenant_id and p.id = any(p_product_ids) and p.track_inventory;
    if cardinality(coalesce(v_ids, '{}')) <> (select count(distinct x) from unnest(p_product_ids) x) then
      raise exception using errcode = '22023', message = 'INVALID_PRODUCTS', detail = 'Some products are unknown or not stock-tracked.';
    end if;
  else
    raise exception using errcode = '22023', message = 'INVALID_SCOPE', detail = 'Scope must be all, category or products.';
  end if;
  if coalesce(cardinality(v_ids), 0) = 0 then
    raise exception using errcode = '22023', message = 'NOTHING_TO_COUNT', detail = 'No stock-tracked products in this selection.';
  end if;

  select string_agg(p.sku || ' (' || c.count_number || ')', ', ') into v_busy
  from (select i.product_id, i.stock_count_id from public.stock_count_items i
        where i.location_id = v_location and i.product_id = any(v_ids) and i.is_active limit 5) b
  join public.products p on p.id = b.product_id join public.stock_counts c on c.id = b.stock_count_id;
  if v_busy is not null then
    raise exception using errcode = '55000', message = 'COUNT_IN_PROGRESS',
      detail = 'Already in an open count: ' || v_busy;
  end if;

  insert into public.stock_counts (tenant_id, count_number, location_id, scope, category_id, note, started_by)
  values (v_user.tenant_id, public.next_document_number(v_user.tenant_id, 'stock_count', 'CNT'), v_location, p_scope,
          case when p_scope = 'category' then p_category_id end, left(coalesce(p_note, ''), 1000), v_user.id)
  returning * into v_count;
  insert into public.stock_count_items (tenant_id, stock_count_id, location_id, product_id)
  select v_user.tenant_id, v_count.id, v_location, x from unnest(v_ids) x;
  return v_count;
end;
$$;

-- System on-hand quantity of a product at a moment, rebuilt from the ledger.
-- Caller holds the inventory row lock.
create or replace function public.inv_on_hand_at(p_location_id uuid, p_product_id uuid, p_at timestamptz)
returns numeric language sql stable security definer
set search_path = public, pg_temp
as $$
  select i.qty_on_hand - coalesce((select sum(m.quantity) from public.inventory_movements m
                                    where m.location_id = p_location_id and m.product_id = p_product_id
                                      and m.bucket = 'on_hand' and m.created_at > p_at), 0)
  from public.inventory i where i.location_id = p_location_id and i.product_id = p_product_id;
$$;

-- Records count entries (online, or synced from an offline device). Idempotent per entry id.
-- p_entries: [{entry_id, product_id, counted_qty, counted_at?, device_id?}]
-- Returns per entry: recorded | duplicate | conflict | rejected (with reason).
create or replace function public.stock_count_record(p_count_id uuid, p_entries jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.count');
  v_count public.stock_counts;
  v_e jsonb;
  v_id uuid;
  v_item public.stock_count_items;
  v_prod public.products;
  v_qty numeric;
  v_at timestamptz;
  v_device_at timestamptz;
  v_adjusted boolean;
  v_sys numeric;
  v_last public.stock_count_entries;
  v_conflict boolean;
  v_out jsonb := '[]'::jsonb;
begin
  select * into v_count from public.stock_counts where id = p_count_id and tenant_id = v_user.tenant_id for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Stock count not found.';
  end if;
  if v_count.status <> 'open' then
    raise exception using errcode = '55000', message = 'COUNT_NOT_OPEN', detail = format('The count is %s.', v_count.status);
  end if;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'Send 1 to 500 entries.';
  end if;

  for v_e in select * from jsonb_array_elements(p_entries) loop
    begin
      v_id := (v_e ->> 'entry_id')::uuid;
      if v_id is null then
        raise exception using errcode = '22023', message = 'ENTRY_ID_REQUIRED';
      end if;
      if exists (select 1 from public.stock_count_entries where id = v_id) then
        v_out := v_out || jsonb_build_object('entry_id', v_id, 'status', 'duplicate');
        continue;
      end if;
      select * into v_item from public.stock_count_items
      where stock_count_id = p_count_id and product_id = (v_e ->> 'product_id')::uuid;
      if not found then
        raise exception using errcode = '22023', message = 'NOT_IN_COUNT';
      end if;
      select * into v_prod from public.products where id = v_item.product_id;
      v_qty := (v_e ->> 'counted_qty')::numeric;
      perform public.inv_check_qty(v_prod, v_qty, true);

      -- Device time is trusted only inside [count start, now + 5 min]; otherwise the server time is used.
      v_device_at := nullif(v_e ->> 'counted_at', '')::timestamptz;
      v_at := coalesce(v_device_at, now());
      v_adjusted := v_at < v_count.started_at or v_at > now() + interval '5 minutes';
      if v_adjusted or v_at > now() then
        v_at := now();
      end if;

      perform public.lock_inventory_rows(v_item.location_id, array[v_item.product_id]);
      select * into v_item from public.stock_count_items where id = v_item.id for update;
      v_sys := public.inv_on_hand_at(v_item.location_id, v_item.product_id, v_at);

      select * into v_last from public.stock_count_entries where item_id = v_item.id order by received_at desc limit 1;
      -- A different person reporting a different quantity is a conflict to resolve, never an overwrite.
      v_conflict := v_item.conflict
                    or (v_last.id is not null and v_last.entered_by <> v_user.id and v_last.counted_qty <> v_qty);

      insert into public.stock_count_entries (id, tenant_id, stock_count_id, item_id, counted_qty, counted_at, device_time,
                                              system_qty, device_id, entered_by)
      values (v_id, v_user.tenant_id, p_count_id, v_item.id, v_qty, v_at, v_device_at, v_sys,
              left(v_e ->> 'device_id', 80), v_user.id);
      update public.stock_count_items
         set counted_qty = v_qty, system_qty = v_sys, counted_at = v_at, counted_by = v_user.id, conflict = v_conflict
       where id = v_item.id;
      v_out := v_out || jsonb_build_object('entry_id', v_id, 'product_id', v_item.product_id,
        'status', case when v_conflict then 'conflict' else 'recorded' end,
        'system_qty', v_sys, 'variance', v_qty - v_sys, 'time_adjusted', v_adjusted);
    exception when others then
      v_out := v_out || jsonb_build_object('entry_id', v_e ->> 'entry_id', 'product_id', v_e ->> 'product_id',
                                           'status', 'rejected', 'reason', sqlerrm);
    end;
  end loop;
  return v_out;
end;
$$;

-- The count's starter or an approver settles a conflicting count with a final quantity.
create or replace function public.stock_count_resolve(p_item_id uuid, p_counted_qty numeric, p_note text)
returns public.stock_count_items language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.count');
  v_item public.stock_count_items;
  v_count public.stock_counts;
  v_prod public.products;
  v_sys numeric;
begin
  select * into v_item from public.stock_count_items where id = p_item_id and tenant_id = v_user.tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Count line not found.';
  end if;
  select * into v_count from public.stock_counts where id = v_item.stock_count_id for share;
  if v_count.status <> 'open' then
    raise exception using errcode = '55000', message = 'COUNT_NOT_OPEN', detail = format('The count is %s.', v_count.status);
  end if;
  if v_count.started_by <> v_user.id and not public.has_permission('approvals.decide') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED',
      detail = 'Only the person who started the count or an approver can settle a conflict.';
  end if;
  if length(trim(coalesce(p_note, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Note how the conflict was settled (e.g. recounted).';
  end if;
  select * into v_prod from public.products where id = v_item.product_id;
  perform public.inv_check_qty(v_prod, p_counted_qty, true);
  perform public.lock_inventory_rows(v_item.location_id, array[v_item.product_id]);
  v_sys := public.inv_on_hand_at(v_item.location_id, v_item.product_id, now());
  insert into public.stock_count_entries (id, tenant_id, stock_count_id, item_id, counted_qty, counted_at, system_qty,
                                          is_resolution, device_id, entered_by)
  values (gen_random_uuid(), v_user.tenant_id, v_count.id, v_item.id, p_counted_qty, now(), v_sys, true, 'resolution', v_user.id);
  update public.stock_count_items
     set counted_qty = p_counted_qty, system_qty = v_sys, counted_at = now(), counted_by = v_user.id, conflict = false,
         explanation = coalesce(explanation, trim(p_note))
   where id = v_item.id returning * into v_item;
  return v_item;
end;
$$;

create or replace function public.inv_apply_count_lines(p_count_id uuid, p_item_ids uuid[], p_approval_id uuid)
returns integer language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_count public.stock_counts;
  v_item public.stock_count_items;
  v_mov public.inventory_movements;
  v_prods uuid[];
  v_n integer := 0;
begin
  select * into v_count from public.stock_counts where id = p_count_id;
  select array_agg(product_id) into v_prods from public.stock_count_items where id = any(p_item_ids);
  perform public.lock_inventory_rows(v_count.location_id, v_prods);
  for v_item in select * from public.stock_count_items where id = any(p_item_ids) order by product_id for update loop
    if v_item.variance <> 0 then
      v_mov := public.apply_stock_movement(v_count.tenant_id, v_count.location_id, v_item.product_id, 'count_adjustment',
        'on_hand', v_item.variance, p_reference_type => 'stock_count', p_reference_id => v_count.id,
        p_reference_number => v_count.count_number, p_approval_request_id => p_approval_id,
        p_reason => 'Count difference: ' || coalesce(v_item.explanation, ''));
    end if;
    update public.stock_count_items set status = 'applied', is_active = false, movement_id = v_mov.id where id = v_item.id;
    v_mov := null;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- Submit: uncounted lines are skipped (partial count), matching lines close, differences need an
-- explanation; differences within the caller's authority are applied, the rest go to one approval.
create or replace function public.stock_count_submit(p_count_id uuid, p_explanations jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.count');
  v_count public.stock_counts;
  v_item public.stock_count_items;
  v_missing text;
  v_apply uuid[] := '{}';
  v_hold uuid[] := '{}';
  v_hold_units numeric := 0;
  v_req public.approval_requests;
  v_matched integer; v_not_counted integer;
begin
  select * into v_count from public.stock_counts where id = p_count_id and tenant_id = v_user.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Stock count not found.';
  end if;
  if v_count.status <> 'open' then
    raise exception using errcode = '55000', message = 'COUNT_NOT_OPEN', detail = format('The count is %s.', v_count.status);
  end if;
  if exists (select 1 from public.stock_count_items where stock_count_id = p_count_id and conflict) then
    raise exception using errcode = '55000', message = 'COUNT_CONFLICTS',
      detail = 'Some products were counted differently by different people. Settle them first.';
  end if;
  if not exists (select 1 from public.stock_count_items where stock_count_id = p_count_id and counted_qty is not null) then
    raise exception using errcode = '22023', message = 'NOTHING_COUNTED', detail = 'Count at least one product before submitting.';
  end if;

  update public.stock_count_items i
     set explanation = trim(p_explanations ->> i.id::text)
   where i.stock_count_id = p_count_id and i.variance <> 0
     and length(trim(coalesce(p_explanations ->> i.id::text, ''))) >= 3;
  select string_agg(p.sku, ', ') into v_missing from public.stock_count_items i join public.products p on p.id = i.product_id
  where i.stock_count_id = p_count_id and i.variance <> 0 and length(trim(coalesce(i.explanation, ''))) < 3;
  if v_missing is not null then
    raise exception using errcode = '22023', message = 'EXPLANATION_REQUIRED', detail = 'Explain the difference for: ' || v_missing;
  end if;

  update public.stock_count_items set status = 'not_counted', is_active = false
   where stock_count_id = p_count_id and counted_qty is null;
  get diagnostics v_not_counted = row_count;
  update public.stock_count_items set status = 'matched', is_active = false
   where stock_count_id = p_count_id and variance = 0;
  get diagnostics v_matched = row_count;

  for v_item in select * from public.stock_count_items where stock_count_id = p_count_id and variance <> 0 loop
    if public.inv_needs_approval('quantity', abs(v_item.variance)) then
      v_hold := v_hold || v_item.id;
      v_hold_units := v_hold_units + abs(v_item.variance);
    else
      v_apply := v_apply || v_item.id;
    end if;
  end loop;
  if cardinality(v_apply) > 0 then
    perform public.inv_apply_count_lines(p_count_id, v_apply, null);
  end if;

  if cardinality(v_hold) > 0 then
    v_req := public.create_approval_request('stock_count_variance',
      format('Stock count %s: %s product(s) differ by %s unit(s) in total', v_count.count_number, cardinality(v_hold),
             trim_scale(v_hold_units)),
      'stock_count', v_count.id,
      jsonb_build_object('count_id', v_count.id, 'count_number', v_count.count_number, 'item_ids', to_jsonb(v_hold),
        'lines', (select jsonb_agg(jsonb_build_object('item_id', i.id, 'product_id', i.product_id, 'sku', p.sku, 'name', p.name,
                     'system_qty', i.system_qty, 'counted_qty', i.counted_qty, 'variance', i.variance,
                     'explanation', i.explanation) order by p.sku)
                  from public.stock_count_items i join public.products p on p.id = i.product_id where i.id = any(v_hold))));
    update public.stock_count_items set status = 'awaiting_approval' where id = any(v_hold);
    update public.stock_counts set status = 'submitted', submitted_by = v_user.id, submitted_at = now(),
           approval_request_id = v_req.id
     where id = p_count_id returning * into v_count;
    perform public.raise_alert(v_user.tenant_id, 'stock_discrepancy', 'stock_discrepancy:' || v_count.id,
      'Stock count differences: ' || v_count.count_number,
      format('%s product(s) need approval before stock is corrected.', cardinality(v_hold)), 'stock_count', v_count.id, 'warning');
  else
    update public.stock_counts set status = 'completed', submitted_by = v_user.id, submitted_at = now(), completed_at = now()
     where id = p_count_id returning * into v_count;
  end if;

  return jsonb_build_object('count_id', v_count.id, 'status', v_count.status, 'applied', cardinality(v_apply),
    'awaiting_approval', cardinality(v_hold), 'matched', v_matched, 'not_counted', v_not_counted,
    'approval_request_id', v_req.id);
end;
$$;

create or replace function public.approval_apply_stock_count_variance(p_req public.approval_requests)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_count_id uuid := (p_req.payload ->> 'count_id')::uuid;
  v_ids uuid[];
  v_n integer;
begin
  select array_agg(id) into v_ids from public.stock_count_items
  where stock_count_id = v_count_id and status = 'awaiting_approval';
  if v_ids is null then
    raise exception using errcode = '55000', message = 'ALREADY_DECIDED', detail = 'Nothing is waiting for approval in this count.';
  end if;
  v_n := public.inv_apply_count_lines(v_count_id, v_ids, p_req.id);
  update public.stock_counts set status = 'completed', completed_at = now() where id = v_count_id;
  perform public.resolve_alert_key(p_req.tenant_id, 'stock_discrepancy:' || v_count_id);
  return jsonb_build_object('applied_lines', v_n);
end;
$$;

create or replace function public.stock_count_cancel(p_count_id uuid, p_reason text)
returns public.stock_counts language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.count');
  v_count public.stock_counts;
begin
  select * into v_count from public.stock_counts where id = p_count_id and tenant_id = v_user.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Stock count not found.';
  end if;
  if v_count.status <> 'open' then
    raise exception using errcode = '55000', message = 'COUNT_NOT_OPEN', detail = format('The count is %s.', v_count.status);
  end if;
  if v_count.started_by <> v_user.id and not public.has_permission('approvals.decide') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED', detail = 'Only the starter or an approver can cancel.';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Give a reason for cancelling the count.';
  end if;
  update public.stock_count_items set status = 'cancelled', is_active = false where stock_count_id = p_count_id;
  update public.stock_counts set status = 'cancelled', completed_at = now(), note = left(note || ' [cancelled: ' || trim(p_reason) || ']', 1000)
   where id = p_count_id returning * into v_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Cost changes (sensitive): through approval where configured
-- ---------------------------------------------------------------------------
create or replace function public.inv_set_average_cost(p_product_id uuid, p_cost numeric, p_source text, p_ref uuid)
returns public.product_costs language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.product_costs;
begin
  perform set_config('app.cost_source', p_source, true);
  perform set_config('app.cost_ref_type', case when p_ref is not null then 'approval_request' else '' end, true);
  perform set_config('app.cost_ref_id', coalesce(p_ref::text, ''), true);
  update public.product_costs set average_cost = round(p_cost, 4), updated_at = now()
   where product_id = p_product_id returning * into v_row;
  perform set_config('app.cost_source', '', true);
  perform set_config('app.cost_ref_type', '', true);
  perform set_config('app.cost_ref_id', '', true);
  return v_row;
end;
$$;

create or replace function public.product_cost_change(p_product_id uuid, p_cost numeric, p_reason text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('products.manage');
  v_prev numeric;
  v_prod public.products;
  v_req public.approval_requests;
begin
  if not public.has_permission('products.view_cost') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED', detail = 'Missing permission products.view_cost';
  end if;
  if p_cost is null or p_cost < 0 or p_cost > 100000000 then
    raise exception using errcode = '22023', message = 'INVALID_COST', detail = 'Cost must be zero or more.';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED', detail = 'Explain why the cost changes.';
  end if;
  select * into v_prod from public.products where id = p_product_id and tenant_id = v_user.tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Product not found.';
  end if;
  select average_cost into v_prev from public.product_costs where product_id = p_product_id for update;
  if public.inv_needs_approval('cost_change') then
    v_req := public.create_approval_request('cost_change', trim(p_reason), 'product', p_product_id,
      jsonb_build_object('product_id', p_product_id, 'sku', v_prod.sku, 'name', v_prod.name,
                         'previous_cost', v_prev, 'new_cost', round(p_cost, 4)));
    return jsonb_build_object('applied', false, 'approval_request_id', v_req.id);
  end if;
  perform public.inv_set_average_cost(p_product_id, p_cost, 'manual', null);
  perform public.write_audit(v_user.tenant_id, 'product.cost_change', 'products', p_product_id::text,
    jsonb_build_object('average_cost', v_prev), jsonb_build_object('average_cost', round(p_cost, 4)),
    jsonb_build_object('reason', trim(p_reason)));
  return jsonb_build_object('applied', true, 'previous_cost', v_prev, 'new_cost', round(p_cost, 4));
end;
$$;

create or replace function public.approval_apply_cost_change(p_req public.approval_requests)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.product_costs;
begin
  if not public.has_permission('products.view_cost') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED',
      detail = 'Deciding a cost change needs permission to see costs.';
  end if;
  perform 1 from public.product_costs where product_id = (p_req.payload ->> 'product_id')::uuid for update;
  v_row := public.inv_set_average_cost((p_req.payload ->> 'product_id')::uuid, (p_req.payload ->> 'new_cost')::numeric,
                                       'approval', p_req.id);
  return jsonb_build_object('average_cost', v_row.average_cost);
end;
$$;

-- The original direct setter now respects the cost-change approval setting.
create or replace function public.product_set_cost(p_product_id uuid, p_cost numeric, p_reason text)
returns public.product_costs
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('products.manage');
  v_row public.product_costs;
  v_prev numeric;
begin
  if not public.has_permission('products.view_cost') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED', detail = 'Missing permission products.view_cost';
  end if;
  if p_cost is null or p_cost < 0 then
    raise exception using errcode = '22023', message = 'INVALID_COST', detail = 'Cost must be zero or more.';
  end if;
  if public.inv_needs_approval('cost_change') then
    raise exception using errcode = '42501', message = 'APPROVAL_REQUIRED',
      detail = 'Cost changes need approval. Use the cost change request.';
  end if;
  select average_cost into v_prev from public.product_costs
  where product_id = p_product_id and tenant_id = v_user.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Product not found.';
  end if;
  v_row := public.inv_set_average_cost(p_product_id, p_cost, 'manual', null);
  perform public.write_audit(v_user.tenant_id, 'product.cost_set', 'products', p_product_id::text,
    jsonb_build_object('average_cost', v_prev), jsonb_build_object('average_cost', v_row.average_cost),
    jsonb_build_object('reason', p_reason));
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Keep inventory documents in step when their approval is rejected or withdrawn.
-- (Approvals are applied by approval_apply_<type>; this covers the other outcomes.)
-- ---------------------------------------------------------------------------
create or replace function public.inv_approval_outcome()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
begin
  if old.status <> 'pending' or new.status not in ('rejected', 'cancelled') then
    return new;
  end if;
  if new.type = 'cost_change' and new.status = 'rejected' and not public.has_permission('products.view_cost') then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED',
      detail = 'Deciding a cost change needs permission to see costs.';
  end if;
  v_status := new.status::text;
  if new.type = 'supplier_return' then
    update public.supplier_returns set status = v_status where approval_request_id = new.id and status = 'pending_approval';
  elsif new.type = 'stock_adjustment' then
    update public.stock_adjustments set status = v_status where approval_request_id = new.id and status = 'pending_approval';
  elsif new.type = 'damage_writeoff' then
    update public.damaged_goods set status = v_status where approval_request_id = new.id and status = 'pending_approval';
  elsif new.type = 'stock_count_variance' then
    -- Rejected differences are not applied; the products are free to be counted again.
    update public.stock_count_items set status = 'rejected', is_active = false
     where stock_count_id = (new.payload ->> 'count_id')::uuid and status = 'awaiting_approval';
    update public.stock_counts set status = 'completed', completed_at = now()
     where id = (new.payload ->> 'count_id')::uuid and status = 'submitted';
    perform public.resolve_alert_key(new.tenant_id, 'stock_discrepancy:' || (new.payload ->> 'count_id'));
  end if;
  return new;
end;
$$;
create trigger approval_requests_inventory_outcome after update of status on public.approval_requests
  for each row execute function public.inv_approval_outcome();

-- A cost-change request carries costs: only approvers who may see costs can see it
-- (and so decide it); the requester always sees their own.
drop policy approval_requests_select on public.approval_requests;
create policy approval_requests_select on public.approval_requests for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (requested_by = auth.uid()
              or ((select public.has_permission('approvals.decide'))
                  and (type <> 'cost_change' or (select public.has_permission('products.view_cost'))))));

-- ---------------------------------------------------------------------------
-- Opening stock: same rules as 0700; the cost it sets is recorded in the cost history as opening_stock.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_set_opening_stock(
  p_product_id uuid, p_quantity numeric, p_unit_cost numeric default null, p_location_id uuid default null
) returns public.inventory
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.receive');
  v_location uuid := p_location_id;
  v_prod public.products;
  v_inv public.inventory;
begin
  select * into v_prod from public.products where id = p_product_id and tenant_id = v_user.tenant_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Product not found.';
  end if;
  if not v_prod.track_inventory then
    raise exception using errcode = '22023', message = 'NOT_TRACKED', detail = 'This product does not track stock.';
  end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity <> round(p_quantity, 3)
     or (not v_prod.allow_fractional_qty and p_quantity <> trunc(p_quantity)) then
    raise exception using errcode = '22023', message = 'INVALID_QUANTITY', detail = 'Opening quantity must be positive.';
  end if;
  if p_unit_cost is not null and (p_unit_cost < 0 or not public.has_permission('products.view_cost')) then
    raise exception using errcode = '22023', message = 'INVALID_COST', detail = 'Cost must be zero or more and requires cost permission.';
  end if;
  if v_location is null then
    select id into v_location from public.locations where tenant_id = v_user.tenant_id and is_default;
  end if;

  perform public.lock_inventory_rows(v_location, array[p_product_id]);
  if exists (select 1 from public.inventory_movements where product_id = p_product_id and location_id = v_location) then
    raise exception using errcode = '55000', message = 'OPENING_STOCK_EXISTS',
      detail = 'This product already has stock movements. Use goods receiving or an adjustment.';
  end if;

  if p_unit_cost is not null then
    perform set_config('app.cost_source', 'opening_stock', true);
    update public.product_costs set average_cost = round(p_unit_cost, 4), last_purchase_cost = round(p_unit_cost, 4),
      updated_at = now()
    where product_id = p_product_id;
    perform set_config('app.cost_source', '', true);
  end if;
  perform public.apply_stock_movement(v_user.tenant_id, v_location, p_product_id, 'opening_stock', 'on_hand', p_quantity,
    p_reference_type => 'opening_stock', p_reason => 'Opening stock', p_unit_cost => p_unit_cost);
  select * into v_inv from public.inventory where product_id = p_product_id and location_id = v_location;
  return v_inv;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant execute on function public.stock_adjustment_request(uuid, numeric, text, text, text), public.damage_report(jsonb),
  public.damaged_dispose(uuid, numeric, text), public.inspection_release(uuid, numeric, text, text),
  public.stock_count_start(text, uuid, uuid[], text), public.stock_count_record(uuid, jsonb),
  public.stock_count_resolve(uuid, numeric, text), public.stock_count_submit(uuid, jsonb),
  public.stock_count_cancel(uuid, text), public.product_cost_change(uuid, numeric, text)
  to authenticated;

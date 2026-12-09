-- =============================================================================
-- 0700 OPENING STOCK (shared contract; owned by the Inventory application)
-- The only way to put a product's first quantity into the ledger. Allowed once
-- per product and location: after any movement exists, stock changes must go
-- through receiving, adjustments or counts (Application 2).
-- =============================================================================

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
    update public.product_costs set average_cost = round(p_unit_cost, 4), last_purchase_cost = round(p_unit_cost, 4),
      updated_at = now()
    where product_id = p_product_id;
  end if;
  perform public.apply_stock_movement(v_user.tenant_id, v_location, p_product_id, 'opening_stock', 'on_hand', p_quantity,
    p_reference_type => 'opening_stock', p_reason => 'Opening stock', p_unit_cost => p_unit_cost);
  select * into v_inv from public.inventory where product_id = p_product_id and location_id = v_location;
  return v_inv;
end;
$$;

grant execute on function public.inventory_set_opening_stock(uuid, numeric, numeric, uuid) to authenticated;

-- =============================================================================
-- 1400 INVENTORY APPLICATION — dashboard, analytics, valuation, alerts, import
-- All figures come from the database. Money is returned only to users who may see it:
--   inventory.valuation → purchase / selling / damaged value
--   reports.financial or inventory.valuation → sales revenue by product
-- Units sold use the same definition as the POS reports: sale lines of bills that are
-- not cancelled, net of returned quantity, by sale time (Asia/Kolkata days).
-- =============================================================================

create or replace function public.inv_day_start(p_day date)
returns timestamptz language sql immutable
set search_path = public, pg_temp
as $$ select (p_day::timestamp at time zone 'Asia/Kolkata') $$;

create or replace function public.inv_today()
returns date language sql stable
set search_path = public, pg_temp
as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function public.inv_check_range(p_from date, p_to date)
returns void language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception using errcode = '22023', message = 'INVALID_RANGE', detail = 'Choose a period of at most one year.';
  end if;
end;
$$;

-- Selling price without GST (potential selling value is never shown including tax).
create or replace function public.inv_net_price(p public.products)
returns numeric language sql immutable
set search_path = public, pg_temp
as $$
  select case when p.price_includes_tax then round(p.selling_price / (1 + p.gst_rate / 100), 4) else p.selling_price end
$$;

-- ---------------------------------------------------------------------------
-- Dashboard
-- ---------------------------------------------------------------------------
create or replace function public.inventory_overview(p_from date, p_to date, p_category_id uuid default null)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.view');
  v_t uuid := v_user.tenant_id;
  v_money boolean := public.has_permission('inventory.valuation');
  v_start timestamptz := public.inv_day_start(p_from);
  v_end timestamptz := public.inv_day_start(p_to + 1);
  v_today date := public.inv_today();
  v_bucket text := case when p_to - p_from <= 62 then 'day' else 'week' end;
  v_out jsonb;
begin
  perform public.inv_check_range(p_from, p_to);

  create temp table if not exists inv_prod (id uuid primary key, name text, sku text, category_id uuid, unit text,
    min_stock numeric, reorder_qty numeric, on_hand numeric, available numeric, reserved numeric, damaged numeric,
    pending numeric, avg_cost numeric, net_price numeric) on commit drop;
  truncate inv_prod;
  insert into inv_prod
  select p.id, p.name, p.sku, p.category_id, p.unit, p.min_stock_level, p.reorder_quantity,
         coalesce(sum(i.qty_on_hand), 0), coalesce(sum(i.qty_available), 0), coalesce(sum(i.qty_reserved), 0),
         coalesce(sum(i.qty_damaged), 0), coalesce(sum(i.qty_pending_inspection), 0),
         coalesce(c.average_cost, 0), public.inv_net_price(p)
  from public.products p
  left join public.inventory i on i.product_id = p.id
  left join public.product_costs c on c.product_id = p.id
  where p.tenant_id = v_t and p.status = 'active' and p.track_inventory
    and (p_category_id is null or p.category_id = p_category_id
         or p.category_id in (select id from public.product_categories where parent_id = p_category_id))
  group by p.id, c.average_cost;

  select jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'bucket', v_bucket),
    'can_see_money', v_money,
    'totals', jsonb_build_object(
      'active_products', (select count(*) from public.products where tenant_id = v_t and status = 'active'
                          and (p_category_id is null or id in (select id from inv_prod))),
      'tracked_products', (select count(*) from inv_prod),
      'units_on_hand', (select coalesce(sum(on_hand), 0) from inv_prod),
      'units_available', (select coalesce(sum(available), 0) from inv_prod),
      'units_reserved', (select coalesce(sum(reserved), 0) from inv_prod),
      'units_damaged', (select coalesce(sum(damaged), 0) from inv_prod),
      'units_pending_inspection', (select coalesce(sum(pending), 0) from inv_prod),
      'low_stock', (select count(*) from inv_prod where available > 0 and available <= min_stock),
      'out_of_stock', (select count(*) from inv_prod where available <= 0),
      'received_today', (select coalesce(sum(m.quantity), 0) from public.inventory_movements m
                         where m.tenant_id = v_t and m.movement_type = 'purchase_receipt'
                           and m.created_at >= public.inv_day_start(v_today) and m.product_id in (select id from inv_prod)),
      'sold_today', (select coalesce(sum(si.quantity - si.returned_qty), 0) from public.sale_items si
                     join public.sales s on s.id = si.sale_id and s.status <> 'cancelled'
                     where s.tenant_id = v_t and s.sold_at >= public.inv_day_start(v_today)
                       and si.product_id in (select id from inv_prod)),
      'sold_this_month', (select coalesce(sum(si.quantity - si.returned_qty), 0) from public.sale_items si
                          join public.sales s on s.id = si.sale_id and s.status <> 'cancelled'
                          where s.tenant_id = v_t and s.sold_at >= public.inv_day_start(date_trunc('month', v_today)::date)
                            and si.product_id in (select id from inv_prod)),
      'sold_in_period', (select coalesce(sum(si.quantity - si.returned_qty), 0) from public.sale_items si
                         join public.sales s on s.id = si.sale_id and s.status <> 'cancelled'
                         where s.tenant_id = v_t and s.sold_at >= v_start and s.sold_at < v_end
                           and si.product_id in (select id from inv_prod)),
      'received_in_period', (select coalesce(sum(m.quantity), 0) from public.inventory_movements m
                             where m.tenant_id = v_t and m.movement_type = 'purchase_receipt'
                               and m.created_at >= v_start and m.created_at < v_end and m.product_id in (select id from inv_prod)),
      'movements_in_period', (select count(*) from public.inventory_movements m
                              where m.tenant_id = v_t and m.created_at >= v_start and m.created_at < v_end
                                and m.product_id in (select id from inv_prod)),
      'pending_adjustments', (select count(*) from public.stock_adjustments where tenant_id = v_t and status = 'pending_approval'),
      'pending_damage', (select count(*) from public.damaged_goods where tenant_id = v_t and status = 'pending_approval'),
      'pending_counts', (select count(*) from public.stock_counts where tenant_id = v_t and status = 'submitted'),
      'pending_supplier_returns', (select count(*) from public.supplier_returns where tenant_id = v_t and status = 'pending_approval'),
      'open_counts', (select count(*) from public.stock_counts where tenant_id = v_t and status = 'open'),
      'open_purchase_orders', (select count(*) from public.purchase_orders where tenant_id = v_t and status in ('ordered', 'partially_received')),
      'overdue_purchase_orders', (select count(*) from public.purchase_orders where tenant_id = v_t
                                  and status in ('ordered', 'partially_received') and expected_date < v_today)),
    'money', case when v_money then jsonb_build_object(
      'purchase_value', (select round(coalesce(sum(on_hand * avg_cost), 0), 2) from inv_prod),
      'damaged_value', (select round(coalesce(sum(damaged * avg_cost), 0), 2) from inv_prod),
      'potential_selling_value', (select round(coalesce(sum(available * net_price), 0), 2) from inv_prod)) end,
    'by_category', (select coalesce(jsonb_agg(x order by x ->> 'name'), '[]') from (
      select jsonb_build_object('category_id', ip.category_id, 'name', coalesce(c.name, 'Uncategorised'),
        'products', count(*), 'units', sum(ip.on_hand),
        'value', case when v_money then round(sum(ip.on_hand * ip.avg_cost), 2) end) x
      from inv_prod ip left join public.product_categories c on c.id = ip.category_id
      group by ip.category_id, c.name) q),
    'movement_series', (select coalesce(jsonb_agg(jsonb_build_object('bucket', b.d, 'in_units', coalesce(m.inq, 0),
        'out_units', coalesce(m.outq, 0), 'sold_units', coalesce(m.sold, 0), 'received_units', coalesce(m.recv, 0)) order by b.d), '[]')
      from (select generate_series(date_trunc(v_bucket, p_from::timestamp), p_to::timestamp, ('1 ' || v_bucket)::interval)::date d) b
      left join (
        select date_trunc(v_bucket, (mm.created_at at time zone 'Asia/Kolkata'))::date d,
               sum(mm.quantity) filter (where mm.quantity > 0) inq, -sum(mm.quantity) filter (where mm.quantity < 0) outq,
               -sum(mm.quantity) filter (where mm.movement_type = 'sale')
                 - coalesce(sum(mm.quantity) filter (where mm.movement_type = 'sale_cancellation'), 0) sold,
               sum(mm.quantity) filter (where mm.movement_type = 'purchase_receipt') recv
        from public.inventory_movements mm
        where mm.tenant_id = v_t and mm.bucket = 'on_hand' and mm.created_at >= v_start and mm.created_at < v_end
          and mm.product_id in (select id from inv_prod)
        group by 1) m on m.d = b.d),
    'purchase_trend', (select coalesce(jsonb_agg(jsonb_build_object('bucket', b.d, 'units', coalesce(g.units, 0),
        'value', case when v_money then coalesce(g.val, 0) end) order by b.d), '[]')
      from (select generate_series(date_trunc(v_bucket, p_from::timestamp), p_to::timestamp, ('1 ' || v_bucket)::interval)::date d) b
      left join (
        select date_trunc(v_bucket, (gr.received_at at time zone 'Asia/Kolkata'))::date d,
               sum(gi.accepted_qty) units, sum(gi.line_value) val
        from public.goods_receipts gr join public.goods_receipt_items gi on gi.goods_receipt_id = gr.id
        where gr.tenant_id = v_t and gr.received_at >= v_start and gr.received_at < v_end
          and gi.product_id in (select id from inv_prod)
        group by 1) g on g.d = b.d),
    'fast_movers', (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('product_id', ip.id, 'sku', ip.sku, 'name', ip.name, 'sold', s.sold, 'available', ip.available) x
      from inv_prod ip join (
        select si.product_id, sum(si.quantity - si.returned_qty) sold from public.sale_items si
        join public.sales sa on sa.id = si.sale_id and sa.status <> 'cancelled'
        where sa.tenant_id = v_t and sa.sold_at >= v_start and sa.sold_at < v_end group by 1) s on s.product_id = ip.id
      where s.sold > 0 order by s.sold desc, ip.sku limit 8) q),
    'slow_movers', (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('product_id', ip.id, 'sku', ip.sku, 'name', ip.name, 'sold', coalesce(s.sold, 0),
        'on_hand', ip.on_hand, 'last_sold_at', ls.last_sold) x
      from inv_prod ip
      left join (
        select si.product_id, sum(si.quantity - si.returned_qty) sold from public.sale_items si
        join public.sales sa on sa.id = si.sale_id and sa.status <> 'cancelled'
        where sa.tenant_id = v_t and sa.sold_at >= v_start and sa.sold_at < v_end group by 1) s on s.product_id = ip.id
      left join lateral (select max(sa.sold_at) last_sold from public.sale_items si
                         join public.sales sa on sa.id = si.sale_id and sa.status <> 'cancelled'
                         where si.product_id = ip.id) ls on true
      where ip.on_hand > 0 order by coalesce(s.sold, 0), ls.last_sold nulls first, ip.sku limit 8) q),
    'low_stock_items', (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('product_id', id, 'sku', sku, 'name', name, 'unit', unit, 'available', available,
                                'min_stock', min_stock, 'reorder_qty', reorder_qty) x
      from inv_prod where available <= min_stock order by available, sku limit 10) q),
    'sales_vs_stock', (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('product_id', ip.id, 'sku', ip.sku, 'name', ip.name, 'sold', s.sold, 'available', ip.available) x
      from inv_prod ip join (
        select si.product_id, sum(si.quantity - si.returned_qty) sold from public.sale_items si
        join public.sales sa on sa.id = si.sale_id and sa.status <> 'cancelled'
        where sa.tenant_id = v_t and sa.sold_at >= v_start and sa.sold_at < v_end group by 1) s on s.product_id = ip.id
      where s.sold > 0 order by s.sold desc limit 10) q)
  ) into v_out;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- Product performance analytics (assumptions are returned with the figures)
-- ---------------------------------------------------------------------------
create or replace function public.inventory_product_analytics(p_from date, p_to date, p_category_id uuid default null)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('reports.inventory');
  v_t uuid := v_user.tenant_id;
  v_revenue boolean := public.has_permission('reports.financial') or public.has_permission('inventory.valuation');
  v_start timestamptz := public.inv_day_start(p_from);
  v_end timestamptz := public.inv_day_start(p_to + 1);
  v_cover integer;
  v_min_days constant integer := 7;
begin
  perform public.inv_check_range(p_from, p_to);
  select reorder_cover_days into v_cover from public.tenant_settings where tenant_id = v_t;

  return jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'can_see_revenue', v_revenue,
    'assumptions', jsonb_build_object(
      'units_sold', 'Sale lines of bills that were not cancelled, minus quantities returned, by sale date.',
      'average_daily_sales', format('Units sold ÷ days observed. Days observed = days in the period, counted from when the product was created if later. Shown only with at least %s days observed and one sale.', v_min_days),
      'days_of_stock', 'Available units ÷ average daily sales. Assumes future sales continue at the same average.',
      'revenue', 'Amount customers paid for those units, including GST, after line and bill discounts; returned units are taken out in proportion to the line.',
      'turnover', 'Units sold ÷ average units on hand ((on hand at start + on hand at end) ÷ 2) in the period.',
      'reorder', format('Suggested when available stock is at or below the minimum, or would last fewer than %s days. Quantity = enough for %s days of average sales plus the minimum, minus available and already on order, and at least the reorder quantity.', v_cover, v_cover),
      'cover_days', v_cover),
    'products', (select coalesce(jsonb_agg(x order by (x ->> 'sold')::numeric desc, x ->> 'sku'), '[]') from (
      select jsonb_build_object(
        'product_id', p.id, 'sku', p.sku, 'name', p.name, 'category', c.name, 'unit', p.unit,
        'sold', coalesce(s.sold, 0), 'returned', coalesce(s.returned, 0),
        'revenue', case when v_revenue then coalesce(s.revenue, 0) end,
        'available', inv.available, 'on_hand', inv.on_hand, 'on_order', coalesce(oo.qty, 0),
        'min_stock', p.min_stock_level, 'reorder_qty', p.reorder_quantity,
        'last_sold_at', ls.last_sold,
        'days_observed', d.days,
        'avg_daily_sales', case when d.days >= v_min_days and coalesce(s.sold, 0) > 0 then round(s.sold / d.days, 3) end,
        'days_of_stock', case when d.days >= v_min_days and coalesce(s.sold, 0) > 0 then round(inv.available / (s.sold / d.days), 1) end,
        'turnover', case when (st.qty + inv.on_hand) > 0 then round(coalesce(s.sold, 0) / ((st.qty + inv.on_hand) / 2), 2) end,
        'needs_reorder', r.needs,
        'suggested_order_qty', case when r.needs then greatest(p.reorder_quantity,
              ceil(coalesce(case when d.days >= v_min_days and coalesce(s.sold, 0) > 0 then s.sold / d.days end, 0) * v_cover
                   + p.min_stock_level - inv.available - coalesce(oo.qty, 0)), 0) end,
        'movement_class', case when coalesce(s.sold, 0) <= 0 and inv.on_hand > 0 then 'not_moving' end) x
      from public.products p
      left join public.product_categories c on c.id = p.category_id
      cross join lateral (select coalesce(sum(qty_available), 0) available, coalesce(sum(qty_on_hand), 0) on_hand
                          from public.inventory where product_id = p.id) inv
      left join (
        select si.product_id, sum(si.quantity - si.returned_qty) sold, sum(si.returned_qty) returned, round(sum(si.line_total * (si.quantity - si.returned_qty) / nullif(si.quantity, 0)), 2) revenue
        from public.sale_items si join public.sales sa on sa.id = si.sale_id and sa.status <> 'cancelled'
        where sa.tenant_id = v_t and sa.sold_at >= v_start and sa.sold_at < v_end group by 1) s on s.product_id = p.id
      left join (
        select poi.product_id, sum(poi.ordered_qty - poi.received_qty) qty
        from public.purchase_order_items poi join public.purchase_orders po on po.id = poi.purchase_order_id
        where po.tenant_id = v_t and po.status in ('ordered', 'partially_received') group by 1) oo on oo.product_id = p.id
      left join lateral (select max(sa.sold_at) last_sold from public.sale_items si
                         join public.sales sa on sa.id = si.sale_id and sa.status <> 'cancelled'
                         where si.product_id = p.id) ls on true
      cross join lateral (select greatest(1, (p_to - greatest(p_from, (p.created_at at time zone 'Asia/Kolkata')::date) + 1))::numeric days) d
      cross join lateral (select coalesce((select sum(m.quantity) from public.inventory_movements m
                                           where m.product_id = p.id and m.bucket = 'on_hand' and m.created_at < v_start), 0) qty) st
      cross join lateral (select inv.available <= p.min_stock_level
                                 or (d.days >= v_min_days and coalesce(s.sold, 0) > 0
                                     and inv.available / (s.sold / d.days) < v_cover) needs) r
      where p.tenant_id = v_t and p.track_inventory and (p.status = 'active' or coalesce(s.sold, 0) > 0)
        and (p_category_id is null or p.category_id = p_category_id
             or p.category_id in (select id from public.product_categories where parent_id = p_category_id))) q));
end;
$$;

-- ---------------------------------------------------------------------------
-- Valuation (perpetual weighted average). Current, or as at a past moment from the ledger.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_valuation(p_as_of timestamptz default null)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.valuation');
  v_t uuid := v_user.tenant_id;
  v_rows jsonb;
begin
  if p_as_of is not null and p_as_of > now() then
    raise exception using errcode = '22023', message = 'INVALID_DATE', detail = 'Choose a past date.';
  end if;
  if p_as_of is null then
    select coalesce(jsonb_agg(x order by x ->> 'sku'), '[]') into v_rows from (
      select jsonb_build_object('product_id', p.id, 'sku', p.sku, 'name', p.name, 'category', coalesce(c.name, 'Uncategorised'),
        'status', p.status, 'unit', p.unit, 'on_hand', q.on_hand, 'available', q.available, 'damaged', q.damaged,
        'average_cost', coalesce(pc.average_cost, 0),
        'stock_value', round(q.on_hand * coalesce(pc.average_cost, 0), 2),
        'damaged_value', round(q.damaged * coalesce(pc.average_cost, 0), 2),
        'net_selling_price', public.inv_net_price(p),
        'potential_selling_value', round(q.available * public.inv_net_price(p), 2)) x
      from public.products p
      left join public.product_categories c on c.id = p.category_id
      left join public.product_costs pc on pc.product_id = p.id
      cross join lateral (select coalesce(sum(qty_on_hand), 0) on_hand, coalesce(sum(qty_available), 0) available,
                                 coalesce(sum(qty_damaged), 0) damaged from public.inventory where product_id = p.id) q
      where p.tenant_id = v_t and p.track_inventory and (q.on_hand <> 0 or q.damaged <> 0 or p.status = 'active')) z;
  else
    select coalesce(jsonb_agg(x order by x ->> 'sku'), '[]') into v_rows from (
      select jsonb_build_object('product_id', p.id, 'sku', p.sku, 'name', p.name, 'category', coalesce(c.name, 'Uncategorised'),
        'status', p.status, 'unit', p.unit, 'on_hand', q.on_hand, 'damaged', q.damaged, 'average_cost', coalesce(h.cost, 0),
        'stock_value', round(q.on_hand * coalesce(h.cost, 0), 2),
        'damaged_value', round(q.damaged * coalesce(h.cost, 0), 2)) x
      from public.products p
      left join public.product_categories c on c.id = p.category_id
      cross join lateral (select coalesce(sum(m.quantity) filter (where m.bucket = 'on_hand'), 0) on_hand,
                                 coalesce(sum(m.quantity) filter (where m.bucket = 'damaged'), 0) damaged
                          from public.inventory_movements m where m.product_id = p.id and m.created_at <= p_as_of) q
      left join lateral (select ch.new_cost cost from public.product_cost_history ch
                         where ch.product_id = p.id and ch.created_at <= p_as_of order by ch.created_at desc limit 1) h on true
      where p.tenant_id = v_t and p.track_inventory and p.created_at <= p_as_of and (q.on_hand <> 0 or q.damaged <> 0)) z;
  end if;

  return jsonb_build_object(
    'method', 'weighted_average',
    'as_of', coalesce(p_as_of, now()),
    'historical', p_as_of is not null,
    'products', v_rows,
    'totals', (select jsonb_build_object(
        'stock_value', coalesce(sum((e ->> 'stock_value')::numeric), 0),
        'damaged_value', coalesce(sum((e ->> 'damaged_value')::numeric), 0),
        'potential_selling_value', case when p_as_of is null then coalesce(sum((e ->> 'potential_selling_value')::numeric), 0) end,
        'units_on_hand', coalesce(sum((e ->> 'on_hand')::numeric), 0))
      from jsonb_array_elements(v_rows) e),
    'by_category', (select coalesce(jsonb_agg(jsonb_build_object('category', k, 'stock_value', sv, 'damaged_value', dv,
                                                                 'units', u) order by k), '[]')
      from (select e ->> 'category' k, sum((e ->> 'stock_value')::numeric) sv, sum((e ->> 'damaged_value')::numeric) dv,
                   sum((e ->> 'on_hand')::numeric) u
            from jsonb_array_elements(v_rows) e group by 1) g));
end;
$$;

-- ---------------------------------------------------------------------------
-- Alerts that depend on time rather than on a stock change: overdue deliveries and
-- unusual sales. Called when inventory screens load; deduplicated while open.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_refresh_alerts()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('inventory.view');
  v_t uuid := v_user.tenant_id;
  v_today date := public.inv_today();
  v_mult numeric;
  v_r record;
  v_overdue integer := 0;
  v_unusual integer := 0;
begin
  select unusual_sales_multiplier into v_mult from public.tenant_settings where tenant_id = v_t;
  for v_r in select po.id, po.po_number, po.expected_date, s.name supplier
             from public.purchase_orders po join public.suppliers s on s.id = po.supplier_id
             where po.tenant_id = v_t and po.status in ('ordered', 'partially_received') and po.expected_date < v_today loop
    perform public.raise_alert(v_t, 'overdue_delivery', 'overdue_delivery:' || v_r.id,
      'Delivery overdue: ' || v_r.po_number,
      format('%s was expected on %s.', v_r.supplier, to_char(v_r.expected_date, 'DD Mon YYYY')), 'purchase_order', v_r.id, 'warning');
    v_overdue := v_overdue + 1;
  end loop;

  for v_r in
    with today as (
      select si.product_id, sum(si.quantity - si.returned_qty) qty from public.sale_items si
      join public.sales sa on sa.id = si.sale_id and sa.status <> 'cancelled'
      where sa.tenant_id = v_t and sa.sold_at >= public.inv_day_start(v_today) group by 1),
    base as (
      select si.product_id, sum(si.quantity - si.returned_qty) / 28.0 avg_qty from public.sale_items si
      join public.sales sa on sa.id = si.sale_id and sa.status <> 'cancelled'
      where sa.tenant_id = v_t and sa.sold_at >= public.inv_day_start(v_today - 28) and sa.sold_at < public.inv_day_start(v_today)
      group by 1)
    select t.product_id, t.qty, coalesce(b.avg_qty, 0) avg_qty, p.name, p.sku
    from today t join public.products p on p.id = t.product_id left join base b on b.product_id = t.product_id
    where t.qty >= 5 and t.qty > v_mult * coalesce(b.avg_qty, 0)
  loop
    perform public.raise_alert(v_t, 'unusual_sales', 'unusual_sales:' || v_r.product_id || ':' || v_today,
      'Unusual sales: ' || v_r.name,
      format('SKU %s: %s sold today against a daily average of %s over the last 28 days.', v_r.sku, trim_scale(v_r.qty),
             trim_scale(round(v_r.avg_qty, 2))), 'product', v_r.product_id, 'info');
    v_unusual := v_unusual + 1;
  end loop;
  return jsonb_build_object('overdue_deliveries', v_overdue, 'unusual_sales', v_unusual);
end;
$$;

-- ---------------------------------------------------------------------------
-- Supplier summary: purchases, payments, return credits and outstanding payable
-- ---------------------------------------------------------------------------
create or replace function public.report_supplier_summary(p_from date, p_to date)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('purchases.manage');
  v_t uuid := v_user.tenant_id;
  v_start timestamptz := public.inv_day_start(p_from);
  v_end timestamptz := public.inv_day_start(p_to + 1);
begin
  perform public.inv_check_range(p_from, p_to);
  return (select coalesce(jsonb_agg(x order by x ->> 'name'), '[]') from (
    select jsonb_build_object('supplier_id', s.id, 'name', s.name, 'gstin', s.gstin, 'active', s.active,
      'receipts_in_period', (select count(*) from public.goods_receipts g where g.supplier_id = s.id
                             and g.received_at >= v_start and g.received_at < v_end),
      'purchases_in_period', (select coalesce(sum(g.grand_total), 0) from public.goods_receipts g where g.supplier_id = s.id
                              and g.received_at >= v_start and g.received_at < v_end),
      'returns_in_period', (select coalesce(sum(r.credit_value), 0) from public.supplier_returns r where r.supplier_id = s.id
                            and r.status = 'completed' and r.completed_at >= v_start and r.completed_at < v_end),
      'total_purchases', (select coalesce(sum(g.grand_total), 0) from public.goods_receipts g where g.supplier_id = s.id),
      'total_paid', (select coalesce(sum(g.amount_paid), 0) from public.goods_receipts g where g.supplier_id = s.id),
      'total_return_credit', (select coalesce(sum(r.credit_value), 0) from public.supplier_returns r
                              where r.supplier_id = s.id and r.status = 'completed'),
      'outstanding', (select coalesce(sum(g.grand_total - g.amount_paid), 0) from public.goods_receipts g where g.supplier_id = s.id)
                     - (select coalesce(sum(r.credit_value), 0) from public.supplier_returns r
                        where r.supplier_id = s.id and r.status = 'completed'),
      'last_receipt_at', (select max(g.received_at) from public.goods_receipts g where g.supplier_id = s.id)) x
    from public.suppliers s where s.tenant_id = v_t) q);
end;
$$;

-- ---------------------------------------------------------------------------
-- Bulk product import: validate everything, then commit all-or-nothing.
-- p_rows: [{sku, name, selling_price, category?, brand?, barcode?, unit?, price_includes_tax?, gst_rate?,
--           hsn_sac?, min_stock_level?, reorder_quantity?, description?, allow_fractional_qty?, track_inventory?,
--           cost?, opening_stock?, supplier?}]
-- Returns {ok, rows, errors:[{row, field, message}], new_categories:[...], created?}
-- ---------------------------------------------------------------------------
create or replace function public.inv_parse_bool(p text, p_default boolean)
returns boolean language sql immutable
set search_path = public, pg_temp
as $$
  select case when nullif(trim(coalesce(p, '')), '') is null then p_default
              when lower(trim(p)) in ('true', 'yes', 'y', '1') then true
              when lower(trim(p)) in ('false', 'no', 'n', '0') then false end
$$;

create or replace function public.product_import(p_rows jsonb, p_commit boolean default false)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('products.manage');
  v_t uuid := v_user.tenant_id;
  v_cost_ok boolean := public.has_permission('products.view_cost');
  v_stock_ok boolean := public.has_permission('inventory.receive');
  v_supp_ok boolean := public.has_permission('suppliers.manage');
  v_errors jsonb := '[]'::jsonb;
  v_r jsonb;
  v_i integer := 0;
  v_skus text[] := '{}';
  v_barcodes text[] := '{}';
  v_newcats text[] := '{}';
  v_num numeric;
  v_txt text;
  v_bool boolean;
  v_prod public.products;
  v_cat uuid;
  v_loc uuid := public.inv_default_location(v_t);
  v_created integer := 0;
  v_supplier uuid;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then
    raise exception using errcode = '22023', message = 'INVALID_PAYLOAD', detail = 'Import 1 to 2000 rows at a time.';
  end if;

  for v_r in select * from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    v_txt := trim(coalesce(v_r ->> 'sku', ''));
    if v_txt !~ '^[A-Za-z0-9._/-]{1,40}$' then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'sku', 'message', 'SKU is required: letters, digits, . _ / - (max 40).');
    elsif lower(v_txt) = any(v_skus) then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'sku', 'message', 'This SKU appears twice in the file.');
    elsif exists (select 1 from public.products where tenant_id = v_t and lower(sku) = lower(v_txt)) then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'sku', 'message', 'A product with this SKU already exists.');
    end if;
    v_skus := v_skus || lower(v_txt);

    if length(trim(coalesce(v_r ->> 'name', ''))) not between 1 and 200 then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'name', 'message', 'Name is required (max 200 characters).');
    end if;

    v_txt := nullif(trim(coalesce(v_r ->> 'barcode', '')), '');
    if v_txt is not null then
      if v_txt !~ '^[A-Za-z0-9-]{4,48}$' then
        v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'barcode', 'message', 'Barcode must be 4–48 letters, digits or -.');
      elsif v_txt = any(v_barcodes) then
        v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'barcode', 'message', 'This barcode appears twice in the file.');
      elsif exists (select 1 from public.products where tenant_id = v_t and barcode = v_txt) then
        v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'barcode', 'message', 'Another product already has this barcode.');
      end if;
      v_barcodes := v_barcodes || v_txt;
    end if;

    begin
      v_num := (v_r ->> 'selling_price')::numeric;
    exception when others then v_num := null;
    end;
    if v_num is null or v_num < 0 or v_num > 100000000 or v_num <> round(v_num, 2) then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'selling_price', 'message', 'Selling price must be a number ≥ 0 with at most 2 decimals.');
    end if;

    begin
      v_num := coalesce(nullif(trim(coalesce(v_r ->> 'gst_rate', '')), '')::numeric, 0);
    exception when others then v_num := null;
    end;
    if v_num is null or v_num < 0 or v_num > 100 then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'gst_rate', 'message', 'GST rate must be between 0 and 100.');
    end if;

    v_txt := nullif(trim(coalesce(v_r ->> 'hsn_sac', '')), '');
    if v_txt is not null and v_txt !~ '^[0-9]{4,8}$' then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'hsn_sac', 'message', 'HSN/SAC must be 4–8 digits.');
    end if;

    v_txt := lower(coalesce(nullif(trim(coalesce(v_r ->> 'unit', '')), ''), 'pcs'));
    if v_txt not in ('pcs','kg','g','l','ml','m','cm','box','pack','pair','dozen','set') then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'unit', 'message', 'Unit must be one of pcs, kg, g, l, ml, m, cm, box, pack, pair, dozen, set.');
    end if;

    foreach v_txt in array array['price_includes_tax', 'allow_fractional_qty', 'track_inventory'] loop
      if (v_r ->> v_txt) is not null and public.inv_parse_bool(v_r ->> v_txt, true) is null then
        v_errors := v_errors || jsonb_build_object('row', v_i, 'field', v_txt, 'message', 'Use yes or no.');
      end if;
    end loop;

    foreach v_txt in array array['min_stock_level', 'reorder_quantity', 'opening_stock', 'cost'] loop
      if nullif(trim(coalesce(v_r ->> v_txt, '')), '') is not null then
        begin
          v_num := (v_r ->> v_txt)::numeric;
        exception when others then v_num := null;
        end;
        if v_num is null or v_num < 0 or v_num > 100000000 then
          v_errors := v_errors || jsonb_build_object('row', v_i, 'field', v_txt, 'message', 'Must be a number ≥ 0.');
        elsif v_txt in ('min_stock_level', 'reorder_quantity', 'opening_stock') and v_num <> round(v_num, 3) then
          v_errors := v_errors || jsonb_build_object('row', v_i, 'field', v_txt, 'message', 'At most 3 decimals.');
        elsif v_txt = 'opening_stock' and v_num <> trunc(v_num)
              and not coalesce(public.inv_parse_bool(v_r ->> 'allow_fractional_qty', false), false) then
          v_errors := v_errors || jsonb_build_object('row', v_i, 'field', v_txt, 'message', 'Whole units only (allow_fractional_qty is no).');
        elsif v_txt = 'cost' and not v_cost_ok then
          v_errors := v_errors || jsonb_build_object('row', v_i, 'field', v_txt, 'message', 'You do not have permission to set purchase costs.');
        elsif v_txt = 'opening_stock' and v_num > 0 and not v_stock_ok then
          v_errors := v_errors || jsonb_build_object('row', v_i, 'field', v_txt, 'message', 'You do not have permission to receive stock.');
        elsif v_txt = 'opening_stock' and v_num > 0
              and not coalesce(public.inv_parse_bool(v_r ->> 'track_inventory', true), true) then
          v_errors := v_errors || jsonb_build_object('row', v_i, 'field', v_txt, 'message', 'Opening stock needs track_inventory = yes.');
        end if;
      end if;
    end loop;

    v_txt := nullif(trim(coalesce(v_r ->> 'category', '')), '');
    if v_txt is not null then
      if length(v_txt) > 80 then
        v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'category', 'message', 'Category name is too long (max 80).');
      elsif not exists (select 1 from public.product_categories where tenant_id = v_t and lower(name) = lower(v_txt))
            and not (lower(v_txt) = any(select lower(x) from unnest(v_newcats) x)) then
        v_newcats := v_newcats || v_txt;
      end if;
    end if;

    v_txt := nullif(trim(coalesce(v_r ->> 'supplier', '')), '');
    if v_txt is not null then
      if not v_supp_ok then
        v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'supplier', 'message', 'You do not have permission to link suppliers.');
      elsif not exists (select 1 from public.suppliers where tenant_id = v_t and lower(name) = lower(v_txt)) then
        v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'supplier', 'message', 'No supplier with this name. Add the supplier first.');
      end if;
    end if;

    if length(coalesce(v_r ->> 'description', '')) > 2000 or length(coalesce(v_r ->> 'brand', '')) > 120 then
      v_errors := v_errors || jsonb_build_object('row', v_i, 'field', 'description', 'message', 'Description (2000) or brand (120) is too long.');
    end if;
  end loop;

  if jsonb_array_length(v_errors) > 0 or not p_commit then
    return jsonb_build_object('ok', jsonb_array_length(v_errors) = 0, 'rows', v_i, 'errors', v_errors,
                              'new_categories', to_jsonb(v_newcats), 'committed', false);
  end if;

  -- Commit: everything or nothing (this function is one transaction).
  insert into public.product_categories (tenant_id, name) select v_t, x from unnest(v_newcats) x;
  for v_r in select * from jsonb_array_elements(p_rows) loop
    select id into v_cat from public.product_categories
    where tenant_id = v_t and lower(name) = lower(nullif(trim(coalesce(v_r ->> 'category', '')), ''));
    insert into public.products (tenant_id, sku, barcode, name, description, category_id, brand, unit, allow_fractional_qty,
      selling_price, price_includes_tax, gst_rate, hsn_sac, track_inventory, min_stock_level, reorder_quantity)
    values (v_t, trim(v_r ->> 'sku'), nullif(trim(coalesce(v_r ->> 'barcode', '')), ''), trim(v_r ->> 'name'),
      coalesce(v_r ->> 'description', ''), v_cat, trim(coalesce(v_r ->> 'brand', '')),
      lower(coalesce(nullif(trim(coalesce(v_r ->> 'unit', '')), ''), 'pcs')),
      public.inv_parse_bool(v_r ->> 'allow_fractional_qty', false), (v_r ->> 'selling_price')::numeric,
      public.inv_parse_bool(v_r ->> 'price_includes_tax', true),
      coalesce(nullif(trim(coalesce(v_r ->> 'gst_rate', '')), '')::numeric, 0), nullif(trim(coalesce(v_r ->> 'hsn_sac', '')), ''),
      public.inv_parse_bool(v_r ->> 'track_inventory', true),
      coalesce(nullif(trim(coalesce(v_r ->> 'min_stock_level', '')), '')::numeric, 0),
      coalesce(nullif(trim(coalesce(v_r ->> 'reorder_quantity', '')), '')::numeric, 0))
    returning * into v_prod;
    if nullif(trim(coalesce(v_r ->> 'cost', '')), '') is not null then
      perform public.inv_set_average_cost(v_prod.id, (v_r ->> 'cost')::numeric, 'import', null);
      update public.product_costs set last_purchase_cost = round((v_r ->> 'cost')::numeric, 4) where product_id = v_prod.id;
    end if;
    if coalesce(nullif(trim(coalesce(v_r ->> 'opening_stock', '')), '')::numeric, 0) > 0 then
      perform public.lock_inventory_rows(v_loc, array[v_prod.id]);
      perform public.apply_stock_movement(v_t, v_loc, v_prod.id, 'opening_stock', 'on_hand', (v_r ->> 'opening_stock')::numeric,
        p_reference_type => 'opening_stock', p_reason => 'Opening stock (import)',
        p_unit_cost => nullif(trim(coalesce(v_r ->> 'cost', '')), '')::numeric);
    end if;
    if nullif(trim(coalesce(v_r ->> 'supplier', '')), '') is not null then
      select id into v_supplier from public.suppliers where tenant_id = v_t and lower(name) = lower(trim(v_r ->> 'supplier'));
      insert into public.product_suppliers (tenant_id, product_id, supplier_id, is_preferred)
      values (v_t, v_prod.id, v_supplier, true);
    end if;
    v_created := v_created + 1;
  end loop;
  perform public.write_audit(v_t, 'product.import', 'products', null, null, null,
    jsonb_build_object('created', v_created, 'new_categories', to_jsonb(v_newcats)));
  return jsonb_build_object('ok', true, 'rows', v_i, 'errors', '[]'::jsonb, 'new_categories', to_jsonb(v_newcats),
                            'committed', true, 'created', v_created);
end;
$$;

grant execute on function public.inventory_overview(date, date, uuid), public.inventory_product_analytics(date, date, uuid),
  public.inventory_valuation(timestamptz), public.inventory_refresh_alerts(), public.report_supplier_summary(date, date),
  public.product_import(jsonb, boolean)
  to authenticated;

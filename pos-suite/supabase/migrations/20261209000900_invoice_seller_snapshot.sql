-- An issued invoice must keep the seller details it was issued with. Previously a reprint
-- read the business profile as it is now, so changing the name, address or GSTIN in
-- Settings would have changed every past invoice. Each sale now stores a snapshot of the
-- seller at the moment the server issued it; guard_sales_update already forbids changing it.

alter table public.sales add column seller jsonb;

create or replace function public.business_snapshot(p_tenant_id uuid)
returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(b) - 'id' - 'tenant_id' - 'created_at' - 'updated_at'
  from public.business_profiles b where b.tenant_id = p_tenant_id;
$$;

create or replace function public.sales_snapshot_seller()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.seller := public.business_snapshot(new.tenant_id);
  if new.seller is null then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Business profile missing.';
  end if;
  return new;
end;
$$;
create trigger sales_snapshot_seller before insert on public.sales
  for each row execute function public.sales_snapshot_seller();

-- Backfill sales issued before this change with the current profile (the best record available).
alter table public.sales disable trigger sales_guard_update;
update public.sales s set seller = public.business_snapshot(s.tenant_id) where seller is null;
alter table public.sales enable trigger sales_guard_update;
alter table public.sales alter column seller set not null;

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
    'sale', to_jsonb(s) - 'seller',
    'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.line_no), '[]') from public.sale_items i where i.sale_id = s.id),
    'payments', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at, p.id), '[]') from public.payments p where p.sale_id = s.id),
    'business', s.seller,
    'cashier', (select jsonb_build_object('id', u.id, 'full_name', u.full_name, 'employee_code', u.employee_code)
                from public.users u where u.id = s.cashier_id))
  into v_doc
  from public.sales s where s.id = p_sale_id;
  return v_doc;
end;
$$;

revoke execute on function public.business_snapshot(uuid) from public, anon, authenticated;
revoke execute on function public.sales_snapshot_seller() from public, anon, authenticated;

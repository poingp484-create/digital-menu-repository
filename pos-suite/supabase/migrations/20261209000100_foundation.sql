-- =============================================================================
-- 0100 FOUNDATION — tenancy, identity, permissions, audit, approvals, numbering
-- Shared contract v1. Owned jointly by the POS and Inventory applications.
-- Do not redefine these objects in another migration folder.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Privilege lockdown FIRST, before any object is created.
-- PostgreSQL grants EXECUTE on new functions to PUBLIC by a *global* default
-- that a per-schema rule cannot remove, and Supabase adds per-schema defaults
-- granting anon/authenticated everything. Remove both, so every table and
-- function in this contract is private unless a migration grants it explicitly.
-- ---------------------------------------------------------------------------
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------------
create type public.app_role as enum (
  'owner', 'admin', 'manager', 'supervisor', 'accountant',
  'cashier', 'inventory_manager', 'stock_operator'
);

create type public.user_status as enum ('active', 'suspended', 'deactivated');

create type public.approval_type as enum (
  -- POS
  'discount', 'sale_cancellation', 'refund', 'cash_discrepancy', 'permission_change',
  -- Inventory (implemented by Application 2)
  'stock_adjustment', 'damage_writeoff', 'stock_count_variance', 'supplier_return', 'cost_change'
);

create type public.approval_status as enum ('pending', 'approved', 'rejected', 'cancelled');

-- ---------------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------------
create table public.tenants (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 200),
  status      text not null default 'active' check (status in ('active', 'suspended')),
  created_at  timestamptz not null default now()
);

create table public.business_profiles (
  id                          uuid primary key default gen_random_uuid(),
  tenant_id                   uuid not null unique references public.tenants(id),
  legal_name                  text not null check (length(trim(legal_name)) between 1 and 200),
  display_name                text not null check (length(trim(display_name)) between 1 and 200),
  address_line1               text not null default '',
  address_line2               text not null default '',
  city                        text not null default '',
  state                       text not null default '',
  -- Two-digit GST state code (e.g. '27' Maharashtra). Decides CGST+SGST vs IGST.
  state_code                  text not null default '00' check (state_code ~ '^[0-9]{2}$'),
  postal_code                 text not null default '',
  phone                       text not null default '',
  email                       text not null default '',
  gst_registered              boolean not null default false,
  gstin                       text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  -- Invoice number = <prefix><FY e.g. 2627>-<000001>; at most 16 characters total.
  invoice_prefix              text not null default 'INV' check (invoice_prefix ~ '^[A-Z0-9]{1,5}$'),
  credit_note_prefix          text not null default 'CN'  check (credit_note_prefix ~ '^[A-Z0-9]{1,5}$'),
  currency                    text not null default 'INR' check (currency = 'INR'),
  round_to_rupee              boolean not null default true,
  invoice_footer              text not null default '',
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  constraint gstin_required_when_registered check (not gst_registered or gstin is not null),
  constraint invoice_prefix_differs check (invoice_prefix <> credit_note_prefix)
);

create table public.tenant_settings (
  tenant_id                         uuid primary key references public.tenants(id),
  -- Discount (line + bill) above this % of the gross amount needs override/approval.
  discount_approval_percent         numeric(5,2) not null default 10 check (discount_approval_percent between 0 and 100),
  -- Refunds at or above this amount need approval even from users who may approve.
  -- Users without approvals.decide always need approval for refunds and cancellations.
  refund_approval_amount            numeric(14,2) not null default 0 check (refund_approval_amount >= 0),
  -- |counted − expected| above this needs an explanation and approval.
  cash_discrepancy_threshold        numeric(14,2) not null default 100 check (cash_discrepancy_threshold >= 0),
  require_shift_for_billing         boolean not null default true,
  require_approval_permission_changes boolean not null default true,
  offline_billing_enabled           boolean not null default true,
  -- 'known_stock_only': offline the POS only sells products whose last-known available
  --   quantity (minus queued offline sales) covers the cart.
  -- 'allow_unknown': offline the POS sells regardless; the server may reject on sync.
  offline_stock_policy              text not null default 'known_stock_only'
                                    check (offline_stock_policy in ('known_stock_only', 'allow_unknown')),
  -- Inventory valuation method (one method, never mixed). Used by Application 2.
  valuation_method                  text not null default 'weighted_average'
                                    check (valuation_method = 'weighted_average'),
  -- Inventory approvals (Application 2)
  stock_adjustment_approval_qty     numeric(14,3) not null default 0 check (stock_adjustment_approval_qty >= 0),
  damage_writeoff_approval_value    numeric(14,2) not null default 0 check (damage_writeoff_approval_value >= 0),
  low_stock_email_enabled           boolean not null default false,
  updated_at                        timestamptz not null default now()
);

-- Physical stock locations. One default location initially; multi-location ready.
create table public.locations (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id),
  name        text not null check (length(trim(name)) between 1 and 120),
  code        text not null check (code ~ '^[A-Z0-9_-]{1,20}$'),
  is_default  boolean not null default false,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (tenant_id, code),
  unique (tenant_id, id)
);
create unique index locations_one_default on public.locations (tenant_id) where is_default;

-- Cash registers / tills.
create table public.registers (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id),
  location_id  uuid not null,
  name         text not null check (length(trim(name)) between 1 and 80),
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (tenant_id, name),
  unique (tenant_id, id),
  foreign key (tenant_id, location_id) references public.locations (tenant_id, id)
);

-- ---------------------------------------------------------------------------
-- Identity: one row per Supabase Auth user. A user belongs to exactly one tenant.
-- Rows are never deleted (financial records keep their attribution).
-- ---------------------------------------------------------------------------
create table public.users (
  id              uuid primary key references auth.users(id) on delete restrict,
  tenant_id       uuid not null references public.tenants(id),
  full_name       text not null check (length(trim(full_name)) between 1 and 120),
  email           text not null,
  phone           text not null default '',
  employee_code   text not null check (employee_code ~ '^[A-Za-z0-9_-]{1,20}$'),
  role            public.app_role not null,
  status          public.user_status not null default 'active',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, employee_code),
  unique (tenant_id, id)
);
create unique index users_one_owner on public.users (tenant_id) where role = 'owner';

-- Catalogue of permission keys (global, read-only for clients).
create table public.permissions (
  key          text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  app          text not null check (app in ('pos', 'inventory', 'shared')),
  description  text not null
);

create table public.role_permissions (
  tenant_id   uuid not null references public.tenants(id),
  role        public.app_role not null,
  permission  text not null references public.permissions(key),
  primary key (tenant_id, role, permission)
);

create table public.user_permission_overrides (
  tenant_id   uuid not null,
  user_id     uuid not null,
  permission  text not null references public.permissions(key),
  granted     boolean not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, permission),
  foreign key (tenant_id, user_id) references public.users (tenant_id, id)
);

-- ---------------------------------------------------------------------------
-- Auth helpers. All derive identity from the JWT (auth.uid()), never from input.
-- ---------------------------------------------------------------------------
create or replace function public.current_tenant_id()
returns uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select u.tenant_id
  from public.users u
  join public.tenants t on t.id = u.tenant_id
  where u.id = auth.uid() and u.status = 'active' and t.status = 'active'
$$;

create or replace function public.current_app_role()
returns public.app_role
language sql stable security definer
set search_path = public, pg_temp
as $$
  select u.role from public.users u
  where u.id = auth.uid() and u.status = 'active'
$$;

create or replace function public.has_permission(p_permission text)
returns boolean
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users;
  v_override boolean;
begin
  select u.* into v_user
  from public.users u join public.tenants t on t.id = u.tenant_id
  where u.id = auth.uid() and u.status = 'active' and t.status = 'active';
  if not found then
    return false;
  end if;
  if v_user.role = 'owner' then
    return true;
  end if;
  select o.granted into v_override
  from public.user_permission_overrides o
  where o.user_id = v_user.id and o.permission = p_permission;
  if found then
    return v_override;
  end if;
  return exists (
    select 1 from public.role_permissions rp
    where rp.tenant_id = v_user.tenant_id and rp.role = v_user.role and rp.permission = p_permission
  );
end;
$$;

-- Raises unless the caller is an active user with the permission. Returns the user row.
create or replace function public.require_permission(p_permission text)
returns public.users
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users;
begin
  select u.* into v_user
  from public.users u join public.tenants t on t.id = u.tenant_id
  where u.id = auth.uid() and u.status = 'active' and t.status = 'active';
  if not found then
    raise exception using errcode = '42501', message = 'NOT_AUTHENTICATED',
      detail = 'No active user account for this session.';
  end if;
  if p_permission is not null and not public.has_permission(p_permission) then
    raise exception using errcode = '42501', message = 'PERMISSION_DENIED',
      detail = format('Missing permission %s', p_permission);
  end if;
  return v_user;
end;
$$;

-- List of the caller's effective permissions (used by both apps to build navigation).
create or replace function public.my_permissions()
returns text[]
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(p.key order by p.key), '{}')
  from public.permissions p
  where public.has_permission(p.key)
$$;

-- ---------------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Prevent changing id / tenant_id of any row (stable identifiers, no tenant hopping).
create or replace function public.forbid_identity_change()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id then
    raise exception using errcode = '42501', message = 'IMMUTABLE_IDENTITY',
      detail = format('id and tenant_id of %s cannot change', tg_table_name);
  end if;
  return new;
end;
$$;

create or replace function public.forbid_mutation()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception using errcode = '42501', message = 'APPEND_ONLY',
    detail = format('%s is append-only; %s is not allowed', tg_table_name, tg_op);
end;
$$;

create trigger business_profiles_touch before update on public.business_profiles
  for each row execute function public.touch_updated_at();
create trigger tenant_settings_touch before update on public.tenant_settings
  for each row execute function public.touch_updated_at();
create trigger users_touch before update on public.users
  for each row execute function public.touch_updated_at();
create trigger users_identity before update on public.users
  for each row execute function public.forbid_identity_change();
create trigger business_profiles_identity before update on public.business_profiles
  for each row execute function public.forbid_identity_change();

-- Users may never be deleted (attribution of financial records).
create trigger users_no_delete before delete on public.users
  for each row execute function public.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Audit log (append-only)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid references public.tenants(id),   -- null only for pre-tenant events (failed login of unknown email)
  actor_id     uuid,                                   -- auth user id (null for system)
  action       text not null,                          -- e.g. 'sale.create', 'product.update'
  entity_type  text not null,
  entity_id    text,
  before_data  jsonb,
  after_data   jsonb,
  metadata     jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index audit_logs_tenant_time on public.audit_logs (tenant_id, created_at desc);
create index audit_logs_entity on public.audit_logs (tenant_id, entity_type, entity_id);
create index audit_logs_actor on public.audit_logs (tenant_id, actor_id, created_at desc);

create trigger audit_logs_append_only before update or delete on public.audit_logs
  for each row execute function public.forbid_mutation();
-- TRUNCATE also blocked
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function public.forbid_mutation();

create or replace function public.write_audit(
  p_tenant_id uuid, p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb default null, p_after jsonb default null, p_metadata jsonb default '{}'::jsonb
) returns void
language sql security definer
set search_path = public, pg_temp
as $$
  insert into public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata)
  values (p_tenant_id, auth.uid(), p_action, p_entity_type, p_entity_id, p_before, p_after, coalesce(p_metadata, '{}'::jsonb));
$$;

-- Generic row-change audit trigger. Attach to tables whose edits must be traceable.
create or replace function public.audit_row_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_tenant uuid;
  v_entity text;
begin
  if tg_op = 'UPDATE' and v_old = v_new then
    return new;
  end if;
  v_tenant := nullif(v_row ->> 'tenant_id', '')::uuid;
  if v_tenant is null and tg_table_name = 'tenants' then
    v_tenant := (v_row ->> 'id')::uuid;
  end if;
  v_entity := coalesce(v_row ->> 'id', v_row ->> 'product_id', v_row ->> 'tenant_id');
  insert into public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_tenant, auth.uid(), tg_table_name || '.' || lower(tg_op), tg_table_name, v_entity, v_old, v_new);
  return coalesce(new, old);
end;
$$;

create trigger audit_business_profiles after insert or update on public.business_profiles
  for each row execute function public.audit_row_change();
create trigger audit_tenant_settings after insert or update on public.tenant_settings
  for each row execute function public.audit_row_change();
create trigger audit_users after insert or update on public.users
  for each row execute function public.audit_row_change();
create trigger audit_role_permissions after insert or update or delete on public.role_permissions
  for each row execute function public.audit_row_change();
create trigger audit_user_permission_overrides after insert or update or delete on public.user_permission_overrides
  for each row execute function public.audit_row_change();
create trigger audit_locations after insert or update on public.locations
  for each row execute function public.audit_row_change();
create trigger audit_registers after insert or update on public.registers
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Document numbering (invoices, credit notes, internal refs). Gapless per FY:
-- the counter row is updated inside the caller's transaction, so a rolled-back
-- sale also rolls back its number.
-- ---------------------------------------------------------------------------
create table public.document_sequences (
  tenant_id    uuid not null references public.tenants(id),
  doc_type     text not null check (doc_type ~ '^[a-z_]+$'),
  fiscal_year  text not null check (fiscal_year ~ '^[0-9]{4}$'),   -- '2627' = FY 2026-27
  last_value   bigint not null default 0 check (last_value >= 0),
  primary key (tenant_id, doc_type, fiscal_year)
);

-- Indian financial year (April–March) in Asia/Kolkata, as 'YYyy' e.g. '2627'.
create or replace function public.fiscal_year_code(p_at timestamptz default now())
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when extract(month from (p_at at time zone 'Asia/Kolkata')) >= 4
      then to_char((p_at at time zone 'Asia/Kolkata'), 'YY')
           || lpad(((extract(year from (p_at at time zone 'Asia/Kolkata'))::int + 1) % 100)::text, 2, '0')
    else lpad(((extract(year from (p_at at time zone 'Asia/Kolkata'))::int - 1) % 100)::text, 2, '0')
           || to_char((p_at at time zone 'Asia/Kolkata'), 'YY')
  end
$$;

create or replace function public.next_document_number(p_tenant_id uuid, p_doc_type text, p_prefix text)
returns text
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fy text := public.fiscal_year_code(now());
  v_value bigint;
begin
  insert into public.document_sequences as s (tenant_id, doc_type, fiscal_year, last_value)
  values (p_tenant_id, p_doc_type, v_fy, 1)
  on conflict (tenant_id, doc_type, fiscal_year)
  do update set last_value = s.last_value + 1
  returning last_value into v_value;
  return p_prefix || v_fy || '-' || lpad(v_value::text, 6, '0');
end;
$$;

-- ---------------------------------------------------------------------------
-- Approvals (shared queue for POS and Inventory)
-- ---------------------------------------------------------------------------
create table public.approval_requests (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id),
  type            public.approval_type not null,
  status          public.approval_status not null default 'pending',
  requested_by    uuid not null,
  reason          text not null check (length(trim(reason)) between 3 and 1000),
  entity_type     text,
  entity_id       uuid,
  payload         jsonb not null default '{}'::jsonb,   -- what will be applied if approved
  amount          numeric(14,2),                        -- for display / thresholds
  decided_by      uuid,
  decided_at      timestamptz,
  decision_note   text,
  consumed_at     timestamptz,                          -- discount approvals: when used by a sale
  result          jsonb,                                -- outcome of applying the approval
  created_at      timestamptz not null default now(),
  foreign key (tenant_id, requested_by) references public.users (tenant_id, id),
  foreign key (tenant_id, decided_by) references public.users (tenant_id, id),
  check ((status = 'pending') = (decided_at is null) or status = 'cancelled')
);
create index approval_requests_queue on public.approval_requests (tenant_id, status, created_at desc);
create index approval_requests_entity on public.approval_requests (tenant_id, entity_type, entity_id);
-- Only one pending request per entity and type (no duplicate cancellations of one bill).
create unique index approval_requests_one_pending on public.approval_requests (tenant_id, type, entity_id)
  where status = 'pending' and entity_id is not null;

create table public.approval_actions (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id),
  approval_request_id  uuid not null references public.approval_requests(id),
  action               text not null check (action in ('requested', 'approved', 'rejected', 'cancelled', 'consumed')),
  actor_id             uuid,
  note                 text,
  created_at           timestamptz not null default now()
);
create index approval_actions_request on public.approval_actions (approval_request_id, created_at);
create trigger approval_actions_append_only before update or delete on public.approval_actions
  for each row execute function public.forbid_mutation();
create trigger approval_requests_no_delete before delete on public.approval_requests
  for each row execute function public.forbid_mutation();
create trigger approval_requests_identity before update on public.approval_requests
  for each row execute function public.forbid_identity_change();

-- Create an approval request. Internal: clients call the specific wrappers
-- (discount_request, sale_cancel, refund_request, ...) that check permissions first.
create or replace function public.create_approval_request(
  p_type public.approval_type, p_reason text, p_entity_type text, p_entity_id uuid,
  p_payload jsonb, p_amount numeric default null
) returns public.approval_requests
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
  v_req public.approval_requests;
begin
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception using errcode = '22023', message = 'REASON_REQUIRED',
      detail = 'A reason of at least 3 characters is required.';
  end if;
  begin
    insert into public.approval_requests (tenant_id, type, requested_by, reason, entity_type, entity_id, payload, amount)
    values (v_user.tenant_id, p_type, v_user.id, trim(p_reason), p_entity_type, p_entity_id, coalesce(p_payload, '{}'), p_amount)
    returning * into v_req;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'APPROVAL_ALREADY_PENDING',
      detail = 'A request of this type is already pending for this record.';
  end;
  insert into public.approval_actions (tenant_id, approval_request_id, action, actor_id, note)
  values (v_user.tenant_id, v_req.id, 'requested', v_user.id, v_req.reason);
  perform public.write_audit(v_user.tenant_id, 'approval.request', 'approval_requests', v_req.id::text,
                             null, to_jsonb(v_req));
  return v_req;
end;
$$;

-- Decide a request. Applying an approval is dispatched to
--   public.approval_apply_<type>(request approval_requests) returns jsonb
-- so the Inventory application adds its own appliers without editing this function.
create or replace function public.approval_decide(p_request_id uuid, p_approve boolean, p_note text default null)
returns public.approval_requests
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('approvals.decide');
  v_req public.approval_requests;
  v_result jsonb;
  v_fn text;
begin
  select * into v_req from public.approval_requests
  where id = p_request_id and tenant_id = v_user.tenant_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Approval request not found.';
  end if;
  if v_req.status <> 'pending' then
    raise exception using errcode = '55000', message = 'ALREADY_DECIDED',
      detail = format('Request is already %s.', v_req.status);
  end if;
  -- Separation of duties: nobody approves their own request, except the owner.
  if v_req.requested_by = v_user.id and v_user.role <> 'owner' then
    raise exception using errcode = '42501', message = 'SELF_APPROVAL_FORBIDDEN',
      detail = 'Another authorised person must decide this request.';
  end if;
  -- Permission changes can only be approved by the owner.
  if v_req.type = 'permission_change' and v_user.role <> 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_ONLY',
      detail = 'Only the owner can approve permission changes.';
  end if;

  if p_approve then
    v_fn := 'approval_apply_' || v_req.type::text;
    if to_regprocedure(format('public.%I(public.approval_requests)', v_fn)) is not null then
      execute format('select public.%I($1)', v_fn) into v_result using v_req;
    end if;
    update public.approval_requests
       set status = 'approved', decided_by = v_user.id, decided_at = now(),
           decision_note = p_note, result = v_result
     where id = v_req.id
    returning * into v_req;
  else
    if v_req.type = 'cash_discrepancy' then
      -- A cash discrepancy cannot be "rejected" away: the money is still missing.
      -- Rejection means the explanation is not accepted; the record stays flagged.
      update public.cash_reconciliations set status = 'disputed'
       where approval_request_id = v_req.id;
    end if;
    update public.approval_requests
       set status = 'rejected', decided_by = v_user.id, decided_at = now(), decision_note = p_note
     where id = v_req.id
    returning * into v_req;
  end if;

  insert into public.approval_actions (tenant_id, approval_request_id, action, actor_id, note)
  values (v_user.tenant_id, v_req.id, case when p_approve then 'approved' else 'rejected' end, v_user.id, p_note);
  perform public.write_audit(v_user.tenant_id, case when p_approve then 'approval.approve' else 'approval.reject' end,
                             'approval_requests', v_req.id::text, null, to_jsonb(v_req));
  return v_req;
end;
$$;

-- Requester withdraws their own pending request.
create or replace function public.approval_cancel(p_request_id uuid)
returns public.approval_requests
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
  v_req public.approval_requests;
begin
  update public.approval_requests
     set status = 'cancelled', decided_at = now(), decided_by = v_user.id
   where id = p_request_id and tenant_id = v_user.tenant_id
     and requested_by = v_user.id and status = 'pending'
  returning * into v_req;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND',
      detail = 'No pending request of yours with this id.';
  end if;
  insert into public.approval_actions (tenant_id, approval_request_id, action, actor_id)
  values (v_user.tenant_id, v_req.id, 'cancelled', v_user.id);
  return v_req;
end;
$$;

-- ---------------------------------------------------------------------------
-- Alerts (low stock, out of stock, cash discrepancy, sync rejections, …)
-- One open alert per dedupe_key: the same unresolved condition never repeats.
-- ---------------------------------------------------------------------------
create table public.alerts (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id),
  type         text not null check (type in (
                 'low_stock', 'out_of_stock', 'cash_discrepancy', 'approval_pending',
                 'offline_sync_rejected', 'late_offline_sync', 'offline_price_mismatch', 'unusual_sales',
                 'stock_discrepancy', 'overdue_delivery')),
  severity     text not null default 'warning' check (severity in ('info', 'warning', 'critical')),
  dedupe_key   text not null,
  title        text not null,
  message      text not null default '',
  entity_type  text,
  entity_id    uuid,
  status       text not null default 'open' check (status in ('open', 'resolved')),
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  resolved_by  uuid
);
create unique index alerts_one_open on public.alerts (tenant_id, dedupe_key) where status = 'open';
create index alerts_tenant_status on public.alerts (tenant_id, status, created_at desc);

create or replace function public.raise_alert(
  p_tenant_id uuid, p_type text, p_dedupe_key text, p_title text, p_message text,
  p_entity_type text default null, p_entity_id uuid default null, p_severity text default 'warning'
) returns void
language sql security definer
set search_path = public, pg_temp
as $$
  insert into public.alerts (tenant_id, type, severity, dedupe_key, title, message, entity_type, entity_id)
  values (p_tenant_id, p_type, p_severity, p_dedupe_key, p_title, p_message, p_entity_type, p_entity_id)
  on conflict (tenant_id, dedupe_key) where status = 'open' do nothing;
$$;

create or replace function public.resolve_alert_key(p_tenant_id uuid, p_dedupe_key text)
returns void
language sql security definer
set search_path = public, pg_temp
as $$
  update public.alerts set status = 'resolved', resolved_at = now(), resolved_by = auth.uid()
  where tenant_id = p_tenant_id and dedupe_key = p_dedupe_key and status = 'open';
$$;

create or replace function public.alert_resolve(p_alert_id uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission('alerts.view');
begin
  update public.alerts set status = 'resolved', resolved_at = now(), resolved_by = v_user.id
  where id = p_alert_id and tenant_id = v_user.tenant_id and status = 'open';
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Open alert not found.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permission catalogue
-- ---------------------------------------------------------------------------
insert into public.permissions (key, app, description) values
  ('sales.create',               'pos',       'Create bills'),
  ('sales.view_own',             'pos',       'View own bills'),
  ('sales.view_all',             'pos',       'View every bill and transaction'),
  ('sales.export',               'pos',       'Export transactions'),
  ('sales.discount_override',    'pos',       'Give discounts above the approval threshold without approval'),
  ('sales.cancel_request',       'pos',       'Request cancellation of a bill'),
  ('refunds.request',            'pos',       'Request refunds and returns'),
  ('approvals.decide',           'shared',    'Approve or reject requests'),
  ('dashboard.view_financials',  'pos',       'See business revenue, profit and financial dashboard'),
  ('reports.financial',          'pos',       'Financial and sales reports'),
  ('reports.inventory',          'inventory', 'Inventory reports'),
  ('products.view',              'shared',    'View products'),
  ('products.manage',            'shared',    'Create and edit products and categories'),
  ('products.view_cost',         'shared',    'See purchase costs'),
  ('inventory.view',             'shared',    'See stock quantities'),
  ('inventory.view_movements',   'inventory', 'See the stock movement ledger'),
  ('inventory.receive',          'inventory', 'Receive goods into stock'),
  ('inventory.adjust_request',   'inventory', 'Request stock adjustments'),
  ('inventory.count',            'inventory', 'Perform physical stock counts'),
  ('inventory.damage_report',    'inventory', 'Report damaged or lost stock'),
  ('inventory.valuation',        'inventory', 'See inventory valuation'),
  ('purchases.manage',           'inventory', 'Manage purchase orders'),
  ('suppliers.manage',           'inventory', 'Manage suppliers'),
  ('shifts.own',                 'pos',       'Start and end own shift'),
  ('shifts.view_all',            'pos',       'View every shift'),
  ('cash.manage',                'pos',       'Cash withdrawals, deposits and reconciliation review'),
  ('expenses.create',            'pos',       'Record permitted expenses'),
  ('expenses.manage',            'pos',       'View and manage every expense'),
  ('employees.manage',           'shared',    'Create and manage employee accounts and permissions'),
  ('audit.view',                 'shared',    'View activity logs'),
  ('alerts.view',                'shared',    'View and resolve alerts'),
  ('settings.manage',            'shared',    'Business settings');

-- Default role → permission matrix (copied per tenant at bootstrap; editable per tenant).
create table public.default_role_permissions (
  role        public.app_role not null,
  permission  text not null references public.permissions(key),
  primary key (role, permission)
);

insert into public.default_role_permissions (role, permission)
select r.role::public.app_role, p from (values
  ('admin', array['sales.create','sales.view_own','sales.view_all','sales.export','sales.discount_override',
                  'sales.cancel_request','refunds.request','approvals.decide','dashboard.view_financials',
                  'reports.financial','reports.inventory','products.view','products.manage','products.view_cost',
                  'inventory.view','inventory.view_movements','inventory.receive','inventory.adjust_request',
                  'inventory.count','inventory.damage_report','inventory.valuation','purchases.manage',
                  'suppliers.manage','shifts.own','shifts.view_all','cash.manage','expenses.create',
                  'expenses.manage','employees.manage','audit.view','alerts.view','settings.manage']),
  ('manager', array['sales.create','sales.view_own','sales.view_all','sales.export','sales.discount_override',
                    'sales.cancel_request','refunds.request','approvals.decide','dashboard.view_financials',
                    'reports.financial','reports.inventory','products.view','products.manage','inventory.view',
                    'inventory.view_movements','inventory.adjust_request','inventory.damage_report',
                    'shifts.own','shifts.view_all','cash.manage','expenses.create','alerts.view']),
  ('supervisor', array['sales.create','sales.view_own','sales.view_all','sales.cancel_request','refunds.request',
                       'products.view','inventory.view','shifts.own','shifts.view_all','expenses.create','alerts.view']),
  ('accountant', array['sales.view_all','sales.export','dashboard.view_financials','reports.financial',
                       'reports.inventory','products.view','products.view_cost','inventory.view',
                       'inventory.view_movements','inventory.valuation','shifts.view_all','expenses.create',
                       'expenses.manage','alerts.view']),
  ('cashier', array['sales.create','sales.view_own','sales.cancel_request','refunds.request','products.view',
                    'inventory.view','shifts.own','expenses.create']),
  ('inventory_manager', array['reports.inventory','products.view','products.manage','products.view_cost',
                              'inventory.view','inventory.view_movements','inventory.receive',
                              'inventory.adjust_request','inventory.count','inventory.damage_report',
                              'purchases.manage','suppliers.manage','alerts.view']),
  ('stock_operator', array['products.view','inventory.view','inventory.adjust_request','inventory.count',
                           'inventory.damage_report'])
) as r(role, perms), unnest(r.perms) as p;

-- ---------------------------------------------------------------------------
-- Row Level Security for foundation tables
-- ---------------------------------------------------------------------------
alter table public.tenants                   enable row level security;
alter table public.business_profiles         enable row level security;
alter table public.tenant_settings           enable row level security;
alter table public.locations                 enable row level security;
alter table public.registers                 enable row level security;
alter table public.users                     enable row level security;
alter table public.permissions               enable row level security;
alter table public.default_role_permissions  enable row level security;
alter table public.role_permissions          enable row level security;
alter table public.user_permission_overrides enable row level security;
alter table public.audit_logs                enable row level security;
alter table public.document_sequences        enable row level security;
alter table public.approval_requests         enable row level security;
alter table public.approval_actions          enable row level security;
alter table public.alerts                    enable row level security;

create policy tenants_select on public.tenants for select to authenticated
  using (id = (select public.current_tenant_id()));

create policy business_profiles_select on public.business_profiles for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy business_profiles_update on public.business_profiles for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('settings.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

create policy tenant_settings_select on public.tenant_settings for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy tenant_settings_update on public.tenant_settings for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('settings.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

create policy locations_select on public.locations for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy locations_write on public.locations for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('settings.manage')));
create policy locations_update on public.locations for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('settings.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

create policy registers_select on public.registers for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy registers_insert on public.registers for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('settings.manage')));
create policy registers_update on public.registers for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('settings.manage')))
  with check (tenant_id = (select public.current_tenant_id()));

-- Users: everyone sees their own row; employee managers see the tenant's users.
-- Colleagues' names are visible on records through the safe view `staff_directory`.
create policy users_select on public.users for select to authenticated
  using (id = auth.uid()
         or (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('employees.manage'))));

create policy permissions_select on public.permissions for select to authenticated using (true);
create policy default_role_permissions_select on public.default_role_permissions for select to authenticated using (true);

create policy role_permissions_select on public.role_permissions for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));
create policy user_permission_overrides_select on public.user_permission_overrides for select to authenticated
  using (user_id = auth.uid()
         or (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('employees.manage'))));

create policy audit_logs_select on public.audit_logs for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('audit.view')));

create policy approval_requests_select on public.approval_requests for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (requested_by = auth.uid() or (select public.has_permission('approvals.decide'))));
create policy approval_actions_select on public.approval_actions for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and exists (select 1 from public.approval_requests r where r.id = approval_request_id));

create policy alerts_select on public.alerts for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_permission('alerts.view')));

-- Minimal staff directory: id, name, code, role, status of colleagues in the tenant.
create view public.staff_directory with (security_barrier = true) as
  select u.id, u.tenant_id, u.full_name, u.employee_code, u.role, u.status
  from public.users u
  where u.tenant_id = public.current_tenant_id();

-- ---------------------------------------------------------------------------
-- Privileges: anon gets nothing; authenticated gets only what RLS can police.
-- Protected tables have no INSERT/UPDATE/DELETE grant at all.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant select on public.tenants, public.business_profiles, public.tenant_settings, public.locations,
                public.registers, public.users, public.permissions, public.default_role_permissions,
                public.role_permissions, public.user_permission_overrides, public.audit_logs,
                public.approval_requests, public.approval_actions, public.alerts, public.staff_directory
  to authenticated;
grant update (legal_name, display_name, address_line1, address_line2, city, state, state_code, postal_code,
              phone, email, gst_registered, gstin, invoice_prefix, credit_note_prefix, round_to_rupee, invoice_footer)
  on public.business_profiles to authenticated;
grant update (discount_approval_percent, refund_approval_amount, cash_discrepancy_threshold,
              require_shift_for_billing, require_approval_permission_changes, offline_billing_enabled,
              offline_stock_policy, stock_adjustment_approval_qty, damage_writeoff_approval_value,
              low_stock_email_enabled)
  on public.tenant_settings to authenticated;
grant insert (tenant_id, name, code, is_default, active), update (name, code, active) on public.locations to authenticated;
grant insert (tenant_id, location_id, name, active), update (name, active) on public.registers to authenticated;

grant execute on function public.current_tenant_id(), public.current_app_role(), public.has_permission(text),
                          public.my_permissions(),
                          public.approval_decide(uuid, boolean, text), public.approval_cancel(uuid),
                          public.alert_resolve(uuid), public.fiscal_year_code(timestamptz)
  to authenticated;
-- require_permission is used inside SECURITY DEFINER functions; clients may also call it harmlessly.
grant execute on function public.require_permission(text) to authenticated;


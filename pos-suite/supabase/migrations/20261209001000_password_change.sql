-- Temporary passwords issued by an administrator must be replaced by the employee.
-- * New employees (anyone but the owner) start with must_change_password = true.
-- * An administrator's password reset sets it again.
-- * The employee's own password change (from My Profile) clears it and is audited.
-- The app sends a user with the flag set to My Profile until they choose a password.

alter table public.users add column must_change_password boolean not null default false;

create or replace function public.users_flag_temporary_password()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.must_change_password := new.role <> 'owner';
  return new;
end;
$$;
create trigger users_flag_temporary_password before insert on public.users
  for each row execute function public.users_flag_temporary_password();

create or replace function public.admin_authorize_password_reset(p_user_id uuid)
returns text
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_admin public.users := public.require_permission('employees.manage');
  v_target public.users;
begin
  select * into v_target from public.users where id = p_user_id and tenant_id = v_admin.tenant_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'NOT_FOUND', detail = 'Employee not found.';
  end if;
  if v_target.id = v_admin.id then
    raise exception using errcode = '42501', message = 'SELF_CHANGE_FORBIDDEN', detail = 'Change your own password from My Profile.';
  end if;
  if v_target.role = 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_PROTECTED', detail = 'The owner password cannot be reset by others.';
  end if;
  if v_target.role = 'admin' and v_admin.role <> 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_ONLY', detail = 'Only the owner can reset an administrator password.';
  end if;
  update public.users set must_change_password = true where id = p_user_id;
  perform public.write_audit(v_admin.tenant_id, 'employee.password_reset', 'users', p_user_id::text, null, null, '{}'::jsonb);
  return v_target.email;
end;
$$;

-- Called by the server after it has verified the current password and set the new one.
create or replace function public.record_own_password_change()
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
begin
  update public.users set must_change_password = false where id = v_user.id;
  perform public.write_audit(v_user.tenant_id, 'auth.password_change', 'users', v_user.id::text, null, null, '{}'::jsonb);
end;
$$;

revoke execute on function public.users_flag_temporary_password() from public, anon, authenticated;
grant execute on function public.record_own_password_change() to authenticated;

-- A user's own last sign-ins (the audit log itself is visible only with audit.view).
create or replace function public.my_recent_logins(p_limit int default 10)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users := public.require_permission(null);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('created_at', created_at, 'user_agent', metadata ->> 'user_agent') order by created_at desc), '[]')
          from (select created_at, metadata from public.audit_logs
                where tenant_id = v_user.tenant_id and action = 'auth.login' and entity_id = v_user.id::text
                order by created_at desc limit greatest(1, least(p_limit, 50))) q);
end;
$$;
grant execute on function public.my_recent_logins(int) to authenticated;

alter table public.profiles
add column if not exists must_change_password boolean not null default false;

create or replace function public.complete_password_change()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Nao autenticado';
  end if;

  update public.profiles
  set must_change_password = false,
      updated_at = now()
  where user_id = auth.uid()
    and active = true;

  if not found then
    raise exception 'Conta inativa ou nao autorizada';
  end if;

  insert into public.audit_log(actor_user_id, action, table_name, record_id, new_values)
  values (
    auth.uid(),
    'PASSWORD_CHANGED',
    'profiles',
    auth.uid()::text,
    jsonb_build_object('must_change_password', false)
  );
end;
$$;

revoke execute on function public.complete_password_change() from public, anon;
grant execute on function public.complete_password_change() to authenticated;

create or replace function private.is_role(roles public.app_role[])
returns boolean
language sql
security definer
stable
set search_path = public, private
as $$
  select coalesce(
    exists (
      select 1
      from public.profiles
      where user_id = auth.uid()
        and active = true
        and role = any(roles)
    ),
    false
  );
$$;

update public.profiles
set mfa_required = false
where mfa_required = true;

insert into public.audit_log(actor_user_id, action, table_name, record_id, new_values)
values (
  auth.uid(),
  'ADMIN_MFA_BLOCK_DISABLED_FOR_HOMOLOGATION',
  'profiles',
  'mfa_required',
  jsonb_build_object(
    'reason', 'Homologacao sem bloqueio por MFA/email; acesso controlado por login individual, perfil e RLS',
    'changed_at', now()
  )
);

create table if not exists private.admin_email_verifications (
  user_id uuid not null,
  session_id text not null,
  verified_until timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (user_id, session_id)
);

alter table private.admin_email_verifications enable row level security;

create or replace function private.current_session_id()
returns text
language sql
stable
as $$
  select coalesce(auth.jwt()->>'session_id', auth.jwt()->>'sid', '');
$$;

create or replace function private.jwt_has_email_otp()
returns boolean
language sql
stable
as $$
  select exists (
    select 1
    from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) as method
    where method->>'method' in ('otp', 'email', 'email_otp', 'magiclink')
  );
$$;

create or replace function private.has_recent_admin_email_verification()
returns boolean
language sql
security definer
stable
set search_path = private, public
as $$
  select exists (
    select 1
    from private.admin_email_verifications
    where user_id = auth.uid()
      and session_id = private.current_session_id()
      and verified_until > now()
  );
$$;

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
        and (
          role <> 'admin'::public.app_role
          or mfa_required = false
          or coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2'
          or private.has_recent_admin_email_verification()
        )
    ),
    false
  );
$$;

create or replace function public.confirm_admin_email_verification()
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  expires_at timestamptz;
  session_value text;
begin
  if auth.uid() is null then
    raise exception 'Nao autenticado';
  end if;

  if not exists (
    select 1
    from public.profiles
    where user_id = auth.uid()
      and active = true
      and role = 'admin'::public.app_role
  ) then
    raise exception 'Apenas administrador ativo pode confirmar esta verificacao';
  end if;

  if not private.jwt_has_email_otp() then
    raise exception 'Codigo de email ainda nao foi verificado nesta sessao';
  end if;

  session_value := private.current_session_id();
  if session_value = '' then
    raise exception 'Sessao sem identificador para verificacao';
  end if;

  expires_at := now() + interval '8 hours';

  insert into private.admin_email_verifications(user_id, session_id, verified_until)
  values (auth.uid(), session_value, expires_at)
  on conflict (user_id, session_id)
  do update set verified_until = excluded.verified_until;

  insert into public.audit_log(actor_user_id, action, table_name, record_id, new_values)
  values (
    auth.uid(),
    'ADMIN_EMAIL_VERIFIED',
    'admin_email_verifications',
    session_value,
    jsonb_build_object('verified_until', expires_at)
  );

  return jsonb_build_object('verified_until', expires_at);
end;
$$;

create or replace function public.admin_import_verification_status()
returns jsonb
language sql
security definer
stable
set search_path = public, private
as $$
  select jsonb_build_object(
    'aal', coalesce(auth.jwt()->>'aal', 'aal1'),
    'email_verified', private.has_recent_admin_email_verification(),
    'can_import', private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]),
    'verified_until', (
      select verified_until
      from private.admin_email_verifications
      where user_id = auth.uid()
        and session_id = private.current_session_id()
        and verified_until > now()
      order by verified_until desc
      limit 1
    )
  );
$$;

revoke all on function public.confirm_admin_email_verification() from public, anon;
revoke all on function public.admin_import_verification_status() from public, anon;
grant execute on function public.confirm_admin_email_verification() to authenticated;
grant execute on function public.admin_import_verification_status() to authenticated;

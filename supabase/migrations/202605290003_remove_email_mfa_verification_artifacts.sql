revoke all on function public.confirm_admin_email_verification() from public, anon, authenticated;
revoke all on function public.admin_import_verification_status() from public, anon, authenticated;

drop function if exists public.confirm_admin_email_verification();
drop function if exists public.admin_import_verification_status();
drop function if exists private.has_recent_admin_email_verification();
drop function if exists private.jwt_has_email_otp();
drop function if exists private.current_session_id();
drop table if exists private.admin_email_verifications;

insert into public.audit_log(actor_user_id, action, table_name, record_id, new_values)
values (
  auth.uid(),
  'ADMIN_EMAIL_MFA_ARTIFACTS_REMOVED',
  'security',
  'homologacao',
  jsonb_build_object(
    'reason', 'Fluxo de e-mail/MFA removido da homologacao; acesso controlado por login individual, perfil ativo e RLS',
    'changed_at', now()
  )
);

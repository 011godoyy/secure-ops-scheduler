create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.current_role()
returns public.app_role
language sql
security definer
stable
set search_path = public
as $$
  select role from public.profiles where user_id = auth.uid() and active = true;
$$;

create or replace function private.current_technician_id()
returns uuid
language sql
security definer
stable
set search_path = public
as $$
  select technician_id from public.profiles where user_id = auth.uid() and active = true;
$$;

create or replace function private.is_role(roles public.app_role[])
returns boolean
language sql
security definer
stable
set search_path = public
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
        )
    ),
    false
  );
$$;

grant execute on function private.current_role() to authenticated;
grant execute on function private.current_technician_id() to authenticated;
grant execute on function private.is_role(public.app_role[]) to authenticated;

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  action_name text;
  affected_id text;
begin
  action_name := tg_op;
  if tg_table_name = 'profiles' then
    affected_id := coalesce(new.user_id, old.user_id)::text;
  else
    affected_id := coalesce(new.id, old.id)::text;
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at = now();
    if tg_table_name = 'appointments' then
      new.updated_by = auth.uid();
    end if;
  end if;
  insert into public.audit_log(action, table_name, record_id, old_values, new_values)
  values (action_name, tg_table_name, affected_id, to_jsonb(old), to_jsonb(new));
  return coalesce(new, old);
end;
$$;

drop trigger if exists profiles_touch on public.profiles;
drop trigger if exists technicians_touch on public.technicians;
drop trigger if exists app_settings_touch on public.app_settings;
drop trigger if exists appointments_audit on public.appointments;
drop trigger if exists technicians_audit on public.technicians;
drop trigger if exists profiles_audit on public.profiles;
drop trigger if exists app_settings_audit on public.app_settings;

create trigger profiles_touch before update on public.profiles for each row execute function private.touch_updated_at();
create trigger technicians_touch before update on public.technicians for each row execute function private.touch_updated_at();
create trigger app_settings_touch before update on public.app_settings for each row execute function private.touch_updated_at();
create trigger appointments_audit before insert or update or delete on public.appointments for each row execute function private.audit_row_change();
create trigger technicians_audit after insert or update or delete on public.technicians for each row execute function private.audit_row_change();
create trigger profiles_audit after insert or update or delete on public.profiles for each row execute function private.audit_row_change();
create trigger app_settings_audit after insert or update or delete on public.app_settings for each row execute function private.audit_row_change();

alter policy "profiles self read active" on public.profiles
using (user_id = (select auth.uid()) or private.is_role(array['admin'::public.app_role]));
alter policy "profiles admin insert" on public.profiles
with check (private.is_role(array['admin'::public.app_role]));
alter policy "profiles admin update" on public.profiles
using (private.is_role(array['admin'::public.app_role]))
with check (private.is_role(array['admin'::public.app_role]));

alter policy "technicians readable by active users" on public.technicians
using (private.current_role() is not null);
alter policy "technicians admin coord insert" on public.technicians
with check (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));
alter policy "technicians admin coord update" on public.technicians
using (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]))
with check (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));
alter policy "technicians admin delete" on public.technicians
using (private.is_role(array['admin'::public.app_role]));

alter policy "appointments select by role" on public.appointments
using (
  deleted_at is null
  and (
    private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role,'leitura'::public.app_role])
    or (private.current_role() = 'tecnico'::public.app_role and technician_id = private.current_technician_id())
  )
);
alter policy "appointments insert admin coord" on public.appointments
with check (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));
alter policy "appointments update by role" on public.appointments
using (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]))
with check (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));
alter policy "appointments delete admin only" on public.appointments
using (private.is_role(array['admin'::public.app_role]));

alter policy "import batches select admin coord" on public.import_batches
using (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));
alter policy "import batches insert admin coord" on public.import_batches
with check (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));

alter policy "settings readable by active users" on public.app_settings
using (private.current_role() is not null);
alter policy "settings admin update" on public.app_settings
using (private.is_role(array['admin'::public.app_role]))
with check (private.is_role(array['admin'::public.app_role]));

alter policy "audit admin full coord summary" on public.audit_log
using (private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));

alter policy "updates admin insert" on storage.objects
with check (
  bucket_id = 'agenda-tecnica-updates'
  and private.is_role(array['admin'::public.app_role])
);
alter policy "updates admin update" on storage.objects
using (
  bucket_id = 'agenda-tecnica-updates'
  and private.is_role(array['admin'::public.app_role])
)
with check (
  bucket_id = 'agenda-tecnica-updates'
  and private.is_role(array['admin'::public.app_role])
);
alter policy "updates admin delete" on storage.objects
using (
  bucket_id = 'agenda-tecnica-updates'
  and private.is_role(array['admin'::public.app_role])
);

create or replace function public.import_appointments(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  item jsonb;
  tech_id uuid;
  accepted integer := 0;
  rejected integer := 0;
  batch_id uuid;
begin
  if not private.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]) then
    raise exception 'Acesso negado';
  end if;

  insert into public.import_batches(imported_by, row_count)
  values (auth.uid(), jsonb_array_length(payload))
  returning id into batch_id;

  for item in select * from jsonb_array_elements(payload)
  loop
    begin
      if coalesce(item->>'process_number', '') = '' or coalesce(item->>'date', '') = '' or coalesce(item->>'start_time', '') = '' then
        rejected := rejected + 1;
        continue;
      end if;

      insert into public.technicians(name, active)
      values (item->>'technician_name', true)
      on conflict (name) do update set active = public.technicians.active
      returning id into tech_id;

      insert into public.appointments(
        process_number, date, start_time, citizen_name, technician_id, service_type, mode, administrative_notes, created_by
      )
      values (
        item->>'process_number',
        (item->>'date')::date,
        (item->>'start_time')::time,
        item->>'citizen_name',
        tech_id,
        coalesce(item->>'service_type', 'Atendimento tecnico'),
        coalesce(item->>'mode', 'outro')::public.appointment_mode,
        nullif(item->>'administrative_notes', ''),
        auth.uid()
      )
      on conflict (process_number, date, start_time, technician_id) do nothing;

      accepted := accepted + 1;
    exception when others then
      rejected := rejected + 1;
    end;
  end loop;

  update public.import_batches
  set accepted_count = accepted, rejected_count = rejected
  where id = batch_id;

  insert into public.audit_log(action, table_name, record_id, new_values)
  values ('IMPORT', 'import_batches', batch_id::text, jsonb_build_object('accepted', accepted, 'rejected', rejected));

  return jsonb_build_object('batch_id', batch_id, 'accepted', accepted, 'rejected', rejected);
end;
$$;

create or replace function public.technician_update_appointment_status(
  appointment_id uuid,
  new_status public.appointment_status,
  note text default null
)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if private.current_role() <> 'tecnico'::public.app_role then
    raise exception 'Acesso negado';
  end if;
  if new_status not in ('realizado', 'remarcado') then
    raise exception 'Status nao permitido para tecnico';
  end if;
  update public.appointments
  set status = new_status,
      administrative_notes = coalesce(note, administrative_notes),
      updated_by = auth.uid()
  where id = appointment_id
    and technician_id = private.current_technician_id()
    and deleted_at is null;
  if not found then
    raise exception 'Atendimento nao encontrado ou nao permitido';
  end if;
end;
$$;

create or replace function public.record_auth_event(event_action text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Nao autenticado';
  end if;
  if event_action not in ('LOGIN', 'LOGOUT', 'SESSION_REFRESH', 'MFA_VERIFIED') then
    raise exception 'Evento invalido';
  end if;
  insert into public.audit_log(actor_user_id, action, table_name, record_id, new_values)
  values (auth.uid(), event_action, 'auth', auth.uid()::text, jsonb_build_object('event', event_action));
  update public.profiles set last_seen_at = now() where user_id = auth.uid();
end;
$$;

revoke execute on function public.import_appointments(jsonb) from public, anon;
revoke execute on function public.technician_update_appointment_status(uuid, public.appointment_status, text) from public, anon;
revoke execute on function public.record_auth_event(text) from public, anon;
grant execute on function public.import_appointments(jsonb) to authenticated;
grant execute on function public.technician_update_appointment_status(uuid, public.appointment_status, text) to authenticated;
grant execute on function public.record_auth_event(text) to authenticated;

drop function if exists public.current_profile();
drop function if exists public.current_role();
drop function if exists public.current_technician_id();
drop function if exists public.is_role(public.app_role[]);
drop function if exists public.touch_updated_at();
drop function if exists public.audit_row_change();

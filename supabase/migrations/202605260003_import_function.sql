create or replace function public.import_appointments(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  tech_id uuid;
  accepted integer := 0;
  rejected integer := 0;
  batch_id uuid;
begin
  if not public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]) then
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
        coalesce(item->>'service_type', 'Atendimento técnico'),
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

revoke all on function public.import_appointments(jsonb) from public;
grant execute on function public.import_appointments(jsonb) to authenticated;

create or replace function public.technician_update_appointment_status(
  appointment_id uuid,
  new_status public.appointment_status,
  note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_role() <> 'tecnico'::public.app_role then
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
    and technician_id = public.current_technician_id()
    and deleted_at is null;
  if not found then
    raise exception 'Atendimento nao encontrado ou nao permitido';
  end if;
end;
$$;

revoke all on function public.technician_update_appointment_status(uuid, public.appointment_status, text) from public;
grant execute on function public.technician_update_appointment_status(uuid, public.appointment_status, text) to authenticated;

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

revoke all on function public.record_auth_event(text) from public;
grant execute on function public.record_auth_event(text) to authenticated;

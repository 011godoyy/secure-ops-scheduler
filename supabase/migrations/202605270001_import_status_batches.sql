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
  inserted_rows integer := 0;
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
      if coalesce(item->>'process_number', '') = ''
        or coalesce(item->>'date', '') = ''
        or coalesce(item->>'start_time', '') = ''
        or coalesce(item->>'citizen_name', '') = ''
        or coalesce(item->>'technician_name', '') = '' then
        rejected := rejected + 1;
        continue;
      end if;

      insert into public.technicians(name, active)
      values (left(item->>'technician_name', 120), true)
      on conflict (name) do update set active = public.technicians.active
      returning id into tech_id;

      insert into public.appointments(
        process_number,
        date,
        start_time,
        citizen_name,
        technician_id,
        service_type,
        mode,
        status,
        administrative_notes,
        created_by
      )
      values (
        left(item->>'process_number', 80),
        (item->>'date')::date,
        (item->>'start_time')::time,
        left(item->>'citizen_name', 180),
        tech_id,
        left(coalesce(item->>'service_type', 'Atendimento tecnico'), 80),
        coalesce(item->>'mode', 'outro')::public.appointment_mode,
        coalesce(item->>'status', 'agendado')::public.appointment_status,
        nullif(left(coalesce(item->>'administrative_notes', ''), 2000), ''),
        auth.uid()
      )
      on conflict (process_number, date, start_time, technician_id) do nothing;

      get diagnostics inserted_rows = row_count;
      if inserted_rows = 1 then
        accepted := accepted + 1;
      else
        rejected := rejected + 1;
      end if;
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

revoke execute on function public.import_appointments(jsonb) from public, anon;
grant execute on function public.import_appointments(jsonb) to authenticated;

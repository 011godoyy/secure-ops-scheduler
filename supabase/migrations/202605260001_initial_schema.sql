create extension if not exists "pgcrypto";

create type public.app_role as enum ('admin', 'coordenacao', 'tecnico', 'leitura');
create type public.appointment_status as enum ('agendado', 'realizado', 'cancelado', 'remarcado');
create type public.appointment_mode as enum ('presencial', 'teams', 'telefone', 'outro');

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 120),
  role public.app_role not null default 'leitura',
  active boolean not null default false,
  technician_id uuid null,
  last_seen_at timestamptz null,
  mfa_required boolean not null default false,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.technicians (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 2 and 120),
  sector text null,
  active boolean not null default true,
  user_id uuid null unique references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add constraint profiles_technician_fk foreign key (technician_id) references public.technicians(id) on delete set null;

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  start_time time not null,
  end_time time null,
  technician_id uuid not null references public.technicians(id),
  process_number text not null check (char_length(process_number) <= 80),
  citizen_name text not null check (char_length(citizen_name) <= 180),
  service_type text not null default 'Atendimento técnico',
  mode public.appointment_mode not null default 'presencial',
  status public.appointment_status not null default 'agendado',
  administrative_notes text null check (char_length(coalesce(administrative_notes, '')) <= 2000),
  created_by uuid not null default auth.uid() references auth.users(id),
  updated_by uuid null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  unique (process_number, date, start_time, technician_id)
);

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  imported_by uuid not null default auth.uid() references auth.users(id),
  source_filename text null,
  row_count integer not null default 0,
  accepted_count integer not null default 0,
  rejected_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.app_settings (
  id text primary key default 'default',
  sector_name text not null default 'Setor Tecnico',
  report_title text not null default 'Agenda Tecnica',
  sei_template text not null default 'No periodo de {dataInicial} a {dataFinal}, foram registrados {total} atendimentos tecnicos, sendo {realizados} realizados, {cancelados} cancelados e {remarcados} remarcados.',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_settings_singleton check (id = 'default')
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid null default auth.uid(),
  action text not null,
  table_name text null,
  record_id text null,
  old_values jsonb null,
  new_values jsonb null,
  request_ip inet null,
  user_agent text null,
  created_at timestamptz not null default now()
);

create index profiles_role_idx on public.profiles(role);
create index profiles_active_idx on public.profiles(active);
create index technicians_user_idx on public.technicians(user_id);
create index appointments_date_idx on public.appointments(date);
create index appointments_technician_date_idx on public.appointments(technician_id, date);
create index appointments_status_idx on public.appointments(status);
create index appointments_search_idx on public.appointments using gin (to_tsvector('simple', process_number || ' ' || citizen_name));
create index audit_log_created_idx on public.audit_log(created_at desc);
create index audit_log_actor_idx on public.audit_log(actor_user_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.technicians enable row level security;
alter table public.appointments enable row level security;
alter table public.import_batches enable row level security;
alter table public.app_settings enable row level security;
alter table public.audit_log enable row level security;

create or replace function public.current_profile()
returns public.profiles
language sql
security definer
stable
set search_path = public
as $$
  select * from public.profiles where user_id = auth.uid() and active = true;
$$;

create or replace function public.current_role()
returns public.app_role
language sql
security definer
stable
set search_path = public
as $$
  select role from public.profiles where user_id = auth.uid() and active = true;
$$;

create or replace function public.is_role(roles public.app_role[])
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

create or replace function public.current_technician_id()
returns uuid
language sql
security definer
stable
set search_path = public
as $$
  select technician_id from public.profiles where user_id = auth.uid() and active = true;
$$;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger technicians_touch before update on public.technicians for each row execute function public.touch_updated_at();
create trigger app_settings_touch before update on public.app_settings for each row execute function public.touch_updated_at();

create or replace function public.audit_row_change()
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

create trigger appointments_audit before insert or update or delete on public.appointments for each row execute function public.audit_row_change();
create trigger technicians_audit after insert or update or delete on public.technicians for each row execute function public.audit_row_change();
create trigger profiles_audit after insert or update or delete on public.profiles for each row execute function public.audit_row_change();
create trigger app_settings_audit after insert or update or delete on public.app_settings for each row execute function public.audit_row_change();

create view public.appointments_secure as
select
  a.*,
  t.name as technician_name
from public.appointments a
join public.technicians t on t.id = a.technician_id;

alter view public.appointments_secure set (security_invoker = true);

insert into public.app_settings(id)
values ('default')
on conflict (id) do nothing;

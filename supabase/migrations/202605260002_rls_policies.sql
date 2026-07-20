create policy "profiles self read active" on public.profiles
for select to authenticated
using (user_id = auth.uid() or public.is_role(array['admin'::public.app_role]));

create policy "profiles admin insert" on public.profiles
for insert to authenticated
with check (public.is_role(array['admin'::public.app_role]));

create policy "profiles admin update" on public.profiles
for update to authenticated
using (public.is_role(array['admin'::public.app_role]))
with check (public.is_role(array['admin'::public.app_role]));

create policy "profiles admin delete blocked" on public.profiles
for delete to authenticated
using (false);

create policy "technicians readable by active users" on public.technicians
for select to authenticated
using (public.current_role() is not null);

create policy "technicians admin coord insert" on public.technicians
for insert to authenticated
with check (public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));

create policy "technicians admin coord update" on public.technicians
for update to authenticated
using (public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]))
with check (public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));

create policy "technicians admin delete" on public.technicians
for delete to authenticated
using (public.is_role(array['admin'::public.app_role]));

create policy "appointments select by role" on public.appointments
for select to authenticated
using (
  deleted_at is null
  and (
    public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role,'leitura'::public.app_role])
    or (public.current_role() = 'tecnico'::public.app_role and technician_id = public.current_technician_id())
  )
);

create policy "appointments insert admin coord" on public.appointments
for insert to authenticated
with check (
  public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role])
);

create policy "appointments update by role" on public.appointments
for update to authenticated
using (
  public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role])
)
with check (
  public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role])
);

create policy "appointments delete admin only" on public.appointments
for delete to authenticated
using (public.is_role(array['admin'::public.app_role]));

create policy "import batches select admin coord" on public.import_batches
for select to authenticated
using (public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));

create policy "import batches insert admin coord" on public.import_batches
for insert to authenticated
with check (public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));

create policy "import batches no update" on public.import_batches
for update to authenticated
using (false);

create policy "import batches no delete" on public.import_batches
for delete to authenticated
using (false);

create policy "settings readable by active users" on public.app_settings
for select to authenticated
using (public.current_role() is not null);

create policy "settings admin update" on public.app_settings
for update to authenticated
using (public.is_role(array['admin'::public.app_role]))
with check (public.is_role(array['admin'::public.app_role]));

create policy "settings no insert" on public.app_settings
for insert to authenticated
with check (false);

create policy "settings no delete" on public.app_settings
for delete to authenticated
using (false);

create policy "audit admin full coord summary" on public.audit_log
for select to authenticated
using (public.is_role(array['admin'::public.app_role,'coordenacao'::public.app_role]));

create policy "audit no direct insert" on public.audit_log
for insert to authenticated
with check (false);

create policy "audit immutable update" on public.audit_log
for update to authenticated
using (false);

create policy "audit immutable delete" on public.audit_log
for delete to authenticated
using (false);

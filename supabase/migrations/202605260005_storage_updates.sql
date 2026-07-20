insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'agenda-tecnica-updates',
  'agenda-tecnica-updates',
  true,
  52428800,
  array[
    'application/json',
    'application/octet-stream',
    'application/x-msdownload',
    'application/x-msi',
    'application/x-ms-installer',
    'text/plain'
  ]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "updates public read" on storage.objects
for select to public
using (bucket_id = 'agenda-tecnica-updates');

create policy "updates admin insert" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'agenda-tecnica-updates'
  and public.is_role(array['admin'::public.app_role])
);

create policy "updates admin update" on storage.objects
for update to authenticated
using (
  bucket_id = 'agenda-tecnica-updates'
  and public.is_role(array['admin'::public.app_role])
)
with check (
  bucket_id = 'agenda-tecnica-updates'
  and public.is_role(array['admin'::public.app_role])
);

create policy "updates admin delete" on storage.objects
for delete to authenticated
using (
  bucket_id = 'agenda-tecnica-updates'
  and public.is_role(array['admin'::public.app_role])
);

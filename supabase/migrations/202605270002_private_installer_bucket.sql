insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'agenda-tecnica-installers',
  'agenda-tecnica-installers',
  false,
  104857600,
  array[
    'application/octet-stream',
    'application/x-msdownload',
    'application/x-msi',
    'application/json',
    'text/plain'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "installers admin manage" on storage.objects
for all to authenticated
using (
  bucket_id = 'agenda-tecnica-installers'
  and private.is_role(array['admin'::public.app_role])
)
with check (
  bucket_id = 'agenda-tecnica-installers'
  and private.is_role(array['admin'::public.app_role])
);

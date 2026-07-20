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
    'text/plain',
    'application/zip',
    'application/x-zip-compressed'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

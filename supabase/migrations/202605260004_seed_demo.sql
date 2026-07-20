-- Dados ficticios para desenvolvimento local. Nao usar dados reais em homologacao inicial.
insert into public.technicians(name, sector, active)
values
  ('Ana Técnica', 'Atendimento', true),
  ('Bruno Técnico', 'Vistoria', true)
on conflict (name) do nothing;

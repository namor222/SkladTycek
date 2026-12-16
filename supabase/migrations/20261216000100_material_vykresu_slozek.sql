alter table public.vykresy_slozky
  add column if not exists material text not null default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vykresy_slozky'::regclass
      and conname = 'vykresy_slozky_material_delka_check'
  ) then
    alter table public.vykresy_slozky
      add constraint vykresy_slozky_material_delka_check
      check (char_length(material) <= 160);
  end if;
end;
$$;

comment on column public.vykresy_slozky.material is
  'Material vykresu evidovany pouze pro roli vedeni.';


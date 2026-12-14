alter table public.vykresy_slozky
  add column if not exists nazev text not null default '',
  add column if not exists cislo_vykresu_zakaznika text not null default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vykresy_slozky'::regclass
      and conname = 'vykresy_slozky_nazev_delka_check'
  ) then
    alter table public.vykresy_slozky
      add constraint vykresy_slozky_nazev_delka_check
      check (char_length(nazev) <= 160);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vykresy_slozky'::regclass
      and conname = 'vykresy_slozky_cislo_zakaznika_delka_check'
  ) then
    alter table public.vykresy_slozky
      add constraint vykresy_slozky_cislo_zakaznika_delka_check
      check (char_length(cislo_vykresu_zakaznika) <= 100);
  end if;
end;
$$;

revoke all on public.vykresy_slozky from anon, authenticated;
grant select, insert, update on public.vykresy_slozky to service_role;

comment on column public.vykresy_slozky.nazev is
  'Uzivatelsky nazev vykresu pro slozku.';
comment on column public.vykresy_slozky.cislo_vykresu_zakaznika is
  'Cislo vykresu pridelene zakaznikem.';


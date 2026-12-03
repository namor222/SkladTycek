alter table public.programy_archiv
  add column if not exists testovaci boolean not null default false;

alter table public.technicka_dokumentace_verze
  drop constraint if exists technicka_dokumentace_verze_stav_check;
alter table public.technicka_dokumentace_verze
  add constraint technicka_dokumentace_verze_stav_check
  check (stav = any (array['aktualni'::text, 'vyrazeny'::text, 'test'::text]));

alter table public.programy_archiv
  add constraint programy_archiv_test_neni_aktualni
  check (not testovaci or not aktualni);

alter table public.technicka_dokumentace_verze
  add constraint technicka_dokumentace_test_jen_serizovaci_listy
  check (stav <> 'test' or typ = 'serizovaci-listy');

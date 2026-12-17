alter table public.vykresy_slozky
  add column if not exists kusu_z_tycky_3m integer,
  add column if not exists hmotnost_odpadu_kg numeric(13,6),
  add column if not exists vyrobni_bedna text not null default '',
  add column if not exists cas_serizeni text not null default '',
  add column if not exists cas_vyroby_kusu text not null default '',
  add column if not exists mnozstvi_v_bedne integer,
  add column if not exists expedicni_bedna text not null default '';

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.vykresy_slozky'::regclass and conname='vykresy_slozky_kusu_tycka_3m_check') then
    alter table public.vykresy_slozky add constraint vykresy_slozky_kusu_tycka_3m_check
      check (kusu_z_tycky_3m is null or kusu_z_tycky_3m between 0 and 100000000);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.vykresy_slozky'::regclass and conname='vykresy_slozky_odpad_kg_check') then
    alter table public.vykresy_slozky add constraint vykresy_slozky_odpad_kg_check
      check (hmotnost_odpadu_kg is null or hmotnost_odpadu_kg between 0 and 1000000);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.vykresy_slozky'::regclass and conname='vykresy_slozky_mnozstvi_v_bedne_check') then
    alter table public.vykresy_slozky add constraint vykresy_slozky_mnozstvi_v_bedne_check
      check (mnozstvi_v_bedne is null or mnozstvi_v_bedne between 0 and 100000000);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.vykresy_slozky'::regclass and conname='vykresy_slozky_vyrobni_bedna_delka_check') then
    alter table public.vykresy_slozky add constraint vykresy_slozky_vyrobni_bedna_delka_check
      check (char_length(vyrobni_bedna) <= 160);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.vykresy_slozky'::regclass and conname='vykresy_slozky_cas_serizeni_delka_check') then
    alter table public.vykresy_slozky add constraint vykresy_slozky_cas_serizeni_delka_check
      check (char_length(cas_serizeni) <= 80);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.vykresy_slozky'::regclass and conname='vykresy_slozky_cas_vyroby_delka_check') then
    alter table public.vykresy_slozky add constraint vykresy_slozky_cas_vyroby_delka_check
      check (char_length(cas_vyroby_kusu) <= 80);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.vykresy_slozky'::regclass and conname='vykresy_slozky_expedicni_bedna_delka_check') then
    alter table public.vykresy_slozky add constraint vykresy_slozky_expedicni_bedna_delka_check
      check (char_length(expedicni_bedna) <= 160);
  end if;
end;
$$;

comment on column public.vykresy_slozky.kusu_z_tycky_3m is 'Počet kusů vyrobitelných z tyčky o délce 3 m; editovatelné pouze přes zabezpečený endpoint pro vedení.';
comment on column public.vykresy_slozky.hmotnost_odpadu_kg is 'Hmotnost odpadu v kg; editovatelná pouze přes zabezpečený endpoint pro vedení.';
comment on column public.vykresy_slozky.vyrobni_bedna is 'Označení výrobní bedny; citlivé údaje předává pouze zabezpečený endpoint pro vedení.';
comment on column public.vykresy_slozky.cas_serizeni is 'Čas seřízení ve formátu zadaném vedením.';
comment on column public.vykresy_slozky.cas_vyroby_kusu is 'Čas výroby kusu ve formátu zadaném vedením.';
comment on column public.vykresy_slozky.mnozstvi_v_bedne is 'Počet kusů v bedně při výrobě.';
comment on column public.vykresy_slozky.expedicni_bedna is 'Označení expediční bedny; citlivé údaje předává pouze zabezpečený endpoint pro vedení.';


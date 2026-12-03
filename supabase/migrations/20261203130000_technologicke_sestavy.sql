create table if not exists public.technologicke_sestavy (
  id uuid primary key default gen_random_uuid(),
  stroj text not null check (stroj in ('JSL 20', 'JSL 32', 'KMX')),
  cislo text not null check (cislo ~ '^[0-9]{5}$'),
  nazev text not null default '',
  poznamka text not null default '',
  vytvoril uuid not null references auth.users(id) on delete restrict default auth.uid(),
  vytvoreno_at timestamptz not null default now(),
  upraveno_at timestamptz not null default now(),
  unique (stroj, cislo),
  check (char_length(nazev) <= 120),
  check (char_length(poznamka) <= 2000)
);

create table if not exists public.technologicke_sestavy_polozky (
  id uuid primary key default gen_random_uuid(),
  sestava_id uuid not null references public.technologicke_sestavy(id) on delete cascade,
  typ text not null check (typ in ('vykresy', 'serizovaci-listy', 'postupy', 'programy', 'nastroje', 'doplnkove')),
  zdroj_klic text not null check (char_length(zdroj_klic) between 1 and 180),
  poznamka text not null default '',
  poradi integer not null default 0,
  vytvoreno_at timestamptz not null default now(),
  unique (sestava_id, typ, zdroj_klic),
  check (char_length(poznamka) <= 1000)
);

create index if not exists technologicke_sestavy_polozky_sestava_idx
  on public.technologicke_sestavy_polozky (sestava_id, poradi, vytvoreno_at);

alter table public.technologicke_sestavy enable row level security;
alter table public.technologicke_sestavy_polozky enable row level security;

revoke all on table public.technologicke_sestavy from public, anon, authenticated;
revoke all on table public.technologicke_sestavy_polozky from public, anon, authenticated;
grant all on table public.technologicke_sestavy to service_role;
grant all on table public.technologicke_sestavy_polozky to service_role;


create table if not exists public.sklad_vyrobku_kooperacni_balicky (
  id bigint generated always as identity primary key,
  beh_id bigint not null references public.sklad_vyrobku_operacni_beh(id) on delete restrict,
  fronta_id bigint references public.sklad_vyrobku_operacni_fronta(id) on delete set null,
  cislo_vykresu text not null,
  pruvodka text not null,
  pocet_odeslano integer not null check (pocet_odeslano > 0),
  pocet_prijato integer not null default 0 check (pocet_prijato >= 0),
  provedl uuid not null references public.uzivatele(user_id) on delete restrict,
  osobni_cislo text not null,
  vytvoreno_at timestamptz not null default clock_timestamp(),
  uzavreno_at timestamptz,
  constraint sklad_vyrobku_kooperacni_balicky_prijem_check check (pocet_prijato <= pocet_odeslano),
  constraint sklad_vyrobku_kooperacni_balicky_uzavreno_check check ((pocet_prijato = pocet_odeslano) = (uzavreno_at is not null))
);

create index if not exists sklad_vyrobku_kooperacni_balicky_otevrene_idx
  on public.sklad_vyrobku_kooperacni_balicky (vytvoreno_at, id)
  where uzavreno_at is null;
create index if not exists sklad_vyrobku_kooperacni_balicky_beh_idx
  on public.sklad_vyrobku_kooperacni_balicky (beh_id, vytvoreno_at desc);

alter table public.sklad_vyrobku_kooperacni_balicky enable row level security;
revoke all on public.sklad_vyrobku_kooperacni_balicky from public, anon, authenticated;
grant all on public.sklad_vyrobku_kooperacni_balicky to service_role;

create or replace function public.sklad_vyrobku_kooperacni_balik_vytvorit(
  p_user_id uuid,
  p_fronta_id bigint,
  p_pocet integer
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_role text;
  v_osobni text;
  v_fronta public.sklad_vyrobku_operacni_fronta%rowtype;
  v_beh public.sklad_vyrobku_operacni_beh%rowtype;
  v_krok jsonb;
  v_prijem jsonb;
  v_zbyva integer;
  v_balik_id bigint;
  v_cas timestamptz := clock_timestamp();
begin
  if p_user_id is null then raise exception 'Nelze ověřit přihlášeného uživatele.' using errcode='42501'; end if;
  select u.role,u.osobni_cislo into v_role,v_osobni
    from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then raise exception 'Přístup pouze pro vedení.' using errcode='42501'; end if;
  if v_osobni is null or btrim(v_osobni)='' then raise exception 'U uživatele není nastavené osobní číslo.' using errcode='42501'; end if;
  if p_fronta_id is null or p_fronta_id<1 then raise exception 'Neplatný krok ve frontě.'; end if;
  if p_pocet is null or p_pocet<1 or p_pocet>100000000 then raise exception 'Počet kusů v balíku musí být kladné celé číslo.'; end if;

  select * into v_fronta from public.sklad_vyrobku_operacni_fronta where id=p_fronta_id for update;
  if not found or v_fronta.operace<>'kooperace' or v_fronta.cekajici_ks<p_pocet then
    raise exception 'Zadaný počet už ve frontě kooperace není k dispozici.';
  end if;
  select * into v_beh from public.sklad_vyrobku_operacni_beh where id=v_fronta.beh_id for update;
  if not found or v_beh.stav<>'aktivni' then raise exception 'Trasa této průvodky již není aktivní.'; end if;
  select x into v_krok from jsonb_array_elements(v_beh.trasa) x
    where (x->>'poradi')::integer=v_fronta.poradi and x->>'operace'='kooperace';
  select x into v_prijem from jsonb_array_elements(v_beh.trasa) x
    where (x->>'poradi')::integer=v_fronta.poradi+1 and x->>'operace'='prijem';
  if v_krok is null or v_prijem is null then raise exception 'Trasa nemá po kooperaci nastavené potvrzení příjmu.'; end if;

  insert into public.sklad_vyrobku_kooperacni_balicky
    (beh_id,fronta_id,cislo_vykresu,pruvodka,pocet_odeslano,provedl,osobni_cislo,vytvoreno_at)
  values
    (v_fronta.beh_id,v_fronta.id,v_fronta.cislo_vykresu,v_fronta.pruvodka,p_pocet,p_user_id,btrim(v_osobni),v_cas)
  returning id into v_balik_id;

  update public.sklad_vyrobku_operacni_fronta
    set cekajici_ks=cekajici_ks-p_pocet,
        hotovo_at=case when cekajici_ks-p_pocet=0 then v_cas else null end
    where id=v_fronta.id returning cekajici_ks into v_zbyva;

  insert into public.sklad_vyrobku_operacni_historie
    (beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,
     nasledujici_operace,nasledujici_nazev_kroku,provedl,osobni_cislo,vytvoreno_at)
  values
    (v_fronta.beh_id,v_fronta.id,v_fronta.cislo_vykresu,v_fronta.pruvodka,v_fronta.poradi,
     'kooperace','Balík #'||v_balik_id||' odeslán do kooperace',p_pocet,
     'prijem',coalesce(v_prijem->>'nazev_kroku','Potvrzení příjmu'),p_user_id,btrim(v_osobni),v_cas);

  update public.sklad_vyrobku_operacni_beh set upraveno_at=v_cas where id=v_beh.id;
  return jsonb_build_object('balik_id',v_balik_id,'cislo_vykresu',v_fronta.cislo_vykresu,
    'pruvodka',v_fronta.pruvodka,'odeslano_ks',p_pocet,'zbyva_pred_odeslanim',v_zbyva,
    'osobni_cislo',btrim(v_osobni),'vytvoreno_at',v_cas);
end;
$function$;

create or replace function public.sklad_vyrobku_kooperacni_balik_prijmout(
  p_user_id uuid,
  p_balik_id bigint,
  p_pocet integer
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_role text;
  v_osobni text;
  v_balik public.sklad_vyrobku_kooperacni_balicky%rowtype;
  v_beh public.sklad_vyrobku_operacni_beh%rowtype;
  v_krok_kooperace jsonb;
  v_krok_prijem jsonb;
  v_krok_kontrola jsonb;
  v_zbyva integer;
  v_cas timestamptz := clock_timestamp();
begin
  if p_user_id is null then raise exception 'Nelze ověřit přihlášeného uživatele.' using errcode='42501'; end if;
  select u.role,u.osobni_cislo into v_role,v_osobni
    from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then raise exception 'Přístup pouze pro vedení.' using errcode='42501'; end if;
  if v_osobni is null or btrim(v_osobni)='' then raise exception 'U uživatele není nastavené osobní číslo.'; end if;
  if p_balik_id is null or p_balik_id<1 then raise exception 'Neplatný balík kooperace.'; end if;
  if p_pocet is null or p_pocet<1 or p_pocet>100000000 then raise exception 'Počet skutečně přijatých kusů musí být kladné celé číslo.'; end if;

  select * into v_balik from public.sklad_vyrobku_kooperacni_balicky where id=p_balik_id for update;
  if not found then raise exception 'Balík kooperace nebyl nalezen.'; end if;
  v_zbyva:=v_balik.pocet_odeslano-v_balik.pocet_prijato;
  if v_zbyva<1 or p_pocet>v_zbyva then raise exception 'Přijatý počet převyšuje počet kusů, které z balíku zbývají v kooperaci.'; end if;
  select * into v_beh from public.sklad_vyrobku_operacni_beh where id=v_balik.beh_id for update;
  if not found or v_beh.stav<>'aktivni' then raise exception 'Trasa této průvodky již není aktivní.'; end if;

  select x into v_krok_kooperace from jsonb_array_elements(v_beh.trasa) x where x->>'operace'='kooperace';
  select x into v_krok_prijem from jsonb_array_elements(v_beh.trasa) x
    where (x->>'poradi')::integer=(v_krok_kooperace->>'poradi')::integer+1 and x->>'operace'='prijem';
  select x into v_krok_kontrola from jsonb_array_elements(v_beh.trasa) x
    where (x->>'poradi')::integer=(v_krok_prijem->>'poradi')::integer+1 and x->>'operace'='kontrola';
  if v_krok_kooperace is null or v_krok_prijem is null or v_krok_kontrola is null then
    raise exception 'Trasa balíku musí vést z kooperace přes potvrzení příjmu do kontroly.';
  end if;

  update public.sklad_vyrobku_kooperacni_balicky
    set pocet_prijato=pocet_prijato+p_pocet,
        uzavreno_at=case when pocet_prijato+p_pocet=pocet_odeslano then v_cas else null end
    where id=v_balik.id;

  insert into public.sklad_vyrobku_operacni_historie
    (beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,
     nasledujici_operace,nasledujici_nazev_kroku,provedl,osobni_cislo,vytvoreno_at)
  values
    (v_balik.beh_id,null,v_balik.cislo_vykresu,v_balik.pruvodka,(v_krok_prijem->>'poradi')::integer,
     'prijem','Potvrzení příjmu balíku #'||v_balik.id,p_pocet,
     'kontrola',coalesce(v_krok_kontrola->>'nazev_kroku','Kontrola'),p_user_id,btrim(v_osobni),v_cas);

  insert into public.sklad_vyrobku_operacni_fronta
    (beh_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,cekajici_ks)
  values
    (v_balik.beh_id,v_balik.cislo_vykresu,v_balik.pruvodka,(v_krok_kontrola->>'poradi')::integer,
     'kontrola',coalesce(v_krok_kontrola->>'nazev_kroku','Kontrola'),p_pocet)
  on conflict (beh_id,poradi) do update
    set cekajici_ks=public.sklad_vyrobku_operacni_fronta.cekajici_ks+excluded.cekajici_ks,
        hotovo_at=null,operace=excluded.operace,nazev_kroku=excluded.nazev_kroku;

  update public.sklad_vyrobku_operacni_beh set upraveno_at=v_cas where id=v_beh.id;
  return jsonb_build_object('balik_id',v_balik.id,'cislo_vykresu',v_balik.cislo_vykresu,
    'pruvodka',v_balik.pruvodka,'prijato_ks',p_pocet,
    'zbyva_v_kooperaci',v_balik.pocet_odeslano-v_balik.pocet_prijato-p_pocet,
    'osobni_cislo',btrim(v_osobni),'vytvoreno_at',v_cas);
end;
$function$;

revoke all on function public.sklad_vyrobku_kooperacni_balik_vytvorit(uuid,bigint,integer) from public, anon, authenticated;
revoke all on function public.sklad_vyrobku_kooperacni_balik_prijmout(uuid,bigint,integer) from public, anon, authenticated;
grant execute on function public.sklad_vyrobku_kooperacni_balik_vytvorit(uuid,bigint,integer) to service_role;
grant execute on function public.sklad_vyrobku_kooperacni_balik_prijmout(uuid,bigint,integer) to service_role;


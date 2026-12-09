begin;

alter table public.sklad_vyrobku_kooperacni_balicky
  add column if not exists pocet_nedoruceno integer not null default 0;

alter table public.sklad_vyrobku_kooperacni_balicky
  drop constraint if exists sklad_vyrobku_kooperacni_balicky_prijem_check,
  drop constraint if exists sklad_vyrobku_kooperacni_balicky_uzavreno_check;

alter table public.sklad_vyrobku_kooperacni_balicky
  add constraint sklad_vyrobku_kooperacni_balicky_mnozstvi_check
    check (pocet_prijato >= 0 and pocet_nedoruceno >= 0 and pocet_prijato + pocet_nedoruceno <= pocet_odeslano),
  add constraint sklad_vyrobku_kooperacni_balicky_uzavreno_check
    check ((pocet_prijato + pocet_nedoruceno = pocet_odeslano) = (uzavreno_at is not null));

create or replace function public.sklad_vyrobku_kooperacni_balik_uzavrit_nedoruceno(
  p_user_id uuid,
  p_balik_id bigint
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
  v_krok jsonb;
  v_zbyva integer;
  v_cas timestamptz := clock_timestamp();
begin
  if p_user_id is null then raise exception 'Nelze ověřit přihlášeného uživatele.' using errcode='42501'; end if;
  select u.role,u.osobni_cislo into v_role,v_osobni
    from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then raise exception 'Přístup pouze pro vedení.' using errcode='42501'; end if;
  if v_osobni is null or btrim(v_osobni)='' then raise exception 'U uživatele není nastavené osobní číslo.' using errcode='42501'; end if;
  if p_balik_id is null or p_balik_id<1 then raise exception 'Neplatné číslo kooperace.'; end if;

  select * into v_balik from public.sklad_vyrobku_kooperacni_balicky where id=p_balik_id for update;
  if not found then raise exception 'Záznam kooperace nebyl nalezen.'; end if;
  v_zbyva:=v_balik.pocet_odeslano-v_balik.pocet_prijato-v_balik.pocet_nedoruceno;
  if v_zbyva<1 or v_balik.uzavreno_at is not null then
    raise exception 'Kooperace je již uzavřená nebo v ní nezbývají žádné kusy.';
  end if;

  select * into v_beh from public.sklad_vyrobku_operacni_beh where id=v_balik.beh_id for update;
  if not found then raise exception 'Trasa této kooperace nebyla nalezena.'; end if;
  select x into v_krok from jsonb_array_elements(v_beh.trasa) x
    where x->>'operace'='kooperace' order by (x->>'poradi')::integer limit 1;
  if v_krok is null then raise exception 'V trase nebyl nalezen krok kooperace.'; end if;

  update public.sklad_vyrobku_kooperacni_balicky
    set pocet_nedoruceno=pocet_nedoruceno+v_zbyva,uzavreno_at=v_cas
    where id=v_balik.id;

  insert into public.sklad_vyrobku_operacni_historie
    (beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,
     provedl,osobni_cislo,vytvoreno_at)
  values
    (v_balik.beh_id,v_balik.fronta_id,v_balik.cislo_vykresu,v_balik.pruvodka,
     (v_krok->>'poradi')::integer,'kooperace_nedoruceno',
     'Kooperace '||v_balik.id||' – zbytek nedorazil',v_zbyva,p_user_id,btrim(v_osobni),v_cas);

  update public.sklad_vyrobku_operacni_beh set upraveno_at=v_cas where id=v_beh.id;
  return jsonb_build_object('kooperace_id',v_balik.id,'cislo_vykresu',v_balik.cislo_vykresu,
    'pruvodka',v_balik.pruvodka,'nedoruceno_ks',v_zbyva,'osobni_cislo',btrim(v_osobni),'vytvoreno_at',v_cas);
end;
$function$;

revoke all on function public.sklad_vyrobku_kooperacni_balik_uzavrit_nedoruceno(uuid,bigint) from public, anon, authenticated;
grant execute on function public.sklad_vyrobku_kooperacni_balik_uzavrit_nedoruceno(uuid,bigint) to service_role;

commit;


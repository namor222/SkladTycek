alter table public.sklad_vyrobku_kooperacni_balicky
  add column if not exists poradi integer;

update public.sklad_vyrobku_kooperacni_balicky b
set poradi=(
  select min((x->>'poradi')::integer)
  from public.sklad_vyrobku_operacni_beh beh
  cross join lateral jsonb_array_elements(beh.trasa) x
  where beh.id=b.beh_id and x->>'operace'='kooperace'
)
where b.poradi is null;

comment on column public.sklad_vyrobku_kooperacni_balicky.poradi is
  'Pozice konkrétního kroku kooperace v trase; umožňuje evidovat postup přes více kooperantů.';

create or replace function public.vykres_slozku_nastavit_vyrobu_v2(
  p_user_id uuid,
  p_cislo text,
  p_hmotnost_kg numeric,
  p_operace text[],
  p_kooperace_typy bigint[]
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_route jsonb;
  v_weight numeric(13,6);
  v_count integer:=0;
  v_coop_index integer:=0;
  v_i integer;
  v_operation text;
  v_name text;
begin
  if p_user_id is null or p_cislo is null or p_cislo !~ '^[0-9]{5}$' then
    raise exception 'Neplatný uživatel nebo číslo výkresu.';
  end if;
  select u.role into v_role from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then
    raise exception 'Postup výroby může spravovat pouze vedení.' using errcode='42501';
  end if;
  if p_hmotnost_kg is not null and (p_hmotnost_kg<=0 or p_hmotnost_kg>1000000 or scale(p_hmotnost_kg)>6) then
    raise exception 'Hmotnost musí být kladná a může mít nejvýše šest desetinných míst.';
  end if;
  if p_operace is null or cardinality(p_operace)<1 or cardinality(p_operace)>50
     or exists(select 1 from unnest(p_operace) x where x is null or x not in ('odstredeni','odmasteni','kooperace'))
     or (select count(*) from unnest(p_operace) x where x='odstredeni')>1
     or (select count(*) from unnest(p_operace) x where x='odmasteni')>1 then
    raise exception 'Vyberte platné výrobní kroky.';
  end if;
  if cardinality(coalesce(p_kooperace_typy,'{}'::bigint[])) <>
     (select count(*) from unnest(p_operace) x where x='kooperace') then
    raise exception 'Každému kroku kooperace musí odpovídat vybraný kooperant.';
  end if;
  if exists(select 1 from unnest(coalesce(p_kooperace_typy,'{}'::bigint[])) x where x is null) then
    raise exception 'Neplatný typ kooperace.';
  end if;
  if exists(select 1 from unnest(p_kooperace_typy) x left join public.sklad_vyrobku_kooperacni_typy k on k.id=x and k.aktivni where k.id is null) then
    raise exception 'Jeden ze zvolených kooperantů už není aktivní.';
  end if;
  perform 1 from public.vykresy_slozky s where s.cislo=p_cislo for update;
  if not found then raise exception 'Složka výkresu nebyla nalezena.'; end if;
  update public.vykresy_slozky set hmotnost_kg=p_hmotnost_kg where cislo=p_cislo;

  delete from public.sklad_vyrobku_operacni_trasy where cislo_vykresu=p_cislo;
  for v_i in 1..cardinality(p_operace) loop
    v_operation:=p_operace[v_i];
    if v_operation='kooperace' then
      v_coop_index:=v_coop_index+1;
      select k.nazev into v_name from public.sklad_vyrobku_kooperacni_typy k
        where k.id=p_kooperace_typy[v_coop_index] and k.aktivni;
      if not found then raise exception 'Jeden ze zvolených kooperantů už není aktivní.'; end if;
    else
      v_name:=case v_operation when 'odstredeni' then 'Odstředění' else 'Odmaštění' end;
    end if;
    v_count:=v_count+1;
    insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu,poradi,operace,nazev_kroku)
      values(p_cislo,v_count,v_operation,v_name);
  end loop;
  insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu,poradi,operace,nazev_kroku)
    values(p_cislo,v_count+1,'prijem','Potvrzení příjmu'),(p_cislo,v_count+2,'kontrola','Kontrola');

  select coalesce(jsonb_agg(jsonb_build_object('poradi',t.poradi,'operace',t.operace,'nazev_kroku',t.nazev_kroku) order by t.poradi),'[]'::jsonb)
    into v_route from public.sklad_vyrobku_operacni_trasy t where t.cislo_vykresu=p_cislo;
  return jsonb_build_object('cislo',p_cislo,'hmotnost_kg',p_hmotnost_kg,'trasa',v_route);
end;
$$;

revoke all on function public.vykres_slozku_nastavit_vyrobu_v2(uuid,text,numeric,text[],bigint[]) from public, anon, authenticated;
grant execute on function public.vykres_slozku_nastavit_vyrobu_v2(uuid,text,numeric,text[],bigint[]) to service_role;

create or replace function public.sklad_vyrobku_kooperacni_balik_vytvorit(
  p_user_id uuid,p_fronta_id bigint,p_pocet integer
) returns jsonb
language plpgsql security definer set search_path to 'public','pg_temp'
as $$
declare
  v_role text; v_osobni text; v_fronta public.sklad_vyrobku_operacni_fronta%rowtype;
  v_beh public.sklad_vyrobku_operacni_beh%rowtype; v_krok jsonb; v_dalsi jsonb;
  v_zbyva integer; v_balik_id bigint; v_nazev text; v_cas timestamptz:=clock_timestamp();
begin
  if p_user_id is null then raise exception 'Nelze ověřit přihlášeného uživatele.' using errcode='42501'; end if;
  select u.role,u.osobni_cislo into v_role,v_osobni from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then raise exception 'Přístup pouze pro vedení.' using errcode='42501'; end if;
  if v_osobni is null or btrim(v_osobni)='' then raise exception 'U uživatele není nastavené osobní číslo.'; end if;
  if p_fronta_id is null or p_fronta_id<1 or p_pocet is null or p_pocet<1 or p_pocet>100000000 then raise exception 'Neplatný krok nebo počet kusů.'; end if;
  select * into v_fronta from public.sklad_vyrobku_operacni_fronta where id=p_fronta_id for update;
  if not found or v_fronta.operace<>'kooperace' or v_fronta.cekajici_ks<p_pocet then raise exception 'Zadaný počet už ve frontě této kooperace není k dispozici.'; end if;
  select * into v_beh from public.sklad_vyrobku_operacni_beh where id=v_fronta.beh_id for update;
  if not found or v_beh.stav<>'aktivni' then raise exception 'Trasa této průvodky není aktivní.'; end if;
  select x into v_krok from jsonb_array_elements(v_beh.trasa) x where (x->>'poradi')::integer=v_fronta.poradi and x->>'operace'='kooperace';
  select x into v_dalsi from jsonb_array_elements(v_beh.trasa) x where (x->>'poradi')::integer=v_fronta.poradi+1;
  if v_krok is null or v_dalsi is null or v_dalsi->>'operace' not in ('kooperace','prijem') then raise exception 'Za kooperací musí následovat další kooperace nebo potvrzení příjmu.'; end if;
  v_nazev:=coalesce(nullif(v_krok->>'nazev_kroku',''),'Kooperace');
  insert into public.sklad_vyrobku_kooperacni_balicky(beh_id,fronta_id,cislo_vykresu,pruvodka,pocet_odeslano,provedl,osobni_cislo,vytvoreno_at,poradi)
    values(v_fronta.beh_id,v_fronta.id,v_fronta.cislo_vykresu,v_fronta.pruvodka,p_pocet,p_user_id,btrim(v_osobni),v_cas,v_fronta.poradi)
    returning id into v_balik_id;
  update public.sklad_vyrobku_operacni_fronta set cekajici_ks=cekajici_ks-p_pocet,hotovo_at=case when cekajici_ks-p_pocet=0 then v_cas else null end where id=v_fronta.id returning cekajici_ks into v_zbyva;
  insert into public.sklad_vyrobku_operacni_historie(beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,nasledujici_operace,nasledujici_nazev_kroku,provedl,osobni_cislo,vytvoreno_at)
    values(v_fronta.beh_id,v_fronta.id,v_fronta.cislo_vykresu,v_fronta.pruvodka,v_fronta.poradi,'kooperace',v_nazev||' · balík #'||v_balik_id||' odeslán',p_pocet,v_dalsi->>'operace',v_dalsi->>'nazev_kroku',p_user_id,btrim(v_osobni),v_cas);
  update public.sklad_vyrobku_operacni_beh set upraveno_at=v_cas where id=v_beh.id;
  return jsonb_build_object('balik_id',v_balik_id,'cislo_vykresu',v_fronta.cislo_vykresu,'pruvodka',v_fronta.pruvodka,'kooperace_nazev',v_nazev,'poradi',v_fronta.poradi,'odeslano_ks',p_pocet,'zbyva_pred_odeslanim',v_zbyva,'osobni_cislo',btrim(v_osobni),'vytvoreno_at',v_cas);
end;
$$;

create or replace function public.sklad_vyrobku_kooperacni_balik_prijmout(
  p_user_id uuid,p_balik_id bigint,p_pocet integer
) returns jsonb
language plpgsql security definer set search_path to 'public','pg_temp'
as $$
declare
  v_role text; v_osobni text; v_balik public.sklad_vyrobku_kooperacni_balicky%rowtype;
  v_beh public.sklad_vyrobku_operacni_beh%rowtype; v_krok jsonb; v_dalsi jsonb; v_po_dalsim jsonb;
  v_cas timestamptz:=clock_timestamp(); v_label text; v_next_op text; v_next_name text; v_queue_order integer;
begin
  if p_user_id is null then raise exception 'Nelze ověřit přihlášeného uživatele.' using errcode='42501'; end if;
  select u.role,u.osobni_cislo into v_role,v_osobni from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then raise exception 'Přístup pouze pro vedení.' using errcode='42501'; end if;
  if v_osobni is null or btrim(v_osobni)='' then raise exception 'U uživatele není nastavené osobní číslo.'; end if;
  if p_balik_id is null or p_balik_id<1 or p_pocet is null or p_pocet<1 or p_pocet>100000000 then raise exception 'Neplatný balík nebo počet kusů.'; end if;
  select * into v_balik from public.sklad_vyrobku_kooperacni_balicky where id=p_balik_id for update;
  if not found then raise exception 'Balík kooperace nebyl nalezen.'; end if;
  if p_pocet>v_balik.pocet_odeslano-v_balik.pocet_prijato-v_balik.pocet_nedoruceno or v_balik.uzavreno_at is not null then raise exception 'Přijatý počet převyšuje zbývající otevřené množství kooperace.'; end if;
  select * into v_beh from public.sklad_vyrobku_operacni_beh where id=v_balik.beh_id for update;
  if not found or v_beh.stav<>'aktivni' then raise exception 'Trasa této průvodky není aktivní.'; end if;
  select x into v_krok from jsonb_array_elements(v_beh.trasa) x where (x->>'poradi')::integer=coalesce(v_balik.poradi,(select min((s->>'poradi')::integer) from jsonb_array_elements(v_beh.trasa) s where s->>'operace'='kooperace')) and x->>'operace'='kooperace';
  if v_krok is null then raise exception 'Krok kooperace u balíku nebyl nalezen.'; end if;
  select x into v_dalsi from jsonb_array_elements(v_beh.trasa) x where (x->>'poradi')::integer=(v_krok->>'poradi')::integer+1;
  if v_dalsi is null then raise exception 'Za kooperací chybí další krok trasy.'; end if;
  v_label:=coalesce(nullif(v_krok->>'nazev_kroku',''),'Kooperace');
  if v_dalsi->>'operace'='prijem' then
    select x into v_po_dalsim from jsonb_array_elements(v_beh.trasa) x where (x->>'poradi')::integer=(v_dalsi->>'poradi')::integer+1;
    if v_po_dalsim is null or v_po_dalsim->>'operace'<>'kontrola' then raise exception 'Po potvrzení příjmu musí následovat kontrola.'; end if;
    v_next_op:='kontrola'; v_next_name:=coalesce(v_po_dalsim->>'nazev_kroku','Kontrola'); v_queue_order:=(v_po_dalsim->>'poradi')::integer;
    insert into public.sklad_vyrobku_operacni_historie(beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,nasledujici_operace,nasledujici_nazev_kroku,provedl,osobni_cislo,vytvoreno_at)
      values(v_balik.beh_id,v_balik.fronta_id,v_balik.cislo_vykresu,v_balik.pruvodka,(v_dalsi->>'poradi')::integer,'prijem','Potvrzení příjmu · Kooperace '||v_balik.id||' ('||v_label||')',p_pocet,v_next_op,v_next_name,p_user_id,btrim(v_osobni),v_cas);
  else
    v_next_op:=v_dalsi->>'operace'; v_next_name:=v_dalsi->>'nazev_kroku'; v_queue_order:=(v_dalsi->>'poradi')::integer;
    insert into public.sklad_vyrobku_operacni_historie(beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,nasledujici_operace,nasledujici_nazev_kroku,provedl,osobni_cislo,vytvoreno_at)
      values(v_balik.beh_id,v_balik.fronta_id,v_balik.cislo_vykresu,v_balik.pruvodka,(v_krok->>'poradi')::integer,'kooperace',v_label||' · balík #'||v_balik.id||' vrácen',p_pocet,v_next_op,v_next_name,p_user_id,btrim(v_osobni),v_cas);
  end if;
  update public.sklad_vyrobku_kooperacni_balicky set pocet_prijato=pocet_prijato+p_pocet,uzavreno_at=case when pocet_prijato+p_pocet+pocet_nedoruceno=pocet_odeslano then v_cas else null end where id=v_balik.id;
  insert into public.sklad_vyrobku_operacni_fronta(beh_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,cekajici_ks)
    values(v_balik.beh_id,v_balik.cislo_vykresu,v_balik.pruvodka,v_queue_order,v_next_op,v_next_name,p_pocet)
  on conflict (beh_id,poradi) do update set cekajici_ks=public.sklad_vyrobku_operacni_fronta.cekajici_ks+excluded.cekajici_ks,hotovo_at=null,operace=excluded.operace,nazev_kroku=excluded.nazev_kroku;
  update public.sklad_vyrobku_operacni_beh set upraveno_at=v_cas where id=v_beh.id;
  return jsonb_build_object('balik_id',v_balik.id,'cislo_vykresu',v_balik.cislo_vykresu,'pruvodka',v_balik.pruvodka,'kooperace_nazev',v_label,'prijato_ks',p_pocet,'dalsi_operace',v_next_op,'dalsi_nazev_kroku',v_next_name,'zbyva_v_kooperaci',v_balik.pocet_odeslano-v_balik.pocet_prijato-v_balik.pocet_nedoruceno-p_pocet,'osobni_cislo',btrim(v_osobni),'vytvoreno_at',v_cas);
end;
$$;

create or replace function public.sklad_vyrobku_kooperacni_balik_uzavrit_nedoruceno(p_user_id uuid,p_balik_id bigint)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp'
as $$
declare v_role text; v_osobni text; v_balik public.sklad_vyrobku_kooperacni_balicky%rowtype; v_beh public.sklad_vyrobku_operacni_beh%rowtype; v_krok jsonb; v_zbyva integer; v_cas timestamptz:=clock_timestamp();
begin
  if p_user_id is null then raise exception 'Nelze ověřit přihlášeného uživatele.' using errcode='42501'; end if;
  select u.role,u.osobni_cislo into v_role,v_osobni from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then raise exception 'Přístup pouze pro vedení.' using errcode='42501'; end if;
  if v_osobni is null or btrim(v_osobni)='' or p_balik_id is null or p_balik_id<1 then raise exception 'Neplatný uživatel nebo balík.'; end if;
  select * into v_balik from public.sklad_vyrobku_kooperacni_balicky where id=p_balik_id for update;
  if not found then raise exception 'Záznam kooperace nebyl nalezen.'; end if;
  v_zbyva:=v_balik.pocet_odeslano-v_balik.pocet_prijato-v_balik.pocet_nedoruceno;
  if v_zbyva<1 or v_balik.uzavreno_at is not null then raise exception 'Kooperace je již uzavřená nebo v ní nezbývají žádné kusy.'; end if;
  select * into v_beh from public.sklad_vyrobku_operacni_beh where id=v_balik.beh_id for update;
  if not found then raise exception 'Trasa této kooperace nebyla nalezena.'; end if;
  select x into v_krok from jsonb_array_elements(v_beh.trasa) x where (x->>'poradi')::integer=coalesce(v_balik.poradi,(select min((s->>'poradi')::integer) from jsonb_array_elements(v_beh.trasa) s where s->>'operace'='kooperace')) and x->>'operace'='kooperace';
  if v_krok is null then raise exception 'Krok kooperace u balíku nebyl nalezen.'; end if;
  update public.sklad_vyrobku_kooperacni_balicky set pocet_nedoruceno=pocet_nedoruceno+v_zbyva,uzavreno_at=v_cas where id=v_balik.id;
  insert into public.sklad_vyrobku_operacni_historie(beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,provedl,osobni_cislo,vytvoreno_at)
    values(v_balik.beh_id,v_balik.fronta_id,v_balik.cislo_vykresu,v_balik.pruvodka,(v_krok->>'poradi')::integer,'kooperace_nedoruceno',coalesce(v_krok->>'nazev_kroku','Kooperace')||' · zbytek balíku #'||v_balik.id||' nedorazil',v_zbyva,p_user_id,btrim(v_osobni),v_cas);
  update public.sklad_vyrobku_operacni_beh set upraveno_at=v_cas where id=v_beh.id;
  return jsonb_build_object('kooperace_id',v_balik.id,'kooperace_nazev',coalesce(v_krok->>'nazev_kroku','Kooperace'),'cislo_vykresu',v_balik.cislo_vykresu,'pruvodka',v_balik.pruvodka,'nedoruceno_ks',v_zbyva,'osobni_cislo',btrim(v_osobni),'vytvoreno_at',v_cas);
end;
$$;


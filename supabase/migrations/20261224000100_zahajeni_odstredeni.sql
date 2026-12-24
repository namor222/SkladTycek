CREATE OR REPLACE FUNCTION public.sklad_vyrobku_operacni_odstredeni_zahajit(p_user_id uuid, p_cislo_vykresu text, p_pruvodka text, p_pocet integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text;
  v_osobni text;
  v_vykres text := upper(btrim(coalesce(p_cislo_vykresu,'')));
  v_pruvodka text := btrim(coalesce(p_pruvodka,''));
  v_trasa jsonb;
  v_count integer;
  v_max integer;
  v_beh_id bigint;
  v_stara_trasa jsonb;
  v_stav text;
  v_prvni jsonb;
  v_dalsi jsonb;
  v_odmastene_id bigint;
  v_celkem bigint;
  v_cas timestamptz := clock_timestamp();
begin
  if p_user_id is null then raise exception 'Nelze ověřit přihlášeného uživatele.' using errcode='42501'; end if;
  select u.role,u.osobni_cislo into v_role,v_osobni from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then raise exception 'Přístup pouze pro vedení.' using errcode='42501'; end if;
  if v_osobni is null or btrim(v_osobni)='' then raise exception 'U uživatele není nastavené osobní číslo.' using errcode='42501'; end if;
  if v_vykres !~ '^[A-Z0-9][A-Z0-9 ./_-]{0,59}$' then raise exception 'Zadejte platné číslo výkresu.'; end if;
  if v_pruvodka !~ '^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,119}$' then raise exception 'Zadejte platnou průvodku.'; end if;
  if p_pocet is null or p_pocet<1 or p_pocet>100000000 then raise exception 'Počet kusů musí být celé číslo od 1 do 100 000 000.'; end if;

  select jsonb_agg(jsonb_build_object('poradi',t.poradi,'operace',t.operace,'nazev_kroku',t.nazev_kroku) order by t.poradi),
         count(*),max(t.poradi)
    into v_trasa,v_count,v_max
    from public.sklad_vyrobku_operacni_trasy t where t.cislo_vykresu=v_vykres;
  if coalesce(v_count,0)=0 then raise exception 'Pro tento výkres není nastavena trasa v Supabase.'; end if;
  if v_count<>v_max or v_trasa->0->>'poradi'<>'1' or v_trasa->0->>'operace'<>'odstredeni' then
    raise exception 'Tento výkres nezačíná odstředěním. Zkontrolujte první krok jeho trasy v Supabase.';
  end if;
  if exists(select 1 from jsonb_array_elements(v_trasa) x where x->>'operace' not in ('odstredeni','odmasteni','kooperace','prijem','kontrola')) then
    raise exception 'Trasa obsahuje zatím nepodporovaný typ operace.';
  end if;
  v_prvni:=v_trasa->0;
  v_dalsi:=v_trasa->1;

  insert into public.sklad_vyrobku_operacni_beh(cislo_vykresu,pruvodka,trasa,zalozil)
  values(v_vykres,v_pruvodka,v_trasa,p_user_id)
  on conflict(cislo_vykresu,pruvodka) do nothing;

  select b.id,b.trasa,b.stav into v_beh_id,v_stara_trasa,v_stav
  from public.sklad_vyrobku_operacni_beh b
  where b.cislo_vykresu=v_vykres and b.pruvodka=v_pruvodka for update;

  if v_stav='aktivni' and v_stara_trasa<>v_trasa then
    raise exception 'Trasu nelze měnit, dokud jsou kusy této průvodky rozpracované.';
  end if;
  if v_stav='hotovo' then
    update public.sklad_vyrobku_operacni_beh
    set trasa=v_trasa,stav='aktivni',zalozil=p_user_id,upraveno_at=v_cas where id=v_beh_id;
  end if;

  insert into public.sklad_vyrobku_operacni_historie
    (beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,
     nasledujici_operace,nasledujici_nazev_kroku,provedl,osobni_cislo,vytvoreno_at)
  values(v_beh_id,null,v_vykres,v_pruvodka,1,'odstredeni',v_prvni->>'nazev_kroku',p_pocet,
     v_dalsi->>'operace',v_dalsi->>'nazev_kroku',p_user_id,btrim(v_osobni),v_cas);

  if v_dalsi is not null then
    insert into public.sklad_vyrobku_operacni_fronta
      (beh_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,cekajici_ks)
    values(v_beh_id,v_vykres,v_pruvodka,(v_dalsi->>'poradi')::integer,
      v_dalsi->>'operace',v_dalsi->>'nazev_kroku',p_pocet)
    on conflict(beh_id,poradi) do update
      set cekajici_ks=public.sklad_vyrobku_operacni_fronta.cekajici_ks+excluded.cekajici_ks,
          hotovo_at=null,operace=excluded.operace,nazev_kroku=excluded.nazev_kroku;
  else
    update public.sklad_vyrobku_operacni_beh set stav='hotovo',upraveno_at=v_cas where id=v_beh_id;
  end if;
  update public.sklad_vyrobku_operacni_beh set upraveno_at=v_cas where id=v_beh_id;

  return jsonb_build_object('beh_id',v_beh_id,'cislo_vykresu',v_vykres,'pruvodka',v_pruvodka,
    'zpracovano_ks',p_pocet,
    'dalsi_operace',v_dalsi->>'operace','dalsi_nazev_kroku',v_dalsi->>'nazev_kroku');
end;
$function$
;
revoke all on function public.sklad_vyrobku_operacni_odstredeni_zahajit(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.sklad_vyrobku_operacni_odstredeni_zahajit(uuid,text,text,integer) to service_role;
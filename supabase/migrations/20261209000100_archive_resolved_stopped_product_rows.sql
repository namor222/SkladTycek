-- Keep resolved stop decisions in history and remove them from the active queue.
alter table public.sklad_vyrobku_zastavene_historie
  add column if not exists cislo_vykresu text,
  add column if not exists pruvodka text;

update public.sklad_vyrobku_zastavene_historie h
set cislo_vykresu = z.cislo_vykresu,
    pruvodka = z.pruvodka
from public.sklad_vyrobku_zastavene_kusy z
where z.id = h.zastavene_id
  and (h.cislo_vykresu is null or h.pruvodka is null);

alter table public.sklad_vyrobku_zastavene_historie
  alter column cislo_vykresu set not null,
  alter column pruvodka set not null,
  alter column zastavene_id drop not null;

alter table public.sklad_vyrobku_zastavene_historie
  drop constraint if exists sklad_vyrobku_zastavene_historie_zastavene_id_fkey;
alter table public.sklad_vyrobku_zastavene_historie
  add constraint sklad_vyrobku_zastavene_historie_zastavene_id_fkey
  foreign key (zastavene_id)
  references public.sklad_vyrobku_zastavene_kusy(id)
  on delete set null;

create or replace function public.sklad_vyrobku_zastavene_vyrizeni(
  p_user_id uuid,
  p_zastavene_id bigint,
  p_opravit integer,
  p_zlikvidovat integer,
  p_poznamka text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_role text;
  v_osobni text;
  v_item public.sklad_vyrobku_zastavene_kusy%rowtype;
  v_left integer;
  v_total integer;
  v_sarze_id bigint;
  v_cas timestamptz := clock_timestamp();
  v_new_left integer;
  v_new_state text;
begin
  if p_user_id is null then raise exception 'Nelze ověřit přihlášeného uživatele.' using errcode='42501'; end if;
  select u.role,u.osobni_cislo into v_role,v_osobni from public.uzivatele u where u.user_id=p_user_id for share;
  if not found or v_role<>'vedeni' then raise exception 'Přístup pouze pro vedení.' using errcode='42501'; end if;
  if v_osobni is null or btrim(v_osobni)='' then raise exception 'U uživatele není nastavené osobní číslo.' using errcode='42501'; end if;
  if p_zastavene_id is null or p_zastavene_id<1 then raise exception 'Neplatný záznam zastavených kusů.'; end if;
  if p_opravit is null or p_zlikvidovat is null or p_opravit<0 or p_zlikvidovat<0
    or p_opravit>100000000 or p_zlikvidovat>100000000 then raise exception 'Počty kusů musí být nezáporná celá čísla.'; end if;
  v_total:=p_opravit+p_zlikvidovat;
  if v_total<1 then raise exception 'Zadejte počet opravených nebo zlikvidovaných kusů.'; end if;
  if p_poznamka is not null and length(p_poznamka)>1000 then raise exception 'Poznámka je příliš dlouhá.'; end if;

  select * into v_item from public.sklad_vyrobku_zastavene_kusy where id=p_zastavene_id for update;
  if not found then raise exception 'Záznam zastavených kusů nebyl nalezen.'; end if;
  v_left:=v_item.pocet_kusu-v_item.opraveno_kusu-v_item.zlikvidovano_kusu;
  if v_total>v_left then raise exception 'Součet opravených a zlikvidovaných kusů převyšuje počet kusů, které zbývá vyřešit.'; end if;
  v_new_left:=v_left-v_total;
  if v_new_left=0 then
    v_new_state:=case when p_zlikvidovat>0 then 'vyrazeno' else 'opraveno' end;
  else
    v_new_state:='zastaveno';
  end if;

  if p_opravit>0 then
    v_sarze_id:=public.sklad_vyrobku_pridat_po_kontrole(
      p_user_id,v_item.cislo_vykresu,p_opravit,v_item.pruvodka,
      'Opraveno ze zastavených kusů #'||v_item.id||coalesce(': '||nullif(btrim(p_poznamka),'') ,'')
    );
    insert into public.sklad_vyrobku_zastavene_historie
      (zastavene_id,akce,pocet_kusu,sarze_id,poznamka,provedl,osobni_cislo,vytvoreno_at,cislo_vykresu,pruvodka)
    values (v_item.id,'opraveno',p_opravit,v_sarze_id,nullif(btrim(p_poznamka),''),p_user_id,btrim(v_osobni),v_cas,v_item.cislo_vykresu,v_item.pruvodka);
    insert into public.sklad_vyrobku_operacni_historie
      (beh_id,fronta_id,cislo_vykresu,pruvodka,poradi,operace,nazev_kroku,pocet_kusu,nasledujici_operace,nasledujici_nazev_kroku,provedl,osobni_cislo,vytvoreno_at)
    values (v_item.beh_id,v_item.fronta_id,v_item.cislo_vykresu,v_item.pruvodka,0,'opraveno','Opravené kusy přidány na hotový sklad',p_opravit,'sklad','Hotové kusy k expedici',p_user_id,btrim(v_osobni),v_cas);
  end if;

  if p_zlikvidovat>0 then
    insert into public.sklad_vyrobku_zastavene_historie
      (zastavene_id,akce,pocet_kusu,poznamka,provedl,osobni_cislo,vytvoreno_at,cislo_vykresu,pruvodka)
    values (v_item.id,'zlikvidovano',p_zlikvidovat,nullif(btrim(p_poznamka),''),p_user_id,btrim(v_osobni),v_cas,v_item.cislo_vykresu,v_item.pruvodka);
  end if;

  if v_new_left=0 then
    delete from public.sklad_vyrobku_zastavene_kusy where id=v_item.id;
  else
    update public.sklad_vyrobku_zastavene_kusy
      set opraveno_kusu=opraveno_kusu+p_opravit,
          zlikvidovano_kusu=zlikvidovano_kusu+p_zlikvidovat,
          stav=v_new_state
      where id=v_item.id;
  end if;

  return jsonb_build_object('zastavene_id',v_item.id,'opraveno_ks',p_opravit,'zlikvidovano_ks',p_zlikvidovat,
    'zbyva_ks',v_new_left,'sarze_id',v_sarze_id,'stav',v_new_state);
end;
$function$;

-- Remove already completed records from the active list after the history link is detached.
delete from public.sklad_vyrobku_zastavene_kusy
where pocet_kusu-opraveno_kusu-zlikvidovano_kusu=0;


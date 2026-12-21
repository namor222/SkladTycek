create or replace function public.sklad_vyrobku_sync_operacni_trasy_z_kalkulace(p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_spin boolean;
  v_degrease boolean;
  v_coop1 boolean;
  v_coop2 boolean;
  v_coop3 boolean;
  v_order integer;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'array' then
    raise exception 'Data kalkulace musí být pole.';
  end if;

  delete from public.sklad_vyrobku_operacni_trasy;

  for v_code in
    select distinct regexp_replace(trim(coalesce(row_data->>2, '')), '\s+', '', 'g')
    from jsonb_array_elements(p_data) as rows(row_data)
    where regexp_replace(trim(coalesce(row_data->>2, '')), '\s+', '', 'g') ~ '^[0-9]{5}$'
    order by 1
  loop
    select
      coalesce(bool_or(
        nullif(trim(coalesce(row_data->>8, '')), '') is not null
        and replace(regexp_replace(trim(row_data->>8), '\s+', '', 'g'), ',', '.') !~ '^[-+]?0+(\.0+)?$'
      ), false),
      coalesce(bool_or(
        nullif(trim(coalesce(row_data->>30, '')), '') is not null
        and replace(regexp_replace(trim(row_data->>30), '\s+', '', 'g'), ',', '.') !~ '^[-+]?0+(\.0+)?$'
      ), false),
      coalesce(bool_or(
        nullif(trim(coalesce(row_data->>9, '')), '') is not null
        and replace(regexp_replace(trim(row_data->>9), '\s+', '', 'g'), ',', '.') !~ '^[-+]?0+(\.0+)?$'
      ), false),
      coalesce(bool_or(
        nullif(trim(coalesce(row_data->>12, '')), '') is not null
        and replace(regexp_replace(trim(row_data->>12), '\s+', '', 'g'), ',', '.') !~ '^[-+]?0+(\.0+)?$'
      ), false),
      coalesce(bool_or(
        nullif(trim(coalesce(row_data->>15, '')), '') is not null
        and replace(regexp_replace(trim(row_data->>15), '\s+', '', 'g'), ',', '.') !~ '^[-+]?0+(\.0+)?$'
      ), false)
    into v_spin, v_degrease, v_coop1, v_coop2, v_coop3
    from jsonb_array_elements(p_data) as rows(row_data)
    where regexp_replace(trim(coalesce(row_data->>2, '')), '\s+', '', 'g') = v_code;

    v_order := 0;
    if v_spin then
      v_order := v_order + 1;
      insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu, poradi, operace, nazev_kroku)
      values (v_code, v_order, 'odstredeni', 'Odstředění');
    end if;
    if v_degrease then
      v_order := v_order + 1;
      insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu, poradi, operace, nazev_kroku)
      values (v_code, v_order, 'odmasteni', 'Odmaštění');
    end if;
    if v_coop1 then
      v_order := v_order + 1;
      insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu, poradi, operace, nazev_kroku)
      values (v_code, v_order, 'kooperace', 'Kooperace 1');
    end if;
    if v_coop2 then
      v_order := v_order + 1;
      insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu, poradi, operace, nazev_kroku)
      values (v_code, v_order, 'kooperace', 'Kooperace 2');
    end if;
    if v_coop3 then
      v_order := v_order + 1;
      insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu, poradi, operace, nazev_kroku)
      values (v_code, v_order, 'kooperace', 'Kooperace 3');
    end if;
    if v_order > 0 then
      insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu, poradi, operace, nazev_kroku)
      values
        (v_code, v_order + 1, 'prijem', 'Potvrzení příjmu'),
        (v_code, v_order + 2, 'kontrola', 'Kontrola');
    end if;
  end loop;
end;
$$;

create or replace function public.sklad_vyrobku_sync_trasy_po_zmene_kalkulace()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sklad_vyrobku_sync_operacni_trasy_z_kalkulace(new.data);
  return new;
end;
$$;

revoke all on function public.sklad_vyrobku_sync_operacni_trasy_z_kalkulace(jsonb) from public, anon, authenticated;
grant execute on function public.sklad_vyrobku_sync_operacni_trasy_z_kalkulace(jsonb) to service_role;
revoke all on function public.sklad_vyrobku_sync_trasy_po_zmene_kalkulace() from public, anon, authenticated;
grant execute on function public.sklad_vyrobku_sync_trasy_po_zmene_kalkulace() to service_role;

drop trigger if exists kalkulace_list_d_sync_operacnich_trasy on public.kalkulace_list_d;
create trigger kalkulace_list_d_sync_operacnich_trasy
after insert or update of data on public.kalkulace_list_d
for each row execute function public.sklad_vyrobku_sync_trasy_po_zmene_kalkulace();

do $$
declare
  v_data jsonb;
begin
  select data into v_data from public.kalkulace_list_d where id = 1;
  if v_data is not null then
    perform public.sklad_vyrobku_sync_operacni_trasy_z_kalkulace(v_data);
  end if;
end;
$$;
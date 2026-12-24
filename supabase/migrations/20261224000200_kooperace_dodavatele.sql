CREATE OR REPLACE FUNCTION public.kus_trasa()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c text; i int; p int; k text; 
begin
for c in select distinct replace(v->>'vykres',' ','') from (values (old.vstupy),(new.vstupy)) t(v) where replace(v->>'vykres',' ','') ~ '^[0-9]{5}$' order by 1 loop
perform pg_advisory_xact_lock(975,c::int);
delete from public.sklad_vyrobku_operacni_trasy where cislo_vykresu=c;
p:=0;
for i in 1..5 loop
k:=(array['spin','wash','dod1','dod2','dod3'])[i];
if exists(select from public.kalkulace_kusy where replace(vstupy->>'vykres',' ','')=c and trim(vstupy->>k) !~ '^([+-]?0+([.,]0+)?)?$') then
p:=p+1;
insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu,poradi,operace,nazev_kroku) values(c,p,case i when 1 then 'odstredeni' when 2 then 'odmasteni' else 'kooperace' end,case i when 1 then 'Odstředění' when 2 then 'Odmaštění' else 'Kooperace '||(i-2)||coalesce((
 select ' · '||string_agg(distinct coalesce(z.nazev, kody.kod), ', ')
 from (select distinct split_part(trim(vstupy->>k),'-',1) kod
       from public.kalkulace_kusy where replace(vstupy->>'vykres',' ','')=c
       and coalesce(trim(vstupy->>k),'') not in ('','0')) kody
 left join public.objednavky_zakaznici z on z.cislo::text=kody.kod
), '') end);
end if;
end loop;
if p>0 then insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu,poradi,operace,nazev_kroku) values(c,p+1,'prijem','Potvrzení příjmu'),(c,p+2,'kontrola','Kontrola'); end if;
end loop;
return new;
end $function$
;
update public.kalkulace_kusy set vstupy=vstupy;
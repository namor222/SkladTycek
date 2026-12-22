create table public.kalkulace_kusy(id bigint generated always as identity primary key, vstupy jsonb not null, verze int not null default 1, upravil uuid, zmeneno timestamptz default now());
alter table public.kalkulace_kusy enable row level security;
revoke all on public.kalkulace_kusy from public,anon,authenticated;
grant select,insert,update on public.kalkulace_kusy to service_role;
grant usage on sequence public.kalkulace_kusy_id_seq to service_role;
lock table public.kalkulace_list_d in share row exclusive mode;
insert into public.kalkulace_kusy(vstupy)
select jsonb_build_object('prodej',x->0,'vykres',x->2,'nazev',x->3,'zakaznik',x->4,'stroj',x->5,'hodiny',x->6,'sekundy',x->7,'spin',x->8,'dod1',x->9,'cena1',x->10,'popis1',x->11,'dod2',x->12,'cena2',x->13,'popis2',x->14,'dod3',x->15,'cena3',x->16,'popis3',x->18,'smkh',x->19,'delka',x->20,'pridavek',x->21,'konec',x->22,'vaha',x->23,'kltv',x->26,'vkv',x->27,'klte',x->28,'vke',x->29,'wash',x->30,'davka',u.data#>'{nabidka,ks_davka}')
from public.kalkulace_list_d k cross join lateral jsonb_array_elements(k.data) with ordinality as a(x,n)
left join public.vykresy_slozky_udaje u on u.cislo=replace(x->>2,' ','')
where k.id=1 and n>1 order by n;
drop trigger kalkulace_list_d_sync_operacnich_trasy on public.kalkulace_list_d;
create function public.kus_trasa() returns trigger language plpgsql set search_path='' as $$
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
insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu,poradi,operace,nazev_kroku) values(c,p,case i when 1 then 'odstredeni' when 2 then 'odmasteni' else 'kooperace' end,case i when 1 then 'Odstředění' when 2 then 'Odmaštění' else 'Kooperace '||(i-2) end);
end if;
end loop;
if p>0 then insert into public.sklad_vyrobku_operacni_trasy(cislo_vykresu,poradi,operace,nazev_kroku) values(c,p+1,'prijem','Potvrzení příjmu'),(c,p+2,'kontrola','Kontrola'); end if;
end loop;
return new;
end $$;
create trigger kus_trasa after insert or update of vstupy on public.kalkulace_kusy for each row execute function public.kus_trasa();
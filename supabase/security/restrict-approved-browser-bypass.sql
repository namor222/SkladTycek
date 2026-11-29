-- Stage 2 of the approved-browser rollout.
-- Deploy only after the matching frontend and Edge Function are live.
-- This script closes direct authenticated RPC/INSERT routes while preserving
-- manager calls through the service-role-only Edge Function wrapper.

create or replace function public.sklad_vykonat_spravovane_rpc(
  p_user_id uuid,
  p_rpc text,
  p_args jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if current_user <> 'service_role' then
    raise exception 'Pouze server muze volat spravovane RPC';
  end if;

  if p_user_id is null or jsonb_typeof(p_args) is distinct from 'object' then
    raise exception 'Neplatny pozadavek';
  end if;

  if not exists (
    select 1 from public.uzivatele
    where user_id = p_user_id and role = 'vedeni'
  ) then
    raise exception 'Pristup pouze pro vedeni';
  end if;

  -- The existing SECURITY DEFINER routines retain their auth.uid() checks.
  -- The wrapper is callable only by service_role, after the Edge Function has
  -- verified the user's JWT and the approved-browser signature.
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text,
    true
  );

  case p_rpc
    when 'admin_prehled_hlaseni' then
      return public.admin_prehled_hlaseni((p_args ->> 'p_id')::bigint);
    when 'admin_obsazene_pruvodky' then
      return public.admin_obsazene_pruvodky((p_args ->> 'p_hlaseni_id')::bigint);
    when 'admin_opravit_prijem_v2' then
      return public.admin_opravit_prijem_v2(
        (p_args ->> 'p_hlaseni_id')::bigint,
        p_args ->> 'p_tavba',
        (p_args ->> 'p_pocet')::integer,
        (p_args ->> 'p_zbyva')::integer
      );
    when 'admin_opravit_obsazenou_pruvodku_v2' then
      return public.admin_opravit_obsazenou_pruvodku_v2(
        (p_args ->> 'p_hlaseni_id')::bigint,
        (p_args ->> 'p_pruvodka_id')::bigint,
        (p_args ->> 'p_obsazeno')::integer,
        p_args ->> 'p_pruvodka'
      );
    when 'admin_opravit_historii' then
      return public.admin_opravit_historii(
        (p_args ->> 'p_hlaseni_id')::bigint,
        (p_args ->> 'p_historie_id')::bigint,
        p_args ->> 'p_tavba',
        (p_args ->> 'p_pocet')::bigint,
        p_args ->> 'p_pruvodka'
      );
    when 'admin_smazat_historii' then
      return public.admin_smazat_historii(
        (p_args ->> 'p_hlaseni_id')::bigint,
        (p_args ->> 'p_historie_id')::bigint
      );
    when 'admin_uzavrit_hlaseni' then
      return pg_catalog.to_jsonb(
        public.admin_uzavrit_hlaseni((p_args ->> 'p_hlaseni_id')::bigint)
      );
    when 'operace_detail_materialu' then
      return public.operace_detail_materialu((p_args ->> 'p_material_id')::bigint);
    when 'operace_seznam_obsazeni' then
      return public.operace_seznam_obsazeni((p_args ->> 'p_material_id')::bigint);
    else
      raise exception 'RPC neni povoleno';
  end case;
end;
$function$;

revoke all on function public.sklad_vykonat_spravovane_rpc(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.sklad_vykonat_spravovane_rpc(uuid, text, jsonb)
  to service_role;

-- Prevent direct PostgREST calls that bypass approved-browser verification.
revoke execute on function public.admin_prehled_hlaseni(bigint) from public, anon, authenticated;
revoke execute on function public.admin_obsazene_pruvodky(bigint) from public, anon, authenticated;
revoke execute on function public.admin_opravit_prijem_v2(bigint, text, integer, integer) from public, anon, authenticated;
revoke execute on function public.admin_opravit_prijem(bigint, text, integer, text) from public, anon, authenticated;
revoke execute on function public.admin_opravit_obsazenou_pruvodku_v2(bigint, bigint, integer, text) from public, anon, authenticated;
revoke execute on function public.admin_opravit_historii(bigint, bigint, text, bigint, text) from public, anon, authenticated;
revoke execute on function public.admin_smazat_historii(bigint, bigint) from public, anon, authenticated;
revoke execute on function public.admin_uzavrit_hlaseni(bigint) from public, anon, authenticated;
revoke execute on function public.operace_detail_materialu(bigint) from public, anon, authenticated;
revoke execute on function public.operace_seznam_obsazeni(bigint) from public, anon, authenticated;

grant execute on function public.admin_prehled_hlaseni(bigint) to service_role;
grant execute on function public.admin_obsazene_pruvodky(bigint) to service_role;
grant execute on function public.admin_opravit_prijem_v2(bigint, text, integer, integer) to service_role;
grant execute on function public.admin_opravit_prijem(bigint, text, integer, text) to service_role;
grant execute on function public.admin_opravit_obsazenou_pruvodku_v2(bigint, bigint, integer, text) to service_role;
grant execute on function public.admin_opravit_historii(bigint, bigint, text, bigint, text) to service_role;
grant execute on function public.admin_smazat_historii(bigint, bigint) to service_role;
grant execute on function public.admin_uzavrit_hlaseni(bigint) to service_role;
grant execute on function public.operace_detail_materialu(bigint) to service_role;
grant execute on function public.operace_seznam_obsazeni(bigint) to service_role;

-- New reports are written through the same signed Edge Function only.
revoke insert on table public.hlaseni_chyb_skladu from public, anon, authenticated;
grant insert on table public.hlaseni_chyb_skladu to service_role;

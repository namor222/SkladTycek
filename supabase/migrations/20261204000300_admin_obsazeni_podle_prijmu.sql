CREATE OR REPLACE FUNCTION public.admin_obsazene_pruvodky(p_hlaseni_id bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  h public.hlaseni_chyb_skladu%rowtype;
  vysledek jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.uzivatele WHERE user_id=auth.uid() AND role='vedeni') THEN
    RAISE EXCEPTION 'Přístup pouze pro vedení';
  END IF;
  SELECT * INTO h FROM public.hlaseni_chyb_skladu WHERE id=p_hlaseni_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hlášení neexistuje'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.id),'[]'::jsonb) INTO vysledek
  FROM public.obsazene_pruvodky o
  WHERE o.material_id=h.material_id;
  RETURN vysledek;
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_opravit_obsazenou_pruvodku(p_hlaseni_id bigint,p_pruvodka_id bigint,p_obsazeno integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  h public.hlaseni_chyb_skladu%rowtype;
  o public.obsazene_pruvodky%rowtype;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.uzivatele WHERE user_id=auth.uid() AND role='vedeni') THEN
    RAISE EXCEPTION 'Přístup pouze pro vedení';
  END IF;
  SELECT * INTO h FROM public.hlaseni_chyb_skladu WHERE id=p_hlaseni_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hlášení neexistuje'; END IF;
  IF h.stav='vyreseno' THEN RAISE EXCEPTION 'Hlášení je již uzavřeno'; END IF;
  IF p_obsazeno IS NULL OR p_obsazeno<0 THEN RAISE EXCEPTION 'Obsazeno musí být nezáporné celé číslo'; END IF;
  SELECT * INTO o FROM public.obsazene_pruvodky WHERE id=p_pruvodka_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Obsazená průvodka neexistuje'; END IF;
  IF o.material_id IS DISTINCT FROM h.material_id THEN RAISE EXCEPTION 'Průvodka nepatří k tomuto příjmu'; END IF;
  IF o.obsazeno=p_obsazeno THEN RAISE EXCEPTION 'Hodnota obsazeno se nezměnila'; END IF;
  UPDATE public.obsazene_pruvodky SET obsazeno=p_obsazeno,updated_at=now() WHERE id=o.id;
  UPDATE public.hlaseni_chyb_skladu
  SET opravy=opravy||jsonb_build_array(jsonb_build_object('kdy',now(),'kdo',auth.uid(),'typ','obsazena_pruvodka','id_pruvodky',o.id,'pruvodka',o.pruvodka,'puvodni_obsazeno',o.obsazeno,'nove_obsazeno',p_obsazeno))
  WHERE id=h.id;
  RETURN jsonb_build_object('ok',true,'id',o.id,'obsazeno',p_obsazeno);
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_opravit_obsazenou_pruvodku_v2(p_hlaseni_id bigint,p_pruvodka_id bigint,p_obsazeno integer,p_pruvodka text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  h public.hlaseni_chyb_skladu%rowtype;
  o public.obsazene_pruvodky%rowtype;
  nove_obsazeno integer;
  nova_pruvodka text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.uzivatele WHERE user_id=auth.uid() AND role='vedeni') THEN
    RAISE EXCEPTION 'Přístup pouze pro vedení';
  END IF;
  SELECT * INTO h FROM public.hlaseni_chyb_skladu WHERE id=p_hlaseni_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hlášení neexistuje'; END IF;
  IF h.stav='vyreseno' THEN RAISE EXCEPTION 'Hlášení je již uzavřeno'; END IF;
  SELECT * INTO o FROM public.obsazene_pruvodky WHERE id=p_pruvodka_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Obsazená průvodka neexistuje'; END IF;
  IF o.material_id IS DISTINCT FROM h.material_id THEN RAISE EXCEPTION 'Průvodka nepatří k tomuto příjmu'; END IF;
  nove_obsazeno:=coalesce(p_obsazeno,o.obsazeno);
  nova_pruvodka:=coalesce(btrim(p_pruvodka),o.pruvodka);
  IF nove_obsazeno<0 THEN RAISE EXCEPTION 'Obsazeno musí být nezáporné'; END IF;
  IF length(nova_pruvodka) NOT BETWEEN 1 AND 150 THEN RAISE EXCEPTION 'Průvodka musí mít 1 až 150 znaků'; END IF;
  IF nove_obsazeno=o.obsazeno AND nova_pruvodka=o.pruvodka THEN RAISE EXCEPTION 'Žádná změna'; END IF;
  UPDATE public.obsazene_pruvodky SET obsazeno=nove_obsazeno,pruvodka=nova_pruvodka,updated_at=now() WHERE id=o.id;
  UPDATE public.hlaseni_chyb_skladu
  SET opravy=opravy||jsonb_build_array(jsonb_build_object('kdy',now(),'kdo',auth.uid(),'typ','obsazena_pruvodka','id_pruvodky',o.id,'puvodni',jsonb_build_object('pruvodka',o.pruvodka,'obsazeno',o.obsazeno),'nove',jsonb_build_object('pruvodka',nova_pruvodka,'obsazeno',nove_obsazeno)))
  WHERE id=h.id;
  RETURN jsonb_build_object('ok',true,'id',o.id,'pruvodka',nova_pruvodka,'obsazeno',nove_obsazeno);
END
$function$;
ALTER TABLE public.obsazene_pruvodky ADD COLUMN material_id bigint;

UPDATE public.obsazene_pruvodky o
SET material_id = (
  SELECT p.id
  FROM public.prijmy_materialu p
  WHERE upper(btrim(p.material)) = upper(btrim(o.material))
    AND lower(btrim(p.druh)) = lower(btrim(o.druh))
    AND p.rozmer = o.rozmer
    AND p.delka_mm = o.delka_mm
    AND upper(btrim(p.tavba)) = upper(btrim(o.tavba))
  ORDER BY p.id
  LIMIT 1
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.obsazene_pruvodky WHERE material_id IS NULL) THEN
    RAISE EXCEPTION 'Nelze přiřadit všechna stávající obsazení ke konkrétnímu příjmu.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.obsazene_pruvodky
    GROUP BY material_id, pruvodka HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Po přiřazení příjmů by vznikly duplicitní průvodky.';
  END IF;
END $$;

ALTER TABLE public.obsazene_pruvodky
  ALTER COLUMN material_id SET NOT NULL,
  ADD CONSTRAINT obsazene_pruvodky_material_id_fkey
    FOREIGN KEY (material_id) REFERENCES public.prijmy_materialu(id) ON DELETE RESTRICT;

ALTER TABLE public.obsazene_pruvodky DROP CONSTRAINT obsazene_pruvodky_unikatni;
ALTER TABLE public.obsazene_pruvodky
  ADD CONSTRAINT obsazene_pruvodky_material_pruvodka_unikatni UNIQUE (material_id, pruvodka);

CREATE OR REPLACE FUNCTION public.operace_pridat_pruvodku(p_material_id bigint, p_pruvodka text, p_kusu integer)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  p public.prijmy_materialu%rowtype;
  nove_id bigint;
  nazev text;
BEGIN
  IF p_material_id IS NULL OR p_material_id < 1 THEN RAISE EXCEPTION 'Neplatné ID materiálu'; END IF;
  nazev := btrim(coalesce(p_pruvodka, ''));
  IF char_length(nazev) NOT BETWEEN 1 AND 150 THEN RAISE EXCEPTION 'Průvodka musí mít 1 až 150 znaků'; END IF;
  IF p_kusu IS NULL OR p_kusu < 1 OR p_kusu > 1000000 THEN RAISE EXCEPTION 'Počet kusů musí být kladné celé číslo'; END IF;
  SELECT * INTO p FROM public.prijmy_materialu WHERE id = p_material_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Materiál neexistuje'; END IF;
  INSERT INTO public.obsazene_pruvodky(material_id, material, druh, rozmer, delka_mm, tavba, pruvodka, obsazeno)
  VALUES (p.id, p.material, p.druh, p.rozmer, p.delka_mm, p.tavba, nazev, p_kusu)
  RETURNING id INTO nove_id;
  RETURN jsonb_build_object('id', nove_id, 'material_id', p.id, 'pruvodka', nazev, 'obsazeno', p_kusu);
END
$function$;

CREATE OR REPLACE FUNCTION public.operace_upravit_pruvodku(p_material_id bigint, p_pruvodka_id bigint, p_pruvodka text, p_kusu integer)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  p public.prijmy_materialu%rowtype;
  o public.obsazene_pruvodky%rowtype;
  nazev text;
BEGIN
  IF p_material_id IS NULL OR p_material_id < 1 OR p_pruvodka_id IS NULL OR p_pruvodka_id < 1 THEN RAISE EXCEPTION 'Neplatné ID'; END IF;
  nazev := btrim(coalesce(p_pruvodka, ''));
  IF char_length(nazev) NOT BETWEEN 1 AND 150 THEN RAISE EXCEPTION 'Průvodka musí mít 1 až 150 znaků'; END IF;
  IF p_kusu IS NULL OR p_kusu < 0 OR p_kusu > 1000000 THEN RAISE EXCEPTION 'Počet kusů musí být nezáporné celé číslo'; END IF;
  SELECT * INTO p FROM public.prijmy_materialu WHERE id = p_material_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Materiál neexistuje'; END IF;
  SELECT * INTO o FROM public.obsazene_pruvodky WHERE id = p_pruvodka_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Průvodka neexistuje'; END IF;
  IF o.material_id IS DISTINCT FROM p_material_id
     OR upper(btrim(o.material)) IS DISTINCT FROM upper(btrim(p.material))
     OR upper(btrim(o.druh)) IS DISTINCT FROM upper(btrim(p.druh))
     OR o.rozmer IS DISTINCT FROM p.rozmer OR o.delka_mm IS DISTINCT FROM p.delka_mm
     OR upper(btrim(o.tavba)) IS DISTINCT FROM upper(btrim(p.tavba))
  THEN RAISE EXCEPTION 'Průvodka nepatří k tomuto příjmu'; END IF;
  IF p_kusu = 0 THEN
    DELETE FROM public.obsazene_pruvodky WHERE id = o.id;
    RETURN jsonb_build_object('id', o.id, 'material_id', p_material_id, 'smazano', true, 'pruvodka', o.pruvodka, 'obsazeno', 0);
  END IF;
  UPDATE public.obsazene_pruvodky SET pruvodka = nazev, obsazeno = p_kusu, updated_at = now() WHERE id = o.id;
  RETURN jsonb_build_object('id', o.id, 'material_id', p_material_id, 'smazano', false, 'pruvodka', nazev, 'obsazeno', p_kusu);
END
$function$;

CREATE OR REPLACE FUNCTION public.operace_seznam_obsazeni(p_material_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  p public.prijmy_materialu%rowtype;
  result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.uzivatele WHERE user_id = auth.uid() AND role = 'vedeni') THEN
    RAISE EXCEPTION 'Přístup pouze pro vedení';
  END IF;
  SELECT * INTO p FROM public.prijmy_materialu WHERE id = p_material_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Materiál neexistuje'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.id), '[]'::jsonb) INTO result
  FROM public.obsazene_pruvodky o
  WHERE o.material_id = p_material_id;
  RETURN result;
END
$function$;

CREATE OR REPLACE FUNCTION public.obsazene_pruvodky_nastavit_soucet(
  p_material text, p_druh text, p_rozmer numeric, p_tavba text,
  p_delka_mm numeric, p_pruvodka text, p_obsazeno integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_pruvodka text := NULLIF(upper(btrim(p_pruvodka)), '');
  v_celkem integer;
  v_zmena integer;
  v_zaznam record;
  v_material_id bigint;
BEGIN
  IF p_obsazeno IS NULL OR p_obsazeno < 0 THEN RAISE EXCEPTION 'Obsazeno musí být nezáporné číslo.'; END IF;
  IF v_pruvodka IS NULL THEN
    IF p_obsazeno > 0 THEN RAISE EXCEPTION 'Pro obsazeno větší než 0 je nutné zadat průvodku.'; END IF;
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    upper(btrim(p_material)) || '|' || lower(btrim(p_druh)) || '|' ||
    p_rozmer::text || '|' || p_delka_mm::text || '|' ||
    upper(btrim(p_tavba)) || '|' || v_pruvodka, 0
  ));
  PERFORM 1 FROM public.obsazene_pruvodky o
  WHERE upper(btrim(o.material)) = upper(btrim(p_material))
    AND lower(btrim(o.druh)) = lower(btrim(p_druh))
    AND o.rozmer = p_rozmer AND o.delka_mm = p_delka_mm
    AND upper(btrim(o.tavba)) = upper(btrim(p_tavba))
    AND upper(btrim(o.pruvodka)) = v_pruvodka
  FOR UPDATE;
  SELECT coalesce(sum(o.obsazeno), 0)::integer INTO v_celkem
  FROM public.obsazene_pruvodky o
  WHERE upper(btrim(o.material)) = upper(btrim(p_material))
    AND lower(btrim(o.druh)) = lower(btrim(p_druh))
    AND o.rozmer = p_rozmer AND o.delka_mm = p_delka_mm
    AND upper(btrim(o.tavba)) = upper(btrim(p_tavba))
    AND upper(btrim(o.pruvodka)) = v_pruvodka;

  IF p_obsazeno = 0 THEN
    DELETE FROM public.obsazene_pruvodky o
    WHERE upper(btrim(o.material)) = upper(btrim(p_material))
      AND lower(btrim(o.druh)) = lower(btrim(p_druh))
      AND o.rozmer = p_rozmer AND o.delka_mm = p_delka_mm
      AND upper(btrim(o.tavba)) = upper(btrim(p_tavba))
      AND upper(btrim(o.pruvodka)) = v_pruvodka;
    RETURN;
  END IF;

  IF p_obsazeno < v_celkem THEN
    v_zmena := v_celkem - p_obsazeno;
    FOR v_zaznam IN
      SELECT o.id, o.obsazeno
      FROM public.obsazene_pruvodky o
      WHERE upper(btrim(o.material)) = upper(btrim(p_material))
        AND lower(btrim(o.druh)) = lower(btrim(p_druh))
        AND o.rozmer = p_rozmer AND o.delka_mm = p_delka_mm
        AND upper(btrim(o.tavba)) = upper(btrim(p_tavba))
        AND upper(btrim(o.pruvodka)) = v_pruvodka
      ORDER BY o.material_id
      FOR UPDATE
    LOOP
      IF v_zaznam.obsazeno <= v_zmena THEN
        DELETE FROM public.obsazene_pruvodky WHERE id = v_zaznam.id;
        v_zmena := v_zmena - v_zaznam.obsazeno;
      ELSE
        UPDATE public.obsazene_pruvodky
        SET obsazeno = obsazeno - v_zmena, updated_at = now()
        WHERE id = v_zaznam.id;
        v_zmena := 0;
      END IF;
      EXIT WHEN v_zmena = 0;
    END LOOP;
  ELSIF p_obsazeno > v_celkem THEN
    v_zmena := p_obsazeno - v_celkem;
    SELECT o.material_id INTO v_material_id
    FROM public.obsazene_pruvodky o
    WHERE upper(btrim(o.material)) = upper(btrim(p_material))
      AND lower(btrim(o.druh)) = lower(btrim(p_druh))
      AND o.rozmer = p_rozmer AND o.delka_mm = p_delka_mm
      AND upper(btrim(o.tavba)) = upper(btrim(p_tavba))
      AND upper(btrim(o.pruvodka)) = v_pruvodka
    ORDER BY o.material_id DESC LIMIT 1;

    IF v_material_id IS NULL THEN
      SELECT p.id INTO v_material_id FROM public.prijmy_materialu p
      WHERE upper(btrim(p.material)) = upper(btrim(p_material))
        AND lower(btrim(p.druh)) = lower(btrim(p_druh))
        AND p.rozmer = p_rozmer AND p.delka_mm = p_delka_mm
        AND upper(btrim(p.tavba)) = upper(btrim(p_tavba))
      ORDER BY p.id DESC LIMIT 1;
    END IF;
    IF v_material_id IS NULL THEN RAISE EXCEPTION 'Pro průvodku nebyl nalezen odpovídající příjem.'; END IF;

    INSERT INTO public.obsazene_pruvodky(material_id, material, druh, rozmer, delka_mm, tavba, pruvodka, obsazeno, updated_at)
    SELECT p.id, p.material, p.druh, p.rozmer, p.delka_mm, p.tavba, v_pruvodka, v_zmena, now()
    FROM public.prijmy_materialu p WHERE p.id = v_material_id
    ON CONFLICT (material_id, pruvodka)
    DO UPDATE SET obsazeno = public.obsazene_pruvodky.obsazeno + EXCLUDED.obsazeno, updated_at = now();
  END IF;
END
$function$;

REVOKE ALL ON FUNCTION public.obsazene_pruvodky_nastavit_soucet(text,text,numeric,text,numeric,text,integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.odebrat_material_fifo(
  p_material text, p_druh text, p_rozmer numeric, p_tavba text,
  p_delka_mm numeric, p_pocet integer, p_objednavka text, p_obsazeno integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_vysledek integer;
BEGIN
  IF p_obsazeno IS NULL OR p_obsazeno < 0 THEN RAISE EXCEPTION 'Obsazeno musí být 0 nebo kladné číslo.'; END IF;
  SELECT public.odebrat_material_fifo(p_material,p_druh,p_rozmer,p_tavba,p_delka_mm,p_pocet,p_objednavka) INTO v_vysledek;
  PERFORM public.obsazene_pruvodky_nastavit_soucet(p_material,p_druh,p_rozmer,p_tavba,p_delka_mm,p_objednavka,p_obsazeno);
  RETURN v_vysledek;
END
$function$;

CREATE OR REPLACE FUNCTION public.odebrat_material_fifo(
  p_material text, p_druh text, p_rozmer numeric, p_tavba text,
  p_delka_mm numeric, p_pocet numeric, p_objednavka text, p_obsazeno integer
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_vysledek numeric;
BEGIN
  IF p_obsazeno IS NULL OR p_obsazeno < 0 THEN RAISE EXCEPTION 'Obsazeno musí být 0 nebo kladné číslo.'; END IF;
  SELECT public.odebrat_material_fifo(p_material,p_druh,p_rozmer,p_tavba,p_delka_mm,p_pocet,p_objednavka) INTO v_vysledek;
  PERFORM public.obsazene_pruvodky_nastavit_soucet(p_material,p_druh,p_rozmer,p_tavba,p_delka_mm,p_objednavka,p_obsazeno);
  RETURN v_vysledek;
END
$function$;

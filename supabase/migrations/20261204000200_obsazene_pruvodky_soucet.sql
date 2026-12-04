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
        UPDATE public.obsazene_pruvodky SET obsazeno = obsazeno - v_zmena, updated_at = now()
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

    UPDATE public.obsazene_pruvodky
    SET obsazeno = obsazeno + v_zmena, updated_at = now()
    WHERE material_id = v_material_id AND pruvodka = v_pruvodka;
    IF NOT FOUND THEN
      INSERT INTO public.obsazene_pruvodky(material_id, material, druh, rozmer, delka_mm, tavba, pruvodka, obsazeno, updated_at)
      SELECT p.id, p.material, p.druh, p.rozmer, p.delka_mm, p.tavba, v_pruvodka, v_zmena, now()
      FROM public.prijmy_materialu p WHERE p.id = v_material_id;
    END IF;
  END IF;
END
$function$;

REVOKE ALL ON FUNCTION public.obsazene_pruvodky_nastavit_soucet(text,text,numeric,text,numeric,text,integer) FROM PUBLIC, anon, authenticated;
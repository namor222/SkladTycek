CREATE OR REPLACE FUNCTION public.obsazene_pruvodky_nastavit_soucet(
  p_material text, p_druh text, p_rozmer numeric, p_tavba text,
  p_delka_mm numeric, p_pruvodka text, p_obsazeno integer
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_pruvodka text := NULLIF(upper(btrim(p_pruvodka)), '');
  v_heat text := coalesce(nullif(ltrim(upper(btrim(p_tavba)), '0'), ''), '0');
  v_celkem bigint;
  v_zmena bigint;
  v_zaznam record;
  v_prijem public.prijmy_materialu%rowtype;
  v_material_id bigint;
BEGIN
  IF p_obsazeno IS NULL OR p_obsazeno < 0 THEN RAISE EXCEPTION 'Obsazeno musí být nezáporné číslo.'; END IF;
  IF v_pruvodka IS NULL THEN
    IF p_obsazeno > 0 THEN RAISE EXCEPTION 'Pro obsazeno větší než 0 je nutné zadat průvodku.'; END IF;
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    upper(btrim(p_material)) || '|' || lower(btrim(p_druh)) || '|' ||
    p_rozmer::text || '|' || v_heat || '|' ||
    CASE WHEN coalesce(p_delka_mm,0)=0 THEN '*' ELSE p_delka_mm::text END, 0
  ));

  PERFORM 1 FROM public.obsazene_pruvodky o
  WHERE upper(btrim(o.material))=upper(btrim(p_material))
    AND lower(btrim(o.druh))=lower(btrim(p_druh))
    AND o.rozmer=p_rozmer
    AND (coalesce(p_delka_mm,0)=0 OR o.delka_mm=p_delka_mm)
    AND coalesce(nullif(ltrim(upper(btrim(o.tavba)),'0'),''),'0')=v_heat
    AND upper(btrim(o.pruvodka))=v_pruvodka
  FOR UPDATE;

  SELECT coalesce(sum(o.obsazeno),0) INTO v_celkem
  FROM public.obsazene_pruvodky o
  WHERE upper(btrim(o.material))=upper(btrim(p_material))
    AND lower(btrim(o.druh))=lower(btrim(p_druh))
    AND o.rozmer=p_rozmer
    AND (coalesce(p_delka_mm,0)=0 OR o.delka_mm=p_delka_mm)
    AND coalesce(nullif(ltrim(upper(btrim(o.tavba)),'0'),''),'0')=v_heat
    AND upper(btrim(o.pruvodka))=v_pruvodka;

  IF p_obsazeno=0 THEN
    DELETE FROM public.obsazene_pruvodky o
    WHERE upper(btrim(o.material))=upper(btrim(p_material))
      AND lower(btrim(o.druh))=lower(btrim(p_druh))
      AND o.rozmer=p_rozmer
      AND (coalesce(p_delka_mm,0)=0 OR o.delka_mm=p_delka_mm)
      AND coalesce(nullif(ltrim(upper(btrim(o.tavba)),'0'),''),'0')=v_heat
      AND upper(btrim(o.pruvodka))=v_pruvodka;
    RETURN;
  END IF;

  IF p_obsazeno<v_celkem THEN
    v_zmena:=v_celkem-p_obsazeno;
    FOR v_zaznam IN
      SELECT o.id,o.obsazeno
      FROM public.obsazene_pruvodky o
      WHERE upper(btrim(o.material))=upper(btrim(p_material))
        AND lower(btrim(o.druh))=lower(btrim(p_druh))
        AND o.rozmer=p_rozmer
        AND (coalesce(p_delka_mm,0)=0 OR o.delka_mm=p_delka_mm)
        AND coalesce(nullif(ltrim(upper(btrim(o.tavba)),'0'),''),'0')=v_heat
        AND upper(btrim(o.pruvodka))=v_pruvodka
      ORDER BY o.material_id,o.id
      FOR UPDATE
    LOOP
      IF v_zaznam.obsazeno<=v_zmena THEN
        DELETE FROM public.obsazene_pruvodky WHERE id=v_zaznam.id;
        v_zmena:=v_zmena-v_zaznam.obsazeno;
      ELSE
        UPDATE public.obsazene_pruvodky SET obsazeno=obsazeno-v_zmena,updated_at=now() WHERE id=v_zaznam.id;
        v_zmena:=0;
      END IF;
      EXIT WHEN v_zmena=0;
    END LOOP;
  ELSIF p_obsazeno>v_celkem THEN
    v_zmena:=p_obsazeno-v_celkem;
    SELECT o.material_id INTO v_material_id
    FROM public.obsazene_pruvodky o
    WHERE upper(btrim(o.material))=upper(btrim(p_material))
      AND lower(btrim(o.druh))=lower(btrim(p_druh))
      AND o.rozmer=p_rozmer
      AND (coalesce(p_delka_mm,0)=0 OR o.delka_mm=p_delka_mm)
      AND coalesce(nullif(ltrim(upper(btrim(o.tavba)),'0'),''),'0')=v_heat
      AND upper(btrim(o.pruvodka))=v_pruvodka
    ORDER BY o.material_id DESC,o.id DESC LIMIT 1;

    IF v_material_id IS NOT NULL THEN
      UPDATE public.obsazene_pruvodky SET obsazeno=obsazeno+v_zmena,updated_at=now()
      WHERE material_id=v_material_id AND upper(btrim(pruvodka))=v_pruvodka;
    ELSE
      SELECT p.* INTO v_prijem
      FROM public.prijmy_materialu p
      WHERE upper(btrim(p.material))=upper(btrim(p_material))
        AND lower(btrim(p.druh))=lower(btrim(p_druh))
        AND p.rozmer=p_rozmer
        AND (coalesce(p_delka_mm,0)=0 OR p.delka_mm=p_delka_mm)
        AND coalesce(nullif(ltrim(upper(btrim(p.tavba)),'0'),''),'0')=v_heat
      ORDER BY p.id DESC LIMIT 1;
      IF NOT FOUND THEN RAISE EXCEPTION 'Pro průvodku nebyl nalezen odpovídající příjem.'; END IF;
      INSERT INTO public.obsazene_pruvodky(material_id,material,druh,rozmer,delka_mm,tavba,pruvodka,obsazeno,updated_at)
      VALUES(v_prijem.id,v_prijem.material,v_prijem.druh,v_prijem.rozmer,v_prijem.delka_mm,v_prijem.tavba,v_pruvodka,v_zmena,now());
    END IF;
  END IF;
END
$function$;

REVOKE ALL ON FUNCTION public.obsazene_pruvodky_nastavit_soucet(text,text,numeric,text,numeric,text,integer) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.odebrat_material_fifo_sjednocena_tavba(
  p_material text,p_druh text,p_rozmer numeric,p_tavba text,
  p_pocet numeric,p_objednavka text,p_obsazeno integer
)
RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_material text:=upper(btrim(p_material));
  v_druh text:=btrim(p_druh);
  v_heat text:=coalesce(nullif(ltrim(upper(btrim(p_tavba)),'0'),''),'0');
  v_osobni_cislo bigint;
  v_celkem numeric;
  v_zbyva numeric;
  v_take numeric;
  v_lot record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Uživatel není přihlášen.'; END IF;
  SELECT osobni_cislo::bigint INTO v_osobni_cislo FROM public.uzivatele WHERE user_id=auth.uid() LIMIT 1;
  IF v_osobni_cislo IS NULL THEN RAISE EXCEPTION 'Uživatel není evidován v tabulce uzivatele.'; END IF;
  IF v_material IS NULL OR v_material='' OR v_druh IS NULL OR v_druh='' OR p_rozmer IS NULL OR p_rozmer<=0 OR v_heat='' THEN
    RAISE EXCEPTION 'Neúplné údaje materiálu nebo tavby.';
  END IF;
  IF p_pocet IS NULL OR p_pocet<=0 OR p_pocet>999999999.999 OR p_pocet<>round(p_pocet,3) THEN
    RAISE EXCEPTION 'Počet kusů musí být kladný a nejvýše na tři desetinná místa.';
  END IF;
  IF p_obsazeno IS NULL OR p_obsazeno<0 THEN RAISE EXCEPTION 'Obsazeno musí být 0 nebo kladné číslo.'; END IF;
  IF p_obsazeno>0 AND NULLIF(btrim(p_objednavka),'') IS NULL THEN
    RAISE EXCEPTION 'Pro obsazeno větší než 0 je nutné zadat průvodku.';
  END IF;

  -- Nejprve zámky jednotlivých FIFO dávek ve stejném pořadí jako původní výdej,
  -- teprve poté řádkové zámky. Tím se zachová atomický výdej napříč délkami.
  FOR v_lot IN
    SELECT p.tavba,p.delka_mm
    FROM public.prijmy_materialu p
    WHERE upper(trim(p.material))=v_material
      AND lower(trim(p.druh))=lower(v_druh)
      AND p.rozmer=p_rozmer
      AND coalesce(nullif(ltrim(upper(trim(p.tavba)),'0'),''),'0')=v_heat
      AND p.pocet_zbyva>0
    GROUP BY p.tavba,p.delka_mm
    ORDER BY upper(trim(p.tavba)),p.delka_mm
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(
      v_material||'|'||lower(v_druh)||'|'||p_rozmer::text||'|'||
      upper(trim(v_lot.tavba))||'|'||v_lot.delka_mm::text,0
    ));
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_material||'|'||lower(v_druh)||'|'||p_rozmer::text||'|'||v_heat||'|*',0));

  PERFORM 1 FROM public.prijmy_materialu p
  WHERE upper(trim(p.material))=v_material
    AND lower(trim(p.druh))=lower(v_druh)
    AND p.rozmer=p_rozmer
    AND coalesce(nullif(ltrim(upper(trim(p.tavba)),'0'),''),'0')=v_heat
    AND p.pocet_zbyva>0
  FOR UPDATE;

  SELECT coalesce(sum(p.pocet_zbyva),0) INTO v_celkem
  FROM public.prijmy_materialu p
  WHERE upper(trim(p.material))=v_material
    AND lower(trim(p.druh))=lower(v_druh)
    AND p.rozmer=p_rozmer
    AND coalesce(nullif(ltrim(upper(trim(p.tavba)),'0'),''),'0')=v_heat
    AND p.pocet_zbyva>0;
  IF v_celkem<p_pocet THEN
    RAISE EXCEPTION 'Nedostatek materiálu. Na skladě je % ks, požadováno % ks.',v_celkem,p_pocet;
  END IF;

  v_zbyva:=p_pocet;
  FOR v_lot IN
    SELECT p.tavba,p.delka_mm,sum(p.pocet_zbyva) AS pocet,
      min(p.datum_prijmu) AS prvni_prijem,min(p.id) AS prvni_id
    FROM public.prijmy_materialu p
    WHERE upper(trim(p.material))=v_material
      AND lower(trim(p.druh))=lower(v_druh)
      AND p.rozmer=p_rozmer
      AND coalesce(nullif(ltrim(upper(trim(p.tavba)),'0'),''),'0')=v_heat
      AND p.pocet_zbyva>0
    GROUP BY p.tavba,p.delka_mm
    ORDER BY min(p.datum_prijmu),min(p.id)
  LOOP
    EXIT WHEN v_zbyva<=0;
    v_take:=least(v_lot.pocet,v_zbyva);
    PERFORM public.odebrat_material_fifo(
      p_material,p_druh,p_rozmer,v_lot.tavba,v_lot.delka_mm,v_take,p_objednavka
    );
    v_zbyva:=v_zbyva-v_take;
  END LOOP;
  IF v_zbyva>0 THEN RAISE EXCEPTION 'Odběr nebylo možné dokončit. Chybí % ks.',v_zbyva; END IF;

  PERFORM public.obsazene_pruvodky_nastavit_soucet(
    p_material,p_druh,p_rozmer,p_tavba,0,p_objednavka,p_obsazeno
  );
  RETURN p_pocet;
END
$function$;

REVOKE ALL ON FUNCTION public.odebrat_material_fifo_sjednocena_tavba(text,text,numeric,text,numeric,text,integer) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.odebrat_material_fifo(
  p_material text,p_druh text,p_rozmer numeric,p_tavba text,p_delka_mm numeric,
  p_pocet integer,p_objednavka text,p_obsazeno integer
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_vysledek integer;
BEGIN
  IF p_delka_mm=0 THEN
    SELECT public.odebrat_material_fifo_sjednocena_tavba(
      p_material,p_druh,p_rozmer,p_tavba,p_pocet::numeric,p_objednavka,p_obsazeno
    )::integer INTO v_vysledek;
    RETURN v_vysledek;
  END IF;
  IF p_obsazeno IS NULL OR p_obsazeno<0 THEN RAISE EXCEPTION 'Obsazeno musí být 0 nebo kladné číslo.'; END IF;
  SELECT public.odebrat_material_fifo(p_material,p_druh,p_rozmer,p_tavba,p_delka_mm,p_pocet,p_objednavka) INTO v_vysledek;
  PERFORM public.obsazene_pruvodky_nastavit_soucet(p_material,p_druh,p_rozmer,p_tavba,p_delka_mm,p_objednavka,p_obsazeno);
  RETURN v_vysledek;
END
$function$;

CREATE OR REPLACE FUNCTION public.odebrat_material_fifo(
  p_material text,p_druh text,p_rozmer numeric,p_tavba text,p_delka_mm numeric,
  p_pocet numeric,p_objednavka text,p_obsazeno integer
)
RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_vysledek numeric;
BEGIN
  IF p_delka_mm=0 THEN
    SELECT public.odebrat_material_fifo_sjednocena_tavba(
      p_material,p_druh,p_rozmer,p_tavba,p_pocet,p_objednavka,p_obsazeno
    ) INTO v_vysledek;
    RETURN v_vysledek;
  END IF;
  IF p_obsazeno IS NULL OR p_obsazeno<0 THEN RAISE EXCEPTION 'Obsazeno musí být 0 nebo kladné číslo.'; END IF;
  SELECT public.odebrat_material_fifo(p_material,p_druh,p_rozmer,p_tavba,p_delka_mm,p_pocet,p_objednavka) INTO v_vysledek;
  PERFORM public.obsazene_pruvodky_nastavit_soucet(p_material,p_druh,p_rozmer,p_tavba,p_delka_mm,p_objednavka,p_obsazeno);
  RETURN v_vysledek;
END
$function$;
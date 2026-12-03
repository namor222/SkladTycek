BEGIN;

-- Polovicni a jine dilci vydeje se ukladaji presne na tri desetinna mista.
-- Pocet prijaty pri prijmu zustava cely pocet tyci.
DROP FUNCTION IF EXISTS public.nacti_stav_podrobnejsi();
DROP FUNCTION IF EXISTS public.nacti_historii_podrobnejsi();

DROP VIEW IF EXISTS public.web_stav_podrobnejsi;
DROP VIEW IF EXISTS public.web_historie_podrobnejsi;
DROP VIEW IF EXISTS public.web_historie;
DROP VIEW IF EXISTS public.sklad;

ALTER TABLE public.prijmy_materialu
  ALTER COLUMN pocet_zbyva TYPE numeric(12,3)
  USING pocet_zbyva::numeric(12,3);

ALTER TABLE public.historie
  ALTER COLUMN pocet TYPE numeric(12,3)
  USING pocet::numeric(12,3);

CREATE VIEW public.sklad AS
 SELECT id AS material_id,
    nazev_z_dodaku,
    material,
    druh,
    rozmer,
    jakost,
    tolerance,
    tavba,
    delka_mm,
    hmotnost_kg,
    pocet_prijato,
    pocet_zbyva,
    osobni_cislo,
    datum_prijmu,
    cislo_dodaciho_listu,
    csn,
    en_wnr,
    dodavatel,
    stav,
    obsazeno
   FROM public.prijmy_materialu p
  WHERE pocet_zbyva > 0;

CREATE VIEW public.web_historie AS
 SELECT h.material_id AS id,
    h.datum,
    h.akce,
    h.osobni_cislo,
    upper(TRIM(BOTH FROM h.material)) AS material,
    TRIM(BOTH FROM h.druh) AS druh,
    h.rozmer,
    upper(TRIM(BOTH FROM h.tavba)) AS tavba,
    h.pocet,
    h.pruvodka,
    p.smkh
   FROM public.historie h
     LEFT JOIN public.prijmy_materialu p ON p.id = h.material_id
  WHERE h.datum >= (now() - '7 days'::interval);

CREATE VIEW public.web_historie_podrobnejsi AS
 SELECT h.datum AS datum_operace,
    h.akce AS operace,
    h.material_id,
    p.csn,
    p.en_wnr,
    h.material,
    h.druh,
    h.rozmer,
    h.jakost,
    h.tolerance,
    h.tavba,
    p.delka_mm,
    h.hmotnost_kg,
    h.pocet AS pocet_operace,
    p.pocet_prijato,
    p.pocet_zbyva,
    h.osobni_cislo,
    h.pruvodka,
    h.dodavatel,
    h.cislo_dodaciho_listu,
    p.datum_prijmu,
    h.stav,
    p.cena_za_kg,
    p.cena_za_dopravu,
    p.smkh,
    COALESCE(h.cena_celkem_rucni_kc,
        CASE
            WHEN p.cena_za_kg IS NOT NULL AND h.hmotnost_kg IS NOT NULL
              THEN round(h.hmotnost_kg * p.cena_za_kg, 2)
            WHEN p.cena_za_kg IS NOT NULL AND p.hmotnost_kg IS NOT NULL
                 AND p.pocet_prijato > 0 AND h.pocet IS NOT NULL
              THEN round(p.hmotnost_kg * h.pocet::numeric / p.pocet_prijato::numeric * p.cena_za_kg, 2)
            ELSE NULL::numeric
        END) AS cena_celkem_kc,
    h.id AS historie_id
   FROM public.historie h
     LEFT JOIN public.prijmy_materialu p ON p.id = h.material_id
  ORDER BY h.datum DESC NULLS LAST;

CREATE VIEW public.web_stav_podrobnejsi AS
 SELECT s.csn,
    s.en_wnr,
    s.material,
    s.druh,
    s.rozmer,
    s.tavba,
    s.jakost,
    s.tolerance,
    s.pocet_zbyva,
    s.material_id,
    s.obsazeno,
    CASE
        WHEN p.hmotnost_kg IS NOT NULL AND p.pocet_prijato > 0
          THEN round(p.hmotnost_kg * s.pocet_zbyva::numeric / p.pocet_prijato::numeric, 2)
        ELSE NULL::numeric
    END AS kg_zbyva,
    COALESCE(
        CASE
            WHEN rc.pocet_pri_nastaveni > 0
              THEN round(rc.cena_kc * s.pocet_zbyva::numeric / rc.pocet_pri_nastaveni::numeric, 2)
            ELSE NULL::numeric
        END,
        CASE
            WHEN p.cena_za_kg IS NOT NULL AND p.hmotnost_kg IS NOT NULL AND p.pocet_prijato > 0
              THEN round(p.cena_za_kg * p.hmotnost_kg * s.pocet_zbyva::numeric / p.pocet_prijato::numeric, 2)
            ELSE NULL::numeric
        END) AS hodnota_skladu_kc,
    p.smkh
   FROM public.sklad s
     LEFT JOIN public.prijmy_materialu p ON p.id = s.material_id
     LEFT JOIN public.rucni_ceny_materialu rc ON rc.material_id = s.material_id
  ORDER BY
        CASE upper(TRIM(BOTH FROM s.material))
            WHEN 'OCEL'::text THEN 1
            WHEN 'NEREZ'::text THEN 2
            WHEN 'HLINÍK'::text THEN 3
            WHEN 'HLINIK'::text THEN 3
            WHEN 'MOSAZ'::text THEN 4
            ELSE 99
        END, s.druh, s.rozmer, s.tavba, s.material_id;

REVOKE ALL ON public.sklad, public.web_historie,
  public.web_historie_podrobnejsi, public.web_stav_podrobnejsi
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sklad, public.web_historie,
  public.web_historie_podrobnejsi, public.web_stav_podrobnejsi TO service_role;

CREATE FUNCTION public.nacti_stav_podrobnejsi()
RETURNS SETOF public.web_stav_podrobnejsi
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.uzivatele AS u
        WHERE u.user_id = auth.uid() AND u.role = 'vedeni'
    ) THEN
        RAISE EXCEPTION 'Pristup pouze pro vedeni'
            USING ERRCODE = '42501';
    END IF;
    RETURN QUERY SELECT * FROM public.web_stav_podrobnejsi;
END;
$function$;

CREATE FUNCTION public.nacti_historii_podrobnejsi()
RETURNS SETOF public.web_historie_podrobnejsi
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    -- Podrobnou historii smi cist pouze vedeni.
    IF NOT EXISTS (
        SELECT 1 FROM public.uzivatele
        WHERE user_id = auth.uid() AND role = 'vedeni'
    ) THEN
        RAISE EXCEPTION 'Pristup odepřen: pouze vedení.';
    END IF;
    RETURN QUERY SELECT * FROM public.web_historie_podrobnejsi;
END;
$function$;

REVOKE ALL ON FUNCTION public.nacti_stav_podrobnejsi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nacti_historii_podrobnejsi() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nacti_stav_podrobnejsi() TO service_role;
GRANT EXECUTE ON FUNCTION public.nacti_historii_podrobnejsi() TO service_role;

-- Numeric overload for fractional FIFO withdrawals. The existing integer
-- overloads remain in place for compatibility with any older internal callers.
CREATE FUNCTION public.odebrat_material_fifo(
    p_material text, p_druh text, p_rozmer numeric, p_tavba text,
    p_delka_mm numeric, p_pocet numeric, p_objednavka text
)
RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_osobni_cislo bigint;
    v_celkem numeric;
    v_zbyva_odebrat numeric;
    v_odebrat numeric;
    v_hmotnost_odebrana numeric;
    v_prijem record;
    v_material text;
    v_druh text;
    v_tavba text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Uživatel není přihlášen.';
    END IF;

    SELECT osobni_cislo::bigint INTO v_osobni_cislo
    FROM public.uzivatele WHERE user_id = auth.uid() LIMIT 1;
    IF v_osobni_cislo IS NULL THEN
        RAISE EXCEPTION 'Uživatel není evidován v tabulce uzivatele.';
    END IF;

    IF p_material IS NULL OR trim(p_material) = '' THEN
        RAISE EXCEPTION 'Chybí materiál.';
    END IF;
    IF p_druh IS NULL OR trim(p_druh) = '' THEN
        RAISE EXCEPTION 'Chybí druh.';
    END IF;
    IF p_rozmer IS NULL OR p_rozmer <= 0 THEN
        RAISE EXCEPTION 'Chybí nebo je neplatný rozměr.';
    END IF;
    IF p_tavba IS NULL OR trim(p_tavba) = '' THEN
        RAISE EXCEPTION 'Chybí tavba.';
    END IF;
    IF p_delka_mm IS NULL OR p_delka_mm <= 0 THEN
        RAISE EXCEPTION 'Chybí nebo je neplatná délka materiálu.';
    END IF;
    IF p_pocet IS NULL OR p_pocet <= 0 OR p_pocet > 999999999.999
       OR p_pocet <> round(p_pocet, 3) THEN
        RAISE EXCEPTION 'Počet kusů musí být kladný a nejvýše na tři desetinná místa.';
    END IF;

    v_material := upper(trim(p_material));
    v_druh := trim(p_druh);
    v_tavba := upper(trim(p_tavba));

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            coalesce(v_material, '') || '|' ||
            lower(coalesce(v_druh, '')) || '|' ||
            coalesce(p_rozmer::text, '') || '|' ||
            coalesce(v_tavba, '') || '|' ||
            coalesce(p_delka_mm::text, ''),
            0
        )
    );

    SELECT coalesce(sum(pocet_zbyva), 0)
    INTO v_celkem
    FROM public.prijmy_materialu
    WHERE upper(trim(material)) = v_material
      AND lower(trim(druh)) = lower(v_druh)
      AND rozmer = p_rozmer
      AND upper(trim(tavba)) = v_tavba
      AND delka_mm = p_delka_mm
      AND pocet_zbyva > 0;

    IF v_celkem <= 0 THEN
        RAISE EXCEPTION 'Na této tavbě a délce již není žádný materiál.';
    END IF;
    IF p_pocet > v_celkem THEN
        RAISE EXCEPTION 'Nedostatek materiálu. Na skladě je % ks, požadováno % ks.',
            v_celkem, p_pocet;
    END IF;

    v_zbyva_odebrat := p_pocet;
    FOR v_prijem IN
        SELECT * FROM public.prijmy_materialu
        WHERE upper(trim(material)) = v_material
          AND lower(trim(druh)) = lower(v_druh)
          AND rozmer = p_rozmer
          AND upper(trim(tavba)) = v_tavba
          AND delka_mm = p_delka_mm
          AND pocet_zbyva > 0
        ORDER BY datum_prijmu ASC, id ASC
        FOR UPDATE
    LOOP
        EXIT WHEN v_zbyva_odebrat <= 0;
        v_odebrat := least(v_prijem.pocet_zbyva, v_zbyva_odebrat);

        IF v_prijem.hmotnost_kg IS NOT NULL AND v_prijem.pocet_prijato > 0 THEN
            v_hmotnost_odebrana := round(
                (v_prijem.hmotnost_kg / v_prijem.pocet_prijato) * v_odebrat,
                3
            );
        ELSE
            v_hmotnost_odebrana := NULL;
        END IF;

        UPDATE public.prijmy_materialu
        SET pocet_zbyva = pocet_zbyva - v_odebrat
        WHERE id = v_prijem.id;

        INSERT INTO public.historie (
            datum, akce, material, druh, rozmer, tavba, pocet, osobni_cislo,
            pruvodka, nazev_z_dodaku, jakost, tolerance, cislo_dodaciho_listu,
            hmotnost_kg, material_id, dodavatel, stav
        )
        VALUES (
            now(), 'ODEBRÁNO', v_prijem.material, v_prijem.druh,
            v_prijem.rozmer::text, v_prijem.tavba, v_odebrat, v_osobni_cislo,
            NULLIF(trim(p_objednavka), ''), v_prijem.nazev_z_dodaku,
            v_prijem.jakost, v_prijem.tolerance, v_prijem.cislo_dodaciho_listu,
            v_hmotnost_odebrana, v_prijem.id, v_prijem.dodavatel, v_prijem.stav
        );

        v_zbyva_odebrat := v_zbyva_odebrat - v_odebrat;
    END LOOP;

    IF v_zbyva_odebrat > 0 THEN
        RAISE EXCEPTION 'Odběr nebylo možné dokončit. Chybí % ks.', v_zbyva_odebrat;
    END IF;

    RETURN p_pocet;
END;
$function$;

CREATE FUNCTION public.odebrat_material_fifo(
    p_material text, p_druh text, p_rozmer numeric, p_tavba text,
    p_delka_mm numeric, p_pocet numeric, p_objednavka text, p_obsazeno integer
)
RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_vysledek numeric;
    v_objednavka text;
BEGIN
    IF p_obsazeno IS NULL OR p_obsazeno < 0 THEN
        RAISE EXCEPTION 'Obsazeno musi byt 0 nebo kladne cislo.';
    END IF;
    v_objednavka := NULLIF(upper(trim(p_objednavka)), '');
    IF p_obsazeno > 0 AND v_objednavka IS NULL THEN
        RAISE EXCEPTION 'Pro obsazeno vetsi nez 0 je nutne zadat pruvodku.';
    END IF;

    SELECT public.odebrat_material_fifo(
        p_material, p_druh, p_rozmer, p_tavba,
        p_delka_mm, p_pocet, p_objednavka
    ) INTO v_vysledek;

    IF v_objednavka IS NOT NULL THEN
        IF p_obsazeno = 0 THEN
            DELETE FROM public.obsazene_pruvodky
            WHERE material = upper(trim(p_material))
              AND lower(druh) = lower(trim(p_druh))
              AND rozmer = p_rozmer
              AND delka_mm = p_delka_mm
              AND tavba = upper(trim(p_tavba))
              AND pruvodka = v_objednavka;
        ELSE
            INSERT INTO public.obsazene_pruvodky (
                material, druh, rozmer, delka_mm, tavba, pruvodka, obsazeno, updated_at
            )
            VALUES (
                upper(trim(p_material)), trim(p_druh), p_rozmer, p_delka_mm,
                upper(trim(p_tavba)), v_objednavka, p_obsazeno, now()
            )
            ON CONFLICT (material, druh, rozmer, delka_mm, tavba, pruvodka)
            DO UPDATE SET obsazeno = EXCLUDED.obsazeno, updated_at = now();
        END IF;
    END IF;

    RETURN v_vysledek;
END;
$function$;

REVOKE ALL ON FUNCTION public.odebrat_material_fifo(
    text,text,numeric,text,numeric,numeric,text
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.odebrat_material_fifo(
    text,text,numeric,text,numeric,numeric,text,integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.odebrat_material_fifo(
    text,text,numeric,text,numeric,numeric,text
) TO service_role;
GRANT EXECUTE ON FUNCTION public.odebrat_material_fifo(
    text,text,numeric,text,numeric,numeric,text,integer
) TO service_role;

CREATE OR REPLACE FUNCTION public.sklad_bezpecny_rpc(
    p_user_id uuid, p_operace text, p_parametry jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_result jsonb;
BEGIN
    IF p_user_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.uzivatele WHERE user_id = p_user_id
    ) THEN
        RAISE EXCEPTION 'Neplatny zamestnanec';
    END IF;
    PERFORM set_config('request.jwt.claim.sub', p_user_id::text, true);
    IF p_operace = 'fifo' THEN
        SELECT to_jsonb(public.odebrat_material_fifo(
            p_parametry->>'p_material',
            p_parametry->>'p_druh',
            (p_parametry->>'p_rozmer')::numeric,
            p_parametry->>'p_tavba',
            (p_parametry->>'p_delka_mm')::numeric,
            (p_parametry->>'p_pocet')::numeric,
            p_parametry->>'p_objednavka',
            (p_parametry->>'p_obsazeno')::integer
        )) INTO v_result;
    ELSIF p_operace = 'prijem' THEN
        SELECT to_jsonb(public.ulozit_sken_jako_prijem(
            (p_parametry->>'p_sken_id')::bigint,
            p_parametry->>'p_material',
            p_parametry->>'p_druh',
            (p_parametry->>'p_rozmer')::numeric,
            p_parametry->>'p_tavba',
            (p_parametry->>'p_pocet')::integer
        )) INTO v_result;
    ELSIF p_operace = 'historie-podrobne' THEN
        SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
        INTO v_result FROM public.nacti_historii_podrobnejsi() t;
    ELSIF p_operace = 'stav-podrobne' THEN
        SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
        INTO v_result FROM public.nacti_stav_podrobnejsi() t;
    ELSE
        RAISE EXCEPTION 'Nepovolena operace';
    END IF;
    RETURN v_result;
END;
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
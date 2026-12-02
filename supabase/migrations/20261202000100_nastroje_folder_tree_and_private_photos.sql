ALTER TABLE public.nastroje_slozky
  ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN parent_id uuid NULL,
  ADD COLUMN typ text NOT NULL DEFAULT 'kategorie',
  ADD COLUMN foto_path text NULL,
  ADD COLUMN foto_mime text NULL,
  ADD COLUMN foto_nahrano_at timestamptz NULL;

ALTER TABLE public.nastroje_slozky
  ADD CONSTRAINT nastroje_slozky_id_unique UNIQUE (id),
  ADD CONSTRAINT nastroje_slozky_parent_id_fkey
    FOREIGN KEY (parent_id) REFERENCES public.nastroje_slozky(id) ON DELETE RESTRICT,
  ADD CONSTRAINT nastroje_slozky_typ_check CHECK (typ IN ('kategorie', 'produkt')),
  ADD CONSTRAINT nastroje_slozky_foto_check
    CHECK (foto_path IS NULL OR typ = 'produkt'),
  ADD CONSTRAINT nastroje_slozky_foto_mime_check
    CHECK (foto_mime IS NULL OR foto_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  ADD CONSTRAINT nastroje_slozky_foto_par_check
    CHECK ((foto_path IS NULL) = (foto_mime IS NULL));

CREATE INDEX nastroje_slozky_parent_poradi_idx
  ON public.nastroje_slozky (parent_id, poradi, nazev);

REVOKE ALL ON TABLE public.nastroje_slozky FROM anon, authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('nastroje', 'nastroje', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO public.nastroje_slozky (nazev, poradi, typ)
VALUES ('UPICHOVÁKY', 1, 'kategorie')
ON CONFLICT (nazev) DO UPDATE SET poradi = EXCLUDED.poradi, typ = 'kategorie';

UPDATE public.nastroje_slozky
SET nazev = 'Upichovací destičky'
WHERE nazev = 'Upichovací nože'
  AND NOT EXISTS (
    SELECT 1 FROM public.nastroje_slozky existing WHERE existing.nazev = 'Upichovací destičky'
  );

INSERT INTO public.nastroje_slozky (nazev, poradi, parent_id, typ)
VALUES
  ('Upichovací držáky', 1, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'UPICHOVÁKY'), 'kategorie'),
  ('Upichovací destičky', 2, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'UPICHOVÁKY'), 'kategorie')
ON CONFLICT (nazev) DO UPDATE
SET poradi = EXCLUDED.poradi, parent_id = EXCLUDED.parent_id, typ = 'kategorie';

INSERT INTO public.nastroje_slozky (nazev, poradi, parent_id, typ)
VALUES
  ('Levé', 1, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Upichovací držáky'), 'kategorie'),
  ('Pravé', 2, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Upichovací držáky'), 'kategorie')
ON CONFLICT (nazev) DO UPDATE
SET poradi = EXCLUDED.poradi, parent_id = EXCLUDED.parent_id, typ = 'kategorie';

INSERT INTO public.nastroje_slozky (nazev, poradi, parent_id, typ)
VALUES
  ('Levý držák č. 1', 1, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Levé'), 'produkt'),
  ('Levý držák č. 2', 2, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Levé'), 'produkt'),
  ('Levý držák č. 3', 3, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Levé'), 'produkt'),
  ('Pravý držák č. 1', 1, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Pravé'), 'produkt'),
  ('Pravý držák č. 2', 2, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Pravé'), 'produkt'),
  ('Pravý držák č. 3', 3, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Pravé'), 'produkt'),
  ('Upichovací destička č. 1', 1, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Upichovací destičky'), 'produkt'),
  ('Upichovací destička č. 2', 2, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Upichovací destičky'), 'produkt'),
  ('Upichovací destička č. 3', 3, (SELECT id FROM public.nastroje_slozky WHERE nazev = 'Upichovací destičky'), 'produkt')
ON CONFLICT (nazev) DO UPDATE
SET poradi = EXCLUDED.poradi, parent_id = EXCLUDED.parent_id, typ = 'produkt';


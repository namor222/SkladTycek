ALTER TABLE public.uzivatele
  DROP CONSTRAINT IF EXISTS uzivatele_role_check;

ALTER TABLE public.uzivatele
  ADD CONSTRAINT uzivatele_role_check
  CHECK (role = ANY (ARRAY[
    'admin'::text,
    'pracovnik'::text,
    'vedeni'::text,
    'technologie'::text
  ]));

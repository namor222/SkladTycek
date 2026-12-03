REVOKE ALL ON FUNCTION public.nacti_stav_podrobnejsi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nacti_historii_podrobnejsi() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nacti_stav_podrobnejsi() TO service_role;
GRANT EXECUTE ON FUNCTION public.nacti_historii_podrobnejsi() TO service_role;

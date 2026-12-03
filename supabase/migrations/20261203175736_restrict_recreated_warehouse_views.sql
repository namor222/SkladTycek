REVOKE ALL ON public.sklad, public.web_historie,
  public.web_historie_podrobnejsi, public.web_stav_podrobnejsi
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sklad, public.web_historie,
  public.web_historie_podrobnejsi, public.web_stav_podrobnejsi
  TO service_role;

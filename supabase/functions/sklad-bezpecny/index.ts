import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "https://interni.kovohladil.cz",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function odpoved(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

function nactiKlic(nazev: string, prefix: string): string | null {
  try {
    const raw = Deno.env.get(nazev);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const hodnoty = typeof parsed === "object" && parsed !== null
      ? Object.values(parsed) : [];
    for (const polozka of hodnoty) {
      if (typeof polozka === "string" && polozka.startsWith(prefix)) return polozka;
      if (typeof polozka === "object" && polozka !== null) {
        const objekt = polozka as Record<string, unknown>;
        for (const vlastnost of ["api_key", "key"]) {
          const klic = objekt[vlastnost];
          if (typeof klic === "string" && klic.startsWith(prefix)) return klic;
        }
      }
    }
    return null;
  } catch { return null; }
}

function platnyVerejnyKlic(hodnota: unknown): hodnota is Record<string, string> {
  if (!hodnota || typeof hodnota !== "object" || Array.isArray(hodnota)) return false;
  const klic = hodnota as Record<string, unknown>;
  const base64url = /^[A-Za-z0-9_-]{43}$/;
  return klic.kty === "EC" && klic.crv === "P-256" &&
    typeof klic.x === "string" && typeof klic.y === "string" &&
    base64url.test(klic.x) && base64url.test(klic.y);
}

function dekodujBase64url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const normal = value.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(normal.padEnd(Math.ceil(normal.length / 4) * 4, "="));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  } catch { return null; }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return odpoved({ chyba: "Nepovolena metoda." }, 405);
  if (req.headers.get("Origin") !== "https://interni.kovohladil.cz") {
    return odpoved({ chyba: "Nepovoleny puvod." }, 403);
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return odpoved({ chyba: "Chybi prihlaseni." }, 401);
    const token = authHeader.slice(7).trim();
    const url = Deno.env.get("SUPABASE_URL");
    const publishableKey = nactiKlic("SUPABASE_PUBLISHABLE_KEYS", "sb_publishable_");
    const secretKey = nactiKlic("SUPABASE_SECRET_KEYS", "sb_secret_");
    if (!url || !publishableKey || !secretKey) return odpoved({ chyba: "Chybi konfigurace serveru." }, 500);

    const authClient = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return odpoved({ chyba: "Neplatne prihlaseni." }, 401);
    const userId = authData.user.id;

    const admin = createClient(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: zamestnanec, error: chybaZamestnance } = await admin
      .from("uzivatele").select("user_id,role").eq("user_id", userId).maybeSingle();
    if (chybaZamestnance) return odpoved({ chyba: "Nelze overit zamestnance." }, 500);
    if (!zamestnanec) return odpoved({ chyba: "Ucet neni zamestnanec." }, 403);

    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return odpoved({ chyba: "Neplatny pozadavek." }, 400);
    }
    const data = body as Record<string, unknown>;
    // Pevny seznam akci: klient nemuze vybrat vlastni tabulku, SQL ani RPC.
    const jeOvereni = data.akce === "overeni";
    const jeSpravovaneRpc = data.akce === "spravovane-rpc";
    const jeNahlasitChybu = data.akce === "nahlasit-chybu";
    const jeCteniStavu = data.akce === "cteni-stavu";
    const jeCteniHistorie = data.akce === "cteni-historie";
    const jeCteniHistoriePodrobnejsi = data.akce === "cteni-historie-podrobnejsi";
    const jeCteniStavuPodrobnejsi = data.akce === "cteni-stavu-podrobnejsi";
    const jeCteniGrafuCen = data.akce === "cteni-grafu-cen";
    const jeCteniVydeje = data.akce === "cteni-vydeje";
    const jeFifoVydej = data.akce === "fifo-vydej";
    const jeZpracovaniRawSkenu = data.akce === "zpracovat-raw-sken";
    const jeUlozeniPrijmu = data.akce === "ulozit-prijem";
    const jeVlozeniRawSkenu = data.akce === "vlozit-raw-sken";
    const jeCteniCiselnikuPrijmu = data.akce === "cteni-ciselniku-prijmu";
    const jeCteniToleranciPrijmu = data.akce === "cteni-toleranci-prijmu";
    const jeSkenerJakost = data.akce === "skener-jakost";
    const jeArchivUpload = data.akce === "archiv-upload";
    const jeArchivSeznam = data.akce === "archiv-seznam";
    const jePridatPruvodku = data.akce === "operace-pridat-pruvodku";
    const jeUpravitPruvodku = data.akce === "operace-upravit-pruvodku";
    const jeUpravitCenu = data.akce === "operace-upravit-cenu";
    const jeUpravitCenyKg = data.akce === "operace-upravit-ceny-kg";
    const jeOpravitPocet = data.akce === "operace-opravit-pocet";
    const jeSmazatHistorii = data.akce === "operace-smazat-historii";
    const jeDokumentNahrat = data.akce === "dokument-nahrat";
    const jeDokumentPotvrdit = data.akce === "dokument-potvrdit";
    const jeDokumentSeznam = data.akce === "dokument-seznam";
    const jeDokumentSmazat = data.akce === "dokument-smazat";
    const spravovaneRpc = data.parametry;
    const spravovaneRpcSchema: Record<string, { required: string[]; optional?: string[] }> = {
      admin_prehled_hlaseni: { required: [], optional: ["p_id"] },
      admin_obsazene_pruvodky: { required: ["p_hlaseni_id"] },
      admin_opravit_prijem_v2: { required: ["p_hlaseni_id", "p_tavba", "p_pocet", "p_zbyva"] },
      admin_opravit_obsazenou_pruvodku_v2: { required: ["p_hlaseni_id", "p_pruvodka_id", "p_obsazeno", "p_pruvodka"] },
      admin_opravit_historii: { required: ["p_hlaseni_id", "p_historie_id", "p_tavba", "p_pocet", "p_pruvodka"] },
      admin_smazat_historii: { required: ["p_hlaseni_id", "p_historie_id"] },
      admin_uzavrit_hlaseni: { required: ["p_hlaseni_id"] },
      operace_detail_materialu: { required: ["p_material_id"] },
      operace_seznam_obsazeni: { required: ["p_material_id"] },
    };
    const platneSpravovaneRpc = (() => {
      if (!spravovaneRpc || typeof spravovaneRpc !== "object" || Array.isArray(spravovaneRpc) ||
          Object.keys(spravovaneRpc).length !== 2 ||
          typeof spravovaneRpc.nazev !== "string" ||
          !Object.prototype.hasOwnProperty.call(spravovaneRpcSchema, spravovaneRpc.nazev) ||
          !spravovaneRpc.argumenty || typeof spravovaneRpc.argumenty !== "object" ||
          Array.isArray(spravovaneRpc.argumenty)) return false;
      const schema = spravovaneRpcSchema[spravovaneRpc.nazev];
      const args = spravovaneRpc.argumenty as Record<string, unknown>;
      const keys = Object.keys(args);
      const allowed = [...schema.required, ...(schema.optional ?? [])];
      if (!schema.required.every(k => Object.prototype.hasOwnProperty.call(args, k)) ||
          keys.some(k => !allowed.includes(k))) return false;
      for (const [key, value] of Object.entries(args)) {
        if (key.endsWith("_id")) {
          if ((value === null && spravovaneRpc.nazev === "admin_prehled_hlaseni" && key === "p_id") ||
              (Number.isSafeInteger(value) && Number(value) > 0)) continue;
          return false;
        }
        if (["p_pocet", "p_zbyva", "p_obsazeno"].includes(key)) {
          if (value === null || Number.isSafeInteger(value)) continue;
          return false;
        }
        if (["p_tavba", "p_pruvodka"].includes(key)) {
          if (value === null || (typeof value === "string" && value.length <= 500)) continue;
          return false;
        }
        return false;
      }
      return true;
    })();
    const hlaseni = data.parametry;
    const platneHlaseni = hlaseni !== null && typeof hlaseni === "object" &&
      !Array.isArray(hlaseni) && Object.keys(hlaseni).length === 2 &&
      Number.isSafeInteger(hlaseni.material_id) && hlaseni.material_id > 0 &&
      typeof hlaseni.poznamka === "string" &&
      hlaseni.poznamka.trim().length >= 5 && hlaseni.poznamka.trim().length <= 2000;
    // Pouze graf ma strankovani, ktere je soucasti podepsaneho prikazu.
    const parametryGrafu = data.parametry;
    const platneParametryGrafu = parametryGrafu !== null &&
      typeof parametryGrafu === "object" && !Array.isArray(parametryGrafu) &&
      Object.keys(parametryGrafu).length === 2 &&
      Number.isSafeInteger(parametryGrafu.offset) && parametryGrafu.offset >= 0 &&
      Number.isSafeInteger(parametryGrafu.limit) && parametryGrafu.limit === 1000 &&
      parametryGrafu.offset <= 1000000;
    // Striktni schema pro podpisovany zapis: bez dalsich nebo chybejicich poli.
    const fifo = data.parametry;
    const fifoKlice = ["p_material", "p_druh", "p_rozmer", "p_tavba",
      "p_delka_mm", "p_pocet", "p_pruvodka", "p_obsazeno"];
    const textPole = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 500;
    const platneDesetinneMnozstvi = (hodnota: unknown) =>
      typeof hodnota === "number" && Number.isFinite(hodnota) &&
      hodnota > 0 && hodnota <= 999999999.999 &&
      Math.abs(hodnota * 1000 - Math.round(hodnota * 1000)) < 1e-7;
    const platneFifo = fifo !== null && typeof fifo === "object" && !Array.isArray(fifo) &&
      Object.keys(fifo).length === fifoKlice.length &&
      fifoKlice.every(k => Object.prototype.hasOwnProperty.call(fifo, k)) &&
      textPole(fifo.p_material) && textPole(fifo.p_druh) && textPole(fifo.p_tavba) &&
      typeof fifo.p_rozmer === "number" && Number.isFinite(fifo.p_rozmer) && fifo.p_rozmer > 0 &&

      typeof fifo.p_delka_mm === "number" && Number.isFinite(fifo.p_delka_mm) && fifo.p_delka_mm > 0 &&
      platneDesetinneMnozstvi(fifo.p_pocet) &&
      (fifo.p_pruvodka === null || (typeof fifo.p_pruvodka === "string" && fifo.p_pruvodka.length <= 500)) &&
      Number.isSafeInteger(fifo.p_obsazeno) && fifo.p_obsazeno >= 0;
    // Podepsane ID jiz vlozeneho skenu; nezasahuje do AI ani do archivu fotek.
    const rawParametry = data.parametry;
    const platnyRawSken = rawParametry !== null &&
      typeof rawParametry === "object" && !Array.isArray(rawParametry) &&
      Object.keys(rawParametry).length === 1 &&
      Number.isSafeInteger(rawParametry.p_sken_id) && rawParametry.p_sken_id > 0;
    // Presne parametry finalniho prijmu, podepsane vcetne ID skenu.
    const prijem = data.parametry;
    const klicePrijmu = ["p_sken_id", "p_material", "p_druh",
      "p_rozmer", "p_tavba", "p_pocet"];
    const platnyPrijem = prijem !== null &&
      typeof prijem === "object" && !Array.isArray(prijem) &&
      Object.keys(prijem).length === klicePrijmu.length &&
      klicePrijmu.every(k => Object.prototype.hasOwnProperty.call(prijem, k)) &&
      Number.isSafeInteger(prijem.p_sken_id) && prijem.p_sken_id > 0 &&
      typeof prijem.p_material === "string" && prijem.p_material.trim().length > 0 &&
      prijem.p_material.length <= 500 &&
      typeof prijem.p_druh === "string" && prijem.p_druh.trim().length > 0 &&
      prijem.p_druh.length <= 500 &&
      typeof prijem.p_rozmer === "number" && Number.isFinite(prijem.p_rozmer) &&
      prijem.p_rozmer > 0 &&
      typeof prijem.p_tavba === "string" && prijem.p_tavba.length <= 500 &&
      Number.isSafeInteger(prijem.p_pocet) && prijem.p_pocet > 0;
    // Vkladani pouze 15 puvodnich RAW poli. Zadna klientem zadana ID ani stav.
    const novyRaw = data.parametry;
    const rawKlice = ["dodavatel", "cislo_dodaciho_listu", "material_raw",
      "druh_raw", "rozmer_raw", "jakost_raw", "stav_raw", "tolerance_raw",
      "tavba_raw", "delka_raw", "hmotnost_raw", "pocet_raw",
      "vyrobni_zpusob_raw", "atest_raw", "davka_raw"];
    const platnyNovyRaw = novyRaw !== null &&
      typeof novyRaw === "object" && !Array.isArray(novyRaw) &&
      Object.keys(novyRaw).length === rawKlice.length &&
      rawKlice.every(k => Object.prototype.hasOwnProperty.call(novyRaw, k) &&
        (novyRaw[k] === null ||
          (typeof novyRaw[k] === "string" && novyRaw[k].length <= 20000)));
    // Tri povolene typy cteni pro vypocty na strance Pridat.
    const cis = data.parametry;
    const platnyCiselnik = cis !== null && typeof cis === "object" && !Array.isArray(cis) &&
      Object.keys(cis).length === 2 && Object.prototype.hasOwnProperty.call(cis, "typ") &&
      Object.prototype.hasOwnProperty.call(cis, "hodnota") &&
      typeof cis.hodnota === "string" && cis.hodnota.length > 0 && cis.hodnota.length <= 500 &&
      ["jakost", "en_wnr", "kategorie"].includes(cis.typ);
    // Stejne filtry a limit jako puvodni vypocet toleranci ve formulari.
    const tol = data.parametry;
    const platnaTolerance = tol !== null && typeof tol === "object" &&
      !Array.isArray(tol) && Object.keys(tol).length === 4 &&
      ["rozmer", "tvar", "kategorie", "trida"].every(k =>
        Object.prototype.hasOwnProperty.call(tol, k)) &&
      typeof tol.rozmer === "number" && Number.isFinite(tol.rozmer) &&
      tol.rozmer > 0 && tol.rozmer <= 1000000 &&
      typeof tol.tvar === "string" && tol.tvar.length > 0 && tol.tvar.length <= 100 &&
      (tol.kategorie === null || (typeof tol.kategorie === "string" &&
        tol.kategorie.length > 0 && tol.kategorie.length <= 200)) &&
      (tol.trida === null || (typeof tol.trida === "string" &&
        tol.trida.length > 0 && tol.trida.length <= 200));
    const sj = data.parametry;
    const platnySkenerJakost = sj !== null && typeof sj === "object" &&
      !Array.isArray(sj) && Object.keys(sj).length === 1 &&
      typeof sj.vstupni_text === "string" &&
      sj.vstupni_text.length > 0 && sj.vstupni_text.length <= 20000;
    const archiv = data.parametry;
    const platnyArchivUpload = archiv !== null && typeof archiv === "object" &&
      !Array.isArray(archiv) && Object.keys(archiv).length === 2 &&
      typeof archiv.nazev === "string" && /^(?:[a-f0-9-]{36}|DL_[A-Za-z0-9_-]{1,90}_[a-f0-9-]{36})\.(jpg|png|webp|heic|img)$/.test(archiv.nazev) &&
      typeof archiv.typ === "string" && archiv.typ.length > 0 && archiv.typ.length <= 100;
    const pridaniPruvodky = data.parametry;
    const platnePridaniPruvodky = pridaniPruvodky !== null && typeof pridaniPruvodky === "object" && !Array.isArray(pridaniPruvodky) &&
      Object.keys(pridaniPruvodky).length === 3 &&
      Number.isSafeInteger(pridaniPruvodky.p_material_id) && pridaniPruvodky.p_material_id > 0 &&
      typeof pridaniPruvodky.p_pruvodka === "string" && pridaniPruvodky.p_pruvodka.trim().length >= 1 && pridaniPruvodky.p_pruvodka.length <= 150 &&
      Number.isSafeInteger(pridaniPruvodky.p_kusu) && pridaniPruvodky.p_kusu >= 1 && pridaniPruvodky.p_kusu <= 1000000;
    const upravaPruvodky = data.parametry;
    const platnaUpravaPruvodky = upravaPruvodky !== null && typeof upravaPruvodky === "object" && !Array.isArray(upravaPruvodky) &&
      Object.keys(upravaPruvodky).length === 4 &&
      Number.isSafeInteger(upravaPruvodky.p_material_id) && upravaPruvodky.p_material_id > 0 &&
      Number.isSafeInteger(upravaPruvodky.p_pruvodka_id) && upravaPruvodky.p_pruvodka_id > 0 &&
      typeof upravaPruvodky.p_pruvodka === "string" && upravaPruvodky.p_pruvodka.trim().length >= 1 && upravaPruvodky.p_pruvodka.length <= 150 &&
      Number.isSafeInteger(upravaPruvodky.p_kusu) && upravaPruvodky.p_kusu >= 0 && upravaPruvodky.p_kusu <= 1000000;
    const archivTyp = data.parametry === null ? "dodaci_list" : data.parametry?.typ;
    const platnyArchivSeznam = data.parametry === null || (data.parametry && typeof data.parametry === "object" && !Array.isArray(data.parametry) && Object.keys(data.parametry).length === 1 && ["dodaci_list","faktura","atest"].includes(data.parametry.typ));
    const bucketProTyp = (typ:string) => typ === "faktura" ? "faktury" : typ === "atest" ? "atesty" : "dodaci-listy";
    const historieParametry = data.parametry;
    const platneMazaniHistorie = historieParametry !== null && typeof historieParametry === "object" && !Array.isArray(historieParametry) && Object.keys(historieParametry).length === 2 && Number.isSafeInteger(historieParametry.p_material_id) && historieParametry.p_material_id>0 && Number.isSafeInteger(historieParametry.p_historie_id) && historieParametry.p_historie_id>0;
    const pocetParametry = data.parametry;

    const platnyPocet = pocetParametry !== null && typeof pocetParametry === "object" && !Array.isArray(pocetParametry) && Object.keys(pocetParametry).length === 2 && Number.isSafeInteger(pocetParametry.p_material_id) && pocetParametry.p_material_id>0 && Number.isSafeInteger(pocetParametry.p_novy_pocet_prijato) && pocetParametry.p_novy_pocet_prijato>0 && pocetParametry.p_novy_pocet_prijato<=100000000;
    const cenyKgParametry=data.parametry;
    const platneCenyKg=cenyKgParametry!==null && typeof cenyKgParametry==="object" && !Array.isArray(cenyKgParametry) && Object.keys(cenyKgParametry).length===3 && Number.isSafeInteger(cenyKgParametry.p_material_id) && cenyKgParametry.p_material_id>0 && [cenyKgParametry.p_cena_za_kg,cenyKgParametry.p_cena_za_dopravu].every(v=>typeof v==="number" && Number.isFinite(v) && v>=0 && v<=100000000 && Math.round(v*100)===v*100);
    const cenaParametry = data.parametry;
    const platnaCena = cenaParametry !== null && typeof cenaParametry === "object" && !Array.isArray(cenaParametry) && Object.keys(cenaParametry).length === 2 && Number.isSafeInteger(cenaParametry.p_material_id) && cenaParametry.p_material_id > 0 && typeof cenaParametry.p_cena_kc === "number" && Number.isFinite(cenaParametry.p_cena_kc) && cenaParametry.p_cena_kc >= 0 && cenaParametry.p_cena_kc <= 1000000000 && Math.round(cenaParametry.p_cena_kc*100) === cenaParametry.p_cena_kc*100;
    const dok = data.parametry;
    const platnyDok = dok !== null && typeof dok === "object" && !Array.isArray(dok) &&
      Number.isSafeInteger(dok.material_id) && dok.material_id > 0;
    const platnyDokTyp = platnyDok && ["dodaci_list","faktura","atest"].includes(dok.typ);
    const platnyDokCesta = platnyDok && typeof dok.cesta === "string" &&
      /^dokumenty\/[0-9]+\/(dodaci_list|faktura|atest)\/[a-f0-9-]{36}\.(jpg|jpeg|png|webp|pdf)$/.test(dok.cesta) &&
      dok.cesta.split("/")[1] === String(dok.material_id);
    const platnyDokNahrat = platnyDokTyp && Object.keys(dok).length === 3 &&
      typeof dok.pripona === "string" && ["jpg","jpeg","png","webp","pdf"].includes(dok.pripona);
    const platnyDokPotvrdit = platnyDokTyp && platnyDokCesta && Object.keys(dok).length === 3 &&
      dok.cesta.split("/")[2] === dok.typ;
    const platnyDokSeznam = platnyDok && Object.keys(dok).length === 1;
    const platnyDokSmazat = platnyDok && Object.keys(dok).length === 2 &&
      typeof dok.cesta === "string" && dok.cesta.length < 300 &&
      (platnyDokCesta || /^[^/]+\/DL_[A-Za-z0-9_-]{1,90}_[a-f0-9-]{36}\.(jpg|png|webp|heic|img)$/.test(dok.cesta));
    if ((!jeOvereni && !jeSpravovaneRpc && !jeNahlasitChybu && !jeCteniStavu && !jeCteniHistorie && !jeCteniHistoriePodrobnejsi && !jeCteniStavuPodrobnejsi && !jeCteniGrafuCen && !jeCteniVydeje && !jeFifoVydej && !jeZpracovaniRawSkenu && !jeUlozeniPrijmu && !jeVlozeniRawSkenu && !jeCteniCiselnikuPrijmu && !jeCteniToleranciPrijmu && !jeSkenerJakost && !jeArchivUpload && !jeArchivSeznam && !jePridatPruvodku && !jeUpravitPruvodku && !jeDokumentNahrat && !jeDokumentPotvrdit && !jeDokumentSeznam && !jeDokumentSmazat && !jeUpravitCenu && !jeUpravitCenyKg && !jeOpravitPocet && !jeSmazatHistorii) ||
        data.metoda !== "POST" ||
        data.cesta !== "/functions/v1/sklad-bezpecny" ||
        (jeSpravovaneRpc ? !platneSpravovaneRpc : jeNahlasitChybu ? !platneHlaseni : jeCteniGrafuCen ? !platneParametryGrafu : jeFifoVydej ? !platneFifo : jeZpracovaniRawSkenu ? !platnyRawSken : jeUlozeniPrijmu ? !platnyPrijem : jeVlozeniRawSkenu ? !platnyNovyRaw : jeCteniCiselnikuPrijmu ? !platnyCiselnik : jeCteniToleranciPrijmu ? !platnaTolerance : jeSkenerJakost ? !platnySkenerJakost : jeArchivUpload ? !platnyArchivUpload : jePridatPruvodku ? !platnePridaniPruvodky : jeUpravitPruvodku ? !platnaUpravaPruvodky : jeDokumentNahrat ? !platnyDokNahrat : jeDokumentPotvrdit ? !platnyDokPotvrdit : jeDokumentSeznam ? !platnyDokSeznam : jeSmazatHistorii ? !platneMazaniHistorie : jeOpravitPocet ? !platnyPocet : jeUpravitCenyKg ? !platneCenyKg : jeUpravitCenu ? !platnaCena : jeDokumentSmazat ? !platnyDokSmazat : jeArchivSeznam ? !platnyArchivSeznam : data.parametry !== null)) {
      return odpoved({ chyba: "Operace neni povolena." }, 403);
    }
    if (!platnyVerejnyKlic(data.verejny_klic)) return odpoved({ chyba: "Neplatny verejny klic." }, 400);
    const verejnyKlic = {
      kty: "EC", crv: "P-256", x: data.verejny_klic.x, y: data.verejny_klic.y,
    };
    const { data: prohlizec, error: chybaProhlizece } = await admin
      .from("schvalene_prohlizece").select("id, stav")
      .eq("user_id", userId).eq("verejny_klic", JSON.stringify(verejnyKlic)).maybeSingle();
    if (chybaProhlizece) return odpoved({ chyba: "Nelze overit prohlizec." }, 500);
    if (!prohlizec || prohlizec.stav !== "schvaleno") {
      return odpoved({ chyba: "Prohlizec neni schvaleny." }, 403);
    }
    if (typeof data.vyzva_id !== "string" || typeof data.podpis !== "string" || data.podpis.length !== 86) {
      return odpoved({ chyba: "Chybi podpis pozadavku." }, 400);
    }
    const podpis = dekodujBase64url(data.podpis);
    if (!podpis || podpis.length !== 64) return odpoved({ chyba: "Neplatny podpis." }, 400);

    const { data: spotrebovana, error: chybaVyzvy } = await admin
      .from("vyzvy_prohlizecu")
      .update({ pouzito: new Date().toISOString() })
      .eq("id", data.vyzva_id).eq("user_id", userId).eq("prohlizec_id", prohlizec.id)
      .is("pouzito", null).gt("platnost_do", new Date().toISOString())
      .select("vyzva").maybeSingle();
    if (chybaVyzvy) return odpoved({ chyba: "Nelze overit vyzvu." }, 500);
    if (!spotrebovana) return odpoved({ chyba: "Vyzva vyprsela nebo byla pouzita." }, 403);

    const prikaz = JSON.stringify({
      akce: data.akce,
      metoda: data.metoda,
      cesta: data.cesta,
      parametry: data.parametry,
    });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(prikaz));
    const otisk = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const zprava = spotrebovana.vyzva + ":sklad-bezpecny:v2:" + otisk;
    try {
      const klic = await crypto.subtle.importKey(
        "jwk", { ...verejnyKlic, ext: true, key_ops: ["verify"] },
        { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"],
      );
      const platny = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" }, klic, podpis,
        new TextEncoder().encode(zprava),
      );
      if (!platny) return odpoved({ chyba: "Nespravny podpis." }, 403);
      if (jeOvereni) {
        return odpoved({ overeno: true, verze: 4, zprava: "Podpis overen." });
      }

      if (jeSpravovaneRpc) {
        const rpc = spravovaneRpc as { nazev: string; argumenty: Record<string, unknown> };
        const { data: vysledek, error: chybaRpc } = await admin.rpc(
          "sklad_vykonat_spravovane_rpc",
          { p_user_id: userId, p_rpc: rpc.nazev, p_args: rpc.argumenty },
        );
        if (chybaRpc) return odpoved({ chyba: "Spravovana operace selhala.", detail: chybaRpc.message }, 400);
        return odpoved({ overeno: true, verze: 1, data: vysledek });
      }

      if (jeNahlasitChybu) {
        if (!["pracovnik", "technologie"].includes(zamestnanec.role)) {
          return odpoved({ chyba: "Hlaseni muze vytvorit pouze pracovnik." }, 403);
        }
        const vstup = hlaseni as { material_id: number; poznamka: string };
        const { data: material, error: chybaMaterialu } = await admin
          .from("prijmy_materialu").select("id").eq("id", vstup.material_id).maybeSingle();
        if (chybaMaterialu) return odpoved({ chyba: "Nelze overit material." }, 500);
        if (!material) return odpoved({ chyba: "Material neexistuje." }, 404);
        const { data: vlozeno, error: chybaVlozeni } = await admin
          .from("hlaseni_chyb_skladu")
          .insert({ material_id: vstup.material_id, uzivatel_id: userId, poznamka: vstup.poznamka.trim() })
          .select("id").single();
        if (chybaVlozeni) return odpoved({ chyba: "Hlaseni se nepodarilo ulozit." }, 400);
        return odpoved({ overeno: true, verze: 1, data: vlozeno });
      }

      // Vsechny skladove operace jsou po podpisu provadeny serverovou roli.
      // Identita zamestnance se pro auditovane RPC predava explicitne.
      const skladClient = admin;
      if (jeDokumentNahrat || jeDokumentPotvrdit || jeDokumentSeznam || jeDokumentSmazat) {
        const { data: profil, error: chybaRole } = await admin.from("uzivatele")
          .select("role").eq("user_id",userId).maybeSingle();

        if (chybaRole || profil?.role !== "vedeni") return odpoved({ chyba:"Pristup pouze pro vedeni." },403);
        const { data: material, error: chybaMaterialu } = await admin.from("prijmy_materialu")
          .select("id,cislo_dodaciho_listu").eq("id",dok.material_id).maybeSingle();
        if (chybaMaterialu || !material) return odpoved({ chyba:"Material neexistuje." },404);
        const bucket = admin.storage.from(bucketProTyp(dok.typ || (dok.cesta?.split("/")[2] || "dodaci_list")));
        if (jeDokumentNahrat) {
          const cesta = "dokumenty/"+dok.material_id+"/"+dok.typ+"/"+crypto.randomUUID()+"."+dok.pripona;
          const { data: token, error: chybaToken } = await bucket.createSignedUploadUrl(cesta);
          if (chybaToken || !token?.token) return odpoved({ chyba:"Nepodarilo se pripravit nahrani.",detail:chybaToken?.message },500);
          return odpoved({ overeno:true,data:{ cesta,token:token.token } });
        }
        if (jeDokumentPotvrdit) {
          // Overit, ze soubor skutecne existuje a ma povolenou velikost; do DB se uklada jen metadata.
          const { data: objekty, error: chybaSouboru } = await bucket.list("dokumenty/"+dok.material_id+"/"+dok.typ,{limit:1000});
          const objekt = objekty?.find((o: any)=>o.name===dok.cesta.split("/").pop());
          if (chybaSouboru || !objekt) return odpoved({ chyba:"Nahrany soubor nebyl nalezen." },400);
          const velikost = Number(objekt.metadata?.size || 0);
          if (objekt.metadata?.mimetype && !["image/jpeg","image/png","image/webp","application/pdf"].includes(objekt.metadata.mimetype)) return odpoved({chyba:"Nepovoleny typ souboru."},400);
          if (velikost > 15*1024*1024 || velikost < 1) return odpoved({ chyba:"Nepovolena velikost souboru." },400);
          const { data: ulozeno,error: chybaDb } = await admin.from("dokumenty_materialu")
            .upsert({material_id:dok.material_id,typ:dok.typ,cesta:dok.cesta,vytvoril:userId},{onConflict:"cesta"})
            .select("id").single();
          if (chybaDb) return odpoved({ chyba:"Ulozeni evidence fotografie selhalo.",detail:chybaDb.message },500);
          return odpoved({ overeno:true,data:ulozeno });
        }
        if (jeDokumentSeznam) {
          const { data: radky,error: chybaDb } = await admin.from("dokumenty_materialu")
            .select("id,material_id,typ,cesta,vytvoreno").eq("material_id",dok.material_id).order("vytvoreno",{ascending:false});
          if (chybaDb) return odpoved({ chyba:"Nacteni fotografii selhalo." },500);
          const vysledek=[];
          for (const radek of radky || []) {
            const {data:odkaz}=await admin.storage.from(bucketProTyp(radek.typ)).createSignedUrl(radek.cesta,3600);
            if (odkaz?.signedUrl) vysledek.push({...radek,url:odkaz.signedUrl});
          }
          return odpoved({ overeno:true,data:vysledek });
        }
        if (jeDokumentSmazat) {
          const {data:radek,error:chybaDb}=await admin.from("dokumenty_materialu")
            .select("id,cesta").eq("material_id",dok.material_id).eq("cesta",dok.cesta).maybeSingle();
          if (chybaDb) return odpoved({ chyba:"Nelze overit dokument." },500);
          if (!radek) {
            // Starsi dodaci listy byly ukladany podle cisla dokladu a mohou patrit vice materialum.
            const normalizuj=(v:string)=>v.trim().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Za-z0-9_-]/g,"_").replace(/_+/g,"_").slice(0,90);
            const cislo=normalizuj(String(material.cislo_dodaciho_listu || ""));
            if (!cislo || !dok.cesta.split("/").pop()?.startsWith("DL_"+cislo+"_"))
              return odpoved({ chyba:"Fotografie nepatri k tomuto materialu." },403);
          }
          const bucketSmazani = radek ? admin.storage.from(bucketProTyp(dok.cesta.split("/")[2])) : admin.storage.from("dodaci-listy");
          const {error:chybaSmazani}=await bucketSmazani.remove([dok.cesta]);
          if (chybaSmazani) return odpoved({ chyba:"Smazani fotografie selhalo.",detail:chybaSmazani.message },500);
          if (radek) {
            const {error:chybaEvidence}=await admin.from("dokumenty_materialu").delete().eq("id",radek.id);
            if (chybaEvidence) return odpoved({ chyba:"Fotografie smazana, ale evidence nebyla aktualizovana.",detail:chybaEvidence.message },500);
          }
          return odpoved({ overeno:true,data:{smazano:true} });
        }
      }
      if (jeSmazatHistorii) {
        const {data:profil,error:chybaRole}=await admin.from("uzivatele").select("role").eq("user_id",userId).maybeSingle();
        if(chybaRole||profil?.role!=="vedeni")return odpoved({chyba:"Pristup pouze pro vedeni."},403);
        const {data:smazano,error:chybaMazani}=await admin.rpc("operace_smazat_historii",{...historieParametry,p_smazal:userId});
        if(chybaMazani)return odpoved({chyba:"Smazani historie selhalo.",detail:chybaMazani.message},400);
        return odpoved({overeno:true,data:smazano});
      }
      if (jeOpravitPocet) {
        const {data:profil,error:chybaRole}=await admin.from("uzivatele").select("role").eq("user_id",userId).maybeSingle();
        if(chybaRole||profil?.role!=="vedeni")return odpoved({chyba:"Pristup pouze pro vedeni."},403);
        const {data:oprava,error:chybaOpravy}=await admin.rpc("operace_opravit_pocet",{...pocetParametry,p_upravil:userId});
        if(chybaOpravy)return odpoved({chyba:"Oprava poctu selhala.",detail:chybaOpravy.message},400);
        return odpoved({overeno:true,data:oprava});
      }
      if (jeUpravitCenyKg) {
        const {data:profil,error:chybaRole}=await admin.from("uzivatele").select("role").eq("user_id",userId).maybeSingle();
        if(chybaRole||profil?.role!=="vedeni")return odpoved({chyba:"Pristup pouze pro vedeni."},403);
        const {data:upraveno,error:chybaCeny}=await admin.rpc("operace_upravit_ceny_kg_doprava",{...cenyKgParametry,p_upravil:userId});
        if(chybaCeny)return odpoved({chyba:"Uprava cen selhala.",detail:chybaCeny.message},400);
        return odpoved({overeno:true,data:upraveno});
      }
      if (jeUpravitCenu) {
        const { data: profil, error: chybaRole } = await admin.from("uzivatele").select("role").eq("user_id",userId).maybeSingle();
        if (chybaRole || profil?.role !== "vedeni") return odpoved({chyba:"Pristup pouze pro vedeni."},403);
        const {data:upraveno,error:chybaCeny}=await admin.rpc("operace_upravit_cenu",cenaParametry);
        if(chybaCeny) return odpoved({chyba:"Uprava ceny selhala.",detail:chybaCeny.message},400);
        return odpoved({overeno:true,data:upraveno});
      }
      if (jeUpravitPruvodku) {
        const { data: profil, error: chybaRole } = await admin.from("uzivatele")
          .select("role").eq("user_id", userId).maybeSingle();
        if (chybaRole || profil?.role !== "vedeni") return odpoved({ chyba: "Pristup pouze pro vedeni." }, 403);

        const { data: upravena, error: chybaUpravy } = await admin.rpc("operace_upravit_pruvodku", upravaPruvodky);
        if (chybaUpravy) return odpoved({ chyba: "Uprava pruvodky selhala.", detail: chybaUpravy.message }, 400);
        return odpoved({ overeno: true, data: upravena });
      }
      if (jePridatPruvodku) {
        const { data: profil, error: chybaRole } = await admin.from("uzivatele")
          .select("role").eq("user_id", userId).maybeSingle();
        if (chybaRole || profil?.role !== "vedeni") return odpoved({ chyba: "Pristup pouze pro vedeni." }, 403);
        const { data: vlozena, error: chybaVlozeni } = await admin.rpc("operace_pridat_pruvodku", pridaniPruvodky);
        if (chybaVlozeni) return odpoved({ chyba: "Pridani pruvodky selhalo.", detail: chybaVlozeni.message }, 400);
        return odpoved({ overeno: true, data: vlozena });
      }
      if (jeArchivUpload) {
        const cesta = userId + "/" + archiv.nazev;
        const { data: podepsany, error: chybaUploadu } = await admin.storage
          .from("dodaci-listy").createSignedUploadUrl(cesta);
        if (chybaUploadu || !podepsany?.token) return odpoved({
          chyba: "Nelze pripravit archivaci fotografie.",
          detail: chybaUploadu?.message,
        }, 500);
        return odpoved({ overeno: true, verze: 17, data: {
          cesta, token: podepsany.token,
        } });
      }
      if (jeArchivSeznam) {
        const { data: vedeni, error: chybaRole } = await admin.from("uzivatele")
          .select("role").eq("user_id", userId).maybeSingle();
        if (chybaRole || vedeni?.role !== "vedeni") {
          return odpoved({ chyba: "Pristup k archivu je pouze pro vedeni." }, 403);
        }
        if (archivTyp !== "dodaci_list") {
          const {data:radky,error:chybaDb}=await admin.from("dokumenty_materialu")
            .select("material_id,typ,cesta,vytvoreno").eq("typ",archivTyp).order("vytvoreno",{ascending:false}).limit(1000);
          if (chybaDb) return odpoved({chyba:"Archiv dokumentu nelze nacist."},500);
          const seznam=[];
          for (const radek of radky || []) {
            const {data:odkaz}=await admin.storage.from(bucketProTyp(archivTyp)).createSignedUrl(radek.cesta,3600);
            if (odkaz?.signedUrl) seznam.push({cesta:radek.cesta,datum:radek.vytvoreno,url:odkaz.signedUrl,material_id:radek.material_id});
          }
          return odpoved({overeno:true,data:seznam});
        }
        const bucket = admin.storage.from("dodaci-listy");
        const soubory: { cesta: string; datum: string; url: string }[] = [];
        const slozky = [""];
        let kontrolovano = 0;
        while (slozky.length) {
          const slozka = slozky.shift()!;
          let offset = 0;
          while (true) {
            const { data: polozky, error: chybaSeznamu } = await bucket.list(slozka, {
              limit: 100, offset, sortBy: { column: "name", order: "asc" },
            });
            if (chybaSeznamu) return odpoved({
              chyba: "Nacteni archivu selhalo.", detail: chybaSeznamu.message,
            }, 500);
            const radky = polozky || [];
            for (const polozka of radky) {
              if (++kontrolovano > 10000) return odpoved({
                chyba: "Archiv je prilis rozsahly pro jedno nacteni.",
              }, 413);
              const cesta = slozka ? slozka + "/" + polozka.name : polozka.name;
              if (!polozka.id) {
                slozky.push(cesta);
              } else if ((polozka.metadata?.mimetype || "").startsWith("image/") ||
                  /\.(jpe?g|png|webp|heic|gif)$/i.test(polozka.name)) {
                const { data: odkaz, error: chybaOdkazu } =
                  await bucket.createSignedUrl(cesta, 3600);
                if (chybaOdkazu || !odkaz?.signedUrl) continue;
                soubory.push({
                  cesta, datum: polozka.created_at || polozka.updated_at || "",
                  url: odkaz.signedUrl,
                });
              }
            }
            if (radky.length < 100) break;
            offset += radky.length;
          }
        }
        return odpoved({ overeno: true, verze: 17, data: soubory });
      }
      if (jeSkenerJakost) {
        const { data: vysledek, error: chybaSkeneru } = await skladClient
          .rpc("skener_jakost", { vstupni_text: sj.vstupni_text });
        if (chybaSkeneru) return odpoved({
          chyba: "Rozpoznani jakosti selhalo.", detail: chybaSkeneru.message,
        }, 400);
        return odpoved({ overeno: true, verze: 16, data: vysledek });
      }
      if (jeCteniToleranciPrijmu) {
        let dotaz = skladClient.from("tolerance_rozmeru")
          .select("norma,vyrobni_zpusob,trida_tolerance,rozmer_od_mm,rozmer_do_mm,horni_odchylka_mm,dolni_odchylka_mm,skupina_slitiny")
          .eq("aktivni", true).eq("tvar", tol.tvar)
          .lt("rozmer_od_mm", tol.rozmer).gte("rozmer_do_mm", tol.rozmer);
        if (tol.kategorie) dotaz = dotaz.eq("kategorie", tol.kategorie);
        if (tol.trida) dotaz = dotaz.ilike("trida_tolerance", tol.trida);
        const { data: radky, error: chybaCteni } = await dotaz.limit(20);
        if (chybaCteni) return odpoved({
          chyba: "Nacteni toleranci selhalo.", detail: chybaCteni.message,
        }, 500);
        return odpoved({ overeno: true, verze: 15, data: radky });
      }
      if (jeCteniCiselnikuPrijmu) {
        if (cis.typ === "jakost" || cis.typ === "en_wnr") {
          const { data: radek, error: chybaCteni } = await skladClient
            .from("ciselnik_jakosti")
            .select("jakost,en_wnr,kategorie,hustota_kg_m3,hustota_typ")
            .eq(cis.typ, cis.hodnota).eq("aktivni", true)
            .limit(1).maybeSingle();
          if (chybaCteni) return odpoved({ chyba: "Nacteni jakosti selhalo.", detail: chybaCteni.message }, 500);
          return odpoved({ overeno: true, verze: 14, data: radek });
        }
        const { data: radek, error: chybaCteni } = await skladClient
          .from("hustoty_materialu").select("hustota_kg_m3")
          .eq("kategorie", cis.hodnota).eq("aktivni", true)
          .limit(1).maybeSingle();
        if (chybaCteni) return odpoved({ chyba: "Nacteni hustoty selhalo.", detail: chybaCteni.message }, 500);
        return odpoved({ overeno: true, verze: 14, data: radek });
      }
      if (jeVlozeniRawSkenu) {
        // Stejne vlozeni pod JWT zamestnance a puvodnim RLS jako dosud.
        // ID prideli databaze; vraci se pouze ID pro navazujici zpracovani.
        const { data: vlozeny, error: chybaVlozeni } = await skladClient
          .from("skeny_dodacich_listu")
          .insert(Object.fromEntries(rawKlice.map(k => [k, novyRaw[k]])))
          .select("id").single();
        if (chybaVlozeni) return odpoved({
          chyba: "Vlozeni RAW skenu selhalo.", detail: chybaVlozeni.message,
        }, 400);
        return odpoved({ overeno: true, verze: 13, data: vlozeny });
      }

      if (jeUlozeniPrijmu) {
        // Puvodni atomicka DB funkce zachovava zamykani skenu,
        // ochranu pred duplicitou, historii i vazbu na dodaci list.
        const { data: prijemId, error: chybaPrijmu } = await skladClient
          .rpc("sklad_bezpecny_rpc", { p_user_id: userId, p_operace: "prijem", p_parametry: {
            p_sken_id: prijem.p_sken_id,
            p_material: prijem.p_material,
            p_druh: prijem.p_druh,
            p_rozmer: prijem.p_rozmer,
            p_tavba: prijem.p_tavba,
            p_pocet: prijem.p_pocet,
          } });
        if (chybaPrijmu) return odpoved({
          chyba: "Ulozeni prijmu selhalo.", detail: chybaPrijmu.message,
        }, 400);
        return odpoved({ overeno: true, verze: 12, data: prijemId });
      }
      if (jeZpracovaniRawSkenu) {
        // Zachovava puvodni normalizaci, vypocet a navratovou strukturu RPC.
        // Volani pod JWT uzivatele respektuje stavajici RLS a opravneni.
        const { data: zpracovano, error: chybaSkenu } = await skladClient
          .rpc("zpracovat_raw_sken", { p_sken_id: rawParametry.p_sken_id });
        if (chybaSkenu) return odpoved({
          chyba: "Zpracovani skenu selhalo.", detail: chybaSkenu.message,
        }, 400);
        return odpoved({ overeno: true, verze: 11, data: zpracovano });
      }
      if (jeFifoVydej) {
        // Puvodni DB FIFO transakce, historie a rezervace zustavaji beze zmeny.
        // Volani pod JWT zamestnance zachovava auth.uid() a puvodni opravneni.
        const { data: vysledek, error: chybaFifo } = await skladClient
          .rpc("sklad_bezpecny_rpc", { p_user_id: userId, p_operace: "fifo", p_parametry: {
            p_material: fifo.p_material,
            p_druh: fifo.p_druh,
            p_rozmer: fifo.p_rozmer,
            p_tavba: fifo.p_tavba,
            p_delka_mm: fifo.p_delka_mm,
            p_pocet: fifo.p_pocet,
            p_objednavka: fifo.p_pruvodka,
            p_obsazeno: fifo.p_obsazeno,
          } });
        if (chybaFifo) return odpoved({
          chyba: "FIFO vydej selhal.", detail: chybaFifo.message,
        }, 400);
        return odpoved({ overeno: true, verze: 10, data: vysledek });
      }
      if (jeCteniVydeje) {
        // Pouze cteni pro formular vydeje; FIFO a rezervacni zapisy beze zmeny.
        // Dotazy se provadeji pod JWT prihlaseneho zamestnance a stavajicim RLS.
        const { data: stav, error: chybaStavu } = await skladClient
          .from("prijmy_materialu")
          .select("id, material, druh, rozmer, tavba, delka_mm, pocet_zbyva")
          .gt("pocet_zbyva", 0)
          .order("material", { ascending: true })
          .order("druh", { ascending: true })
          .order("rozmer", { ascending: true })
          .order("tavba", { ascending: true });
        if (chybaStavu) return odpoved({ chyba: "Nacteni skladu pro vydej selhalo.", detail: chybaStavu.message }, 500);
        const stavProVydej = (stav ?? []).map((r) => ({
          id: r.id,
          material: String(r.material ?? "").trim().toUpperCase(),
          druh: String(r.druh ?? "").trim(),
          rozmer: r.rozmer,
          tavba: String(r.tavba ?? "").trim().toUpperCase(),
          delka_mm: r.delka_mm,
          pocet: r.pocet_zbyva,
        }));
        const { data: rezervace, error: chybaRezervaci } = await skladClient
          .from("obsazene_pruvodky")
          .select("material, druh, rozmer, delka_mm, tavba, pruvodka, obsazeno")
          .gt("obsazeno", 0);
        if (chybaRezervaci) return odpoved({ chyba: "Nacteni rezervaci pro vydej selhalo.", detail: chybaRezervaci.message }, 500);
        return odpoved({ overeno: true, verze: 9, data: {
          stav: stavProVydej, rezervace: rezervace ?? [],
        } });
      }
      if (jeCteniGrafuCen) {
        // Vsechny parametry strankovani jsou zahrnuty v overenem ECDSA podpisu.
        const { data: profil, error: chybaRole } = await admin
          .from("uzivatele").select("role").eq("user_id", userId).maybeSingle();
        if (chybaRole) return odpoved({ chyba: "Nelze overit opravneni." }, 500);
        if (profil?.role !== "vedeni") return odpoved({ chyba: "Pristup pouze pro vedeni." }, 403);
        const { offset, limit } = parametryGrafu;
        const { data: zaznamy, error: chybaGrafu } = await skladClient
          .from("graf_cena")
          .select("cena_za_kg,datum_prijmu,material,druh,rozmer,en_wnr,dodavatel,cena_za_dopravu")
          .order("datum_prijmu", { ascending: true })
          .range(offset, offset + limit - 1);
        if (chybaGrafu) return odpoved({ chyba: "Nacteni grafu cen selhalo.", detail: chybaGrafu.message }, 500);
        return odpoved({ overeno: true, verze: 8, data: zaznamy ?? [] });
      }
      if (jeCteniStavuPodrobnejsi) {
        // Overeni role probiha az po kontrole prohlizece a kryptografickeho podpisu.
        const { data: profil, error: chybaRole } = await admin
          .from("uzivatele").select("role").eq("user_id", userId).maybeSingle();
        if (chybaRole) return odpoved({ chyba: "Nelze overit opravneni." }, 500);
        if (profil?.role !== "vedeni") return odpoved({ chyba: "Pristup pouze pro vedeni." }, 403);

        // Zachovavame puvodni RPC, RLS a presne sloupce pro rezervace i delky.
        const { data: stav, error: chybaStavu } = await skladClient
          .rpc("sklad_bezpecny_rpc", { p_user_id: userId, p_operace: "stav-podrobne" });
        if (chybaStavu) return odpoved({ chyba: "Nacteni podrobneho stavu selhalo.", detail: chybaStavu.message }, 500);
        const [rezervace, sklad] = await Promise.all([
          skladClient.from("obsazene_pruvodky")
            .select("material,druh,rozmer,delka_mm,tavba,pruvodka,obsazeno")
            .gt("obsazeno", 0).order("pruvodka", { ascending: true }),
          skladClient.from("prijmy_materialu")
            .select("id,delka_mm")
            .gt("pocet_zbyva", 0),
        ]);
        if (rezervace.error) return odpoved({ chyba: "Nacteni rezervaci selhalo.", detail: rezervace.error.message }, 500);
        if (sklad.error) return odpoved({ chyba: "Nacteni delek selhalo.", detail: sklad.error.message }, 500);
        return odpoved({
          overeno: true, verze: 7, data: {
            stav: stav ?? [],
            rezervace: rezervace.data ?? [],
            sklad: (sklad.data ?? []).map((r) => ({ material_id: r.id, delka_mm: r.delka_mm })),
          },
        });
      }
      if (jeCteniHistoriePodrobnejsi) {
        // Role se overuje na serveru az po kontrole schvaleneho prohlizece a podpisu.
        const { data: profil, error: chybaRole } = await admin
          .from("uzivatele").select("role").eq("user_id", userId).maybeSingle();
        if (chybaRole) return odpoved({ chyba: "Nelze overit opravneni." }, 500);
        if (profil?.role !== "vedeni") return odpoved({ chyba: "Pristup pouze pro vedeni." }, 403);
        // Puvodni RPC zachovava existujici kontrolu auth.uid() a strukturu dat.

        const { data: zaznamy, error: chybaHistorie } = await skladClient
          .rpc("sklad_bezpecny_rpc", { p_user_id: userId, p_operace: "historie-podrobne" });
        if (chybaHistorie) return odpoved({ chyba: "Nacteni podrobne historie selhalo.", detail: chybaHistorie.message }, 500);
        return odpoved({ overeno: true, verze: 6, data: zaznamy ?? [] });
      }
      if (jeCteniHistorie) {
        const { data: zaznamy, error: chybaHistorie } = await skladClient
          .from("web_historie")
          .select("id, datum, osobni_cislo, akce, material, druh, rozmer, tavba, pocet, pruvodka, smkh")
          .order("datum", { ascending: false })
          .order("id", { ascending: false });
        if (chybaHistorie) {
          return odpoved({ chyba: "Nacteni historie selhalo.", detail: chybaHistorie.message }, 500);
        }
        return odpoved({ overeno: true, verze: 4, data: zaznamy ?? [] });
      }

      const { data: polozky, error: chybaSkladu } = await skladClient
        .from("prijmy_materialu")
        .select("material, druh, rozmer, tavba, pocet_zbyva")
        .gt("pocet_zbyva", 0);
      if (chybaSkladu) return odpoved({ chyba: "Nacteni skladu selhalo.", detail: chybaSkladu.message }, 500);
      return odpoved({ overeno: true, verze: 4, data: (polozky ?? []).map((r) => ({ material: String(r.material ?? "").trim().toUpperCase(), druh: String(r.druh ?? "").trim(), rozmer: r.rozmer, tavba: String(r.tavba ?? "").trim().toUpperCase(), pocet: r.pocet_zbyva })) });
    } catch { return odpoved({ chyba: "Nelze overit podpis." }, 400); }
  } catch { return odpoved({ chyba: "Neplatny pozadavek." }, 400); }
});



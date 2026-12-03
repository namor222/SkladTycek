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
    const hodnoty = typeof parsed === "object" && parsed !== null ? Object.values(parsed) : [];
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

const validMachine = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9 ._-]{1,150}$/.test(value) && !value.includes("..");
const validFolder = (value: unknown, _machine: string): value is string =>
  typeof value === "string" && /^[0-9]{5}( O[0-9]{4})?$/.test(value);
const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
};
const decodeProgram = (value: unknown): Uint8Array | null => {
  if (typeof value !== "string" || value.length > 1398104 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  try {
    const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
    if (bytes.length < 2 || bytes.length > 1048576 || bytes.includes(0)) return null;
    return bytes;
  } catch { return null; }
};
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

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

    const authClient = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return odpoved({ chyba: "Neplatne prihlaseni." }, 401);
    const userId = authData.user.id;
    const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: zamestnanec, error: chybaZamestnance } = await admin
      .from("uzivatele").select("user_id").eq("user_id", userId).maybeSingle();
    if (chybaZamestnance) return odpoved({ chyba: "Nelze overit zamestnance." }, 500);
    if (!zamestnanec) return odpoved({ chyba: "Ucet neni zamestnanec." }, 403);

    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return odpoved({ chyba: "Neplatny pozadavek." }, 400);
    const data = body as Record<string, unknown>;
    const akce = data.akce;
    const params = data.parametry;
    const actions = ["seznam", "cisla", "nova_slozka", "archiv", "sada", "archivni_soubor", "nahrat_sadu", "nastavit_aktualni", "odstranit_verzi"];
    if (data.metoda !== "POST" || data.cesta !== "/functions/v1/programy-bezpecne" ||
      !actions.includes(String(akce))) return odpoved({ chyba: "Nepovolena operace." }, 403);
    if (akce === "seznam" ? params !== null : !params || typeof params !== "object" || Array.isArray(params)) {
      return odpoved({ chyba: "Neplatne parametry." }, 400);
    }
    if (!platnyVerejnyKlic(data.verejny_klic)) return odpoved({ chyba: "Neplatny verejny klic." }, 400);
    const verejnyKlic = { kty: "EC", crv: "P-256", x: data.verejny_klic.x, y: data.verejny_klic.y };
    const { data: prohlizec, error: chybaProhlizece } = await admin
      .from("schvalene_prohlizece").select("id, stav")
      .eq("user_id", userId).eq("verejny_klic", JSON.stringify(verejnyKlic)).maybeSingle();
    if (chybaProhlizece) return odpoved({ chyba: "Nelze overit prohlizec." }, 500);
    if (!prohlizec || prohlizec.stav !== "schvaleno") return odpoved({ chyba: "Prohlizec neni schvaleny." }, 403);
    if (typeof data.vyzva_id !== "string" || typeof data.podpis !== "string" || data.podpis.length !== 86) {
      return odpoved({ chyba: "Chybi podpis pozadavku." }, 400);
    }
    const podpis = dekodujBase64url(data.podpis);
    if (!podpis || podpis.length !== 64) return odpoved({ chyba: "Neplatny podpis." }, 400);
    const { data: spotrebovana, error: chybaVyzvy } = await admin.from("vyzvy_prohlizecu")
      .update({ pouzito: new Date().toISOString() }).eq("id", data.vyzva_id)
      .eq("user_id", userId).eq("prohlizec_id", prohlizec.id).is("pouzito", null)
      .gt("platnost_do", new Date().toISOString()).select("vyzva").maybeSingle();
    if (chybaVyzvy) return odpoved({ chyba: "Nelze overit vyzvu." }, 500);
    if (!spotrebovana) return odpoved({ chyba: "Vyzva vyprsela nebo byla pouzita." }, 403);

    const prikaz = JSON.stringify({ akce: data.akce, metoda: data.metoda, cesta: data.cesta, parametry: data.parametry });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(prikaz));
    const otisk = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const zprava = spotrebovana.vyzva + ":programy-bezpecne:v2:" + otisk;
    try {
      const klic = await crypto.subtle.importKey("jwk", { ...verejnyKlic, ext: true, key_ops: ["verify"] },
        { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, klic, podpis, new TextEncoder().encode(zprava))) {
        return odpoved({ chyba: "Nespravny podpis." }, 403);
      }
      const { data: profil, error: roleError } = await admin.from("uzivatele").select("role").eq("user_id", userId).maybeSingle();
      if (roleError || !["vedeni", "technologie"].includes(profil?.role ?? "")) return odpoved({ chyba: "Pouze vedeni nebo technologie." }, 403);
      const bucket = admin.storage.from("programy");
      if (akce === "seznam") {
        const { data: rows, error } = await admin.from("programy_slozky")
          .select("nazev,poradi").order("poradi").order("nazev").limit(100);
        if (error) return odpoved({ chyba: "Nelze nacist stroje." }, 500);
        return odpoved({ overeno: true, data: rows });
      }

      const p = params as Record<string, unknown>;
      if (!validMachine(p.slozka) || !["JSL 20","JSL 32","KMX"].includes(p.slozka)) return odpoved({ chyba: "Neplatny stroj." }, 400);
      const machine = p.slozka;
      const folderTable = ({ "JSL 20": "programy_JSL_20", "JSL 32": "programy_JSL_32", "KMX": "programy_KMX" } as Record<string, string>)[machine];
      const isJsl32Folder = (value: unknown): value is string => validFolder(value, machine);

      if (akce === "nova_slozka") {
        if (!isJsl32Folder(p.cislo)) {
          return odpoved({ chyba: "Zadejte slozku ve formatu 22026 O0112 nebo petimistne cislo." }, 400);
        }
        const { error } = await admin.from(folderTable).insert({ cislo: p.cislo });
        if (error) return odpoved({ chyba: error.code === "23505" ? "Slozka jiz existuje." : "Slozku nelze vytvorit." }, 409);
        return odpoved({ overeno: true });
      }
      if (akce === "cisla") {
        const { data: rows, error } = await admin.from(folderTable).select("cislo").order("cislo");
        if (error) return odpoved({ chyba: "Nelze nacist slozky programu." }, 500);
        return odpoved({ overeno: true, data: (rows ?? []).map(row => row.cislo) });
      }
      if (!isJsl32Folder(p.cislo)) {
        return odpoved({ chyba: "Neplatna slozka programu." }, 400);
      }
      const cislo = p.cislo;
      const { data: folder, error: folderError } = await admin.from(folderTable)
        .select("cislo").eq("cislo", cislo).maybeSingle();
      if (folderError || !folder) return odpoved({ chyba: "Slozka programu neexistuje." }, 404);

      const { data: versions, error: versionsError } = await admin.from("programy_archiv")
        .select("id,verze,aktualni,testovaci,vytvoreno,hlavni_soubor,protivreteno_soubor")
        .eq("stroj", machine).eq("slozka", cislo).order("verze", { ascending: false });
      if (versionsError) return odpoved({ chyba: "Nelze nacist archiv programu." }, 500);
      const list = versions ?? [];

      if (akce === "archiv") return odpoved({ overeno: true, data: list });
      if (akce === "sada") {
        const current = list.find(row => row.aktualni);
        if (!current) return odpoved({ overeno: true, data: null });
        const paths = [
          { nazev: current.hlavni_soubor, cesta: machine + "/" + cislo + "/" + String(current.verze).padStart(2, "0") + "/" + current.hlavni_soubor },
          { nazev: current.protivreteno_soubor, cesta: machine + "/" + cislo + "/" + String(current.verze).padStart(2, "0") + "/" + current.protivreteno_soubor },
        ];
        const docs = [];
        for (const file of paths) {
          const { data: blob, error } = await bucket.download(file.cesta);
          if (error || !blob) return odpoved({ chyba: "Program nelze nacist ze Storage." }, 404);
          docs.push({ nazev: file.nazev, base64: encodeBase64(new Uint8Array(await blob.arrayBuffer())) });
        }
        return odpoved({ overeno: true, data: { id: current.id, verze: current.verze, soubory: docs } });
      }
      if (akce === "archivni_soubor") {
        if (!validId(p.id) || !["hlavni", "protivreteno"].includes(String(p.cast))) return odpoved({ chyba: "Neplatny dokument." }, 400);
        const row = list.find(item => item.id === p.id);
        if (!row) return odpoved({ chyba: "Verze programu neexistuje." }, 404);
        const nazev = p.cast === "hlavni" ? row.hlavni_soubor : row.protivreteno_soubor;
        const path = machine + "/" + cislo + "/" + String(row.verze).padStart(2, "0") + "/" + nazev;
        const { data: blob, error } = await bucket.download(path);
        if (error || !blob) return odpoved({ chyba: "Program nelze stahnout." }, 404);
        return odpoved({ overeno: true, data: { nazev, base64: encodeBase64(new Uint8Array(await blob.arrayBuffer())) } });
      }
      if (akce === "nahrat_sadu") {
        const code = cislo.match(/ O([0-9]{4})$/)?.[1];
        const programCode = code ? "O" + code : (typeof p.program === "string" && /^O[0-9]{4}$/.test(p.program) ? p.program : null);
        if (p.testovaci !== undefined && typeof p.testovaci !== "boolean") return odpoved({ chyba: "Neplatný režim nahrání." }, 400);
        const testovaci = p.testovaci === true;
        const mainBytes = decodeProgram(p.hlavni_base64);
        const counterBytes = decodeProgram(p.protivreteno_base64);
        if (!programCode || !mainBytes || !counterBytes) {
          return odpoved({ chyba: "Nahrajte dva platne textove NC programy do 1 MB kazdy." }, 400);
        }
        const { data: previousRows, error: previousError } = await admin.from("programy_archiv")
          .select("id,verze,aktualni").eq("stroj", machine).eq("slozka", cislo).order("verze", { ascending: false });
        if (previousError) return odpoved({ chyba: "Nelze zjistit dalsi verzi." }, 500);
        const rows = previousRows ?? [];
        const verze = (rows[0]?.verze ?? 0) + 1;
        const hlavni = programCode;
        const protivreteno = programCode + ".P-2";
        const basePath = machine + "/" + cislo + "/" + String(verze).padStart(2, "0") + "/";
        const mainPath = basePath + hlavni;
        const counterPath = basePath + protivreteno;
        const { error: mainError } = await bucket.upload(mainPath, mainBytes, { contentType: "text/plain", upsert: false, cacheControl: "0" });
        if (mainError) return odpoved({ chyba: "Hlavni program se nepodarilo nahrat." }, 409);
        const { error: counterError } = await bucket.upload(counterPath, counterBytes, { contentType: "text/plain", upsert: false, cacheControl: "0" });
        if (counterError) {
          await bucket.remove([mainPath]);
          return odpoved({ chyba: "Program protivretena se nepodarilo nahrat." }, 409);
        }
        const priorCurrent = testovaci ? null : rows.find(row => row.aktualni);
        if (priorCurrent) {
          const { error } = await admin.from("programy_archiv").update({ aktualni: false }).eq("id", priorCurrent.id);
          if (error) {
            await bucket.remove([mainPath, counterPath]);
            return odpoved({ chyba: "Stavajici aktivni verzi se nepodarilo archivovat." }, 500);
          }
        }
        const { data: inserted, error: insertError } = await admin.from("programy_archiv").insert({
          stroj: machine, slozka: cislo, verze, hlavni_soubor: hlavni, protivreteno_soubor: protivreteno, aktualni: !testovaci, testovaci
        }).select("id").single();
        if (insertError) {
          if (priorCurrent) await admin.from("programy_archiv").update({ aktualni: true }).eq("id", priorCurrent.id);
          await bucket.remove([mainPath, counterPath]);
          return odpoved({ chyba: "Verzi programu se nepodarilo zapsat do archivu." }, 500);
        }
        return odpoved({ overeno: true, data: { id: inserted.id, verze } });
      }
      if (akce === "nastavit_aktualni") {
        if (!validId(p.id) || !list.some(row => row.id === p.id && !row.testovaci)) return odpoved({ chyba: "Vybraná běžná verze neexistuje; testovací verzi nelze nastavit jako aktivní." }, 404);
        const { error: clearError } = await admin.from("programy_archiv").update({ aktualni: false })
          .eq("stroj", machine).eq("slozka", cislo);
        if (clearError) return odpoved({ chyba: "Aktualni verzi se nepodarilo zmenit." }, 500);
        const { error } = await admin.from("programy_archiv").update({ aktualni: true }).eq("id", p.id);
        if (error) return odpoved({ chyba: "Verzi se nepodarilo nastavit jako aktualni." }, 500);
        return odpoved({ overeno: true });
      }
      if (akce === "odstranit_verzi") {
        if (!validId(p.id)) return odpoved({ chyba: "Neplatna verze." }, 400);
        const row = list.find(item => item.id === p.id);
        if (!row) return odpoved({ chyba: "Verze programu neexistuje." }, 404);
        const basePath = machine + "/" + cislo + "/" + String(row.verze).padStart(2, "0") + "/";
        const { error: removeError } = await bucket.remove([basePath + row.hlavni_soubor, basePath + row.protivreteno_soubor]);
        if (removeError) return odpoved({ chyba: "Soubory nelze odstranit ze Storage." }, 500);
        const { error: deleteError } = await admin.from("programy_archiv").delete().eq("id", row.id);
        if (deleteError) return odpoved({ chyba: "Zaznam verze se nepodarilo odstranit." }, 500);
        if (row.aktualni) {
          const next = list.filter(item => item.id !== row.id && !item.testovaci).sort((a, b) => b.verze - a.verze)[0];
          if (next) {
            const { error: clearError } = await admin.from("programy_archiv").update({ aktualni: false })
              .eq("stroj", machine).eq("slozka", cislo);
            if (clearError) return odpoved({ chyba: "Dokument byl smazan, ale nelze obnovit aktualni verzi." }, 500);
            const { error: currentError } = await admin.from("programy_archiv").update({ aktualni: true }).eq("id", next.id);
            if (currentError) return odpoved({ chyba: "Dokument byl smazan, ale nelze obnovit aktualni verzi." }, 500);
          }
        }
        return odpoved({ overeno: true });
      }
      return odpoved({ chyba: "Nepovolena operace." }, 403);
    } catch { return odpoved({ chyba: "Operace selhala." }, 400); }
  } catch { return odpoved({ chyba: "Neplatny pozadavek." }, 400); }
});

import { createClient } from "npm:@supabase/supabase-js@2";

const FUNCTION = "sestavy-bezpecne";
const ORIGIN = "https://interni.kovohladil.cz";
const CORS = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
const MACHINES = ["JSL 20", "JSL 32", "KMX"] as const;
const TYPES = ["vykresy", "serizovaci-listy", "postupy", "programy", "nastroje", "doplnkove"] as const;
type ResourceType = typeof TYPES[number];

function odpoved(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}
function nactiKlic(nazev: string, prefix: string): string | null {
  try {
    const raw = Deno.env.get(nazev);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const values = typeof parsed === "object" && parsed !== null ? Object.values(parsed) : [];
    for (const item of values) {
      if (typeof item === "string" && item.startsWith(prefix)) return item;
      if (typeof item === "object" && item !== null) {
        const obj = item as Record<string, unknown>;
        for (const key of ["api_key", "key"]) if (typeof obj[key] === "string" && (obj[key] as string).startsWith(prefix)) return obj[key] as string;
      }
    }
    return null;
  } catch { return null; }
}
function validKey(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const key = value as Record<string, unknown>;
  return key.kty === "EC" && key.crv === "P-256" &&
    typeof key.x === "string" && /^[A-Za-z0-9_-]{43}$/.test(key.x) &&
    typeof key.y === "string" && /^[A-Za-z0-9_-]{43}$/.test(key.y);
}
function decodeBase64url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const bin = atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "="));
    return Uint8Array.from(bin, char => char.charCodeAt(0));
  } catch { return null; }
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function validMachine(value: unknown): value is typeof MACHINES[number] {
  return typeof value === "string" && MACHINES.includes(value as typeof MACHINES[number]);
}
function validType(value: unknown): value is ResourceType {
  return typeof value === "string" && TYPES.includes(value as ResourceType);
}
function exactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  return Object.keys(value).sort().join(",") === [...expected].sort().join(",");
}
function cleanText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

async function signedUrl(admin: ReturnType<typeof createClient>, bucketName: string, path: string) {
  const { data, error } = await admin.storage.from(bucketName).createSignedUrl(path, 600);
  return error ? null : data?.signedUrl ?? null;
}

async function catalog(admin: ReturnType<typeof createClient>, machine: string, type: ResourceType) {
  if (type === "vykresy" || type === "serizovaci-listy" || type === "postupy") {
    let query = admin.from("technicka_dokumentace_verze")
      .select("id,cislo,nazev,verze,revize,nahrano_at,stav")
      .eq("typ", type).order("cislo").order("verze", { ascending: false }).limit(2000);
    query = type === "vykresy" ? query.is("stroj", null).eq("stav", "aktualni")
      : type === "serizovaci-listy" ? query.eq("stroj", machine).in("stav", ["aktualni", "test"])
      : query.eq("stroj", machine).eq("stav", "aktualni");
    const { data, error } = await query;
    if (error) throw new Error("Katalog dokumentů nelze načíst.");
    const unique = new Map<string, Record<string, unknown>>();
    for (const row of data ?? []) {
      if (row.stav === "test") unique.set("test:" + row.id, { klic: "test:" + row.id, nazev: row.cislo, soubor: row.nazev, verze: row.verze, revize: row.revize, testovaci: true });
      else if (!unique.has(row.cislo)) unique.set(row.cislo, { klic: row.cislo, nazev: row.cislo, soubor: row.nazev, verze: row.verze, revize: row.revize, testovaci: false });
    }
    return [...unique.values()];
  }
  if (type === "programy") {
    const { data, error } = await admin.from("programy_archiv")
      .select("id,slozka,verze,hlavni_soubor,protivreteno_soubor,testovaci").eq("stroj", machine)
      .or("aktualni.eq.true,testovaci.eq.true").order("slozka").order("verze", { ascending: false }).limit(1000);
    if (error) throw new Error("Katalog programů nelze načíst.");
    return (data ?? []).map(row => row.testovaci
      ? ({ klic: "test:" + row.id, nazev: row.slozka, verze: row.verze, hlavni: row.hlavni_soubor, protivreteno: row.protivreteno_soubor, testovaci: true })
      : ({ klic: row.slozka, nazev: row.slozka, verze: row.verze, hlavni: row.hlavni_soubor, protivreteno: row.protivreteno_soubor, testovaci: false }));
  }
  if (type === "doplnkove") {
    const { data, error } = await admin.from("doplnkove_slozky").select("nazev").order("poradi").limit(500);
    if (error) throw new Error("Katalog doplňkových složek nelze načíst.");
    return (data ?? []).map(row => ({ klic: row.nazev, nazev: row.nazev, soubor: null }));
  }
  const { data, error } = await admin.from("nastroje_slozky").select("id,nazev,parent_id,typ")
    .eq("typ", "produkt").order("poradi").order("nazev").limit(1000);
  if (error) throw new Error("Katalog nástrojů nelze načíst.");
  const all = await admin.from("nastroje_slozky").select("id,nazev,parent_id").limit(2000);
  if (all.error) throw new Error("Složky nástrojů nelze načíst.");
  const byId = new Map((all.data ?? []).map(row => [row.id, row]));
  return (data ?? []).map(row => {
    const parents: string[] = [];
    let parent = row.parent_id ? byId.get(row.parent_id) : null;
    let depth = 0;
    while (parent && depth++ < 10) { parents.unshift(parent.nazev); parent = parent.parent_id ? byId.get(parent.parent_id) : null; }
    return { klic: row.id, nazev: [...parents, row.nazev].join(" / ") };
  });
}

async function resolveResource(admin: ReturnType<typeof createClient>, machine: string, item: Record<string, unknown>) {
  const type = item.typ as ResourceType;
  const key = String(item.zdroj_klic);
  if (type === "vykresy" || type === "serizovaci-listy" || type === "postupy") {
    if (type === "serizovaci-listy" && key.startsWith("test:")) {
      const testId = key.slice(5);
      if (!isUuid(testId)) return { dostupny: false, testovaci: true, nazev: "Neplatný testovací list", odkazy: [] };
      const { data, error } = await admin.from("technicka_dokumentace_verze").select("id,cislo,nazev,storage_path,verze,revize,nahrano_at")
        .eq("id", testId).eq("typ", type).eq("stroj", machine).eq("stav", "test").maybeSingle();
      if (error) throw new Error("Testovací seřizovací list nelze načíst.");
      if (!data) return { dostupny: false, testovaci: true, nazev: key, odkazy: [] };
      const bucketName = "serizovaci-listy";
      const url = await signedUrl(admin, bucketName, data.storage_path);
      return { dostupny: !!url, testovaci: true, nazev: data.nazev, verze: data.verze, revize: data.revize,
        nahrano_at: data.nahrano_at, odkazy: url ? [{ nazev: data.nazev, url }] : [] };
    }
    let query = admin.from("technicka_dokumentace_verze").select("cislo,nazev,storage_path,verze,revize,nahrano_at")
      .eq("typ", type).eq("cislo", key).eq("stav", "aktualni").order("verze", { ascending: false }).limit(1);
    query = type === "vykresy" ? query.is("stroj", null) : query.eq("stroj", machine);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error("Dokument nelze načíst.");
    if (!data) return { dostupny: false, nazev: key, odkazy: [] };
    const bucket = type === "vykresy" ? "vykresy" : type === "serizovaci-listy" ? "serizovaci-listy" : "postupy";
    const url = await signedUrl(admin, bucket, data.storage_path);
    return { dostupny: !!url, nazev: data.nazev, verze: data.verze, revize: data.revize,
      nahrano_at: data.nahrano_at, odkazy: url ? [{ nazev: data.nazev, url }] : [] };
  }
  if (type === "programy") {
    if (key.startsWith("test:")) {
      const testId = key.slice(5);
      if (!isUuid(testId)) return { dostupny: false, testovaci: true, nazev: "Neplatná testovací verze", odkazy: [] };
      const { data, error } = await admin.from("programy_archiv").select("id,slozka,verze,hlavni_soubor,protivreteno_soubor,vytvoreno")
        .eq("id", testId).eq("stroj", machine).eq("testovaci", true).maybeSingle();
      if (error) throw new Error("Testovací program nelze načíst.");
      if (!data) return { dostupny: false, testovaci: true, nazev: key, odkazy: [] };
      const prefix = `${machine}/${data.slozka}/${String(data.verze).padStart(2, "0")}/`;
      const odkazy = [];
      for (const nazev of [data.hlavni_soubor, data.protivreteno_soubor]) {
        const url = await signedUrl(admin, "programy", prefix + nazev);
        if (url) odkazy.push({ nazev, url });
      }
      return { dostupny: odkazy.length === 2, testovaci: true, nazev: data.slozka, verze: data.verze, nahrano_at: data.vytvoreno, odkazy };
    }
    const { data, error } = await admin.from("programy_archiv").select("verze,hlavni_soubor,protivreteno_soubor,vytvoreno")
      .eq("stroj", machine).eq("slozka", key).eq("aktualni", true).maybeSingle();
    if (error) throw new Error("Program nelze načíst.");
    if (!data) return { dostupny: false, nazev: key, odkazy: [] };
    const prefix = `${machine}/${key}/${String(data.verze).padStart(2, "0")}/`;
    const files = [data.hlavni_soubor, data.protivreteno_soubor];
    const odkazy = [];
    for (const nazev of files) {
      const url = await signedUrl(admin, "programy", prefix + nazev);
      if (url) odkazy.push({ nazev, url });
    }
    return { dostupny: odkazy.length === 2, nazev: key, verze: data.verze, nahrano_at: data.vytvoreno, odkazy };
  }
  if (type === "nastroje") {
    if (!isUuid(key)) return { dostupny: false, nazev: "Neplatná položka", odkazy: [] };
    const { data, error } = await admin.from("nastroje_slozky").select("nazev,foto_path,foto_mime,foto_nahrano_at")
      .eq("id", key).eq("typ", "produkt").maybeSingle();
    if (error) throw new Error("Nástroj nelze načíst.");
    if (!data) return { dostupny: false, nazev: key, odkazy: [] };
    const url = data.foto_path ? await signedUrl(admin, "nastroje", data.foto_path) : null;
    return { dostupny: !!url, nazev: data.nazev, nahrano_at: data.foto_nahrano_at,
      odkazy: url ? [{ nazev: "Fotografie nástroje", url, mime: data.foto_mime }] : [] };
  }
  const { data, error } = await admin.from("doplnkove_slozky").select("nazev").eq("nazev", key).maybeSingle();
  if (error) throw new Error("Doplňková složka nelze načíst.");
  return data ? { dostupny: false, nazev: data.nazev, poznamka: "Ve složce zatím nejsou připojené soubory.", odkazy: [] }
    : { dostupny: false, nazev: key, odkazy: [] };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return odpoved({ chyba: "Nepovolená metoda." }, 405);
  if (req.headers.get("Origin") !== ORIGIN) return odpoved({ chyba: "Nepovolený původ." }, 403);
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return odpoved({ chyba: "Chybí přihlášení." }, 401);
    const token = authHeader.slice(7).trim();
    const url = Deno.env.get("SUPABASE_URL");
    const publishableKey = nactiKlic("SUPABASE_PUBLISHABLE_KEYS", "sb_publishable_");
    const secretKey = nactiKlic("SUPABASE_SECRET_KEYS", "sb_secret_");
    if (!url || !publishableKey || !secretKey) return odpoved({ chyba: "Chybí konfigurace serveru." }, 500);
    const authClient = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authError } = await authClient.auth.getUser(token);
    if (authError || !auth.user) return odpoved({ chyba: "Neplatné přihlášení." }, 401);
    const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: profile, error: profileError } = await admin.from("uzivatele").select("role")
      .eq("user_id", auth.user.id).maybeSingle();
    if (profileError) return odpoved({ chyba: "Nelze ověřit oprávnění." }, 500);
    if (!["vedeni", "technologie"].includes(profile?.role ?? "")) return odpoved({ chyba: "Přístup mají pouze vedení a technologie." }, 403);

    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return odpoved({ chyba: "Neplatný požadavek." }, 400);
    const d = body as Record<string, unknown>;
    const action = d.akce;
    const p = d.parametry;
    const actions = ["seznam", "katalog", "detail", "vytvorit", "upravit", "odstranit", "pridat_polozku", "odebrat_polozku"];
    if (d.metoda !== "POST" || d.cesta !== `/functions/v1/${FUNCTION}` || !actions.includes(String(action))) return odpoved({ chyba: "Nepovolená operace." }, 403);
    if (action === "seznam" ? p !== null : !p || typeof p !== "object" || Array.isArray(p)) return odpoved({ chyba: "Neplatné parametry." }, 400);
    if (!validKey(d.verejny_klic)) return odpoved({ chyba: "Neplatný veřejný klíč." }, 400);
    const publicKey = { kty: "EC", crv: "P-256", x: d.verejny_klic.x, y: d.verejny_klic.y };
    const { data: browser, error: browserError } = await admin.from("schvalene_prohlizece").select("id,stav")
      .eq("user_id", auth.user.id).eq("verejny_klic", JSON.stringify(publicKey)).maybeSingle();
    if (browserError) return odpoved({ chyba: "Nelze ověřit schválený prohlížeč." }, 500);
    if (!browser || browser.stav !== "schvaleno") return odpoved({ chyba: "Prohlížeč není schválený." }, 403);
    if (typeof d.vyzva_id !== "string" || typeof d.podpis !== "string" || d.podpis.length !== 86) return odpoved({ chyba: "Chybí podpis požadavku." }, 400);
    const signature = decodeBase64url(d.podpis);
    if (!signature || signature.length !== 64) return odpoved({ chyba: "Neplatný podpis." }, 400);
    const { data: challenge, error: challengeError } = await admin.from("vyzvy_prohlizecu")
      .update({ pouzito: new Date().toISOString() }).eq("id", d.vyzva_id).eq("user_id", auth.user.id)
      .eq("prohlizec_id", browser.id).is("pouzito", null).gt("platnost_do", new Date().toISOString())
      .select("vyzva").maybeSingle();
    if (challengeError) return odpoved({ chyba: "Nelze ověřit výzvu." }, 500);
    if (!challenge) return odpoved({ chyba: "Výzva vypršela nebo byla použita." }, 403);
    const command = JSON.stringify({ akce: d.akce, metoda: d.metoda, cesta: d.cesta, parametry: d.parametry });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(command));
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    const signedMessage = `${challenge.vyzva}:${FUNCTION}:v1:${hash}`;
    try {
      const key = await crypto.subtle.importKey("jwk", { ...publicKey, ext: true, key_ops: ["verify"] },
        { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, new TextEncoder().encode(signedMessage))) {
        return odpoved({ chyba: "Nesprávný podpis." }, 403);
      }
    } catch { return odpoved({ chyba: "Nesprávný podpis." }, 403); }

    const param = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    if (action === "seznam") {
      const { data, error } = await admin.from("technologicke_sestavy").select("id,stroj,cislo,nazev,poznamka,upraveno_at")
        .order("stroj").order("cislo").limit(1000);
      if (error) return odpoved({ chyba: "Sestavy nelze načíst." }, 500);
      return odpoved({ overeno: true, data });
    }
    if (action === "katalog") {
      if (!exactKeys(param, ["stroj", "typ"]) || !validMachine(param.stroj) || !validType(param.typ)) return odpoved({ chyba: "Neplatný katalog." }, 400);
      return odpoved({ overeno: true, data: await catalog(admin, param.stroj, param.typ) });
    }
    if (action === "vytvorit") {
      if (!exactKeys(param, ["stroj", "cislo", "nazev", "poznamka"]) || !validMachine(param.stroj) ||
        typeof param.cislo !== "string" || !/^[0-9]{5}$/.test(param.cislo) ||
        !cleanText(param.nazev, 120) || !cleanText(param.poznamka, 2000)) return odpoved({ chyba: "Zkontrolujte stroj, číslo výrobku a texty." }, 400);
      const { data, error } = await admin.from("technologicke_sestavy").insert({ stroj: param.stroj, cislo: param.cislo,
        nazev: param.nazev.trim(), poznamka: param.poznamka.trim(), vytvoril: auth.user.id })
        .select("id,stroj,cislo,nazev,poznamka,upraveno_at").maybeSingle();
      if (error) return odpoved({ chyba: error.code === "23505" ? "Sestava pro tento stroj a výrobek již existuje." : "Sestavu nelze vytvořit." }, error.code === "23505" ? 409 : 500);
      return odpoved({ overeno: true, data });
    }
    if (action === "upravit") {
      if (!exactKeys(param, ["id", "nazev", "poznamka"]) || !isUuid(param.id) || !cleanText(param.nazev, 120) || !cleanText(param.poznamka, 2000)) return odpoved({ chyba: "Neplatné údaje sestavy." }, 400);
      const { data, error } = await admin.from("technologicke_sestavy").update({ nazev: param.nazev.trim(), poznamka: param.poznamka.trim(), upraveno_at: new Date().toISOString() })
        .eq("id", param.id).select("id,stroj,cislo,nazev,poznamka,upraveno_at").maybeSingle();
      if (error || !data) return odpoved({ chyba: "Sestavu nelze upravit." }, 404);
      return odpoved({ overeno: true, data });
    }
    if (action === "odstranit") {
      if (!exactKeys(param, ["id"]) || !isUuid(param.id)) return odpoved({ chyba: "Neplatná sestava." }, 400);
      const { data, error } = await admin.from("technologicke_sestavy").delete().eq("id", param.id).select("id").maybeSingle();
      if (error || !data) return odpoved({ chyba: "Sestavu nelze odstranit." }, 404);
      return odpoved({ overeno: true });
    }
    if (action === "pridat_polozku") {
      if (!exactKeys(param, ["sestava_id", "typ", "zdroj_klic", "poznamka"]) || !isUuid(param.sestava_id) ||
        !validType(param.typ) || typeof param.zdroj_klic !== "string" || param.zdroj_klic.length > 180 ||
        !cleanText(param.poznamka, 1000)) return odpoved({ chyba: "Neplatná položka sestavy." }, 400);
      const { data: plan, error: planError } = await admin.from("technologicke_sestavy").select("id,stroj")
        .eq("id", param.sestava_id).maybeSingle();
      if (planError || !plan) return odpoved({ chyba: "Sestava neexistuje." }, 404);
      const options = await catalog(admin, plan.stroj, param.typ);
      if (!options.some(option => option.klic === param.zdroj_klic)) return odpoved({ chyba: "Vybraný podklad není dostupný pro tento stroj." }, 404);
      const { error } = await admin.from("technologicke_sestavy_polozky").insert({ sestava_id: param.sestava_id,
        typ: param.typ, zdroj_klic: param.zdroj_klic, poznamka: param.poznamka.trim() });
      if (error) return odpoved({ chyba: error.code === "23505" ? "Tento podklad už sestava obsahuje." : "Podklad nelze přidat." }, error.code === "23505" ? 409 : 500);
      return odpoved({ overeno: true });
    }
    if (action === "odebrat_polozku") {
      if (!exactKeys(param, ["id"]) || !isUuid(param.id)) return odpoved({ chyba: "Neplatná položka." }, 400);
      const { data, error } = await admin.from("technologicke_sestavy_polozky").delete().eq("id", param.id).select("id").maybeSingle();
      if (error || !data) return odpoved({ chyba: "Položku nelze odebrat." }, 404);
      return odpoved({ overeno: true });
    }
    if (action === "detail") {
      if (!exactKeys(param, ["id"]) || !isUuid(param.id)) return odpoved({ chyba: "Neplatná sestava." }, 400);
      const { data: plan, error: planError } = await admin.from("technologicke_sestavy").select("id,stroj,cislo,nazev,poznamka,upraveno_at")
        .eq("id", param.id).maybeSingle();
      if (planError || !plan) return odpoved({ chyba: "Sestava nebyla nalezena." }, 404);
      const { data: rows, error: rowsError } = await admin.from("technologicke_sestavy_polozky")
        .select("id,typ,zdroj_klic,poznamka,poradi").eq("sestava_id", plan.id).order("poradi").order("vytvoreno_at");
      if (rowsError) return odpoved({ chyba: "Položky sestavy nelze načíst." }, 500);
      const data = [];
      for (const row of rows ?? []) data.push({ ...row, resource: await resolveResource(admin, plan.stroj, row) });
      return odpoved({ overeno: true, data: { ...plan, polozky: data } });
    }
    return odpoved({ chyba: "Nepovolená operace." }, 403);
  } catch (error) {
    console.error("Sestavy: požadavek selhal", error);
    return odpoved({ chyba: error instanceof Error ? error.message : "Operace se sestavou selhala." }, 400);
  }
});


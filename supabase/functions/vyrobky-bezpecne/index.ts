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

function presnaPole(obj: Record<string, unknown>, pole: string[]): boolean {
  return Object.keys(obj).length === pole.length && pole.every(k => Object.prototype.hasOwnProperty.call(obj, k));
}

function platneParametry(akce: string, hodnota: unknown): boolean {
  if (akce === "cteni") return hodnota === null;
  if (!hodnota || typeof hodnota !== "object" || Array.isArray(hodnota)) return false;
  const p = hodnota as Record<string, unknown>;
  const text = (v: unknown, max: number, prazdny = false) =>
    typeof v === "string" && v.length <= max && (prazdny || v.trim().length > 0);
  const optionalText = (v: unknown, max: number) => v === null || text(v, max);
  if (akce === "sarze-nova") {
    return presnaPole(p, ["vyrobek", "pocet", "zakazka", "poznamka"]) &&
      text(p.vyrobek, 60) && /^[A-Za-z0-9][A-Za-z0-9 _./-]{0,59}$/.test(p.vyrobek) &&
      Number.isSafeInteger(p.pocet) && Number(p.pocet) > 0 && Number(p.pocet) <= 100000000 &&
      optionalText(p.zakazka, 120) && optionalText(p.poznamka, 1000);
  }
  if (akce === "pohyb") {
    return presnaPole(p, ["sarze_id", "akce", "operace", "pocet", "cil", "poznamka"]) &&
      Number.isSafeInteger(p.sarze_id) && Number(p.sarze_id) > 0 &&
      ["interni", "odeslat", "vratit", "kontrola", "schvalit", "neshoda", "expedovat"].includes(String(p.akce)) &&
      optionalText(p.operace, 120) &&
      Number.isSafeInteger(p.pocet) && Number(p.pocet) > 0 && Number(p.pocet) <= 100000000 &&
      (p.akce === "vratit" ? (p.cil === "u_firmy" || p.cil === "ke_kontrole") : p.cil === null) &&
      optionalText(p.poznamka, 1000);
  }
  return false;
}

async function vsechnyRadky(admin: ReturnType<typeof createClient>, tabulka: string, razeni: string) {
  const radky: Record<string, unknown>[] = [];
  for (let offset = 0; offset < 20000; offset += 500) {
    const { data, error } = await admin.from(tabulka).select("*").order(razeni, { ascending: false }).range(offset, offset + 499);
    if (error) throw new Error("Některá část skladu výrobků se nepodařila načíst.");
    radky.push(...(data ?? []));
    if (!data || data.length < 500) return radky;
  }
  throw new Error("Historie skladu výrobků přesáhla limit jednoho načtení.");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return odpoved({ chyba: "Nepovolená metoda." }, 405);
  if (req.headers.get("Origin") !== "https://interni.kovohladil.cz") return odpoved({ chyba: "Nepovolený původ." }, 403);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return odpoved({ chyba: "Chybí přihlášení." }, 401);
    const token = authHeader.slice(7).trim();
    const url = Deno.env.get("SUPABASE_URL");
    const publishableKey = nactiKlic("SUPABASE_PUBLISHABLE_KEYS", "sb_publishable_");
    const secretKey = nactiKlic("SUPABASE_SECRET_KEYS", "sb_secret_");
    if (!url || !publishableKey || !secretKey) return odpoved({ chyba: "Chybí konfigurace serveru." }, 500);

    const authClient = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return odpoved({ chyba: "Neplatné přihlášení." }, 401);
    const userId = authData.user.id;

    const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: profil, error: chybaRole } = await admin.from("uzivatele")
      .select("role").eq("user_id", userId).maybeSingle();
    if (chybaRole) return odpoved({ chyba: "Nelze ověřit oprávnění." }, 500);
    if (profil?.role !== "vedeni") return odpoved({ chyba: "Přístup pouze pro vedení." }, 403);

    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return odpoved({ chyba: "Neplatný požadavek." }, 400);
    const data = body as Record<string, unknown>;
    const allowedKeys = ["akce", "metoda", "cesta", "parametry", "verejny_klic", "vyzva_id", "podpis"];
    if (Object.keys(data).length !== allowedKeys.length || Object.keys(data).some(k => !allowedKeys.includes(k)) ||
        typeof data.akce !== "string" || data.metoda !== "POST" ||
        data.cesta !== "/functions/v1/vyrobky-bezpecne" ||
        !["cteni", "sarze-nova", "pohyb"].includes(data.akce) ||
        !platneParametry(data.akce, data.parametry)) {
      return odpoved({ chyba: "Operace není povolena." }, 400);
    }
    if (!platnyVerejnyKlic(data.verejny_klic) ||
        typeof data.vyzva_id !== "string" || !/^[0-9a-f-]{36}$/i.test(data.vyzva_id) ||
        typeof data.podpis !== "string" || data.podpis.length !== 86) {
      return odpoved({ chyba: "Chybí platné ověření prohlížeče." }, 400);
    }
    const verejnyKlic = { kty: "EC", crv: "P-256", x: data.verejny_klic.x, y: data.verejny_klic.y };
    const { data: prohlizec, error: chybaProhlizece } = await admin.from("schvalene_prohlizece")
      .select("id,stav").eq("user_id", userId).eq("verejny_klic", JSON.stringify(verejnyKlic)).maybeSingle();
    if (chybaProhlizece) return odpoved({ chyba: "Nelze ověřit prohlížeč." }, 500);
    if (!prohlizec || prohlizec.stav !== "schvaleno") return odpoved({ chyba: "Prohlížeč není schválený." }, 403);

    const podpis = dekodujBase64url(data.podpis);
    if (!podpis || podpis.length !== 64) return odpoved({ chyba: "Neplatný podpis." }, 400);
    const { data: spotrebovana, error: chybaVyzvy } = await admin.from("vyzvy_prohlizecu")
      .update({ pouzito: new Date().toISOString() })
      .eq("id", data.vyzva_id).eq("user_id", userId).eq("prohlizec_id", prohlizec.id)
      .is("pouzito", null).gt("platnost_do", new Date().toISOString())
      .select("vyzva").maybeSingle();
    if (chybaVyzvy) return odpoved({ chyba: "Nelze ověřit výzvu." }, 500);
    if (!spotrebovana) return odpoved({ chyba: "Výzva vypršela nebo již byla použita." }, 403);

    const prikaz = JSON.stringify({ akce: data.akce, metoda: data.metoda, cesta: data.cesta, parametry: data.parametry });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(prikaz));
    const otisk = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const zprava = spotrebovana.vyzva + ":sklad-bezpecny:v2:" + otisk;
    const klic = await crypto.subtle.importKey("jwk", { ...verejnyKlic, ext: true, key_ops: ["verify"] },
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const platny = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, klic, podpis, new TextEncoder().encode(zprava));
    if (!platny) return odpoved({ chyba: "Nesprávný podpis." }, 403);

    if (data.akce === "cteni") {
      const [sarze, kooperace, pohyby, zastavene, operacniFronta, baliky] = await Promise.all([
        vsechnyRadky(admin, "sklad_vyrobku_sarze", "vytvoreno_at"),
        vsechnyRadky(admin, "sklad_vyrobku_kooperace", "upraveno_at"),
        vsechnyRadky(admin, "sklad_vyrobku_pohyby", "vytvoreno_at"),
        vsechnyRadky(admin, "sklad_vyrobku_zastavene_kusy", "vytvoreno_at"),
        vsechnyRadky(admin, "sklad_vyrobku_operacni_fronta", "vytvoreno_at"),
        vsechnyRadky(admin, "sklad_vyrobku_kooperacni_balicky", "vytvoreno_at"),
      ]);
      const { data: vykresy, error: chybaVykresu } = await admin.from("vykresy_slozky")
        .select("cislo,nazev,cislo_vykresu_zakaznika").order("cislo").limit(10000);
      if (chybaVykresu) return odpoved({ chyba: "Metadata výkresů se nepodařilo načíst." }, 500);
      return odpoved({ overeno: true, data: { sarze, kooperace, pohyby, zastavene, operacniFronta, kooperacniBaliky: baliky, vykresy: vykresy ?? [] } });
    }
  if (data.akce === "sarze-nova") {
      const p = data.parametry as Record<string, unknown>;
      const { data: id, error } = await admin.rpc("sklad_vyrobku_sarze_vytvor", {
        p_user_id: userId, p_vyrobek: p.vyrobek, p_pocet: p.pocet,
        p_zakazka: p.zakazka, p_poznamka: p.poznamka,
      });
      if (error) return odpoved({ chyba: error.message || "Založení výrobní dávky selhalo." }, 400);
      return odpoved({ overeno: true, data: { sarze_id: id } });
    }
    const p = data.parametry as Record<string, unknown>;
    const { data: vysledek, error } = await admin.rpc("sklad_vyrobku_pohyb", {
      p_user_id: userId, p_sarze_id: p.sarze_id, p_akce: p.akce, p_operace: p.operace,
      p_pocet: p.pocet, p_cil: p.cil, p_poznamka: p.poznamka,
    });
    if (error) return odpoved({ chyba: error.message || "Zápis pohybu selhal." }, 400);
    return odpoved({ overeno: true, data: vysledek });
  } catch (error) {
    return odpoved({ chyba: error instanceof Error ? error.message : "Operaci se nepodařilo dokončit." }, 400);
  }
});


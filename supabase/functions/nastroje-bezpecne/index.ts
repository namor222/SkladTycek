import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "https://interni.kovohladil.cz",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

const MAX_BYTES = 5 * 1024 * 1024;
const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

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
        for (const keyName of ["api_key", "key"]) {
          const key = obj[keyName];
          if (typeof key === "string" && key.startsWith(prefix)) return key;
        }
      }
    }
    return null;
  } catch { return null; }
}

function platnyVerejnyKlic(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const key = value as Record<string, unknown>;
  const base64url = /^[A-Za-z0-9_-]{43}$/;
  return key.kty === "EC" && key.crv === "P-256" &&
    typeof key.x === "string" && base64url.test(key.x) &&
    typeof key.y === "string" && base64url.test(key.y);
}

function dekodujBase64url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const normal = value.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(normal.padEnd(Math.ceil(normal.length / 4) * 4, "="));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  } catch { return null; }
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return odpoved({ chyba: "Nepovolena metoda." }, 405);
  if (req.headers.get("Origin") !== "https://interni.kovohladil.cz") {
    return odpoved({ chyba: "Nepovoleny puvod." }, 403);
  }

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return odpoved({ chyba: "Chybi prihlaseni." }, 401);
    const token = authorization.slice(7).trim();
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
    const { data: profile, error: profileError } = await admin.from("uzivatele")
      .select("role").eq("user_id", userId).maybeSingle();
    if (profileError) return odpoved({ chyba: "Nelze overit opravneni." }, 500);
    if (!["vedeni", "technologie"].includes(profile?.role ?? "")) {
      return odpoved({ chyba: "Pristup maji pouze vedeni a technologie." }, 403);
    }

    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return odpoved({ chyba: "Neplatny pozadavek." }, 400);
    }
    const data = body as Record<string, unknown>;
    const akce = data.akce;
    const parametry = data.parametry;
    if (data.metoda !== "POST" || data.cesta !== "/functions/v1/nastroje-bezpecne" ||
      !["strom", "nahrat_foto", "pridat_polozku"].includes(String(akce))) {
      return odpoved({ chyba: "Nepovolena operace." }, 403);
    }

    let uploadParametry: Record<string, unknown> | null = null;
    let addParametry: Record<string, unknown> | null = null;
    if (akce === "strom") {
      if (parametry !== null) return odpoved({ chyba: "Neplatne parametry." }, 400);
    } else if (akce === "nahrat_foto") {
      if (!parametry || typeof parametry !== "object" || Array.isArray(parametry)) {
        return odpoved({ chyba: "Neplatne parametry." }, 400);
      }
      uploadParametry = parametry as Record<string, unknown>;
      if (Object.keys(uploadParametry).sort().join(",") !== "base64,id,mime" ||
        !uuid(uploadParametry.id) ||
        typeof uploadParametry.mime !== "string" ||
        !Object.hasOwn(MIME_EXT, uploadParametry.mime) ||
        typeof uploadParametry.base64 !== "string" ||
        uploadParametry.base64.length < 4 ||
        uploadParametry.base64.length > 6990508 ||
        uploadParametry.base64.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(uploadParametry.base64)) {
        return odpoved({ chyba: "Nepovoleny soubor nebo parametry." }, 400);
      }
    } else {
      if (!parametry || typeof parametry !== "object" || Array.isArray(parametry)) {
        return odpoved({ chyba: "Neplatne parametry." }, 400);
      }
      addParametry = parametry as Record<string, unknown>;
      const name = typeof addParametry.nazev === "string" ? addParametry.nazev.trim().normalize("NFC") : "";
      if (Object.keys(addParametry).sort().join(",") !== "nazev,parent_id,typ" ||
        !name || name.length > 80 || /[\\/\u0000-\u001f\u007f]/.test(name) ||
        addParametry.nazev !== name ||
        !["kategorie", "produkt"].includes(String(addParametry.typ)) ||
        !(addParametry.parent_id === null || uuid(addParametry.parent_id)) ||
        (addParametry.typ === "produkt" && addParametry.parent_id === null)) {
        return odpoved({ chyba: "Neplatny nazev, typ nebo umisteni." }, 400);
      }
    }

    if (!platnyVerejnyKlic(data.verejny_klic)) return odpoved({ chyba: "Neplatny verejny klic." }, 400);
    const publicKey = { kty: "EC", crv: "P-256", x: data.verejny_klic.x, y: data.verejny_klic.y };
    const { data: browser, error: browserError } = await admin.from("schvalene_prohlizece")
      .select("id,stav").eq("user_id", userId)
      .eq("verejny_klic", JSON.stringify(publicKey)).maybeSingle();
    if (browserError) return odpoved({ chyba: "Nelze overit schvaleny prohlizec." }, 500);
    if (!browser || browser.stav !== "schvaleno") return odpoved({ chyba: "Prohlizec neni schvaleny." }, 403);

    if (typeof data.vyzva_id !== "string" || typeof data.podpis !== "string" || data.podpis.length !== 86) {
      return odpoved({ chyba: "Chybi podpis pozadavku." }, 400);
    }
    const signature = dekodujBase64url(data.podpis);
    if (!signature || signature.length !== 64) return odpoved({ chyba: "Neplatny podpis." }, 400);

    const { data: consumed, error: challengeError } = await admin.from("vyzvy_prohlizecu")
      .update({ pouzito: new Date().toISOString() })
      .eq("id", data.vyzva_id).eq("user_id", userId).eq("prohlizec_id", browser.id)
      .is("pouzito", null).gt("platnost_do", new Date().toISOString())
      .select("vyzva").maybeSingle();
    if (challengeError) return odpoved({ chyba: "Nelze overit vyzvu." }, 500);
    if (!consumed) return odpoved({ chyba: "Vyzva vyprsela nebo byla pouzita." }, 403);

    const command = JSON.stringify({
      akce: data.akce,
      metoda: data.metoda,
      cesta: data.cesta,
      parametry: data.parametry,
    });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(command));
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const signedMessage = consumed.vyzva + ":nastroje-bezpecne:v1:" + hash;
    try {
      const key = await crypto.subtle.importKey(
        "jwk", { ...publicKey, ext: true, key_ops: ["verify"] },
        { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"],
      );
      const valid = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" }, key, signature,
        new TextEncoder().encode(signedMessage),
      );
      if (!valid) return odpoved({ chyba: "Nespravny podpis." }, 403);
    } catch { return odpoved({ chyba: "Nespravny podpis." }, 403); }

    if (akce === "strom") {
      const { data: rows, error } = await admin.from("nastroje_slozky")
        .select("id,nazev,parent_id,poradi,typ,foto_path,foto_mime,foto_nahrano_at")
        .order("poradi").order("nazev").limit(1000);
      if (error) return odpoved({ chyba: "Nelze nacist slozky." }, 500);
      const bucket = admin.storage.from("nastroje");
      const result = [];
      for (const row of rows ?? []) {
        let fotoUrl: string | null = null;
        if (row.foto_path) {
          const { data: signed, error: signedError } = await bucket.createSignedUrl(row.foto_path, 3600);
          if (signedError || !signed?.signedUrl) return odpoved({ chyba: "Fotografii nelze otevrit." }, 500);
          fotoUrl = signed.signedUrl;
        }
        result.push({
          id: row.id,
          nazev: row.nazev,
          parent_id: row.parent_id,
          poradi: row.poradi,
          typ: row.typ,
          foto_mime: row.foto_mime,
          foto_nahrano_at: row.foto_nahrano_at,
          foto_url: fotoUrl,
        });
      }
      return odpoved({ overeno: true, data: result });
    }

    if (akce === "pridat_polozku") {
      const p = addParametry!;
      const parentId = p.parent_id as string | null;
      if (parentId) {
        const { data: parent, error: parentError } = await admin.from("nastroje_slozky")
          .select("id,typ").eq("id", parentId).maybeSingle();
        if (parentError) return odpoved({ chyba: "Umisteni nelze overit." }, 500);
        if (!parent || parent.typ !== "kategorie") {
          return odpoved({ chyba: "Nova vetev nebo produkt musi byt pod slozkou." }, 400);
        }
      }
      const lastQuery = admin.from("nastroje_slozky").select("poradi")
        .order("poradi", { ascending: false }).limit(1);
      const scopedLastQuery = parentId ? lastQuery.eq("parent_id", parentId) : lastQuery.is("parent_id", null);
      const { data: last, error: orderError } = await scopedLastQuery.maybeSingle();
      if (orderError) return odpoved({ chyba: "Poradi slozky nelze urcit." }, 500);
      const { data: created, error: createError } = await admin.from("nastroje_slozky")
        .insert({ nazev: p.nazev, typ: p.typ, parent_id: parentId, poradi: (last?.poradi ?? 0) + 1 })
        .select("id,nazev,parent_id,poradi,typ").maybeSingle();
      if (createError) {
        if (createError.code === "23505") return odpoved({ chyba: "Polozka s timto nazvem uz existuje." }, 409);
        console.error("Create tool node failed.", createError.message);
        return odpoved({ chyba: "Polozku se nepodarilo ulozit." }, 500);
      }
      if (!created) return odpoved({ chyba: "Polozku se nepodarilo ulozit." }, 500);
      return odpoved({ overeno: true, data: created });
    }

    const p = uploadParametry!;
    const { data: product, error: productError } = await admin.from("nastroje_slozky")
      .select("id,foto_path").eq("id", p.id).eq("typ", "produkt").maybeSingle();
    if (productError) return odpoved({ chyba: "Polozku nelze overit." }, 500);
    if (!product) return odpoved({ chyba: "Fotografii lze nahrat jen ke konecnemu produktu." }, 403);

    let binary: string;
    try { binary = atob(p.base64 as string); } catch { return odpoved({ chyba: "Soubor se nepodarilo precist." }, 400); }
    if (binary.length < 1 || binary.length > MAX_BYTES) return odpoved({ chyba: "Fotografie muze mit maximalne 5 MB." }, 400);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const mime = p.mime as string;
    const validImage = mime === "image/png"
      ? bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value)
      : mime === "image/jpeg"
        ? bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : mime === "image/webp"
          ? bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
          : false;
    if (!validImage) return odpoved({ chyba: "Obsah souboru neodpovida typu obrazku." }, 400);
    const extension = MIME_EXT[mime];
    const storagePath = "produkty/" + product.id + "/" + crypto.randomUUID() + "." + extension;
    const bucket = admin.storage.from("nastroje");
    const { error: uploadError } = await bucket.upload(
      storagePath,
      new Blob([bytes], { type: mime }),
      { contentType: mime, cacheControl: "3600", upsert: false },
    );
    if (uploadError) return odpoved({ chyba: "Fotografii se nepodarilo ulozit." }, 500);

    const oldPath = typeof product.foto_path === "string" ? product.foto_path : null;
    const { data: updated, error: updateError } = await admin.from("nastroje_slozky")
      .update({ foto_path: storagePath, foto_mime: mime, foto_nahrano_at: new Date().toISOString() })
      .eq("id", product.id).eq("typ", "produkt")
      .select("id,nazev,parent_id,poradi,typ,foto_mime,foto_nahrano_at,foto_path").maybeSingle();
    if (updateError || !updated) {
      await bucket.remove([storagePath]);
      return odpoved({ chyba: "Evidenci fotografie se nepodarilo ulozit." }, 500);
    }
    if (oldPath && oldPath !== storagePath && oldPath.startsWith("produkty/" + product.id + "/")) {
      const { error: removeError } = await bucket.remove([oldPath]);
      if (removeError) console.error("Starsi fotografie zustala ve Storage.", removeError.message);
    }
    const { data: signed, error: signedError } = await bucket.createSignedUrl(storagePath, 3600);
    if (signedError || !signed?.signedUrl) return odpoved({ chyba: "Fotografii nelze otevrit." }, 500);
    return odpoved({
      overeno: true,
      data: {
        id: updated.id,
        nazev: updated.nazev,
        parent_id: updated.parent_id,
        poradi: updated.poradi,
        typ: updated.typ,
        foto_mime: updated.foto_mime,
        foto_nahrano_at: updated.foto_nahrano_at,
        foto_url: signed.signedUrl,
      },
    });
  } catch (error) {
    console.error("Nastroje request failed.", error);
    return odpoved({ chyba: "Operace se nepodarila." }, 400);
  }
});

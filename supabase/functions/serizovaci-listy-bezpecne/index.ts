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
  if (req.headers.get("Origin") && req.headers.get("Origin") !== "https://interni.kovohladil.cz") {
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
      .from("uzivatele").select("user_id").eq("user_id", userId).maybeSingle();
    if (chybaZamestnance) return odpoved({ chyba: "Nelze overit zamestnance." }, 500);
    if (!zamestnanec) return odpoved({ chyba: "Ucet neni zamestnanec." }, 403);

    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return odpoved({ chyba: "Neplatny pozadavek." }, 400);
    }
    const data = body as Record<string, unknown>;
    const a=data.akce;
    const par=data.parametry;
    if(data.metoda!=="POST" || data.cesta!=="/functions/v1/serizovaci-listy-bezpecne" || !["seznam","soubory","stahnout","nahrat"].includes(String(a))) return odpoved({chyba:"Nepovolena operace."},403);
    if(a==="seznam" ? par!==null : !par || typeof par!=="object" || typeof (par as Record<string,unknown>).slozka!=="string") return odpoved({chyba:"Neplatne parametry."},400);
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
    const zprava = spotrebovana.vyzva + ":serizovaci-listy-bezpecne:v2:" + otisk;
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

      const {data:profil,error:roleError}=await admin.from("uzivatele").select("role").eq("user_id",userId).maybeSingle();
      if(roleError||profil?.role!=="vedeni") return odpoved({chyba:"Pouze vedeni."},403);
      const bucket=admin.storage.from("serizovaci-listy");
      if(a==="seznam"){
        const {data:rows,error}=await admin.from("serizovaci_listy_slozky").select("nazev,poradi").order("poradi").order("nazev").limit(100);
        if(error)return odpoved({chyba:"Nelze nacist slozky."},500);
        return odpoved({overeno:true,data:rows});
      }
      const params=par as Record<string,unknown>;
      const slozka=String(params.slozka);
      const {data:folder,error:folderError}=await admin.from("serizovaci_listy_slozky").select("nazev").eq("nazev",slozka).maybeSingle();
      if(folderError||!folder)return odpoved({chyba:"Slozka neexistuje."},404);
      const safeName=(value:unknown):value is string=>typeof value==="string"&&value.length<=180&&/^[\p{L}\p{N}_ .()\-]+\.(?:xls|xlsx|xlsm)$/iu.test(value)&&!value.includes("..");
      const mimeFor=(name:string)=>name.toLowerCase().endsWith(".xlsm")?"application/vnd.ms-excel.sheet.macroEnabled.12":name.toLowerCase().endsWith(".xlsx")?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"application/vnd.ms-excel";
      if(a==="soubory"){
        const {data:items,error}=await bucket.list(slozka,{limit:200,sortBy:{column:"name",order:"asc"}});
        if(error)return odpoved({chyba:"Nelze nacist soubory."},500);
        const files=(items??[]).filter(item=>safeName(item.name)).map(item=>({nazev:item.name,mime:item.metadata?.mimetype??mimeFor(item.name),velikost:item.metadata?.size??null,aktualizovano:item.updated_at??null}));
        return odpoved({overeno:true,data:files});
      }
      if(!safeName(params.nazev))return odpoved({chyba:"Neplatny nazev souboru."},400);
      const nazev=params.nazev;
      const path=slozka+"/"+nazev;
      if(a==="stahnout"){
        const {data:blob,error}=await bucket.download(path);
        if(error||!blob)return odpoved({chyba:"Soubor nelze nacist."},404);
        const bytes=new Uint8Array(await blob.arrayBuffer());
        let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        return odpoved({overeno:true,data:{nazev,mime:mimeFor(nazev),base64:btoa(binary)}});
      }
      const mime=mimeFor(nazev);
      if(params.mime!==mime||typeof params.base64!=="string"||params.base64.length>6990508)return odpoved({chyba:"Nepovoleny typ nebo velikost."},400);
      const bytes=Uint8Array.from(atob(params.base64),c=>c.charCodeAt(0));
      const ext=nazev.toLowerCase().split(".").pop();
      const ole=[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((v,i)=>bytes[i]===v);
      const zip=bytes[0]===0x50&&bytes[1]===0x4b&&(bytes[2]===0x03||bytes[2]===0x05||bytes[2]===0x07);
      if(bytes.length>5242880||(ext==="xls"?!ole:!zip))return odpoved({chyba:"Neplatny soubor nebo velikost."},400);
      const {error}=await bucket.upload(path,bytes,{contentType:mime,upsert:params.nahradit===true,cacheControl:"0"});
      if(error)return odpoved({chyba:"Nahrani selhalo. Existujici soubor lze pouze potvrzene nahradit."},409);
      return odpoved({overeno:true});
    } catch {return odpoved({chyba:"Operace selhala."},400);}
  } catch {return odpoved({chyba:"Neplatny pozadavek."},400);}
});




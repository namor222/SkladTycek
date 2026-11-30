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

const MIME: Record<string, string> = {
  doc: "application/msword",
  jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
};
const validMachine = (value: unknown): value is string =>
  typeof value === "string" && /^[\p{L}\p{N} ._-]{1,150}$/u.test(value) && !value.includes("..");
const validNumber = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9]{5}$/.test(value);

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
    const actions = ["seznam", "cisla", "soubor", "nahrat", "nova_slozka", "archiv", "archivni_soubor", "nastavit_aktualni", "odstranit_aktualni", "odstranit_verzi", "usporadat_revizni_slozky"];
    if (data.metoda !== "POST" || data.cesta !== "/functions/v1/postupy-bezpecne" ||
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
    const zprava = spotrebovana.vyzva + ":postupy-bezpecne:v2:" + otisk;
    try {
      const klic = await crypto.subtle.importKey("jwk", { ...verejnyKlic, ext: true, key_ops: ["verify"] },
        { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, klic, podpis, new TextEncoder().encode(zprava))) {
        return odpoved({ chyba: "Nespravny podpis." }, 403);
      }
      const { data: profil, error: roleError } = await admin.from("uzivatele").select("role").eq("user_id", userId).maybeSingle();
      if (roleError || !["vedeni", "technologie"].includes(profil?.role ?? "")) return odpoved({ chyba: "Pouze vedeni nebo technologie." }, 403);
      const bucket = admin.storage.from("postupy");
      if (akce === "seznam") {
        const { data: rows, error } = await admin.from("postupy_slozky")
          .select("nazev,poradi").order("poradi").order("nazev").limit(100);
        if (error) return odpoved({ chyba: "Nelze nacist stroje." }, 500);
        return odpoved({ overeno: true, data: rows });
      }

      const p = params as Record<string, unknown>;
      if (!validMachine(p.slozka) || !["JSL 20","JSL 32","KMX"].includes(p.slozka)) return odpoved({ chyba: "Neplatny stroj." }, 400);
      const machine = p.slozka;
      const { data: machineRow, error: machineError } = await admin.from("postupy_slozky")
        .select("nazev").eq("nazev", machine).maybeSingle();
      if (machineError || !machineRow) return odpoved({ chyba: "Stroj neexistuje." }, 404);

      const folderTable = ({ "JSL 20": "postupy_JSL_20", "JSL 32": "postupy_JSL_32", "KMX": "postupy_KMX" } as Record<string, string>)[machine];
      if (akce === "nova_slozka") {
        if (!folderTable || !validNumber(p.cislo)) return odpoved({ chyba: "Neplatne cislo nebo stroj." }, 400);
        const { error } = await admin.from(folderTable).insert({ cislo: p.cislo });
        if (error) return odpoved({ chyba: error.code === "23505" ? "Slozka jiz existuje." : "Slozku nelze vytvorit." }, 409);
        return odpoved({ overeno: true });
      }
      if (akce === "cisla") {
        if (folderTable) {
          const { data: rows, error } = await admin.from(folderTable).select("cislo").order("cislo");
          if (error) return odpoved({ chyba: "Nelze nacist slozky vykresu." }, 500);
          return odpoved({ overeno: true, data: (rows ?? []).map(row => row.cislo) });
        }
        const { data: items, error } = await bucket.list(machine, { limit: 500, sortBy: { column: "name", order: "asc" } });
        if (error) return odpoved({ chyba: "Nelze nacist slozky vykresu." }, 500);
        const ids = (items ?? []).filter(item => item.id === null && validNumber(item.name)).map(item => item.name);
        return odpoved({ overeno: true, data: ids });
      }

      if (!validNumber(p.cislo)) return odpoved({ chyba: "Neplatne cislo vykresu." }, 400);
      const cislo = p.cislo;
      const { data: drawing, error: drawingError } = await admin.from(folderTable || "vykresy_slozky")
        .select("cislo").eq("cislo", cislo).maybeSingle();
      if (drawingError || !drawing) return odpoved({ chyba: "Slozka vykresu neexistuje." }, 404);
      const prefix = machine + "/" + cislo;
      const archiveQuery=(columns="*")=>admin.from("technicka_dokumentace_verze").select(columns).eq("typ","postupy").eq("stroj",machine).eq("cislo",cislo);
      const blobBase64=async(blob:Blob)=>{const ab=await blob.arrayBuffer();let bin="";const b=new Uint8Array(ab);for(let i=0;i<b.length;i+=8192)bin+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(bin)};
      if(akce==="archiv"){
        const {data:rows,error}=await archiveQuery("id,nazev,mime,stav,verze,revize,nahrano_at").order("verze",{ascending:false});
        if(error)return odpoved({chyba:"Nelze nacist archiv."},500);
        return odpoved({overeno:true,data:rows??[]});
      }
      if(akce==="archivni_soubor"){
        if(typeof p.id!=="string"||!/^[0-9a-f-]{36}$/i.test(p.id))return odpoved({chyba:"Neplatna verze."},400);
        const {data:v,error}=await archiveQuery("id,nazev,mime,stav,verze,revize,storage_path").eq("id",p.id).maybeSingle();
        if(error||!v)return odpoved({chyba:"Verze nebyla nalezena."},404);
        const {data:blob,error:be}=await bucket.download(v.storage_path);
        if(be||!blob)return odpoved({chyba:"Archivni dokument nelze otevrit."},404);
        return odpoved({overeno:true,data:{cislo,nazev:v.nazev,pripona:v.storage_path.split(".").pop()!.toLowerCase(),mime:v.mime,stav:v.stav,verze:v.verze,revize:v.revize,base64:await blobBase64(blob)}});
      }
      if(akce==="soubor"){
        const {data:v,error}=await archiveQuery("id,nazev,mime,stav,verze,revize,storage_path").eq("stav","aktualni").maybeSingle();
        if(error)return odpoved({chyba:"Nelze nacist postup."},500);
        if(!v)return odpoved({overeno:true,data:null});
        const {data:blob,error:be}=await bucket.download(v.storage_path);
        if(be||!blob)return odpoved({chyba:"postup nelze nacist."},404);
        return odpoved({overeno:true,data:{cislo,pripona:v.storage_path.split(".").pop()!.toLowerCase(),mime:v.mime,nazev:v.nazev,verze:v.verze,revize:v.revize,base64:await blobBase64(blob)}});
      }
      if(akce==="nastavit_aktualni"){
        if(typeof p.id!=="string"||!/^[0-9a-f-]{36}$/i.test(p.id))return odpoved({chyba:"Neplatna verze."},400);
        const {data:target,error:te}=await archiveQuery("id,stav,nazev").eq("id",p.id).maybeSingle();
        if(te)return odpoved({chyba:"Verzi nelze overit."},500);
        if(!target)return odpoved({chyba:"Verze nebyla nalezena."},404);
        if(target.stav==="aktualni")return odpoved({overeno:true,data:{id:target.id}});
        if(target.stav!=="vyrazeny")return odpoved({chyba:"Verze neni vyrazena."},409);
        const {data:currentVersion,error:ce}=await archiveQuery("id").eq("stav","aktualni").maybeSingle();
        if(ce)return odpoved({chyba:"Aktualni dokument nelze overit."},500);
        if(!currentVersion){
          const {data:activated,error:ae}=await admin.from("technicka_dokumentace_verze").update({stav:"aktualni"}).eq("id",target.id).eq("typ","postupy").eq("stroj",machine).eq("cislo",cislo).eq("stav","vyrazeny").select("id").maybeSingle();
          if(ae||!activated)return odpoved({chyba:"Vybrany dokument se nepodarilo nastavit jako aktualni."},409);
          return odpoved({overeno:true,data:{id:activated.id}});
        }
        const {data:retired,error:re}=await admin.from("technicka_dokumentace_verze").update({stav:"vyrazeny"}).eq("id",currentVersion.id).eq("typ","postupy").eq("stroj",machine).eq("cislo",cislo).eq("stav","aktualni").select("id").maybeSingle();
        if(re||!retired)return odpoved({chyba:"Aktualni stav se mezitim zmenil; obnovte archiv."},409);
        const {data:activated,error:ae}=await admin.from("technicka_dokumentace_verze").update({stav:"aktualni"}).eq("id",target.id).eq("typ","postupy").eq("stroj",machine).eq("cislo",cislo).eq("stav","vyrazeny").select("id").maybeSingle();
        if(ae||!activated){
          const {error:rollbackError}=await admin.from("technicka_dokumentace_verze").update({stav:"aktualni"}).eq("id",currentVersion.id).eq("stav","vyrazeny");
          if(rollbackError)console.error("Nepodarilo se vratit puvodni aktualni dokument:",rollbackError.message);
          return odpoved({chyba:"Vybrany dokument se nepodarilo nastavit jako aktualni."},409);
        }
        return odpoved({overeno:true,data:{id:activated.id}});
      }
      if(akce==="odstranit_aktualni"||akce==="odstranit_verzi"){
        const allowedStatuses=akce==="odstranit_aktualni"?["aktualni"]:["aktualni","vyrazeny"];
        if(p.potvrzeno!==true||typeof p.id!=="string"||!/^[0-9a-f-]{36}$/i.test(p.id))return odpoved({chyba:"Potvrzeni nebo identifikator chybi."},400);
        const {data:v,error:ve}=await archiveQuery("id,nazev,mime,storage_path").eq("id",p.id).in("stav",allowedStatuses).maybeSingle();
        if(ve)return odpoved({chyba:"Aktualni dokument nelze overit."},500);
        if(!v)return odpoved({chyba:"Aktualni dokument nebyl nalezen."},404);
        const {data:references,error:referenceError}=await admin.from("technicka_dokumentace_verze").select("id").eq("typ","postupy").eq("storage_path",v.storage_path).neq("id",v.id).limit(1);
        if(referenceError)return odpoved({chyba:"Pouziti souboru nelze overit."},500);
        if(references?.length)return odpoved({chyba:"Soubor je prirazeny k dalsi verzi a nelze jej odstranit."},409);
        const {data:backup,error:downloadError}=await bucket.download(v.storage_path);
        if(downloadError||!backup)return odpoved({chyba:"Soubor ve Storage nelze nacist; nic nebylo smazano."},409);
        const {error:storageError}=await bucket.remove([v.storage_path]);
        if(storageError)return odpoved({chyba:"Soubor ze Storage nelze odstranit; evidence zustala zachovana."},409);
        const {data:deleted,error:deleteError}=await admin.from("technicka_dokumentace_verze").delete().eq("id",v.id).eq("typ","postupy").eq("stroj",machine).eq("cislo",cislo).in("stav",allowedStatuses).select("id").maybeSingle();
        if(deleteError||!deleted){
          const {error:restoreError}=await bucket.upload(v.storage_path,backup,{contentType:v.mime,upsert:false,cacheControl:"0"});
          if(restoreError)console.error("Nepodarilo se obnovit soubor po neuspesnem smazani zaznamu:",restoreError.message);
          return odpoved({chyba:restoreError?"Smazani zaznamu selhalo a obnoveni souboru vyzaduje zasah spravce.":"Zaznam se mezitim zmenil; soubor byl obnoven."},409);
        }
        return odpoved({overeno:true,data:{id:deleted.id,smazano:true}});
      }
      if(akce==="usporadat_revizni_slozky"){
        const {data:versions,error:ve}=await archiveQuery("id,nazev,mime,storage_path,verze").order("verze",{ascending:true});
        if(ve)return odpoved({chyba:"Archiv nelze nacist."},500);
        let moved=0;
        for(const v of versions??[]){
          const seq=String(v.verze).padStart(2,"0"),folder=cislo+"."+seq,target=machine+"/"+folder+"/"+folder+"."+v.storage_path.split(".").pop()!.toLowerCase();
          if(v.storage_path===target)continue;
          const {error:moveError}=await bucket.move(v.storage_path,target);
          if(moveError)return odpoved({chyba:"Presun verze "+v.nazev+" selhal."},409);
          const {error:updateError}=await admin.from("technicka_dokumentace_verze").update({storage_path:target,nazev:folder+"."+v.storage_path.split(".").pop()!.toLowerCase()}).eq("id",v.id);
          if(updateError){await bucket.move(target,v.storage_path);return odpoved({chyba:"Cesta verze se nepodarila ulozit."},409)}
          moved++;
        }
        return odpoved({overeno:true,data:{presunuto:moved}});
      }
      if(akce==="nahrat"){
        const ext=typeof p.mime==="string"?Object.entries(MIME).find(([,mime])=>mime===p.mime)?.[0]:undefined;
        if(!ext||typeof p.base64!=="string"||p.base64.length>6990508||typeof p.nahradit!=="boolean")return odpoved({chyba:"Nepovoleny typ nebo velikost."},400);
        const {data:current,error:ce}=await archiveQuery("id,storage_path,mime").eq("stav","aktualni").maybeSingle();
        if(ce)return odpoved({chyba:"Nelze overit aktualni dokument."},500);
        if(Boolean(current)!==(p.nahradit===true))return odpoved({chyba:"Stav slozky se zmenil; obnovte stranku."},409);
        if(current&&current.mime!==p.mime)return odpoved({chyba:"Novy dokument musi mit stejny format jako aktualni."},400);
        let bytes:Uint8Array;try{bytes=Uint8Array.from(atob(p.base64),c=>c.charCodeAt(0))}catch{return odpoved({chyba:"Soubor nelze dekodovat."},400)}
        const ole=[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((v,i)=>bytes[i]===v);
        const zip=bytes[0]===0x50&&bytes[1]===0x4b&&[0x03,0x05,0x07].includes(bytes[2]);
        const valid=ext==="xls"?ole:ext==="xlsx"||ext==="xlsm"?zip:ext==="doc"?ole:ext==="jpg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:ext==="png"?[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v):ext==="webp"?String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP":String.fromCharCode(...bytes.slice(0,5))==="%PDF-";
        if(bytes.length<8||bytes.length>5242880||!valid)return odpoved({chyba:"Neplatny format nebo velikost."},400);
        const {data:all,error:ae}=await archiveQuery("verze").order("verze",{ascending:false}).limit(1);
        if(ae)return odpoved({chyba:"Nelze urcit verzi."},500);
        const verze=(all?.[0]?.verze??0)+1;
        const folder=cislo+"."+String(verze).padStart(2,"0"),storagePath=machine+"/"+folder+"/"+folder+"."+ext,nazev=folder+"."+ext;
        const {error:ue}=await bucket.upload(storagePath,bytes,{contentType:p.mime as string,upsert:false,cacheControl:"0"});
        if(ue)return odpoved({chyba:"Nahrani selhalo."},409);
        if(current){const {error:re}=await admin.from("technicka_dokumentace_verze").update({stav:"vyrazeny"}).eq("id",current.id);if(re){await bucket.remove([storagePath]);return odpoved({chyba:"Predchozi verzi se nepodarilo archivovat."},500)}}
        const {data:saved,error:se}=await admin.from("technicka_dokumentace_verze").insert({typ:"postupy",stroj:machine,cislo,storage_path:storagePath,nazev,mime:p.mime as string,stav:"aktualni",verze,revize:String(verze),nahrano_user:userId}).select("id,nazev,mime,stav,verze,revize,nahrano_at").single();
        if(se){if(current)await admin.from("technicka_dokumentace_verze").update({stav:"aktualni"}).eq("id",current.id);await bucket.remove([storagePath]);return odpoved({chyba:"Verzi se nepodarilo ulozit."},409)}
        return odpoved({overeno:true,data:saved});
      }
      const { data: items, error: listError } = await bucket.list(prefix, { limit: 30, sortBy: { column: "name", order: "asc" } });
      if (listError) return odpoved({ chyba: "Nelze nacist obsah slozky." }, 500);
      const matching = (items ?? []).filter(item => {
        const match = item.name.match(/^([0-9]{5})\.(doc|xls|xlsx|xlsm|jpg|png|webp|pdf)$/i);
        return item.id !== null && match?.[1] === cislo && !!MIME[match[2].toLowerCase()];
      });

      if (akce === "soubor") {
        if (!matching.length) return odpoved({ overeno: true, data: null });
        const item = matching[0];
        const ext = item.name.split(".").pop()!.toLowerCase();
        const { data: blob, error } = await bucket.download(prefix + "/" + item.name);
        if (error || !blob) return odpoved({ chyba: "Postup nelze načíst." }, 404);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return odpoved({ overeno: true, data: { cislo, pripona: ext, mime: MIME[ext], base64: btoa(binary) } });
      }

      const ext = typeof p.mime === "string" ? Object.entries(MIME).find(([, mime]) => mime === p.mime)?.[0] : undefined;
      if (!ext || typeof p.base64 !== "string" || p.base64.length > 6990508 || typeof p.nahradit !== "boolean") {
        return odpoved({ chyba: "Nepovoleny typ, velikost nebo neuvolnene nahrazeni." }, 400);
      }
      if (matching.length > 1 || (matching.length === 1) !== p.nahradit) return odpoved({ chyba: "Obsah slozky se zmenil; obnovte stranku." }, 409);
      const currentName = matching[0]?.name ?? (cislo + "." + ext);
      if (!currentName.toLowerCase().endsWith("." + ext)) return odpoved({ chyba: "Nahradni list musi mit stejnou priponu jako stavajici list." }, 400);
      const bytes = Uint8Array.from(atob(p.base64), c => c.charCodeAt(0));
      const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((v, i) => bytes[i] === v);
      const zip = bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2]);
      if (bytes.length < 8 || bytes.length > 5242880 || !((ext === "xls" || ext === "doc") ? ole : ext === "xlsx" || ext === "xlsm" ? zip : ext === "jpg" ? bytes[0]===255 && bytes[1]===216 && bytes[2]===255 : ext === "png" ? [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v) : ext === "webp" ? String.fromCharCode(...bytes.slice(0,4))==="RIFF" && String.fromCharCode(...bytes.slice(8,12))==="WEBP" : String.fromCharCode(...bytes.slice(0,5))==="%PDF-")) return odpoved({ chyba: "Soubor nema platny format nebo prekrocil 5 MB." }, 400);

      const sourcePath = prefix + "/" + currentName;
      const archivePath = machine + "/.archiv/" + cislo + "/" + new Date().toISOString().replace(/[:.]/g, "-") + "_" + currentName;
      if (matching.length) {
      const { error: archiveError } = await bucket.copy(sourcePath, archivePath);
      if (archiveError) return odpoved({ chyba: "Původní list se nepodařilo uložit do archivu; nahrazení bylo zastaveno." }, 500);
      }
      const { error: uploadError } = await bucket.upload(sourcePath, bytes, { contentType: MIME[ext], upsert: p.nahradit === true, cacheControl: "0" });
      if (uploadError) return odpoved({ chyba: "Nahrani selhalo. Puvodni list zustal zachovan." }, 409);
      return odpoved({ overeno: true });
    } catch { return odpoved({ chyba: "Operace selhala." }, 400); }
  } catch { return odpoved({ chyba: "Neplatny pozadavek." }, 400); }
});




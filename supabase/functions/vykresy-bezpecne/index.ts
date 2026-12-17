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
      .from("uzivatele").select("user_id").eq("user_id", userId).maybeSingle();
    if (chybaZamestnance) return odpoved({ chyba: "Nelze overit zamestnance." }, 500);
    if (!zamestnanec) return odpoved({ chyba: "Ucet neni zamestnanec." }, 403);

    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return odpoved({ chyba: "Neplatny pozadavek." }, 400);
    }
    const data = body as Record<string, unknown>;
    const a=data.akce;
    const par=data.parametry as Record<string,unknown>;
    if(data.metoda!=="POST" || data.cesta!=="/functions/v1/vykresy-bezpecne" || !["seznam","seznam_nastaveni","nastavit_vyrobu","upravit_vyrobni_udaje","slozka","nahrat","nova_slozka","archiv","archivni_soubor","nastavit_revizi","nastavit_aktualni","odstranit_aktualni","odstranit_verzi","usporadat_revizni_slozky","upravit_metadata"].includes(String(a))) return odpoved({chyba:"Nepovolena operace."},403);
    if(a==="seznam"||a==="seznam_nastaveni" ? par!==null : !par || typeof par!=="object" || typeof par.cislo!=="string" || !/^[0-9]{5}$/.test(par.cislo)) return odpoved({chyba:"Neplatne parametry."},400);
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
    const zprava = spotrebovana.vyzva + ":vykresy-bezpecne:v2:" + otisk;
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
      if(roleError||!["vedeni","technologie"].includes(profil?.role??"")) return odpoved({chyba:"Pouze vedeni nebo technologie."},403);
      const bucket=admin.storage.from("vykresy");
      if(a==="seznam"){
        const sloupce=profil.role==="vedeni"?"cislo,nazev,cislo_vykresu_zakaznika,material,hmotnost_kg,kusu_z_tycky_3m,hmotnost_odpadu_kg,vyrobni_bedna,cas_serizeni,cas_vyroby_kusu,mnozstvi_v_bedne,expedicni_bedna":"cislo";
        const {data:rows,error}=await admin.from("vykresy_slozky").select(sloupce).order("cislo").limit(10000);
        if(error)return odpoved({chyba:"Nelze nacist slozky."},500);
        return odpoved({overeno:true,data:rows});
      }
      if(a==="seznam_nastaveni"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Nastavení výroby může zobrazit pouze vedení."},403);
        const [{data:trasy,error:routeError},{data:kooperace,error:coopError}]=await Promise.all([
          admin.from("sklad_vyrobku_operacni_trasy").select("cislo_vykresu,poradi,operace,nazev_kroku").order("cislo_vykresu").order("poradi"),
          admin.from("sklad_vyrobku_kooperacni_typy").select("id,nazev").eq("aktivni",true).order("poradi").order("nazev"),
        ]);
        if(routeError||coopError)return odpoved({chyba:"Nastavení výrobních tras nelze načíst."},500);
        return odpoved({overeno:true,data:{trasy:trasy||[],kooperace:kooperace||[]}});
      }
      const cislo=String(par.cislo);
      if(a==="nastavit_vyrobu"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Postup výroby může spravovat pouze vedení."},403);
        const weight=par.hmotnost_kg,operations=par.operace,coopIds=par.kooperace_typy;
        if(!(weight===null||(typeof weight==="number"&&Number.isFinite(weight)&&weight>0&&weight<=1000000&&Number.isInteger(weight*1000000)))||!Array.isArray(operations)||operations.length<1||operations.length>50||operations.some(x=>!['odstredeni','odmasteni','kooperace'].includes(x))||!Array.isArray(coopIds)||coopIds.some(id=>!Number.isSafeInteger(id)||id<=0)||operations.filter(x=>x==='kooperace').length!==coopIds.length)return odpoved({chyba:"Zkontrolujte hmotnost, operace a vybrané kooperace."},400);
        const {data:saved,error}=await admin.rpc("vykres_slozku_nastavit_vyrobu_v2",{p_user_id:userId,p_cislo:cislo,p_hmotnost_kg:weight,p_operace:operations,p_kooperace_typy:coopIds});
        if(error)return odpoved({chyba:error.message||"Nastavení výroby nelze uložit."},400);
        return odpoved({overeno:true,data:saved});
      }
      if(a==="upravit_vyrobni_udaje"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Výrobní údaje může upravovat pouze vedení."},403);
        const nullableInteger=(value:unknown)=>value===null||(typeof value==="number"&&Number.isSafeInteger(value)&&value>=0&&value<=100000000);
        const waste=par.hmotnost_odpadu_kg;
        const nullableText=(value:unknown,max:number)=>typeof value==="string"&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value);
        if(!nullableInteger(par.kusu_z_tycky_3m)||!(waste===null||(typeof waste==="number"&&Number.isFinite(waste)&&waste>=0&&waste<=1000000&&Math.round(waste*1e6)===waste*1e6))||!nullableText(par.vyrobni_bedna,160)||!nullableText(par.cas_serizeni,80)||!nullableText(par.cas_vyroby_kusu,80)||!nullableInteger(par.mnozstvi_v_bedne)||!nullableText(par.expedicni_bedna,160))return odpoved({chyba:"Zkontrolujte zadané výrobní a balicí údaje."},400);
        const values={kusu_z_tycky_3m:par.kusu_z_tycky_3m,hmotnost_odpadu_kg:waste,vyrobni_bedna:(par.vyrobni_bedna as string).trim(),cas_serizeni:(par.cas_serizeni as string).trim(),cas_vyroby_kusu:(par.cas_vyroby_kusu as string).trim(),mnozstvi_v_bedne:par.mnozstvi_v_bedne,expedicni_bedna:(par.expedicni_bedna as string).trim()};
        const {data:saved,error}=await admin.from("vykresy_slozky").update(values).eq("cislo",cislo).select("cislo,kusu_z_tycky_3m,hmotnost_odpadu_kg,vyrobni_bedna,cas_serizeni,cas_vyroby_kusu,mnozstvi_v_bedne,expedicni_bedna").single();
        if(error||!saved)return odpoved({chyba:"Výrobní a balicí údaje se nepodařilo uložit."},500);
        return odpoved({overeno:true,data:saved});
      }
      if(a==="upravit_metadata"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Udaje vykresu muze spravovat pouze vedeni."},403);
        if(typeof par.nazev!=="string"||typeof par.cislo_vykresu_zakaznika!=="string"||typeof par.material!=="string")return odpoved({chyba:"Vyplnte platne udaje slozky."},400);
        const nazev=par.nazev.trim(),cisloVykresuZakaznika=par.cislo_vykresu_zakaznika.trim(),material=par.material.trim();
        if(nazev.length>160||cisloVykresuZakaznika.length>100||material.length>160||/[\u0000-\u001f\u007f]/.test(nazev+cisloVykresuZakaznika+material))return odpoved({chyba:"Udaje jsou prilis dlouhe nebo obsahuji nepovolene znaky."},400);
        const {data:saved,error}=await admin.from("vykresy_slozky").update({nazev,cislo_vykresu_zakaznika:cisloVykresuZakaznika,material}).eq("cislo",cislo).select("cislo,nazev,cislo_vykresu_zakaznika,material").single();
        if(error||!saved)return odpoved({chyba:"Udaje slozky nelze ulozit."},500);
        return odpoved({overeno:true,data:saved});
      }
      if(a==="nova_slozka"){
        const {error}=await admin.from("vykresy_slozky").insert({cislo});
        if(error)return odpoved({chyba:error.code==="23505"?"Slozka jiz existuje.":"Slozku nelze vytvorit."},409);
        return odpoved({overeno:true});
      }
      const {data:folder,error:fe}=await admin.from("vykresy_slozky").select("cislo").eq("cislo",cislo).maybeSingle();
      if(fe||!folder)return odpoved({chyba:"Slozka neexistuje."},404);
      const archiveQuery=(columns="*")=>admin.from("technicka_dokumentace_verze").select(columns).eq("typ","vykresy").is("stroj",null).eq("cislo",cislo);
      const blobBase64=async(blob:Blob)=>{const ab=await blob.arrayBuffer();let bin="";const b=new Uint8Array(ab);for(let i=0;i<b.length;i+=8192)bin+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(bin)};
      if(a==="archiv"){
        const {data:rows,error}=await archiveQuery("id,nazev,mime,stav,verze,revize,nahrano_at").order("verze",{ascending:false});
        if(error)return odpoved({chyba:"Nelze nacist archiv."},500);
        return odpoved({overeno:true,data:rows??[]});
      }
      if(a==="archivni_soubor"){
        if(typeof par.id!=="string"||!/^[0-9a-f-]{36}$/i.test(par.id))return odpoved({chyba:"Neplatna verze."},400);
        const {data:v,error}=await archiveQuery("id,nazev,mime,stav,verze,revize,storage_path").eq("id",par.id).maybeSingle();
        if(error||!v)return odpoved({chyba:"Verze nebyla nalezena."},404);
        const {data:blob,error:be}=await bucket.download(v.storage_path);
        if(be||!blob)return odpoved({chyba:"Archivni vykres nelze otevrit."},404);
        return odpoved({overeno:true,data:{id:v.id,nazev:v.nazev,mime:v.mime,stav:v.stav,verze:v.verze,revize:v.revize,base64:await blobBase64(blob)}});
      }
      if(a==="slozka"){
        const {data:v,error}=await archiveQuery("id,nazev,mime,stav,verze,revize,storage_path").eq("stav","aktualni").maybeSingle();
        if(error)return odpoved({chyba:"Nelze nacist vykres."},500);
        if(!v)return odpoved({overeno:true,data:null});
        const {data:blob,error:be}=await bucket.download(v.storage_path);
        if(be||!blob)return odpoved({chyba:"Nelze otevrit vykres."},404);
        return odpoved({overeno:true,data:{id:v.id,nazev:v.nazev,mime:v.mime,stav:v.stav,verze:v.verze,revize:v.revize,base64:await blobBase64(blob)}});
      }
      if(a==="nastavit_aktualni"){
        if(typeof par.id!=="string"||!/^[0-9a-f-]{36}$/i.test(par.id))return odpoved({chyba:"Neplatna verze."},400);
        const {data:target,error:te}=await archiveQuery("id,stav").eq("id",par.id).maybeSingle();
        if(te)return odpoved({chyba:"Verzi nelze overit."},500);
        if(!target)return odpoved({chyba:"Verze nebyla nalezena."},404);
        if(target.stav==="aktualni")return odpoved({overeno:true,data:{id:target.id}});
        if(target.stav!=="vyrazeny")return odpoved({chyba:"Verze neni vyrazena."},409);
        const {data:currentVersion,error:ce}=await archiveQuery("id").eq("stav","aktualni").maybeSingle();
        if(ce)return odpoved({chyba:"Aktualni vykres nelze overit."},500);
        if(!currentVersion){
          const {data:activated,error:ae}=await admin.from("technicka_dokumentace_verze").update({stav:"aktualni"}).eq("id",target.id).eq("typ","vykresy").is("stroj",null).eq("cislo",cislo).eq("stav","vyrazeny").select("id").maybeSingle();
          if(ae||!activated)return odpoved({chyba:"Vybrany vykres se nepodarilo nastavit jako aktualni."},409);
          return odpoved({overeno:true,data:{id:activated.id}});
        }
        const {data:retired,error:re}=await admin.from("technicka_dokumentace_verze").update({stav:"vyrazeny"}).eq("id",currentVersion.id).eq("typ","vykresy").is("stroj",null).eq("cislo",cislo).eq("stav","aktualni").select("id").maybeSingle();
        if(re||!retired)return odpoved({chyba:"Aktualni stav se mezitim zmenil; obnovte archiv."},409);
        const {data:activated,error:ae}=await admin.from("technicka_dokumentace_verze").update({stav:"aktualni"}).eq("id",target.id).eq("typ","vykresy").is("stroj",null).eq("cislo",cislo).eq("stav","vyrazeny").select("id").maybeSingle();
        if(ae||!activated){
          const {error:rollbackError}=await admin.from("technicka_dokumentace_verze").update({stav:"aktualni"}).eq("id",currentVersion.id).eq("stav","vyrazeny");
          if(rollbackError)console.error("Nepodarilo se vratit puvodni aktualni vykres:",rollbackError.message);
          return odpoved({chyba:"Vybrany vykres se nepodarilo nastavit jako aktualni."},409);
        }
        return odpoved({overeno:true,data:{id:activated.id}});
      }
      if(a==="odstranit_aktualni"||a==="odstranit_verzi"){
        const allowedStatuses=a==="odstranit_aktualni"?["aktualni"]:["aktualni","vyrazeny"];
        if(par.potvrzeno!==true||typeof par.id!=="string"||!/^[0-9a-f-]{36}$/i.test(par.id))return odpoved({chyba:"Potvrzeni nebo identifikator chybi."},400);
        const {data:v,error:ve}=await archiveQuery("id,nazev,mime,storage_path").eq("id",par.id).in("stav",allowedStatuses).maybeSingle();
        if(ve)return odpoved({chyba:"Aktualni vykres nelze overit."},500);
        if(!v)return odpoved({chyba:"Aktualni vykres nebyl nalezen."},404);
        const {data:references,error:referenceError}=await admin.from("technicka_dokumentace_verze").select("id").eq("typ","vykresy").is("stroj",null).eq("storage_path",v.storage_path).neq("id",v.id).limit(1);
        if(referenceError)return odpoved({chyba:"Pouziti souboru nelze overit."},500);
        if(references?.length)return odpoved({chyba:"Soubor je prirazeny k dalsi verzi a nelze jej odstranit."},409);
        const {data:backup,error:downloadError}=await bucket.download(v.storage_path);
        if(downloadError||!backup)return odpoved({chyba:"Soubor ve Storage nelze nacist; nic nebylo smazano."},409);
        const {error:storageError}=await bucket.remove([v.storage_path]);
        if(storageError)return odpoved({chyba:"Soubor ze Storage nelze odstranit; evidence zustala zachovana."},409);
        const {data:deleted,error:deleteError}=await admin.from("technicka_dokumentace_verze").delete().eq("id",v.id).eq("typ","vykresy").is("stroj",null).eq("cislo",cislo).in("stav",allowedStatuses).select("id").maybeSingle();
        if(deleteError||!deleted){
          const {error:restoreError}=await bucket.upload(v.storage_path,backup,{contentType:v.mime,upsert:false,cacheControl:"0"});
          if(restoreError)console.error("Nepodarilo se obnovit soubor po neuspesnem smazani zaznamu:",restoreError.message);
          return odpoved({chyba:restoreError?"Smazani zaznamu selhalo a obnoveni souboru vyzaduje zasah spravce.":"Zaznam se mezitim zmenil; soubor byl obnoven."},409);
        }
        return odpoved({overeno:true,data:{id:deleted.id,smazano:true}});
      }
      if(a==="nastavit_revizi"){
        const revision=typeof par.revize==="string"?par.revize:"";
        if(!/^[0-9]{2}$/.test(revision))return odpoved({chyba:"Revize musi mit dve cislice."},400);
        const {data:v,error:ve}=await archiveQuery("id,nazev,mime,storage_path,revize,verze").eq("stav","aktualni").maybeSingle();
        if(ve||!v)return odpoved({chyba:"Aktualni vykres nebyl nalezen."},404);
        if(v.revize===revision)return odpoved({overeno:true,data:{revize:revision}});
        const {data:duplicate,error:de}=await archiveQuery("id").eq("revize",revision).maybeSingle();
        if(de)return odpoved({chyba:"Revizi nelze overit."},500);
        if(duplicate)return odpoved({chyba:"Tato revize uz existuje."},409);
        const extByMime:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"};
        const ext=extByMime[v.mime];
        if(!ext)return odpoved({chyba:"Neznamy format vykresu."},400);
        const folder=cislo+"_REV_"+revision,target=folder+"/"+folder+"."+ext;
        if(v.storage_path!==target){
          const {error:moveError}=await bucket.move(v.storage_path,target);
          if(moveError)return odpoved({chyba:"Soubor nelze presunout do revizni slozky."},409);
        }
        const {error:updateError}=await admin.from("technicka_dokumentace_verze").update({storage_path:target,nazev:folder+"."+ext,revize:revision}).eq("id",v.id);
        if(updateError){if(v.storage_path!==target)await bucket.move(target,v.storage_path);return odpoved({chyba:"Revizi nelze ulozit."},409)}
        return odpoved({overeno:true,data:{revize:revision,nazev:folder+"."+ext}});
      }
      if(a==="usporadat_revizni_slozky"){
        const {data:versions,error:ve}=await archiveQuery("id,nazev,mime,storage_path,revize,verze").order("verze",{ascending:true});
        if(ve)return odpoved({chyba:"Archiv nelze nacist."},500);
        let moved=0;
        for(const v of versions??[]){
          if(!v.revize)continue;
          const ext=({"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"} as Record<string,string>)[v.mime];
          if(!ext)continue;
          const folder=cislo+"_REV_"+v.revize,target=folder+"/"+folder+"."+ext;
          if(v.storage_path===target)continue;
          const {error:moveError}=await bucket.move(v.storage_path,target);
          if(moveError)return odpoved({chyba:"Presun verze "+v.nazev+" selhal."},409);
          const {error:updateError}=await admin.from("technicka_dokumentace_verze").update({storage_path:target,nazev:folder+"."+ext}).eq("id",v.id);
          if(updateError){await bucket.move(target,v.storage_path);return odpoved({chyba:"Cesta verze se nepodarila ulozit."},409)}
          moved++;
        }
        return odpoved({overeno:true,data:{presunuto:moved,bez_revize:(versions??[]).filter(v=>!v.revize).length}});
      }
      if(a==="nahrat"){
        const mime=typeof par.mime==="string"?par.mime:"";
        const extByMime:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"};
        const ext=extByMime[mime];
        if(!ext||typeof par.base64!=="string"||par.base64.length>6990508||typeof par.nahradit!=="boolean"||typeof par.revize!=="string"||!/^[0-9]{2}$/.test(par.revize))return odpoved({chyba:"Zadejte dvoumístnou revizi a platný soubor."},400);
        let bytes:Uint8Array;try{bytes=Uint8Array.from(atob(par.base64),c=>c.charCodeAt(0))}catch{return odpoved({chyba:"Soubor nelze dekódovat."},400)}
        const ascii=(n:number,l:number)=>String.fromCharCode(...bytes.slice(n,n+l));
        const valid=mime==="image/jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:mime==="image/png"?[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v):mime==="image/webp"?ascii(0,4)==="RIFF"&&ascii(8,4)==="WEBP":ascii(0,5)==="%PDF-";
        if(bytes.length<8||bytes.length>5242880||!valid)return odpoved({chyba:"Neplatny format nebo velikost."},400);
        const {data:current,error:ce}=await archiveQuery("id,storage_path").eq("stav","aktualni").maybeSingle();
        if(ce)return odpoved({chyba:"Nelze overit aktualni vykres."},500);
        if(Boolean(current)!==(par.nahradit===true))return odpoved({chyba:"Stav slozky se zmenil; obnovte stranku."},409);
        const revision=par.revize;
        const {data:duplicate,error:de}=await archiveQuery("id").eq("revize",revision).maybeSingle();
        if(de)return odpoved({chyba:"Nelze overit revizi."},500);
        if(duplicate)return odpoved({chyba:"Tato revize uz v archivu existuje."},409);
        const {data:all,error:ae}=await archiveQuery("verze").order("verze",{ascending:false}).limit(1);
        if(ae)return odpoved({chyba:"Nelze urcit verzi."},500);
        const verze=(all?.[0]?.verze??0)+1,folder=cislo+"_REV_"+revision,storagePath=folder+"/"+folder+"."+ext,nazev=folder+"."+ext;
        const {error:ue}=await bucket.upload(storagePath,bytes,{contentType:mime,upsert:false,cacheControl:"0"});
        if(ue)return odpoved({chyba:"Nahrani selhalo."},409);
        if(current){const {error:re}=await admin.from("technicka_dokumentace_verze").update({stav:"vyrazeny"}).eq("id",current.id);if(re){await bucket.remove([storagePath]);return odpoved({chyba:"Predchozi revizi se nepodarilo archivovat."},500)}}
        const {data:saved,error:se}=await admin.from("technicka_dokumentace_verze").insert({typ:"vykresy",stroj:null,cislo,storage_path:storagePath,nazev,mime,stav:"aktualni",verze,revize:revision,nahrano_user:userId}).select("id,nazev,mime,stav,verze,revize,nahrano_at").single();
        if(se){if(current)await admin.from("technicka_dokumentace_verze").update({stav:"aktualni"}).eq("id",current.id);await bucket.remove([storagePath]);return odpoved({chyba:"Revize se nepodarila ulozit."},409)}
        return odpoved({overeno:true,data:saved});
      }
      if(a==="slozka"){
        const {data:items,error}=await bucket.list(cislo,{limit:10});
        if(error)return odpoved({chyba:"Nelze nacist vykres."},500);
        const item=items?.find(x=>x.name===cislo)??items?.find(x=>x.name==="vykres");
        if(!item)return odpoved({overeno:true,data:null});
        const {data:blob,error:be}=await bucket.download(cislo+"/"+item.name);
        if(be||!blob)return odpoved({chyba:"Nelze otevrit vykres."},500);
        const bytes=new Uint8Array(await blob.arrayBuffer());
        let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        const mime=item.metadata?.mimetype??(item.name===cislo?"application/pdf":undefined);
        return odpoved({overeno:true,data:{mime,base64:btoa(binary)}});
      }
      const mime=String(par.mime);
      if(!["image/jpeg","image/png","image/webp","application/pdf"].includes(mime)||typeof par.base64!=="string"||par.base64.length>6990508)return odpoved({chyba:"Nepovoleny soubor."},400);
      const bytes=Uint8Array.from(atob(par.base64),c=>c.charCodeAt(0));
      const ascii=(n:number,l:number)=>String.fromCharCode(...bytes.slice(n,n+l));
      const valid=mime==="image/jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:mime==="image/png"?[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v):mime==="image/webp"?ascii(0,4)==="RIFF"&&ascii(8,4)==="WEBP":ascii(0,5)==="%PDF-";
      if(!valid||bytes.length>5242880)return odpoved({chyba:"Neplatny format nebo velikost."},400);
      const {error}=await bucket.upload(cislo+"/"+cislo,bytes,{contentType:mime,upsert:par.nahradit===true,cacheControl:"0"});
      if(error)return odpoved({chyba:"Nahrani selhalo. Existujici vykres lze pouze potvrzene nahradit."},409);
      return odpoved({overeno:true});
    } catch {return odpoved({chyba:"Operace selhala."},400);}
  } catch {return odpoved({chyba:"Neplatny pozadavek."},400);}
});



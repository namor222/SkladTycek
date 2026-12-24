import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "https://interni.kovohladil.cz",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
function odpoved(data: unknown, status = 200) { return new Response(JSON.stringify(data), {status, headers:CORS}); }
function klic(nazev:string,prefix:string):string|null {
  try {
    const raw=Deno.env.get(nazev); if(!raw) return null;
    const parsed:unknown=JSON.parse(raw);
    for(const item of (typeof parsed==="object"&&parsed!==null?Object.values(parsed):[])) {
      if(typeof item==="string"&&item.startsWith(prefix)) return item;
      if(typeof item==="object"&&item!==null) for(const key of ["api_key","key"]) {
        const value=(item as Record<string,unknown>)[key]; if(typeof value==="string"&&value.startsWith(prefix)) return value;
      }
    }
  } catch {}
  return null;
}
function presnaPole(obj:Record<string,unknown>,keys:string[]){return Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));}
function platnyKlic(v:unknown):v is {kty:string;crv:string;x:string;y:string}{
  if(!v||typeof v!=="object"||Array.isArray(v))return false;
  const x=v as Record<string,unknown>,re=/^[A-Za-z0-9_-]{43}$/;
  return x.kty==="EC"&&x.crv==="P-256"&&typeof x.x==="string"&&re.test(x.x)&&typeof x.y==="string"&&re.test(x.y);
}
function decode(s:string):Uint8Array|null{if(!/^[A-Za-z0-9_-]+$/.test(s))return null;try{const b=atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"="));return Uint8Array.from(b,c=>c.charCodeAt(0))}catch{return null}}
function validParams(action:string,value:unknown){
  if(action==="cteni")return value===null;
  if(action==="cteni-historie-materialu-pruvodky"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["pruvodka"])&&typeof p.pruvodka==="string"&&p.pruvodka.trim().length>0&&p.pruvodka.length<=120;
  }
  if(action==="cteni-taveb-pruvodek"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["pruvodky"])&&Array.isArray(p.pruvodky)&&p.pruvodky.length>0&&p.pruvodky.length<=100&&p.pruvodky.every(route=>typeof route==="string"&&route.trim().length>0&&route.length<=120);
  }
  if(action==="otevrit-atesty-tavby"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["pruvodka","tavba"])&&typeof p.pruvodka==="string"&&p.pruvodka.trim().length>0&&p.pruvodka.length<=120&&typeof p.tavba==="string"&&p.tavba.trim().length>0&&p.tavba.length<=120;
  }
  if(action==="vytvorit-balik-kooperace"||action==="potvrdit-prijem-baliku"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>,idField=action==="vytvorit-balik-kooperace"?"fronta_id":"balik_id";
    return presnaPole(p,[idField,"pocet"])&&Number.isSafeInteger(p[idField])&&Number(p[idField])>0&&Number.isSafeInteger(p.pocet)&&Number(p.pocet)>0&&Number(p.pocet)<=100000000;
  }
  if(action==="otevrit-aktualni-vykres"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["cislo_vykresu"])&&typeof p.cislo_vykresu==="string"&&/^[0-9]{5}$/.test(p.cislo_vykresu);
  }
  if(action==="uzavrit-zbytek-kooperace"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["balik_id"])&&Number.isSafeInteger(p.balik_id)&&Number(p.balik_id)>0;
  }
  if(action==="potvrdit-prijem"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["fronta_id"])&&Number.isSafeInteger(p.fronta_id)&&Number(p.fronta_id)>0;
  }
  if(action==="smazat-nedoruceny-zaznam"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["historie_id"])&&Number.isSafeInteger(p.historie_id)&&Number(p.historie_id)>0;
  }
  if(action==="upravit-vahu-kooperace"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["fronta_id","novy_pocet"])&&Number.isSafeInteger(p.fronta_id)&&Number(p.fronta_id)>0&&Number.isSafeInteger(p.novy_pocet)&&Number(p.novy_pocet)>0&&Number(p.novy_pocet)<=100000000;
  }
  if(action==="zapsat-prijem"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>,note=p.poznamka;
    return presnaPole(p,["fronta_id","dobre","zastavene","chybi","poznamka"])&&Number.isSafeInteger(p.fronta_id)&&Number(p.fronta_id)>0&&Number.isSafeInteger(p.dobre)&&Number(p.dobre)>=0&&Number.isSafeInteger(p.zastavene)&&Number(p.zastavene)>=0&&Number.isSafeInteger(p.chybi)&&Number(p.chybi)>=0&&Number(p.dobre)+Number(p.zastavene)+Number(p.chybi)>0&&Number(p.dobre)+Number(p.zastavene)+Number(p.chybi)<=100000000&&(note===null||(typeof note==="string"&&note.length<=1000))&&(Number(p.zastavene)===0||(typeof note==="string"&&note.trim().length>0));
  }
  if(action==="vyridit-zastavene"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["zastavene_id","opravit","zlikvidovat","poznamka"])&&Number.isSafeInteger(p.zastavene_id)&&Number(p.zastavene_id)>0&&Number.isSafeInteger(p.opravit)&&Number(p.opravit)>=0&&Number.isSafeInteger(p.zlikvidovat)&&Number(p.zlikvidovat)>=0&&Number(p.opravit)+Number(p.zlikvidovat)>0&&Number(p.opravit)+Number(p.zlikvidovat)<=100000000&&(p.poznamka===null||(typeof p.poznamka==="string"&&p.poznamka.length<=1000));
  }
  if(action==="zahajit-odmasteni"||action==="zahajit-odstredeni"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const p=value as Record<string,unknown>;
    return presnaPole(p,["cislo_vykresu","pruvodka","pocet"])&&typeof p.cislo_vykresu==="string"&&/^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,59}$/.test(p.cislo_vykresu.trim())&&typeof p.pruvodka==="string"&&/^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,119}$/.test(p.pruvodka.trim())&&Number.isSafeInteger(p.pocet)&&Number(p.pocet)>0&&Number(p.pocet)<=100000000;
  }
  if(action!=="zpracovat"||!value||typeof value!=="object"||Array.isArray(value))return false;
  const p=value as Record<string,unknown>;
  return presnaPole(p,["fronta_id","pocet","operace"])&&Number.isSafeInteger(p.fronta_id)&&Number(p.fronta_id)>0&&Number.isSafeInteger(p.pocet)&&Number(p.pocet)>0&&Number(p.pocet)<=100000000&&["odmasteni","kontrola"].includes(String(p.operace));
}
async function rows(admin:ReturnType<typeof createClient>,table:string,order:string){
  const out:Record<string,unknown>[]=[];
  for(let offset=0;offset<20000;offset+=500){
    const {data,error}=await admin.from(table).select("*").order(order,{ascending:false}).range(offset,offset+499);
    if(error)throw new Error("Frontu výrobních operací se nepodařilo načíst.");
    out.push(...(data??[]));if(!data||data.length<500)return out;
  }
  throw new Error("Fronta výrobních operací překročila limit načtení.");
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
  if(req.method!=="POST")return odpoved({chyba:"Nepovolená metoda."},405);
  if(req.headers.get("Origin")!=="https://interni.kovohladil.cz")return odpoved({chyba:"Nepovolený původ."},403);
  try{
    const auth=req.headers.get("Authorization");
    if(!auth?.startsWith("Bearer "))return odpoved({chyba:"Chybí přihlášení."},401);
    const url=Deno.env.get("SUPABASE_URL"),publicKey=klic("SUPABASE_PUBLISHABLE_KEYS","sb_publishable_"),secretKey=klic("SUPABASE_SECRET_KEYS","sb_secret_");
    if(!url||!publicKey||!secretKey)return odpoved({chyba:"Chybí konfigurace serveru."},500);
    const authClient=createClient(url,publicKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:authData,error:authError}=await authClient.auth.getUser(auth.slice(7).trim());
    if(authError||!authData.user)return odpoved({chyba:"Neplatné přihlášení."},401);
    const userId=authData.user.id,admin=createClient(url,secretKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:profile,error:roleError}=await admin.from("uzivatele").select("role").eq("user_id",userId).maybeSingle();
    if(roleError)return odpoved({chyba:"Nelze ověřit oprávnění."},500);
    if(!["vedeni","technologie"].includes(profile?.role))return odpoved({chyba:"Přístup pouze pro vedení a technologii."},403);
    const length=Number(req.headers.get("content-length")||"0");if(length>12000)return odpoved({chyba:"Požadavek je příliš velký."},413);
    const raw=await req.text();if(raw.length>12000)return odpoved({chyba:"Požadavek je příliš velký."},413);
    let parsed:unknown;try{parsed=JSON.parse(raw)}catch{return odpoved({chyba:"Neplatný JSON."},400)}
    if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return odpoved({chyba:"Neplatný požadavek."},400);
    const body=parsed as Record<string,unknown>,allowed=["akce","metoda","cesta","parametry","verejny_klic","vyzva_id","podpis"];
    if(Object.keys(body).length!==allowed.length||Object.keys(body).some(k=>!allowed.includes(k))||typeof body.akce!=="string"||body.metoda!=="POST"||body.cesta!=="/functions/v1/vyrobky-operacni-bezpecne"||!["cteni","zpracovat","zahajit-odstredeni","zahajit-odmasteni","zapsat-prijem","vyridit-zastavene","upravit-vahu-kooperace","smazat-nedoruceny-zaznam","potvrdit-prijem","vytvorit-balik-kooperace","potvrdit-prijem-baliku","uzavrit-zbytek-kooperace","otevrit-aktualni-vykres","cteni-historie-materialu-pruvodky","cteni-taveb-pruvodek","otevrit-atesty-tavby"].includes(body.akce)||!validParams(body.akce,body.parametry))return odpoved({chyba:"Operace není povolena."},400);
    if(!platnyKlic(body.verejny_klic)||typeof body.vyzva_id!=="string"||! /^[0-9a-f-]{36}$/i.test(body.vyzva_id)||typeof body.podpis!=="string"||body.podpis.length!==86)return odpoved({chyba:"Chybí platné ověření prohlížeče."},400);
    const pub={kty:"EC",crv:"P-256",x:body.verejny_klic.x,y:body.verejny_klic.y};
    const {data:browser,error:browserError}=await admin.from("schvalene_prohlizece").select("id,stav").eq("user_id",userId).eq("verejny_klic",JSON.stringify(pub)).maybeSingle();
    if(browserError)return odpoved({chyba:"Nelze ověřit prohlížeč."},500);
    if(!browser||browser.stav!=="schvaleno")return odpoved({chyba:"Prohlížeč není schválený."},403);
    const sig=decode(body.podpis);if(!sig||sig.length!==64)return odpoved({chyba:"Neplatný podpis."},400);
    const {data:challenge,error:challengeError}=await admin.from("vyzvy_prohlizecu").update({pouzito:new Date().toISOString()}).eq("id",body.vyzva_id).eq("user_id",userId).eq("prohlizec_id",browser.id).is("pouzito",null).gt("platnost_do",new Date().toISOString()).select("vyzva").maybeSingle();
    if(challengeError)return odpoved({chyba:"Nelze ověřit výzvu."},500);
    if(!challenge)return odpoved({chyba:"Výzva vypršela nebo již byla použita."},403);
    const command=JSON.stringify({akce:body.akce,metoda:body.metoda,cesta:body.cesta,parametry:body.parametry});
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(command)),fingerprint=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    const message=challenge.vyzva+":vyrobky-operacni-bezpecne:v1:"+fingerprint;
    const key=await crypto.subtle.importKey("jwk",{...pub,ext:true,key_ops:["verify"]},{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,sig,new TextEncoder().encode(message)))return odpoved({chyba:"Nesprávný podpis."},403);
    if(body.akce==="cteni"){
      const [vahy,fronta,trasy,behy,odmastene,historie,zastavene,vyrizeni,baliky]=await Promise.all([
        rows(admin,"sklad_vyrobku_kooperace_vazeni_historie","vytvoreno_at"),
        rows(admin,"sklad_vyrobku_operacni_fronta","vytvoreno_at"),
        rows(admin,"sklad_vyrobku_operacni_trasy","poradi"),
        rows(admin,"sklad_vyrobku_operacni_beh","upraveno_at"),
        rows(admin,"sklad_vyrobku_odmastene","upraveno_at"),
        rows(admin,"sklad_vyrobku_operacni_historie","vytvoreno_at"),
        rows(admin,"sklad_vyrobku_zastavene_kusy","vytvoreno_at"),
        rows(admin,"sklad_vyrobku_zastavene_historie","vytvoreno_at"),
        rows(admin,"sklad_vyrobku_kooperacni_balicky","vytvoreno_at"),
      ]);
      const prvniKroky=trasy.filter(x=>Number(x.poradi)===1).sort((a,b)=>String(a.cislo_vykresu).localeCompare(String(b.cislo_vykresu),"cs",{numeric:true}));
      const zahajitelne={
        odstredeni:prvniKroky.filter(x=>x.operace==="odstredeni").map(x=>x.cislo_vykresu),
        odmasteni:prvniKroky.filter(x=>x.operace==="odmasteni").map(x=>x.cislo_vykresu)
      };
      return odpoved({overeno:true,data:{zahajitelne,fronta:fronta.filter(x=>Number(x.cekajici_ks)>0),trasy,behy,odmastene,historie,zastavene,vyrizeni,vahy,baliky:baliky.filter(x=>!x.uzavreno_at&&Number(x.pocet_prijato)<Number(x.pocet_odeslano))}});
    }
    if(body.akce==="cteni-historie-materialu-pruvodky"){
      const p=body.parametry as Record<string,unknown>;
      const {data:history,error}=await admin.from("web_historie_podrobnejsi")
        .select("datum_operace,operace,material_id,smkh,tavba,pocet_operace,osobni_cislo,pruvodka,historie_id")
        .eq("pruvodka",String(p.pruvodka).trim())
        .order("datum_operace",{ascending:false,nullsFirst:false})
        .limit(300);
      if(error)return odpoved({chyba:"Historii materiálu pro tuto průvodku se nepodařilo načíst."},500);
      return odpoved({overeno:true,data:{historie:history||[]}});
    }
    if(body.akce==="cteni-taveb-pruvodek"){
      const p=body.parametry as Record<string,unknown>,routes=(p.pruvodky as string[]).map(route=>route.trim());
      const {data:history,error}=await admin.from("web_historie_podrobnejsi")
        .select("pruvodka,tavba,operace,datum_operace")
        .in("pruvodka",routes)
        .not("tavba","is",null)
        .order("datum_operace",{ascending:false,nullsFirst:false})
        .limit(10000);
      if(error)return odpoved({chyba:"Tavby podle průvodek se nepodařilo načíst."},500);
      return odpoved({overeno:true,data:{historie:history||[]}});
    }
    if(body.akce==="otevrit-atesty-tavby"){
      if(profile?.role!=="vedeni")return odpoved({chyba:"Přístup k atestům tavby je pouze pro vedení."},403);
      const p=body.parametry as Record<string,unknown>,route=String(p.pruvodka).trim(),heat=String(p.tavba).trim();
      const {data:history,error:historyError}=await admin.from("web_historie_podrobnejsi")
        .select("material_id,operace")
        .eq("pruvodka",route)
        .eq("tavba",heat)
        .order("datum_operace",{ascending:false,nullsFirst:false})
        .limit(500);
      if(historyError)return odpoved({chyba:"Materiál podle průvodky a tavby se nepodařilo dohledat."},500);
      const normalize=(value:string)=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("cs");
      const withdrawals=(history||[]).filter(row=>normalize(String(row.operace||"")).includes("odebr"));
      const source=withdrawals.length?withdrawals:(history||[]);
      const materialIds=[...new Set(source.map(row=>Number(row.material_id)).filter(id=>Number.isSafeInteger(id)&&id>0))];
      if(!materialIds.length)return odpoved({overeno:true,data:{soubory:[]}});
      const {data:documents,error:documentsError}=await admin.from("dokumenty_materialu")
        .select("id,material_id,typ,cesta,vytvoreno")
        .in("material_id",materialIds)
        .eq("typ","atest")
        .order("vytvoreno",{ascending:false})
        .limit(100);
      if(documentsError)return odpoved({chyba:"A-testy k tavbě se nepodařilo načíst."},500);
      const files:Record<string,unknown>[]=[];
      for(const doc of documents||[]){
        if(!materialIds.includes(Number(doc.material_id))||typeof doc.cesta!=="string"||!/^dokumenty\/[0-9]+\/atest\/[a-f0-9-]{36}\.(jpg|jpeg|png|webp|pdf)$/i.test(doc.cesta)||doc.cesta.split("/")[1]!==String(doc.material_id))continue;
        const {data:signed,error:signedError}=await admin.storage.from("atesty").createSignedUrl(doc.cesta,300);
        if(signedError||!signed?.signedUrl)continue;
        const {data:download,error:downloadError}=await admin.storage.from("atesty").createSignedUrl(doc.cesta,300,{download:true});
        const extension=doc.cesta.split(".").pop()?.toLowerCase();
        const mime=extension==="pdf"?"application/pdf":extension==="png"?"image/png":extension==="webp"?"image/webp":"image/jpeg";
        files.push({material_id:doc.material_id,cesta:doc.cesta,vytvoreno:doc.vytvoreno,url:signed.signedUrl,download_url:downloadError?null:download?.signedUrl||null,mime});
      }
      return odpoved({overeno:true,data:{soubory:files}});
    }
    if(body.akce==="otevrit-aktualni-vykres"){
      const p=body.parametry as Record<string,unknown>;
      const {data:v,error:ve}=await admin.from("technicka_dokumentace_verze").select("nazev,mime,storage_path,verze,revize").eq("typ","vykresy").is("stroj",null).eq("cislo",p.cislo_vykresu).eq("stav","aktualni").maybeSingle();
      if(ve)return odpoved({chyba:"Nelze načíst aktuální výkres."},500);
      if(!v)return odpoved({chyba:"Pro tento výkres není uložen aktuální soubor."},404);
      if(!["application/pdf","image/jpeg","image/png","image/webp"].includes(v.mime))return odpoved({chyba:"Formát aktuálního výkresu nelze zobrazit."},415);
      const {data:signed,error:se}=await admin.storage.from("vykresy").createSignedUrl(v.storage_path,120);
      if(se||!signed?.signedUrl)return odpoved({chyba:"Aktuální výkres nelze bezpečně otevřít."},500);
      return odpoved({overeno:true,data:{url:signed.signedUrl,mime:v.mime,nazev:v.nazev,revize:v.revize,verze:v.verze}});
    }
    if(body.akce==="smazat-nedoruceny-zaznam"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_nedoruceny_zaznam_smazat",{p_user_id:userId,p_historie_id:p.historie_id});
      if(error)return odpoved({chyba:error.message||"Odstranění nedoručeného záznamu se nezdařilo."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="zahajit-odstredeni"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_operacni_odstredeni_zahajit",{p_user_id:userId,p_cislo_vykresu:p.cislo_vykresu,p_pruvodka:p.pruvodka,p_pocet:p.pocet});
      if(error)return odpoved({chyba:error.message||"Zápis počátečního odstředění selhal."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="zahajit-odmasteni"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_operacni_odmasteni_zahajit",{p_user_id:userId,p_cislo_vykresu:p.cislo_vykresu,p_pruvodka:p.pruvodka,p_pocet:p.pocet});
      if(error)return odpoved({chyba:error.message||"Zápis počátečního odmaštění selhal."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="vytvorit-balik-kooperace"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_kooperacni_balik_vytvorit",{p_user_id:userId,p_fronta_id:p.fronta_id,p_pocet:p.pocet});
      if(error)return odpoved({chyba:error.message||"Vytvoření balíku kooperace se nezdařilo."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="potvrdit-prijem-baliku"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_kooperacni_balik_prijmout",{p_user_id:userId,p_balik_id:p.balik_id,p_pocet:p.pocet});
      if(error)return odpoved({chyba:error.message||"Potvrzení příjmu balíku se nezdařilo."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="uzavrit-zbytek-kooperace"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_kooperacni_balik_uzavrit_nedoruceno",{p_user_id:userId,p_balik_id:p.balik_id});
      if(error)return odpoved({chyba:error.message||"Uzavření zbytku kooperace se nezdařilo."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="potvrdit-prijem"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_operacni_prijem_potvrdit",{p_user_id:userId,p_fronta_id:p.fronta_id});
      if(error)return odpoved({chyba:error.message||"Potvrzení příjmu se nezdařilo."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="zapsat-prijem"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_operacni_prijem_zapis",{
        p_user_id:userId,p_fronta_id:p.fronta_id,p_dobre:p.dobre,p_zastavene:p.zastavene,p_chybi:p.chybi,p_poznamka:p.poznamka
      });
      if(error)return odpoved({chyba:error.message||"Zápis příjmu se nezdařil."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="vyridit-zastavene"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_zastavene_vyrizeni",{p_user_id:userId,p_zastavene_id:p.zastavene_id,p_opravit:p.opravit,p_zlikvidovat:p.zlikvidovat,p_poznamka:p.poznamka});
      if(error)return odpoved({chyba:error.message||"Vyřízení zastavených kusů se nezdařilo."},400);
      return odpoved({overeno:true,data:result});
    }
    if(body.akce==="upravit-vahu-kooperace"){
      const p=body.parametry as Record<string,unknown>;
      const {data:result,error}=await admin.rpc("sklad_vyrobku_operacni_kooperace_upravit_vahu",{p_user_id:userId,p_fronta_id:p.fronta_id,p_novy_pocet:p.novy_pocet});
      if(error)return odpoved({chyba:error.message||"Oprava počtu po převážení se nezdařila."},400);
      return odpoved({overeno:true,data:result});
    }
    const p=body.parametry as Record<string,unknown>;
    const {data:queue,error:queueError}=await admin.from("sklad_vyrobku_operacni_fronta").select("id,operace,cekajici_ks").eq("id",p.fronta_id).maybeSingle();
    if(queueError)return odpoved({chyba:"Frontu kroku se nepodařilo ověřit."},500);
    if(!queue||queue.operace!==p.operace)return odpoved({chyba:"Záznam nepatří do této operace."},403);
    const {data:result,error}=await admin.rpc("sklad_vyrobku_operacni_krok_zapis",{p_user_id:userId,p_fronta_id:p.fronta_id,p_pocet:p.pocet});
    if(error)return odpoved({chyba:error.message||"Zápis operace se nezdařil."},400);
    return odpoved({overeno:true,data:result});
  }catch(e){return odpoved({chyba:e instanceof Error?e.message:"Operaci se nepodařilo dokončit."},400)}
});


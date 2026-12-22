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
    if(data.metoda!=="POST" || data.cesta!=="/functions/v1/vykresy-bezpecne" || !["zakaznici","kusy","kus_nahled","kus_ulozit","ulozit_zakaznika","materialy","ulozit_material","pridat_material","seznam","seznam_nastaveni","sazby","ulozit_sazby","ulozit_sazbu_kooperace","udaje_slozky","ulozit_udaje_slozky","nastavit_vyrobu","slozka","nahrat","nova_slozka","archiv","archivni_soubor","nastavit_revizi","nastavit_aktualni","odstranit_aktualni","odstranit_verzi","usporadat_revizni_slozky","upravit_metadata"].includes(String(a))) return odpoved({chyba:"Nepovolena operace."},403);
    const readActions=["zakaznici","materialy","seznam","seznam_nastaveni","sazby","kusy"];
    const objectActions=["ulozit_material","pridat_material","ulozit_sazby","kus_nahled","kus_ulozit"];
    if(readActions.includes(String(a))?par!==null:objectActions.includes(String(a))?(!par||typeof par!=="object"||Array.isArray(par)):(!par||typeof par!=="object"||Array.isArray(par)||typeof par.cislo!=="string"||!/^[0-9]{5}$/.test(par.cislo)))return odpoved({chyba:"Neplatne parametry."},400);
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
      if(a==="zakaznici"||a==="ulozit_zakaznika"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Pouze vedení."},403);
        if(a==="zakaznici"){const {data:rows,error}=await admin.from("objednavky_zakaznici").select("*").order("cislo");if(error)return odpoved({chyba:"Zákazníky nelze načíst."},500);return odpoved({overeno:true,data:rows});}
        const fields=["nazev","vzdalenost_km","ico","dic","splatnost_f","ulice","mesto","fakturace","kontakt","telefon","email","fakturace_kontakt","fakturace_telefon","fakturace_email","dodaci_kontakt","dodaci_telefon","dodaci_email","web","splatnost_faktur","telefon_druhy","datova_schranka"];
        if(typeof par.cislo!=="string"||!par.cislo.trim()||par.cislo.length>30)return odpoved({chyba:"Zadejte označení zákazníka."},400);
        const row={cislo:par.cislo.trim()};
        for(const k of fields){const v=par[k];if(k==="nazev"){if(typeof v!=="string"||!v.trim()||v.length>240)return odpoved({chyba:"Název firmy je povinný."},400);row[k]=v.trim()}else if(k==="vzdalenost_km"){if(v!==null&&(typeof v!=="number"||!Number.isFinite(v)||v<0||v>100000))return odpoved({chyba:"Kilometry musí být nezáporné číslo."},400);row[k]=v}else{if(v!==null&&typeof v!=="string")return odpoved({chyba:"Neplatná hodnota."},400);row[k]=typeof v==="string"?v.trim():null}}
        const {data:saved,error}=await admin.from("objednavky_zakaznici").upsert(row,{onConflict:"cislo"}).select("*").single();
        if(error)return odpoved({chyba:"Zákazníka nelze uložit."},500);return odpoved({overeno:true,data:saved});
      }
      if(a==="materialy"||a==="ulozit_material"||a==="pridat_material"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Materiál může zobrazit a upravovat pouze vedení."},403);
        if(a==="materialy"){
          const {data:rows,error}=await admin.from("objednavky_materialy").select("id,excel_row,poradi,cells,updated_at").order("poradi").limit(1000);
          if(error)return odpoved({chyba:"Seznam materiálu nelze načíst."},500);
          return odpoved({overeno:true,data:rows});
        }
        const cells=par.cells;
        if(!Array.isArray(cells)||cells.length!==26||cells.some(v=>typeof v!=="string"||v.length>1000)||!String(cells[2]??"").trim())return odpoved({chyba:"Vyplňte položku a zkontrolujte hodnoty."},400);
        if(a==="ulozit_material"){
          if(!Number.isSafeInteger(par.id)||par.id<=0)return odpoved({chyba:"Záznam materiálu nebyl nalezen."},400);
          const {data:saved,error}=await admin.from("objednavky_materialy").update({cells,updated_at:new Date().toISOString(),updated_by:userId}).eq("id",par.id).select("id,excel_row,poradi,cells,updated_at").maybeSingle();
          if(error||!saved)return odpoved({chyba:"Záznam materiálu nelze uložit."},500);
          return odpoved({overeno:true,data:saved});
        }
        const {data:last,error:le}=await admin.from("objednavky_materialy").select("excel_row,poradi").order("poradi",{ascending:false}).limit(1);
        if(le)return odpoved({chyba:"Nelze určit pořadí nového záznamu."},500);
        const nextRow=(last?.[0]?.excel_row??5)+1,nextOrder=(last?.[0]?.poradi??5)+1;
        const {data:saved,error}=await admin.from("objednavky_materialy").insert({excel_row:nextRow,poradi:nextOrder,cells,updated_by:userId}).select("id,excel_row,poradi,cells,updated_at").single();
        if(error||!saved)return odpoved({chyba:"Nový záznam materiálu nelze uložit."},500);
        return odpoved({overeno:true,data:saved});
      }
      if(["kusy","kus_nahled","kus_ulozit"].includes(String(a))){
        if(profil.role!=="vedeni")return odpoved({chyba:"Pouze vedení."},403);
        const [rates,materials,companies,items,folders]=await Promise.all([
          admin.from("vykresy_kalkulacni_sazby").select("sazby").eq("id",1).single(),
          admin.from("objednavky_materialy").select("cells").limit(1000),
          admin.from("objednavky_zakaznici").select("cislo,nazev,vzdalenost_km").limit(1000),
          a==="kusy"?admin.from("kalkulace_kusy").select("id,verze,vstupy").order("id").limit(1000):null,
          a==="kusy"?admin.from("vykresy_slozky").select("cislo,nazev").limit(1000):null
        ]);
        if([rates,materials,companies,items,folders].some(x=>x?.error)||!rates.data)return odpoved({chyba:"Nelze načíst podklady kalkulace."},500);
        const ratesNow=rates.data.sazby;
        const key=(x:unknown)=>String(x??"").replace(/\s/g,"").toUpperCase();
        const num=(x:unknown)=>{const s=key(x).replace(",",".");return /^\d+(\.\d+)?$/.test(s)&&Number.isFinite(+s)?+s:null};
        const firms=new Map((companies.data??[]).map(x=>[key(x.cislo),x] as const));
        const bars=new Map<string,{kg:number|null,price:number|null,conflict:boolean}>();
        for(const {cells:c} of materials.data??[]){
          const code=key(c?.[2]);if(!/^Z?\d{6}$/.test(code))continue;
          const kg=num(c[4]),price=num(c[5]),prev=bars.get(code);
          bars.set(code,{kg,price,conflict:!!prev&&(prev.conflict||prev.kg!==kg||prev.price!==price)});
        }
        function pricePiece(v:Record<string,unknown>){
          const errors:string[]=[];
          function n(k:string,label:string){
            if(!key(v[k]))return 0;
            const x=num(v[k]);if(x===null)errors.push(label+" – neplatné číslo");return x??0;
          }
          const batch=n("davka","Dávka"),hours=n("hodiny","Seřízení"),seconds=n("sekundy","Čas"),machine=key(v.stroj);
          const spin=n("spin","Odstředění"),wash=n("wash","Odmaštění");
          const rate=num(ratesNow.stroje_kc_za_hod?.[machine]);
          if(machine!=="KOO"&&(rate===null||!seconds))errors.push("Doplňte stroj a čas výroby");
          const work=machine==="KOO"?0:seconds*(rate??0)/3600;
          let coop=0,km=0;
          for(let i=1;i<=3;i++){
            const id=key(v["dod"+i]).split("-")[0],cost=n("cena"+i,"Kooperace "+i);
            coop+=cost;
            if(!id||id==="0"){if(cost)errors.push("Doplňte dodavatele "+i);continue}
            const distance=num(firms.get(id)?.vzdalenost_km);
            if(distance===null)errors.push("Chybí km dodavatele "+id);
            km+=distance??0;
            if(!key(v["cena"+i]))errors.push("Doplňte cenu kooperace "+i);
          }
          if((hours||km)&&(!batch||!Number.isInteger(batch)))errors.push("Doplňte počet kusů v dávce");
          const length=n("delka","Délka"),step=length+n("pridavek","Přídavek"),end=n("konec","Konec tyče");
          const pieces=length&&end<3000?Math.floor((3000-end)*1e6/Math.round(step*1e6)):0;
          const code=key(v.smkh),bar=bars.get(code),net=n("vaha","Váha kusu");
          if(code||machine!=="KOO"){
            if(!bar||bar.conflict||!bar.kg||bar.price===null)errors.push(bar?.conflict?"Rozdílné údaje SMKH "+code:"Zkontrolujte SMKH, kg/3 m a Kč/kg");
            if(!pieces||!Number.isFinite(pieces))errors.push("Zkontrolujte délku a konec tyče");
          }
          const gross=bar?.kg&&!bar.conflict&&pieces?bar.kg/pieces:null;
          if(gross!==null&&net>gross)errors.push("Váha kusu přesahuje spotřebu materiálu");
          const costs={stroj:work,serizeni:hours?hours*ratesNow.serizeni_kc_za_hod/(batch||NaN):0,
            odstredeni:spin?ratesNow.odstredeni_kc_za_hod/spin:0,odmasteni:wash?ratesNow.prani_kc_za_hod/wash:0,
            kooperace:coop,doprava:km?km*ratesNow.kooperace_kc_za_km/(batch||NaN):0,
            material:gross!==null&&bar?.price!=null?gross*bar.price:machine==="KOO"&&!code?0:NaN};
          const sum=Object.values(costs).reduce((a,b)=>a+b,0);
          if(!Number.isFinite(sum)&&!errors.length)errors.push("Zkontrolujte sazby");
          return {costs,km,pieces:pieces||null,waste:gross!==null&&net&&gross>=net?gross-net:null,errors,total:errors.length?null:Math.round(sum*100)/100};
        }
        if(a==="kusy")return odpoved({overeno:true,data:{rows:items!.data!.map(x=>({...x,result:pricePiece(x.vstupy)})),folders:folders!.data,companies:companies.data?.map(x=>[key(x.cislo),x.nazev]),bars:[...bars.keys()]}});
        const v=par.vstupy as Record<string,unknown>;
        if(!v||typeof v!=="object"||Array.isArray(v)||JSON.stringify(v).length>12000||Object.values(v).some(x=>x!==null&&typeof x!=="number"&&typeof x!=="string"))return odpoved({chyba:"Neplatné údaje."},400);
        const result=pricePiece(v);
        if(a==="kus_nahled")return odpoved({overeno:true,data:result});
        if(!key(v.vykres))return odpoved({chyba:"Doplňte výkres."},400);
        const row={vstupy:v,upravil:userId,zmeneno:new Date().toISOString()};
        if(par.id==null){
          const {data:folder}=await admin.from("vykresy_slozky").select("cislo").eq("cislo",key(v.vykres)).maybeSingle();
          if(!folder)return odpoved({chyba:"Nejdřív založte výkres."},400);
        }
        const query=par.id==null?admin.from("kalkulace_kusy").insert(row):admin.from("kalkulace_kusy").update({...row,verze:Number(par.verze)+1}).eq("id",par.id).eq("verze",par.verze);
        const {data:saved,error}=await query.select("id,verze,vstupy").maybeSingle();
        if(error||!saved)return odpoved({chyba:"Uložení selhalo nebo kus mezitím změnil jiný uživatel. Obnovte stránku."},409);
        return odpoved({overeno:true,data:{...saved,result}});
      }
      const bucket=admin.storage.from("vykresy");
      if(a==="seznam"){
        const sloupce=profil.role==="vedeni"?"cislo,nazev,cislo_vykresu_zakaznika,material":"cislo";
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
      if(a==="sazby"||a==="ulozit_sazby"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Sazby může zobrazit a upravit pouze vedení."},403);
        const {data:rateRow,error:rateError}=await admin.from("vykresy_kalkulacni_sazby").select("sazby,updated_at").eq("id",1).maybeSingle();
        if(rateError||!rateRow)return odpoved({chyba:"Kalkulační sazby nelze načíst."},500);
        if(a==="sazby"){
          const {data:rows,error:rowsError}=await admin.from("vykresy_slozky_udaje").select("cislo,data,updated_at").order("cislo").limit(10000);
          if(rowsError)return odpoved({chyba:"Sazby kooperací nelze načíst."},500);
          const kooperace=(rows??[]).flatMap((row:Record<string,unknown>)=>{
            const d=row.data&&typeof row.data==="object"?row.data as Record<string,unknown>:{};
            const list=Array.isArray(d.kooperace)?d.kooperace as Record<string,unknown> []:[];
            return list.map((c,index)=>({cislo:String(row.cislo),index,kod_dodavatele:c.kod_dodavatele??"",popis:c.popis??"",cena_kc_ks:c.cena_kc_ks??null,km:c.km??null,updated_at:row.updated_at??null}));
          });
          return odpoved({overeno:true,data:{sazby:rateRow.sazby,updated_at:rateRow.updated_at,kooperace}});
        }
        const s=par.sazby;
        if(!s||typeof s!=="object"||Array.isArray(s))return odpoved({chyba:"Sazby jsou neplatné."},400);
        const num=(v:unknown,max=100000000)=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=max;
        const machines=s.stroje_kc_za_hod;
        if(!num(s.kurz_kc_za_eur,1000000)||s.kurz_kc_za_eur<=0||!machines||typeof machines!=="object"||Array.isArray(machines)||!num((machines as Record<string,unknown>)["10"])||!num((machines as Record<string,unknown>)["20"])||!num((machines as Record<string,unknown>)["32"])||!num(s.serizeni_kc_za_hod)||!num(s.odstredeni_kc_za_hod)||!num(s.prani_kc_za_hod)||!num(s.kooperace_kc_za_km))return odpoved({chyba:"Všechny sazby musí být nezáporná čísla; kurz musí být kladný."},400);
        const normalized={kurz_kc_za_eur:s.kurz_kc_za_eur,stroje_kc_za_hod:{10:(machines as Record<string,unknown>)["10"],20:(machines as Record<string,unknown>)["20"],32:(machines as Record<string,unknown>)["32"]},serizeni_kc_za_hod:s.serizeni_kc_za_hod,odstredeni_kc_za_hod:s.odstredeni_kc_za_hod,prani_kc_za_hod:s.prani_kc_za_hod,kooperace_kc_za_km:s.kooperace_kc_za_km};
        let update=admin.from("vykresy_kalkulacni_sazby").update({sazby:normalized,updated_at:new Date().toISOString()}).eq("id",1);
        if(typeof par.expected_updated_at==="string")update=update.eq("updated_at",par.expected_updated_at);
        const {data:saved,error:saveError}=await update.select("sazby,updated_at").maybeSingle();
        if(saveError||!saved)return odpoved({chyba:"Sazby se mezitím změnily; obnovte stránku."},409);
        return odpoved({overeno:true,data:saved});
      }
      const cislo=String(par.cislo);

      if(a==="ulozit_sazbu_kooperace"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Sazby může upravovat pouze vedení."},403);
        const index=par.index;
        const cena=par.cena_kc_ks,km=par.km;
        if(!Number.isSafeInteger(index)||index<0||index>4||typeof cena!=="number"||!Number.isFinite(cena)||cena<0||cena>100000000||typeof km!=="number"||!Number.isFinite(km)||km<0||km>100000000)return odpoved({chyba:"Cena a vzdálenost musí být nezáporná čísla."},400);
        const {data:row,error:rowError}=await admin.from("vykresy_slozky_udaje").select("data,updated_at").eq("cislo",cislo).maybeSingle();
        if(rowError||!row)return odpoved({chyba:"Výkres nebyl nalezen."},404);
        const d=row.data&&typeof row.data==="object"?JSON.parse(JSON.stringify(row.data)) as Record<string,unknown>:{};
        const list=Array.isArray(d.kooperace)?d.kooperace as Record<string,unknown>[]:[];
        if(!list[index])return odpoved({chyba:"Kooperace nebyla nalezena."},404);
        list[index]={...list[index],cena_kc_ks:cena,km};
        d.kooperace=list;
        let update=admin.from("vykresy_slozky_udaje").update({data:d,updated_at:new Date().toISOString(),updated_by:userId}).eq("cislo",cislo);
        if(typeof par.expected_updated_at==="string")update=update.eq("updated_at",par.expected_updated_at);
        const {data:saved,error:saveError}=await update.select("cislo,data,updated_at").maybeSingle();
        if(saveError||!saved)return odpoved({chyba:"Záznam se mezitím změnil; obnovte stránku."},409);
        return odpoved({overeno:true,data:{cislo:saved.cislo,index,cena_kc_ks:cena,km,updated_at:saved.updated_at}});
      }
      const emptyData={nabidka:{datum_pop:null,plati_do:null,termin_vyroby:null,cislo_nabidky:null,zakaznik_kod:null,rok:null,poradi:null,cena_kc_ks:null,kusu_rok:null,ks_davka:null,data_zakaznik:null},vyroba:{stroj:"",serizeni_hod:null,cas_kusu_s:null,vzorky:null,opracovani:null,odstredeni_ks_hod:null,prani_ks_hod:null,kusu_smena:null},vyrobek:{cista_vaha_kg:null,delka_mm:null,pridavek_mm:null},material:{polozka:null,nazev:null,konec_tyce_mm:null,zacisteni_tyce_mm:null},baleni:{kusu_klt_vyroba:null,typ_klt_vyroba:null,vaha_klt_vyroba_kg:null,kusu_klt_expedice:null,typ_klt_expedice:null,vaha_klt_expedice_kg:null},kooperace:[]};

      if(a==="udaje_slozky"||a==="ulozit_udaje_slozky"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Údaje složky může zobrazit a upravit pouze vedení."},403);
        const {data:row,error:rowError}=await admin.from("vykresy_slozky_udaje").select("cislo,data").eq("cislo",cislo).maybeSingle();
        if(rowError||!row)return odpoved({chyba:"Údaje složky nelze načíst."},404);
        const {data:rateRow,error:rateError}=await admin.from("vykresy_kalkulacni_sazby").select("sazby").eq("id",1).single();
        if(rateError||!rateRow)return odpoved({chyba:"Kalkulační sazby nelze načíst."},500);
        const stored=Object.keys(row.data).length===0?emptyData:row.data;
        // Keep only current material fields, including when a previously opened form is saved.
        const materialFields=(m:Record<string,unknown>)=>({
          polozka:m.polozka,nazev:m.nazev,konec_tyce_mm:m.konec_tyce_mm,
          zacisteni_tyce_mm:m.zacisteni_tyce_mm===undefined?(stored.material?.zacisteni_tyce_mm??null):m.zacisteni_tyce_mm
        });
        const calculate=(d:Record<string,unknown>,r:Record<string,unknown>)=>{
          const num=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:null;
          const offer=(d.nabidka&&typeof d.nabidka==="object"?d.nabidka:{}) as Record<string,unknown>;
          const prod=(d.vyroba&&typeof d.vyroba==="object"?d.vyroba:{}) as Record<string,unknown>;
          const item=(d.vyrobek&&typeof d.vyrobek==="object"?d.vyrobek:{}) as Record<string,unknown>;
          const mat=(d.material&&typeof d.material==="object"?d.material:{}) as Record<string,unknown>;
          const coops=Array.isArray(d.kooperace)?d.kooperace as Record<string,unknown>[]:[];
          const batch=num(offer.ks_davka),price=num(offer.cena_kc_ks),fx=num(r.kurz_kc_za_eur);
          const length=num(item.delka_mm),allowance=num(item.pridavek_mm),barEnd=num(mat.konec_tyce_mm);
          const facing=num(mat.zacisteni_tyce_mm)??0;
          const usableLength=barEnd!==null?3000-barEnd-facing:null;
          const pieces=length!==null&&allowance!==null&&usableLength!==null&&length+allowance>0&&usableLength>=0?Math.floor(usableLength/(length+allowance)):null;
          const machine=String(prod.stroj??"");
          const machineRates=(r.stroje_kc_za_hod&&typeof r.stroje_kc_za_hod==="object"?r.stroje_kc_za_hod:{}) as Record<string,unknown>;
          const setupHours=num(prod.serizeni_hod),pieceSeconds=num(prod.cas_kusu_s);
          const setupRate=num(r.serizeni_kc_za_hod),machineRate=num(machineRates[machine]);
          const setupCost=setupHours===0?0:setupHours!==null&&batch!==null&&batch>0&&setupRate!==null?setupHours*setupRate/batch:null;
          const machineCost=pieceSeconds===0?0:pieceSeconds!==null&&machineRate!==null?pieceSeconds*machineRate/3600:machine==="KOO"?0:null;
          const perHour=(rateKey:string,throughputKey:string)=>{
            const rate=num(r[rateKey]),throughput=num(prod[throughputKey]);
            return throughput===0?0:rate!==null&&throughput!==null&&throughput>0?rate/throughput:null;
          };
          const centrifugeCost=perHour("odstredeni_kc_za_hod","odstredeni_ks_hod");
          const washCost=perHour("prani_kc_za_hod","prani_ks_hod");
          const coopCost=coops.reduce((sum,c)=>sum+(num(c.cena_kc_ks)??0),0);
          const coopDistance=coops.reduce((sum,c)=>sum+(num(c.km)??0),0);
          const transportRate=num(r.kooperace_kc_za_km);
          const transportCost=batch!==null&&batch>0&&transportRate!==null?coopDistance*transportRate/batch:null;
          const costs=[setupCost,machineCost,centrifugeCost,washCost,coopCost,transportCost];
          const subtotal=costs.every(v=>v!==null)?costs.reduce<number>((sum,v)=>sum+(v??0),0):null;
          const round=(v:number|null)=>v===null?null:Math.round((v+Number.EPSILON)*1e9)/1e9;
          return {
            cena_eur_ks:price!==null&&fx!==null&&fx>0?round(price/fx):null,
            kusu_z_tycky_3m:pieces,
            naklady_kc_ks:{
              serizeni:round(setupCost),stroj:round(machineCost),odstredeni:round(centrifugeCost),
              prani:round(washCost),kooperace:round(coopCost),doprava_kooperace:round(transportCost),
              mezisoucet_bez_materialu:round(subtotal)
            },
            pravidla:{
              kusu_z_tycky_3m:"FLOOR((3000 − konec tyče − začištění tyče) / (délka kusu + přídavek))",
              cena_eur_ks:"Cena v Kč / kurz Kč za EUR",
              serizeni:"Sazba seřízení × hodiny seřízení / kusy v dávce",
              stroj:"Čas kusu v sekundách × hodinová sazba stroje / 3600",
              operace:"Hodinová sazba operace / kusy za hodinu; při nule se náklad neúčtuje",
              kooperace:"Součet cen kooperací za kus",
              doprava_kooperace:"Součet kilometrů kooperací × sazba za kilometr / kusy v dávce",
              mezisoucet_bez_materialu:"Seřízení + stroj + odstředění + praní + kooperace + doprava"
            }
          };
        };
        const normalizeText=(v:unknown,max:number)=>v===null||(typeof v==="string"&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v));
        const validNumber=(v:unknown,max=100000000)=>v===null||(typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=max);
        if(a==="udaje_slozky"){
          const {data:basic,error:basicError}=await admin.from("vykresy_slozky").select("cislo,nazev,cislo_vykresu_zakaznika,material").eq("cislo",cislo).maybeSingle();
          if(basicError)return odpoved({chyba:"Základní údaje výkresu nelze načíst."},500);
          const current={...stored,material:materialFields(stored.material??{})};
          const vypocet=calculate(current,rateRow.sazby as Record<string,unknown>);
          const {error:saveError}=await admin.from("vykresy_slozky_udaje").update({vypocet,updated_at:new Date().toISOString()}).eq("cislo",cislo);
          if(saveError)return odpoved({chyba:"Výpočet nelze uložit do Supabase."},500);
          return odpoved({overeno:true,data:{cislo,data:current,vypocet,zaklad:basic}});
        }
        const d=par.data as Record<string,unknown>;
        if(!d||typeof d!=="object"||Array.isArray(d)||JSON.stringify(d).length>16000)return odpoved({chyba:"Údaje jsou neplatné nebo příliš rozsáhlé."},400);
        const groups=["nabidka","vyroba","vyrobek","material","baleni"];
        if(groups.some(g=>!d[g]||typeof d[g]!=="object"||Array.isArray(d[g]))||!Array.isArray(d.kooperace)||d.kooperace.length>5)return odpoved({chyba:"Zkontrolujte všechny části údajů."},400);
        const material=materialFields(d.material as Record<string,unknown>);
        d.material=material;
        const textFields:Record<string,string[]>={nabidka:["datum_pop","plati_do","termin_vyroby","cislo_nabidky","zakaznik_kod","rok","poradi","data_zakaznik"],vyroba:["stroj","opracovani"],material:["polozka","nazev"],baleni:["typ_klt_vyroba","typ_klt_expedice"]};
        for(const [g,keys] of Object.entries(textFields)){const o=d[g] as Record<string,unknown>;for(const k of keys)if(!normalizeText(o[k],240))return odpoved({chyba:"Textové údaje překračují povolenou délku."},400);}
        const numFields:Record<string,string[]>={nabidka:["kusu_rok","ks_davka","cena_kc_ks"],vyroba:["serizeni_hod","cas_kusu_s","vzorky","odstredeni_ks_hod","prani_ks_hod","kusu_smena"],vyrobek:["delka_mm","pridavek_mm","cista_vaha_kg"],material:["konec_tyce_mm","zacisteni_tyce_mm"],baleni:["kusu_klt_vyroba","vaha_klt_vyroba_kg","kusu_klt_expedice","vaha_klt_expedice_kg"]};
        for(const [g,keys] of Object.entries(numFields)){const o=d[g] as Record<string,unknown>;for(const k of keys)if(!validNumber(o[k],k.includes("vaha")||k.includes("kg")?1000000:100000000))return odpoved({chyba:"Číselné údaje musí být nezáporná čísla."},400);}
        if(Number(material.konec_tyce_mm)+Number(material.zacisteni_tyce_mm)>3000)
          return odpoved({chyba:"Konec tyče a začištění dohromady nesmí přesáhnout 3 000 mm."},400);
        const machines=["","0","10","20","32","KOO"];
        if(!machines.includes(String((d.vyroba as Record<string,unknown>).stroj)))return odpoved({chyba:"Vyberte platný stroj."},400);
        for(const c of d.kooperace as Record<string,unknown>[]){
          if(!c||typeof c!=="object"||!normalizeText(c.kod_dodavatele,80)||!normalizeText(c.popis,240)||!validNumber(c.cena_kc_ks,100000000)||!validNumber(c.km,100000000))return odpoved({chyba:"Zkontrolujte údaje kooperací."},400);
        }
        const vypocet=calculate(d,rateRow.sazby as Record<string,unknown>);
        const {data:saved,error:saveError}=await admin.from("vykresy_slozky_udaje").update({data:d,vypocet,updated_at:new Date().toISOString(),updated_by:userId}).eq("cislo",cislo).select("cislo,data,vypocet").single();
        if(saveError||!saved)return odpoved({chyba:"Údaje ani výpočet se nepodařilo uložit."},500);
        return odpoved({overeno:true,data:{...saved,zaklad:null}});
      }
            if(a==="nastavit_vyrobu"){
        if(profil.role!=="vedeni")return odpoved({chyba:"Postup výroby může spravovat pouze vedení."},403);
        const operations=par.operace,coopIds=par.kooperace_typy;
        if(!Array.isArray(operations)||operations.length<1||operations.length>50||operations.some(x=>!['odstredeni','odmasteni','kooperace'].includes(x))||!Array.isArray(coopIds)||coopIds.some(id=>!Number.isSafeInteger(id)||id<=0)||operations.filter(x=>x==='kooperace').length!==coopIds.length)return odpoved({chyba:"Zkontrolujte operace a vybrané kooperace."},400);
        const {data:saved,error}=await admin.rpc("vykres_slozku_nastavit_vyrobu_v2",{p_user_id:userId,p_cislo:cislo,p_hmotnost_kg:null,p_operace:operations,p_kooperace_typy:coopIds});
        if(error)return odpoved({chyba:error.message||"Nastavení výroby nelze uložit."},400);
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
        const {error:detailError}=await admin.from("vykresy_slozky_udaje").insert({cislo,data:emptyData,vypocet:{},updated_by:userId});
        if(detailError){await admin.from("vykresy_slozky").delete().eq("cislo",cislo);return odpoved({chyba:"Slozku se nepodarilo inicializovat."},500);}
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





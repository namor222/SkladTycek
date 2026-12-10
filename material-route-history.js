(() => {
  const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  const nf = new Intl.NumberFormat("cs-CZ");

  window.materialRouteLink = value => {
    const route = String(value ?? "").trim();
    if (!route) return "—";
    return '<button type="button" class="material-route-link" data-material-route="' + esc(route) + '" aria-label="Zobrazit historii materiálu pro průvodku ' + esc(route) + '" title="Zobrazit související historii skladu materiálu">' + esc(route) + "</button>";
  };

  window.productDrawingLink = value => {
    const drawing = String(value ?? "").trim();
    if (!/^[0-9]{5}$/.test(drawing)) return esc(drawing || "—");
    return '<button type="button" class="product-drawing-link" data-product-drawing="' + esc(drawing) + '" aria-label="Otevřít aktuální výkres ' + esc(drawing) + '" title="Otevřít aktuální výkres">' + esc(drawing) + '</button>';
  };

  window.materialHeatLink = (value, route) => {
    const heat = String(value ?? "").trim();
    const pruvodka = String(route ?? "").trim();
    if (!heat || heat === "—" || !pruvodka) return esc(heat || "—");
    return heat.split(",").map(item => item.trim()).filter(Boolean).map(item => '<button type="button" class="product-drawing-link" data-material-heat="' + esc(item) + '" data-material-route="' + esc(pruvodka) + '" aria-label="Otevřít A-test pro tavbu ' + esc(item) + ' a průvodku ' + esc(pruvodka) + '" title="Otevřít A-test materiálu">' + esc(item) + '</button>').join(", ");
  };

  function secureRead(route) {
    return (async () => {
      const {pair, key} = await browserKey();
      const {data: challenge, error: challengeError} = await supabaseClient.functions.invoke("schvalovani-prohlizecu", {body:{akce:"vyzva",verejny_klic:key}});
      if (challengeError || !challenge?.vyzva || !challenge?.vyzva_id) throw new Error("Nepodařilo se získat bezpečnostní výzvu.");
      const command = {akce:"cteni-historie-materialu-pruvodky",metoda:"POST",cesta:"/functions/v1/vyrobky-operacni-bezpecne",parametry:{pruvodka:route}};
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(command)));
      const fingerprint = [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2,"0")).join("");
      const signature = await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,new TextEncoder().encode(challenge.vyzva + ":vyrobky-operacni-bezpecne:v1:" + fingerprint));
      const bytes = String.fromCharCode(...new Uint8Array(signature));
      const podpis = btoa(bytes).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
      const {data,error} = await supabaseClient.functions.invoke("vyrobky-operacni-bezpecne", {body:{...command,verejny_klic:key,vyzva_id:challenge.vyzva_id,podpis}});
      if (error) {
        let message = data?.chyba;
        if (!message && error.context) { try { message = (await error.context.json())?.chyba; } catch {} }
        throw new Error(message || "Načtení historie materiálu selhalo.");
      }
      if (data?.overeno !== true || !Array.isArray(data.data?.historie)) throw new Error(data?.chyba || "Supabase nevrátil platnou historii materiálu.");
      return data.data.historie;
    })();
  }

  async function secureHeatRead(routes) {
    const {pair,key}=await browserKey();
    const {data:challenge,error:challengeError}=await supabaseClient.functions.invoke("schvalovani-prohlizecu",{body:{akce:"vyzva",verejny_klic:key}});
    if(challengeError||!challenge?.vyzva||!challenge?.vyzva_id)throw new Error("Nepodařilo se získat bezpečnostní výzvu.");
    const command={akce:"cteni-taveb-pruvodek",metoda:"POST",cesta:"/functions/v1/vyrobky-operacni-bezpecne",parametry:{pruvodky:routes}};
    const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(command)));
    const fingerprint=[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("");
    const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,new TextEncoder().encode(challenge.vyzva+":vyrobky-operacni-bezpecne:v1:"+fingerprint));
    const bytes=String.fromCharCode(...new Uint8Array(signature)),podpis=btoa(bytes).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
    const {data,error}=await supabaseClient.functions.invoke("vyrobky-operacni-bezpecne",{body:{...command,verejny_klic:key,vyzva_id:challenge.vyzva_id,podpis}});
    if(error){let message=data?.chyba;if(!message&&error.context){try{message=(await error.context.json())?.chyba}catch{}}throw new Error(message||"Načtení tavby podle průvodky selhalo.");}
    if(data?.overeno!==true||!Array.isArray(data.data?.historie))throw new Error(data?.chyba||"Supabase nevrátil platné tavby.");
    return data.data.historie;
  }

  window.loadMaterialHeats = async routes => {
    const unique=[...new Set((routes||[]).map(route=>String(route??"").trim()).filter(Boolean))],result={};
    for(let offset=0;offset<unique.length;offset+=50){
      const batch=unique.slice(offset,offset+50),history=await secureHeatRead(batch),byRoute=new Map();
      history.forEach(row=>{const route=String(row.pruvodka??"").trim();if(!route||!row.tavba)return;if(!byRoute.has(route))byRoute.set(route,[]);byRoute.get(route).push(row);});
      const normalize=value=>String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("cs");
      batch.forEach(route=>{
        const rows=byRoute.get(route)||[],withdrawals=rows.filter(row=>normalize(row.operace).includes("odebr")),source=withdrawals.length?withdrawals:rows;
        result[route]=[...new Set(source.map(row=>String(row.tavba??"").trim()).filter(Boolean))].join(", ")||"—";
      });
    }
    return result;
  };

  function init() {
    if (document.getElementById("materialRouteHistoryDialog")) return;
    const style = document.createElement("style");
    style.textContent = `
      .material-route-link{padding:0;border:0;background:transparent;color:#ef7d00;font:inherit;font-weight:850;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
      .material-route-link:hover{color:#b85f00}
      .product-drawing-link{padding:0;border:0;background:transparent;color:#147fe5;font:inherit;font-weight:850;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
      .product-drawing-link:hover{color:#075eb0}.product-drawing-link:disabled{opacity:.55;cursor:wait}
      .product-drawing-modal[hidden]{display:none!important}.product-drawing-modal{position:fixed;inset:0;z-index:1100;background:#f3f6f9}
      .product-drawing-dialog{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;background:#f3f6f9}
      .product-drawing-head{position:absolute;z-index:2;top:0;left:0;right:0;height:52px;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:6px 12px;background:rgba(243,246,249,.96)}
      .product-drawing-back{min-height:40px;padding:0 16px;border:1px solid #d5e0ec;border-radius:10px;background:#fff;color:#10233e;font:inherit;font-weight:800;cursor:pointer}
      .product-drawing-download{min-height:40px;display:inline-flex;align-items:center;padding:0 16px;border:1px solid #d5e0ec;border-radius:10px;background:#fff;color:#10233e;font:inherit;font-weight:800;text-decoration:none;cursor:pointer}
      .product-drawing-download[hidden]{display:none!important}.product-drawing-download:hover,.product-drawing-back:hover{background:#f7fafc}
      .product-drawing-viewer{position:absolute;inset:52px 0 0;display:flex;flex-direction:column;align-items:center;gap:12px;overflow:auto;padding:12px;background:#f3f6f9}
      .product-drawing-viewer img{display:block;width:100%;height:100%;object-fit:contain}
      .product-drawing-viewer canvas{display:block;max-width:100%;height:auto;background:#fff;box-shadow:0 2px 10px rgba(16,35,62,.12)}
      .product-drawing-error{margin:auto;padding:16px 20px;border:1px solid #f3b4b4;border-radius:12px;background:#fff0f0;color:#a52a2a;font-weight:800}
      @media(max-width:720px){.product-drawing-head{height:48px;padding:5px 8px}.product-drawing-viewer{inset:48px 0 0;padding:8px}}
      .material-history-dialog{width:min(1180px,calc(100vw - 28px));max-width:none;max-height:calc(100dvh - 28px);padding:0;border:1px solid #d5e0ec;border-radius:16px;background:#f3f6f9;color:#10233e;box-shadow:0 24px 70px #10233e44}
      .material-history-dialog::backdrop{background:#15263dcc}
      .material-history-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 18px;background:#f3f6f9;border-bottom:1px solid #d8e1e9}
      .material-history-head h2{margin:0;font-size:20px}
      .material-history-close{min-height:40px;padding:0 16px;border:1px solid #d5e0ec;border-radius:10px;background:#fff;color:#10233e;font:inherit;font-weight:800;cursor:pointer}
      .material-history-body{padding:16px 18px 20px}
      .material-history-status{margin:0 0 12px;color:#687b90}
      .material-history-table-wrap{overflow:auto;border:1px solid #d8e1e9;border-radius:10px;background:#fff}
      .material-history-table{width:100%;border-collapse:collapse;min-width:760px}
      .material-history-table th{padding:10px 12px;background:#eaf1f7;color:#52667c;text-align:left;font-size:11px;white-space:nowrap}
      .material-history-table td{padding:11px 12px;border-top:1px solid #e5ebf1;vertical-align:top}
      .material-history-table tbody tr:nth-child(even){background:#f8fafc}
      .material-history-operation{font-weight:850;color:#10233e}.material-history-operation.is-withdrawal,.material-history-quantity{font-weight:850;color:#d62828;white-space:nowrap}
      .material-history-note{color:#687b90;font-size:12px}
      @media(max-width:600px){.material-history-head{padding:12px}.material-history-body{padding:12px}.material-history-head h2{font-size:17px}}
    `;
    document.head.append(style);
    const drawingModal = document.createElement("div");
    drawingModal.id = "productDrawingModal";
    drawingModal.className = "product-drawing-modal";
    drawingModal.hidden = true;
    drawingModal.innerHTML = '<section class="product-drawing-dialog" role="dialog" aria-modal="true" aria-label="Dokument"><header class="product-drawing-head"><a class="product-drawing-download" hidden>↓ Stáhnout A-test</a><button type="button" class="product-drawing-back">← Zpět</button></header><div class="product-drawing-viewer"></div></section>';
    document.body.append(drawingModal);
    const drawingViewer = drawingModal.querySelector(".product-drawing-viewer");
    const downloadLink = drawingModal.querySelector(".product-drawing-download");
    const clearDownload = () => { downloadLink.hidden = true; downloadLink.removeAttribute("href"); downloadLink.removeAttribute("download"); };
    let drawingLastFocus = null;
    const closeDrawing = () => {
      if (drawingModal.hidden) return;
      drawingModal.hidden = true;
      drawingViewer.replaceChildren();
      clearDownload();
      document.body.style.overflow = "";
      if (drawingLastFocus?.isConnected) drawingLastFocus.focus();
      drawingLastFocus = null;
    };
    drawingModal.querySelector(".product-drawing-back").addEventListener("click", closeDrawing);
    drawingModal.addEventListener("click", event => { if (event.target === drawingModal) closeDrawing(); });
    document.addEventListener("keydown", event => { if (event.key === "Escape") closeDrawing(); });
    document.addEventListener("click", async event => {
      const heatButton = event.target.closest("[data-material-heat]");
      if (heatButton) {
        event.stopImmediatePropagation();
        const heat = heatButton.getAttribute("data-material-heat"), route = heatButton.getAttribute("data-material-route");
        heatButton.disabled = true;
        clearDownload();
        drawingLastFocus = heatButton;
        drawingViewer.innerHTML = '<p class="product-drawing-error">Načítám A-test tavby…</p>';
        drawingModal.hidden = false;
        document.body.style.overflow = "hidden";
        drawingModal.querySelector(".product-drawing-back").focus();
        try {
          const files = await secureAtestRead(route, heat);
          drawingViewer.replaceChildren();
          if (!files.length) {
            drawingViewer.innerHTML = '<p class="product-drawing-error"></p>';
            drawingViewer.querySelector(".product-drawing-error").textContent = "K tavbě " + heat + " a průvodce " + route + " není uložený A-test.";
          }
          for (const file of files) {
            if (!file?.url || !["application/pdf","image/jpeg","image/png","image/webp"].includes(file.mime)) throw new Error("A-test má nepodporovaný formát.");
            const url = new URL(file.url);
            if (url.origin !== new URL("https://gmawlmsizglrnjmjegmx.supabase.co").origin || !url.pathname.includes("/storage/v1/object/sign/atesty/")) throw new Error("Adresa A-testu není platná.");
            if (file.download_url && downloadLink.hidden) {
              const downloadUrl = new URL(file.download_url);
              if (downloadUrl.origin !== new URL("https://gmawlmsizglrnjmjegmx.supabase.co").origin || !downloadUrl.pathname.includes("/storage/v1/object/sign/atesty/")) throw new Error("Adresa pro stažení A-testu není platná.");
              downloadLink.href = file.download_url;
              downloadLink.download = String(file.cesta || "atest").split("/").pop() || "atest";
              downloadLink.hidden = false;
            }
            if (file.mime === "application/pdf") await renderPdfDrawing(file.url,drawingViewer);
            else { const image=document.createElement("img"); image.src=file.url; image.alt="A-test tavby "+heat; drawingViewer.append(image); }
          }
        } catch (error) {
          drawingViewer.innerHTML = '<div class="product-drawing-error"></div>';
          drawingViewer.querySelector(".product-drawing-error").textContent = error?.message || "A-test tavby nelze otevřít.";
        } finally { heatButton.disabled = false; }
        return;
      }
      const button = event.target.closest("[data-product-drawing]");
      if (!button) return;
      const number = button.getAttribute("data-product-drawing");
      button.disabled = true;
      clearDownload();
      drawingLastFocus = button;
      drawingViewer.innerHTML = '<p class="product-drawing-error">Načítám aktuální výkres…</p>';
      drawingModal.hidden = false;
      document.body.style.overflow = "hidden";
      drawingModal.querySelector(".product-drawing-back").focus();
      try {
        const file = await secureDrawingRead(number);
        if (!file?.url || !["application/pdf","image/jpeg","image/png","image/webp"].includes(file.mime)) throw new Error("Aktuální výkres nemá podporovaný formát.");
        const url = new URL(file.url);
        if (url.origin !== new URL("https://gmawlmsizglrnjmjegmx.supabase.co").origin || !url.pathname.includes("/storage/v1/object/sign/vykresy/")) throw new Error("Adresa výkresu není platná.");
        drawingViewer.replaceChildren();
        if (file.mime === "application/pdf") await renderPdfDrawing(file.url,drawingViewer);
        else { const image=document.createElement("img"); image.src=file.url; image.alt="Výkres "+number; drawingViewer.append(image); }
      } catch (error) {
        drawingViewer.innerHTML = '<div class="product-drawing-error"></div>';
        drawingViewer.querySelector(".product-drawing-error").textContent = error?.message || "Aktuální výkres nelze otevřít.";
      } finally { button.disabled = false; }
    });
    const dialog = document.createElement("dialog");
    dialog.id = "materialRouteHistoryDialog";
    dialog.className = "material-history-dialog";
    dialog.innerHTML = '<header class="material-history-head"><h2 id="materialHistoryTitle">Historie materiálu</h2><button type="button" class="material-history-close" data-close>← Zpět</button></header><div class="material-history-body"><p class="material-history-status" aria-live="polite">Vyberte průvodku.</p><div class="material-history-results"></div></div>';
    document.body.append(dialog);
    const status = dialog.querySelector(".material-history-status"), results = dialog.querySelector(".material-history-results");
    dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    document.addEventListener("click", async event => {
      const button = event.target.closest("[data-material-route]");
      if (!button) return;
      const route = button.getAttribute("data-material-route");
      dialog.querySelector("#materialHistoryTitle").textContent = "Historie materiálu · Průvodka " + route;
      status.textContent = "Načítám záznamy ze skladu materiálu…";
      results.replaceChildren();
      dialog.showModal();
      try {
        const rows = await secureRead(route);
        if (!rows.length) { status.textContent = "V historii skladu materiálu není pro tuto průvodku žádný záznam."; return; }
        status.textContent = rows.length >= 300 ? "Zobrazeno posledních 300 záznamů." : rows.length + (rows.length === 1 ? " záznam" : rows.length < 5 ? " záznamy" : " záznamů");
        results.innerHTML = '<div class="material-history-table-wrap"><table class="material-history-table"><thead><tr><th>DATUM</th><th>OPERACE</th><th>SMKH</th><th>TAVBA</th><th>POČET</th><th>OS. Č.</th><th>ID MATERIÁLU</th></tr></thead><tbody>' + rows.map(row => {
          const date = row.datum_operace ? new Intl.DateTimeFormat("cs-CZ",{dateStyle:"short",timeStyle:"short"}).format(new Date(row.datum_operace)) : "—";
          const qty = row.pocet_operace == null ? "—" : nf.format(Number(row.pocet_operace)) + " ks";
          const operation = String(row.operace || "—"), withdrawn = operation.toLocaleLowerCase("cs").includes("odebr");
          return '<tr><td>' + esc(date) + '</td><td class="material-history-operation' + (withdrawn ? ' is-withdrawal' : '') + '">' + esc(operation) + '</td><td>' + esc(row.smkh || "—") + '</td><td>' + esc(row.tavba || "—") + '</td><td class="material-history-quantity">' + esc(qty) + '</td><td>' + esc(row.osobni_cislo || "—") + '</td><td>' + esc(row.material_id ?? "—") + '</td></tr>';
        }).join("") + '</tbody></table></div>';
      } catch (error) {
        status.textContent = "Historii materiálu se nepodařilo načíst: " + (error?.message || String(error));
      }
    });
  }

  async function secureDrawingRead(number) {
    const {pair,key}=await browserKey();
    const {data:challenge,error:challengeError}=await supabaseClient.functions.invoke("schvalovani-prohlizecu",{body:{akce:"vyzva",verejny_klic:key}});
    if(challengeError||!challenge?.vyzva||!challenge?.vyzva_id)throw new Error("Nepodařilo se získat bezpečnostní výzvu.");
    const command={akce:"otevrit-aktualni-vykres",metoda:"POST",cesta:"/functions/v1/vyrobky-operacni-bezpecne",parametry:{cislo_vykresu:number}};
    const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(command)));
    const fingerprint=[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("");
    const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,new TextEncoder().encode(challenge.vyzva+":vyrobky-operacni-bezpecne:v1:"+fingerprint));
    const bytes=String.fromCharCode(...new Uint8Array(signature)),podpis=btoa(bytes).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
    const {data,error}=await supabaseClient.functions.invoke("vyrobky-operacni-bezpecne",{body:{...command,verejny_klic:key,vyzva_id:challenge.vyzva_id,podpis}});
    if(error){let message=data?.chyba;if(!message&&error.context){try{message=(await error.context.json())?.chyba}catch{}}throw new Error(message||"Načtení výkresu selhalo.");}
    if(data?.overeno!==true)throw new Error(data?.chyba||"Supabase výkres nepotvrdil.");
    return data.data;
  }

  async function secureAtestRead(route, heat) {
    const {pair,key}=await browserKey();
    const {data:challenge,error:challengeError}=await supabaseClient.functions.invoke("schvalovani-prohlizecu",{body:{akce:"vyzva",verejny_klic:key}});
    if(challengeError||!challenge?.vyzva||!challenge?.vyzva_id)throw new Error("Nepodařilo se získat bezpečnostní výzvu.");
    const command={akce:"otevrit-atesty-tavby",metoda:"POST",cesta:"/functions/v1/vyrobky-operacni-bezpecne",parametry:{pruvodka:route,tavba:heat}};
    const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(command)));
    const fingerprint=[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("");
    const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,new TextEncoder().encode(challenge.vyzva+":vyrobky-operacni-bezpecne:v1:"+fingerprint));
    const bytes=String.fromCharCode(...new Uint8Array(signature)),podpis=btoa(bytes).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
    const {data,error}=await supabaseClient.functions.invoke("vyrobky-operacni-bezpecne",{body:{...command,verejny_klic:key,vyzva_id:challenge.vyzva_id,podpis}});
    if(error){let message=data?.chyba;if(!message&&error.context){try{message=(await error.context.json())?.chyba}catch{}}throw new Error(message||"Načtení A-testu selhalo.");}
    if(data?.overeno!==true||!Array.isArray(data.data?.soubory))throw new Error(data?.chyba||"Supabase nevrátil platné A-testy.");
    return data.data.soubory;
  }

  async function renderPdfDrawing(url,viewer){
    const version="6.5.438",base="https://cdn.jsdelivr.net/npm/pdfjs-dist@"+version+"/";
    const pdfjs=await import(base+"build/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc=base+"build/pdf.worker.min.mjs";
    const pdf=await pdfjs.getDocument({url,cMapUrl:base+"cmaps/",cMapPacked:true,standardFontDataUrl:base+"standard_fonts/"}).promise;
    for(let pageNumber=1;pageNumber<=pdf.numPages;pageNumber++){
      const page=await pdf.getPage(pageNumber),original=page.getViewport({scale:1});
      const scale=Math.min(1.5,Math.max(.25,(viewer.clientWidth-24)/original.width)),pixelRatio=Math.min(window.devicePixelRatio||1,2);
      const cssViewport=page.getViewport({scale}),renderViewport=page.getViewport({scale:scale*pixelRatio}),canvas=document.createElement("canvas");
      canvas.width=Math.ceil(renderViewport.width);canvas.height=Math.ceil(renderViewport.height);canvas.style.width=cssViewport.width+"px";canvas.style.height=cssViewport.height+"px";canvas.setAttribute("aria-label","Strana "+pageNumber);
      await page.render({canvasContext:canvas.getContext("2d"),viewport:renderViewport}).promise;viewer.append(canvas);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, {once:true});
  else init();
})();


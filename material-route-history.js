(() => {
  const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  const nf = new Intl.NumberFormat("cs-CZ");

  window.materialRouteLink = value => {
    const route = String(value ?? "").trim();
    if (!route) return "—";
    return '<button type="button" class="material-route-link" data-material-route="' + esc(route) + '" aria-label="Zobrazit historii materiálu pro průvodku ' + esc(route) + '" title="Zobrazit související historii skladu materiálu">' + esc(route) + "</button>";
  };

  function secureRead(route) {
    return (async () => {
      const {pair, key} = await window.browserKey();
      const {data: challenge, error: challengeError} = await window.supabaseClient.functions.invoke("schvalovani-prohlizecu", {body:{akce:"vyzva",verejny_klic:key}});
      if (challengeError || !challenge?.vyzva || !challenge?.vyzva_id) throw new Error("Nepodařilo se získat bezpečnostní výzvu.");
      const command = {akce:"cteni-historie-materialu-pruvodky",metoda:"POST",cesta:"/functions/v1/vyrobky-operacni-bezpecne",parametry:{pruvodka:route}};
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(command)));
      const fingerprint = [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2,"0")).join("");
      const signature = await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,new TextEncoder().encode(challenge.vyzva + ":vyrobky-operacni-bezpecne:v1:" + fingerprint));
      const bytes = String.fromCharCode(...new Uint8Array(signature));
      const podpis = btoa(bytes).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
      const {data,error} = await window.supabaseClient.functions.invoke("vyrobky-operacni-bezpecne", {body:{...command,verejny_klic:key,vyzva_id:challenge.vyzva_id,podpis}});
      if (error) {
        let message = data?.chyba;
        if (!message && error.context) { try { message = (await error.context.json())?.chyba; } catch {} }
        throw new Error(message || "Načtení historie materiálu selhalo.");
      }
      if (data?.overeno !== true || !Array.isArray(data.data?.historie)) throw new Error(data?.chyba || "Supabase nevrátil platnou historii materiálu.");
      return data.data.historie;
    })();
  }

  function init() {
    if (document.getElementById("materialRouteHistoryDialog")) return;
    const style = document.createElement("style");
    style.textContent = `
      .material-route-link{padding:0;border:0;background:transparent;color:#ef7d00;font:inherit;font-weight:850;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
      .material-route-link:hover{color:#b85f00}
      .material-history-dialog{width:min(1180px,calc(100vw - 28px));max-width:none;max-height:calc(100dvh - 28px);padding:0;border:1px solid #d5e0ec;border-radius:16px;background:#f3f6f9;color:#10233e;box-shadow:0 24px 70px #10233e44}
      .material-history-dialog::backdrop{background:#15263dcc}
      .material-history-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 18px;background:#f3f6f9;border-bottom:1px solid #d8e1e9}
      .material-history-head h2{margin:0;font-size:20px}
      .material-history-close{min-height:40px;padding:0 16px;border:1px solid #d5e0ec;border-radius:10px;background:#fff;color:#10233e;font:inherit;font-weight:800;cursor:pointer}
      .material-history-body{padding:16px 18px 20px}
      .material-history-status{margin:0 0 12px;color:#687b90}
      .material-history-table-wrap{overflow:auto;border:1px solid #d8e1e9;border-radius:10px;background:#fff}
      .material-history-table{width:100%;border-collapse:collapse;min-width:880px}
      .material-history-table th{padding:10px 12px;background:#eaf1f7;color:#52667c;text-align:left;font-size:11px;white-space:nowrap}
      .material-history-table td{padding:11px 12px;border-top:1px solid #e5ebf1;vertical-align:top}
      .material-history-table tbody tr:nth-child(even){background:#f8fafc}
      .material-history-operation{font-weight:850;color:#10233e}.material-history-quantity{font-weight:850;color:#13834b;white-space:nowrap}
      .material-history-note{color:#687b90;font-size:12px}
      @media(max-width:600px){.material-history-head{padding:12px}.material-history-body{padding:12px}.material-history-head h2{font-size:17px}}
    `;
    document.head.append(style);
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
        results.innerHTML = '<div class="material-history-table-wrap"><table class="material-history-table"><thead><tr><th>DATUM</th><th>OPERACE</th><th>MATERIÁL</th><th>DRUH</th><th>ROZMĚR</th><th>JAKOST</th><th>TAVBA</th><th>POČET</th><th>OS. Č.</th><th>ID MATERIÁLU</th></tr></thead><tbody>' + rows.map(row => {
          const date = row.datum_operace ? new Intl.DateTimeFormat("cs-CZ",{dateStyle:"short",timeStyle:"short"}).format(new Date(row.datum_operace)) : "—";
          const material = [row.csn,row.en_wnr,row.material].filter(Boolean).join(" · ") || "—";
          const size = [row.rozmer,row.delka_mm != null ? nf.format(Number(row.delka_mm)) + " mm" : null].filter(Boolean).join(" · ") || "—";
          const qty = row.pocet_operace == null ? "—" : nf.format(Number(row.pocet_operace)) + " ks";
          const details = [row.tolerance,row.stav].filter(Boolean).join(" · ");
          return '<tr><td>' + esc(date) + '</td><td class="material-history-operation">' + esc(row.operace || "—") + (details ? '<div class="material-history-note">' + esc(details) + '</div>' : "") + '</td><td>' + esc(material) + '</td><td>' + esc(row.druh || "—") + '</td><td>' + esc(size) + '</td><td>' + esc(row.jakost || "—") + '</td><td>' + esc(row.tavba || "—") + '</td><td class="material-history-quantity">' + esc(qty) + '</td><td>' + esc(row.osobni_cislo || "—") + '</td><td>' + esc(row.material_id ?? "—") + '</td></tr>';
        }).join("") + '</tbody></table></div>';
      } catch (error) {
        status.textContent = "Historii materiálu se nepodařilo načíst: " + (error?.message || String(error));
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, {once:true});
  else init();
})();


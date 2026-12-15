"use strict";

const screenHistory = (() => {
  const reference = "https://raw.githubusercontent.com/Mantrapatel/Patel-Stock-Universe/11b8243b00d7ac6dd0cc8c042292e22aa0ef990a/docs/daily.json";
  const digest = "bdef791b69e03e6aa9ac3928019780a0d507bf5541f319ed7f18375c6245b4cb";
  let baseline, sequence = 0;
  const status = text => { $("changeStatus").textContent = text; };
  function clear() {
    sequence++;
    baseline = null;
    $("changeOutput").replaceChildren();
    $("clearBaseline").disabled = true;
    status("");
  }
  async function readSource(file, url = reference, expectedHash = digest) {
    let bytes;
    if (file) {
      if (file.size > 15000000) throw Error();
      bytes = await file.arrayBuffer();
    } else {
      const response = await fetch(url,{credentials:"omit",signal:AbortSignal.timeout(20000)});
      if (!response.ok) throw Error();
      bytes = await response.arrayBuffer();
    }
    const hash = await crypto.subtle.digest("SHA-256",bytes);
    const fingerprint = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
    if (!file && fingerprint !== expectedHash) throw Error();
    const source = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    verifyEdition(source);
    return {source, fingerprint};
  }

  // This view never uses an uploaded baseline or modifies the current screen.
  function priorChart(row) {
    const ref = row.priorHistory;
    if (!ref || !/^[a-f0-9]{40}$/.test(ref.revision) || !/^[a-f0-9]{64}$/.test(ref.sha256) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(ref.asOf) || ref.asOf >= edition.asOf)
      return el("small","No verified earlier chart available.");
    const url = "https://raw.githubusercontent.com/Mantrapatel/Patel-Stock-Universe/"+ref.revision+"/docs/daily.json";
    const host = el("section",null,"priorChart");
    const status = el("small");
    status.setAttribute("role","status");
    const show = button("Inspect history through "+ref.asOf, async () => {
      show.disabled = true;
      status.textContent = "Checking published history…";
      try {
        const {source} = await readSource(null,url,ref.sha256);
        if (!host.isConnected || current !== row) return;
        const prior = source.rows.find(r=>r.symbol === row.symbol);
        if (!prior?.bars || source.asOf !== ref.asOf || source.asOf >= edition.asOf ||
            !Number(row.issuer) ||
            String(prior.issuer).replace(/^0+/,"") !== String(row.issuer).replace(/^0+/,"")) {
          status.textContent = "No earlier price series matched this ticker and issuer.";
          return;
        }
        const plot = chart(prior,source.rows);
        host.replaceChildren(
          el("strong",prior.symbol+" · Historical prices through "+source.asOf),
          el("small","CIK "+prior.issuer+" · Chart and sector peers use the earlier snapshot only. Current metrics stay unavailable."),
          plot,link("Historical price source",prior.source),
          button("Close history",()=>{
            host.replaceChildren(show,status);
            status.textContent = "";
            show.focus();
          })
        );
      } catch {
        status.textContent = "History could not be verified. Try again.";
      } finally {
        show.disabled = false;
      }
    });
    host.append(show,status);
    return host;
  }

  async function load(file) {
    clear();
    const token = sequence;
    $("clearBaseline").disabled = false;
    status("Checking baseline…");
    try {
      const {source, fingerprint} = await readSource(file);
      if (token !== sequence) return;
      const metrics = [...screenFactors.keys()].filter(k=>!k.endsWith("Rank"));
      if (source.asOf > edition.asOf || source.rows.some(r =>
          metrics.some(k=>r[k]!=null && !Number.isFinite(r[k])) ||
          (r.filed != null && typeof r.filed !== "string") ||
          typeof r.name !== "string" || typeof r.sector !== "string" ||
          !/^[0-9]+$/.test(r.issuer) || !Number(r.issuer) ||
          r.filings.some(f=>typeof f.url !== "string"))) throw Error();
      indexSectorRanks(source.rows);
      baseline = source;
      status((file ? "Local file · origin unverified" : "Published baseline · hash matched") +
        " · SHA-256 " + fingerprint.slice(0,12) + "…");
      screenDesk.refreshHistory();
    } catch {
      if (token !== sequence) return;
      clear();
      status("Baseline unavailable. Retry or choose an earlier daily source JSON from Save or replay a screen.");
    }
  }
  function init() {
    $("changePanel").hidden = archived;
    $("loadBaseline").onclick = () => load(null);
    $("clearBaseline").onclick = clear;
    $("chooseBaseline").onclick = () => $("baselineFile").click();
    $("baselineFile").onchange = e => {
      const file = e.target.files[0];
      e.target.value = "";
      if (file) load(file);
    };
  }
  function render(rules,active) {
    const box = $("changeOutput");
    box.replaceChildren();
    if (!baseline) return;
    if (!rules.every(validRule)) {
      box.append(el("p","Complete every rule to compare results."));
      return;
    }
    const query = $("query").value.trim().toUpperCase();
    const exact = data.some(r=>r.symbol===query) || baseline.rows.some(r=>r.symbol===query);
    const matches = activeMatcher();
    const base = exact ? baseline.rows.filter(r=>r.symbol===query && matches(r)) :
      baseline.rows.filter(matches);
    const left = applyRules(base,rules).matches;
    const right = exact ? active.filter(r=>r.symbol===query) : active;
    const changes = screenChanges(baseline.rows,data,left,right,rules,
      Object.fromEntries(filters.map(k=>[k,$(k).value])),
      Boolean(baseline.sources.filings && edition.sources.filings));
    const same = baseline.asOf === edition.asOf;
    const caption = same ? "Same close · snapshot revisions" : "Different closing dates";
    box.append(el("strong",caption),el("p",baseline.asOf+" → "+edition.asOf+
      " · Current filters applied to each snapshot. SEC coverage is partial."));
    if (right.length !== active.length)
      box.append(el("p","An exact ticker exists only in the baseline. Partial name matches are excluded here."));
    const timestamp = snapshot => {
      const at = snapshot.sources.filings?.updated;
      return typeof at === "string" && Number.isFinite(Date.parse(at))
        ? new Date(at).toISOString().slice(0,16).replace("T"," ") : "unavailable";
    };
    box.append(el("p","Filing feed releases (UTC) · " + timestamp(baseline) + " → " + timestamp(edition)));
    showChanges(box,changes,left,right,false);
  }
  function showChanges(box,changes,left,right,savedScreen) {
    const totals = el("div",null,"changeTotals");
    for (const [title,n] of [[savedScreen ? "Saved" : "Baseline",left.length],["Loaded",right.length],["Same issuer in both",changes.retained]]) {
      const stat = el("div");
      stat.append(el("small",title),el("b",n));
      totals.append(stat);
    }
    box.append(totals);
    if (!savedScreen) renderFilingChanges(box, filingChanges(baseline,edition,left,right));
    for (const [key,title] of [["entered","Entered"],["exited","Exited"],["coverage","Coverage changed"],
        ["identity","Listing or issuer changed"],["revised","Still matched · close, filing date or SEC links changed"]]) {
      const items = changes[key];
      if (!items.length) continue;
      const group = el("details");
      group.dataset.change = key;
      group.append(el("summary",title+" · "+items.length));
      for (const item of items) {
        const row = el("div",null,"changeRow");
        row.append(el("b",item.symbol),el("span",savedScreen && item.status==="Baseline only" ? "Saved only" : item.status),el("span",item.name),
          el("small",item.reasons.join(" / ")));
        group.append(row);
      }
      box.append(group);
    }
    if (left.length===right.length && left.length===changes.retained)
      box.append(el("p","Screen membership is unchanged."));
  }
  function compareReplay(savedSource,record,left) {
    const box = el("details",null,"replayChanges");
    box.append(el("summary","Compare saved rules with loaded edition"));
    const before = savedSource.rows;
    const query = record.filters.query.toUpperCase();
    if (before.some(r=>r.symbol===query) !== data.some(r=>r.symbol===query)) {
      box.append(el("p","The search is an exact ticker in only one edition. Comparison withheld to avoid partial name matches."));
      return box;
    }
    const feeds = Boolean(savedSource.sources.filings && edition.sources.filings);
    if (record.filters.news==="has" && !feeds) {
      box.append(el("p","SEC activity comparison unavailable. One edition lacks a filing feed."));
      return box;
    }
    const {filters:controls,watchlist,rules,sort,direction} = record;
    const right = screenResult(edition,false,controls,watchlist,rules,sort,direction).matches;
    const changes = screenChanges(before,data,left,right,rules,controls,feeds);
    const label = source=>source.asOf+" · v"+priceVersion(source.sources.prices.url);
    box.append(el("p","Saved "+label(savedSource)+" → Loaded "+label(edition)),
      el("p","Both editions use the saved criteria, including any saved watchlist. Active filters stay unchanged."));
    if (controls.news==="has") box.append(el("p","SEC feed coverage is partial."));
    showChanges(box,changes,left,right,true);
    return box;
  }
  return {init,render,priorChart,compareReplay};
})();

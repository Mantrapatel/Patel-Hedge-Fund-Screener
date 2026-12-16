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
  function priorReference(row) {
    const ref = row.priorHistory;
    if (!ref || !/^[a-f0-9]{40}$/.test(ref.revision) || !/^[a-f0-9]{64}$/.test(ref.sha256) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(ref.asOf) || ref.asOf >= edition.asOf ||
        !Number.isFinite(Date.parse(ref.asOf)) ||
        new Date(ref.asOf).toISOString().slice(0,10)!==ref.asOf) return null;
    return ref;
  }
  function priorChart(row,peer=false) {
    const ref = priorReference(row);
    if (!ref)
      return el("small","No verified earlier chart available.");
    const url = "https://raw.githubusercontent.com/Mantrapatel/Patel-Stock-Universe/"+ref.revision+"/docs/daily.json";
    const host = el("section",null,"priorChart");
    const status = el("small");
    status.setAttribute("role","status");
    const show = button((peer ? row.symbol+" · Published history through " : "Inspect history through ")+ref.asOf, async () => {
      show.disabled = true;
      status.textContent = "Checking published history…";
      try {
        const {source} = await readSource(null,url,ref.sha256);
        if (!host.isConnected || (peer ? !data.includes(row) : current !== row)) return;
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
    if ([...changes.entered,...changes.exited,...changes.coverage].some(item=>item.rankCrossing))
      box.append(el("p","Shared peers have the same ticker, issuer and sector and a value in both editions. Pass and fail retest only the indicated rule at full precision. Screen membership uses all available peers."));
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
        for (const peer of item.historyPeers || []) group.append(priorChart(peer,true));
      }
      box.append(group);
    }
    if (left.length===right.length && left.length===changes.retained)
      box.append(el("p","Screen membership is unchanged."));
  }
  function rankPanel(before,after,left,right,retained) {
    const panel = el("details",null,"rankChanges");
    panel.append(el("summary","Sector ranks · compare the same peers"));
    panel.addEventListener("toggle",()=>{
      const metric = el("select"), ticker = el("select");
      const result = el("div",null,"rankResult");
      result.setAttribute("aria-live","polite");
      for (const key of rankedMetrics) metric.add(new Option(screenFactors.get(key)[0],key));
      metric.value = "move";
      for (const [name,control] of [["Measure",metric],["Listing · change in full sector rank",ticker]]) {
        const label = el("label",name);
        label.append(control);
        panel.append(label);
      }
      panel.append(result,el("p","Percentiles count lower values plus half of ties. Higher means a larger value, which can also mean more risk. Shared peers keep the same ticker, issuer and sector, but their values can change."));
      let rows;
      function draw() {
        result.replaceChildren(el("small",rows.length+" of "+retained+" retained listings have values and at least five peers in the same sector in both editions."));
        if (!rows.length) return;
        const {a,b,saved,loaded,fixedSaved,fixedLoaded,peerNotes} = rows[ticker.selectedIndex];
        const key = metric.value, [,unit,scale=1] = screenFactors.get(key);
        const raw = row=>(row[key]/scale).toLocaleString("en-US",{maximumSignificantDigits:6})+unit;
        result.append(el("h4",b.symbol+" · "+b.sector+" · "+raw(a)+" → "+raw(b)));
        function track(label,stats) {
          const bar = el("meter");
          bar.max = 100;
          bar.value = stats.rank;
          bar.setAttribute("aria-label",label+" percentile");
          const line = el("div",null,"rankTrack");
          line.append(el("span",label),bar,el("b",stats.rank.toFixed(2)+" / 100 · "+stats.n+" peers"));
          result.append(line);
        }
        result.append(el("strong","All available sector peers"));
        track("Saved",saved);
        track("Loaded",loaded);
        for (const note of peerNotes) result.append(el("p",note,"peerChange"));
        for (const peer of rows[ticker.selectedIndex].historyPeers) result.append(priorChart(peer,true));
        result.append(el("strong","Shared peers only"));
        if (fixedSaved && fixedLoaded) {
          track("Saved",fixedSaved);
          track("Loaded",fixedLoaded);
        } else result.append(el("p","Fewer than five shared peers. Comparison unavailable."));
      }
      function refresh() {
        const prior = ticker.value;
        rows = rankChanges(before,after,left,right,metric.value);
        ticker.replaceChildren();
        for (const {a,delta} of rows) {
          const points = Math.abs(delta)<0.005 ? "0.00" : delta.toFixed(2);
          ticker.add(new Option(a.symbol+" · "+(Number(points)>0?"+":"")+points+" pts",a.symbol));
        }
        ticker.disabled = !rows.length;
        if (rows.some(r=>r.a.symbol===prior)) ticker.value = prior;
        draw();
      }
      metric.onchange = refresh;
      ticker.onchange = draw;
      refresh();
    },{once:true});
    return panel;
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
    if (changes.retained) box.append(rankPanel(before,data,left,right,changes.retained));
    return box;
  }
  return {init,render,priorChart,priorReference,compareReplay};
})();

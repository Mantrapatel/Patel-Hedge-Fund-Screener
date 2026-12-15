"use strict";

// The URL directory identifies the issuer. The accession prefix can identify
// another filer, so compare the accession only to its own compact directory.
function filingIdentity(filing, issuer) {
  if (typeof filing?.url !== "string" || typeof filing.at !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(filing.at) || !/^\d+$/.test(issuer)) return null;
  const match = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d+)\/(\d{18})\/(\d{10}-\d{2}-\d{6})-index\.htm$/.exec(filing.url);
  const day = Date.parse(filing.at + "T00:00:00Z");
  const cik = String(issuer).replace(/^0+/,"");
  if (!match || !cik || match[1].replace(/^0+/,"") !== cik ||
      match[2] !== match[3].replaceAll("-","") ||
      !Number.isFinite(day) || day > Date.now() || new Date(day).toISOString().slice(0,10) !== filing.at ||
      (filing.form !== undefined &&
       (typeof filing.form !== "string" || !/^[A-Z0-9][A-Z0-9 /-]{0,23}$/.test(filing.form)))) return null;
  return {cik, accession:match[3]};
}

function filingIndex(row) {
  const entries = new Map();
  for (const filing of row.filings) {
    const identity = filingIdentity(filing,row.issuer);
    if (!identity || entries.has(identity.accession)) throw Error("Unverified or duplicate filing");
    entries.set(identity.accession, { ...identity, form:filing.form || "Unclassified",
      url:filing.url, at:filing.at });
  }
  return entries;
}

// Compare only like-for-like listings present in the union of the two screens.
function filingChanges(before,after,left,right) {
  if (!before.sources.filings || !after.sources.filings) return null;
  const old = new Map(before.rows.map(r=>[r.symbol,r]));
  const current = new Map(after.rows.map(r=>[r.symbol,r]));
  const scope = new Set([...left,...right].map(r=>r.symbol));
  const changes = [];
  for (const symbol of scope) {
    const a = old.get(symbol), b = current.get(symbol);
    if (!a || !b || String(a.issuer).replace(/^0+/,"") !== String(b.issuer).replace(/^0+/,"")) continue;
    const earlier = filingIndex(a), later = filingIndex(b);
    for (const accession of new Set([...earlier.keys(),...later.keys()])) {
      const prev = earlier.get(accession), next = later.get(accession);
      if (prev && next && prev.form === next.form && prev.at === next.at) continue;
      const status = !prev ? "Loaded only" : !next ? "Baseline only" : "Metadata changed";
      changes.push({symbol,name:next ? b.name : a.name,status,previous:prev,...(next || prev)});
    }
  }
  return changes.sort((a,b)=>b.at.localeCompare(a.at) || a.symbol.localeCompare(b.symbol) ||
    a.accession.localeCompare(b.accession));
}

function renderFilingChanges(host,changes) {
  if (changes === null) {
    host.append(el("p","SEC comparison unavailable. One or both snapshots lack a filing feed."));
    return;
  }
  if (!changes.length) {
    host.append(el("p","No SEC link or metadata changes for comparable listings in this screen."));
    return;
  }
  const box = el("details",null,"filingChanges");
  box.id = "filingChanges";
  box.append(el("summary","SEC feed changes · "+changes.length),
    el("p","Listings matching either screen with the same issuer. Form labels come from the feed. Dates show updates in New York time. Check EDGAR for the filed form and date. An absent link can reflect feed coverage."));
  const controls = el("div",null,"filingControls");
  const output = el("div",null,"filingList");
  const count = el("div",null,"filingCount");
  count.setAttribute("role","status");
  function options(key,label) {
    const select = el("select");
    select.id = "filing-"+key;
    select.setAttribute("aria-label",label);
    select.add(new Option(label,""));
    const totals = new Map();
    for (const entry of changes) totals.set(entry[key],(totals.get(entry[key]) || 0)+1);
    for (const [value,n] of [...totals].sort(([a],[b])=>a.localeCompare(b)))
      select.add(new Option(value+" ("+n+")",value));
    controls.append(select);
    return select;
  }
  const status = options("status","All changes");
  const form = options("form","All forms");
  const ticker = options("symbol","All tickers");
  const clear = button("Reset list",()=>{
    status.value = form.value = ticker.value = "";
    drawList();
  });
  controls.append(clear);
  function drawList() {
    const visible = changes.filter(item=>
      (!status.value || status.value===item.status) && (!form.value || form.value===item.form) &&
      (!ticker.value || ticker.value===item.symbol));
    output.replaceChildren();
    count.textContent = visible.length+" of "+changes.length+" changes · "+
      new Set(visible.map(item=>item.cik)).size+" issuers";
    if (!visible.length) output.append(el("p","No matching filings. Reset the list to see every change."));
    for (const item of visible) {
      const entry = el("article",null,"filingEntry");
      const identity = el("div");
      identity.append(el("b",item.symbol+" · "+item.form),el("small",item.name+" · CIK "+item.cik));
      const timing = el("div");
      timing.append(el("b",item.status),el("small","Feed updated "+item.at));
      if (item.status === "Metadata changed")
        timing.append(el("small","Baseline label "+item.previous.form+" · "+item.previous.at));
      const anchor = link(item.accession,item.url);
      anchor.setAttribute("aria-label","Open SEC filing "+item.accession+" for "+item.symbol);
      entry.append(identity,timing,anchor);
      output.append(entry);
    }
    output.scrollTop = 0;
  }
  status.onchange = form.onchange = ticker.onchange = drawList;
  box.append(controls,count,output);
  box.ontoggle = () => { if (box.open) drawList(); };
  host.append(box);
}

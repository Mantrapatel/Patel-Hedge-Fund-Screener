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
      if (item.status === "Metadata changed" && item.previous.form !== item.form)
        timing.append(el("small","Form label changed · Check the filing index","formResult different"));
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

// Local evidence only. Never use file contents to change a feed or build a URL.
function compareSubmissions(row, file) {
  const feed = filingIndex(row);
  const cik = String(row.issuer).replace(/^0+/, "");
  if (typeof file?.cik !== "string" || !/^\d{1,10}$/.test(file.cik) ||
      file.cik.replace(/^0+/, "") !== cik)
    throw Error("Choose submissions for " + row.symbol + " · CIK " + cik + ".");
  const {accessionNumber, form, filingDate} = file.filings?.recent || {};
  if (![accessionNumber,form,filingDate].every(Array.isArray) ||
      form.length !== accessionNumber.length || filingDate.length !== form.length)
    throw Error("Missing or misaligned recent submissions.");
  const index = new Map();
  accessionNumber.forEach((key,i) => {
    if (typeof key !== "string" || !/^\d{10}-\d{2}-\d{6}$/.test(key) || index.has(key))
      throw Error("Invalid or duplicate accession in the file.");
    const date = filingDate[i];
    const timestamp = Date.parse(date + "T00:00:00Z");
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(timestamp) || timestamp > Date.now() ||
        new Date(timestamp).toISOString().slice(0,10) !== date ||
        typeof form[i] !== "string" || !/^[A-Z0-9][A-Z0-9 /.-]{0,49}$/.test(form[i]))
      throw Error("Invalid filing date or form in the file.");
    index.set(key, {date, label:form[i]});
  });
  return Array.from(feed.values(), item => {
    const match = index.get(item.accession);
    if (!match) return {state:"missing",text:"Absent from recent submissions in this file"};
    const state = item.form === "Unclassified" ? "unknown" :
      item.form === match.label ? "same" : "different";
    const title = {unknown:"No feed label",same:"Labels match",different:"Labels differ"}[state];
    return {state, text:title+" · File "+match.label+" · Filed "+match.date};
  });
}

function submissionsPanel(row, stories) {
  const box = el("details",null,"submissions");
  const cik = String(row.issuer).padStart(10,"0");
  const input = el("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.setAttribute("aria-label","Compare "+row.symbol+" submissions JSON");
  const status = el("small");
  status.setAttribute("role","status");
  const outputs = stories.map(story=>{
    const result = el("small");
    story.append(result);
    return result;
  });
  let version = 0;
  function clear() {
    version++;
    input.value = "";
    status.textContent = "";
    outputs.forEach(node=>{ node.textContent = ""; node.className = ""; });
  }
  input.onchange = async () => {
    const file = input.files[0];
    clear();
    if (!file) return;
    const current = version;
    status.textContent = "Reading file…";
    try {
      if (file.size > 8000000) throw Error("Choose a JSON file under 8 MB.");
      const raw = await file.text();
      if (version !== current || !box.isConnected) return;
      const results = compareSubmissions(row, JSON.parse(raw));
      results.forEach(({state,text},i)=>{
        outputs[i].className = "formResult "+state;
        outputs[i].textContent = text;
      });
      const count = key=>results.filter(item=>item.state===key).length;
      status.textContent = row.symbol+" · "+count("same")+" match · "+count("different")+
        " differ · "+(count("unknown")+count("missing"))+" unresolved";
    } catch (error) {
      if (version === current && box.isConnected)
        status.textContent = error instanceof SyntaxError || error instanceof DOMException ?
          "Could not read submissions JSON." : error.message;
    }
  };
  box.append(el("summary","Compare SEC forms · "+row.symbol),
    link("SEC submissions JSON · CIK "+cik,"https://data.sec.gov/submissions/CIK"+cik+".json"),
    el("p","Save the linked JSON and choose it below. Your browser compares accessions locally. File authenticity is unverified."),
    input,button("Clear comparison",clear),status);
  return box;
}

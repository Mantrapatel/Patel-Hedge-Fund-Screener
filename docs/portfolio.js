"use strict";

// Keep the research record independent of any selected chart or open panel.
function portfolioRecord(items, weights, snapshot, source) {
  const model = basket(items, weights);
  if (!model || items.length > 4 ||
      weights.some((w) => !Number.isInteger(w) || w > 100)) return null;
  const holdings = items.flatMap((r, i) => weights[i] > 0 ? [{
    symbol: r.symbol, name: r.name, issuer: String(r.issuer ?? r.cik ?? ""),
    source: r.source, weight: weights[i], bars: r.bars,
  }] : []);
  if (new Set(holdings.map((h) => h.symbol)).size !== holdings.length ||
      holdings.some((h) => !h.source || !h.name || !h.symbol)) return null;
  return {schema: "psu-portfolio-v1", edition: source, asOf: snapshot.asOf, holdings, model};
}

function reopenPortfolio(text, snapshot, source) {
  const file = JSON.parse(text);
  if (file?.schema !== "psu-portfolio-v1" ||
      !Array.isArray(file.holdings) || file.holdings.length < 1 || file.holdings.length > 4)
    throw Error("format");
  if (file.edition !== source || file.asOf !== snapshot.asOf) throw Error("edition");
  const items = file.holdings.map((h) => snapshot.rows.find((r) => r.symbol === h.symbol));
  if (items.some((r) => !r)) throw Error("identity");
  const weights = file.holdings.map((h) => h.weight);
  const rebuilt = portfolioRecord(items, weights, snapshot, source);
  // Consume only untouched exports. Never render file-provided names, URLs or metrics.
  if (!rebuilt || JSON.stringify(rebuilt) !== text.trim()) throw Error("mismatch");
  return {items, weights};
}

// A prior report can propose weights only. Its history never feeds the current model.
function priceVersion(url) {
  const prefix = "https://www.kaggle.com/datasets/darkmatternet/s-and-p-500-stocks-25-years-of-data-updated-daily/versions/";
  if (typeof url !== "string" || !url.startsWith(prefix)) throw Error("source");
  const id = url.slice(prefix.length);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw Error("source");
  return Number(id);
}

function priceRevision(file, snapshot, items) {
  const from = priceVersion(file.holdings[0].source);
  const to = priceVersion(snapshot.sources.prices.url);
  if (from >= to) throw Error("source");
  const notes = items.map((row,i)=>{
    const saved = file.holdings[i];
    if (priceVersion(saved.source) !== from || saved.name !== row.name) throw Error("identity");
    if (!row.bars) return "No price history";
    if (row.source !== snapshot.sources.prices.url) throw Error("source");
    const values = new Map(row.bars);
    const overlap = saved.bars.filter(([day])=>values.has(day));
    const changed = overlap.filter(([day,value])=>values.get(day)!==value);
    const differences = [];
    if (changed.length) differences.push((changed.length===1 ? "1 close differs" : changed.length+" closes differ")+
      " · Latest "+changed.at(-1)[0]);
    if (overlap.length !== row.bars.length || overlap.length !== saved.bars.length)
      differences.push("Different date coverage");
    return differences.join(" · ") || "Identical close history";
  });
  return {from,to,notes};
}

function earlierWeights(text, snapshot, allowRevision = false) {
  const file = JSON.parse(text);
  if (file?.edition !== "daily" || typeof file.asOf !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(file.asOf) || file.asOf > snapshot.asOf || (!allowRevision && file.asOf === snapshot.asOf) ||
      !Array.isArray(file.holdings) || !file.holdings.length || file.holdings.length > 4)
    throw Error("edition");
  const date = new Date(file.asOf+"T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==file.asOf ||
      [0,6].includes(date.getUTCDay())) throw Error("format");
  for (const h of file.holdings) {
    if (!Array.isArray(h?.bars) || h.bars.length > 60 || h.bars.at(-1)?.[0] !== file.asOf ||
        h.bars.some(bar=>!Array.isArray(bar) || bar.length!==2 ||
          typeof bar[0]!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(bar[0]) ||
          new Date(bar[0]+"T00:00:00Z").toISOString().slice(0,10)!==bar[0]) ||
        typeof h.issuer !== "string" || !/^\d{1,10}$/.test(h.issuer) || !Number(h.issuer))
      throw Error("format");
  }
  // Check internal consistency. A user file alone cannot establish authenticity.
  const {weights} = reopenPortfolio(text,{asOf:file.asOf,rows:file.holdings},"daily");
  const items = file.holdings.map(h=>{
    const row = snapshot.rows.find(r=>r.symbol===h.symbol);
    if (!row || !/^\d{1,10}$/.test(row.issuer) || Number(row.issuer)!==Number(h.issuer))
      throw Error("identity");
    return row;
  });
  const revision = file.asOf === snapshot.asOf ? priceRevision(file,snapshot,items) : null;
  return {items, weights, asOf:file.asOf, revision};
}

function applyHoldings(items, weights) {
  pinned.clear();
  items.forEach((r, i) => {
    pinned.add(r);
    allocations.set(r.symbol, weights[i]);
  });
  compare();
  detail();
}

function previewWeights(text, revision, status) {
  const {items,weights,asOf,revision:change} = earlierWeights(text,edition,true);
  const label = change ? asOf+" · File v"+change.from+" → Loaded v"+change.to : asOf+" → "+edition.asOf;
  status.replaceChildren(el("strong","Reuse weights · "+label),
    el("p","This replaces the pinned basket. Only relative weights carry over. The original file is unverified."));
  items.forEach((row,i)=>{
    const line = el("div",null,"weightPreview");
    line.append(el("b",row.symbol+" · "+weights[i]+" units"),
      el("span",change ? change.notes[i] : row.bars ? "Prices available" : "No price history"));
    status.append(line);
  });
  if (!basket(items,weights))
    status.append(el("p","The basket cannot be calculated with these weights. You can still compare company fundamentals."));
  status.append(button("Apply weights",()=>{
    if (revision !== portfolioRevision) return;
    applyHoldings(items,weights);
    status.textContent = "Applied weights · "+label+". Calculations use the loaded prices.";
  }),button("Cancel",()=>{
    if (revision === portfolioRevision) status.textContent = "Your basket is unchanged.";
  }));
}

function savePortfolioFile(value, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value)], {type: "application/json"}));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

let portfolioRevision = 0;
function resetPortfolioActions() {
  portfolioRevision++;
  $("portfolioStatus").textContent = "";
  $("portfolioActions").hidden = true;
  for (const id of ["printPortfolio", "savePortfolio", "saveSnapshot"]) $(id).onclick = null;
}

function showPortfolioActions(items, weights) {
  const report = portfolioRecord(items, weights, edition, archived ? "screen" : "daily");
  if (!report) return;
  const stem = "patel-" + report.holdings.map((h) => h.symbol).join("-") + "-" + report.asOf.slice(0, 10);
  $("portfolioActions").hidden = false;
  $("printPortfolio").onclick = () => printPortfolio(report);
  $("savePortfolio").onclick = () => savePortfolioFile(report, stem + ".json");
  $("saveSnapshot").onclick = () => savePortfolioFile(edition, stem + "-snapshot.json");
}

if (typeof module !== "undefined") {
  module.exports = {portfolioRecord, reopenPortfolio, earlierWeights};
} else {
  const input = document.getElementById("loadPortfolio");
  document.getElementById("openPortfolio").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    const revision = ++portfolioRevision;
    const status = $("portfolioStatus");
    status.textContent = "Checking snapshot and recalculating…";
    try {
      if (file.size > 1024 * 1024) throw Error("format");
      const text = await file.text();
      if (revision !== portfolioRevision) return;
      const fileData = JSON.parse(text);
      if (!archived && fileData?.edition === "daily" && (fileData.asOf < edition.asOf ||
          (fileData.asOf === edition.asOf && fileData.holdings?.[0]?.source !== edition.sources.prices.url))) {
        previewWeights(text,revision,status);
        return;
      }
      const {items, weights} = reopenPortfolio(text, edition, archived ? "screen" : "daily");
      applyHoldings(items,weights);
      status.textContent = "Recalculated and matched · " + items.map((r) => r.symbol).join(" / ");
    } catch (error) {
      if (revision !== portfolioRevision) return;
      status.textContent = (error.message === "identity"
        ? "A ticker or issuer cannot be matched on this edition."
        : error.message === "edition"
        ? "Different snapshot. Use the original snapshot with the Python verifier."
        : "Cannot match this file. Choose an unedited basket JSON from this snapshot.") +
        " Your basket is unchanged.";
    }
  };
}

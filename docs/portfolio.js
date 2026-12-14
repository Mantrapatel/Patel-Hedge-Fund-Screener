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
  module.exports = {portfolioRecord, reopenPortfolio};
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
      const {items, weights} = reopenPortfolio(text, edition, archived ? "screen" : "daily");
      pinned.clear();
      items.forEach((r, i) => {
        pinned.add(r);
        allocations.set(r.symbol, weights[i]);
      });
      compare();
      detail();
      status.textContent = "Recalculated and matched · " + items.map((r) => r.symbol).join(" / ");
    } catch (error) {
      if (revision !== portfolioRevision) return;
      status.textContent = (error.message === "edition"
        ? "Different snapshot. Use the original snapshot with the Python verifier."
        : "Cannot match this file. Choose an unedited basket JSON from this snapshot.") +
        " Your basket is unchanged.";
    }
  };
}

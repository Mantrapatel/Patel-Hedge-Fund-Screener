"use strict";

// Compare against a fixed cohort from the selected snapshot. One listing per issuer.
function benchmarkStudy(model, rows, sector = "") {
  const { dates, path, parts } = model;
  const n = dates.length;
  const issuer = (r) => /^[0-9]+$/.test(String(r?.issuer)) ? String(r.issuer).replace(/^0+/, "") : "";
  const index = new Map(rows.map((r) => [r.symbol, r]));
  if (index.size !== rows.length || n < 5 || n !== path.length ||
      path.some(v => !Number.isFinite(v) || v <= 0) ||
      dates.some((day,i) => i && day <= dates[i-1])) return null;
  const used = new Set();
  for (const part of parts) {
    const id = issuer(index.get(part.symbol));
    if (!id) return null;
    used.add(id);
  }
  const members = [];
  const sums = dates.map(() => 0);
  for (const symbol of [...index.keys()].sort()) {
    const row = index.get(symbol);
    const id = issuer(row);
    if (!id || used.has(id) || !row.source || (sector && sector !== row.sector) ||
        !Array.isArray(row.bars) || row.bars.length < n) continue;
    const bars = row.bars.slice(-n);
    if (bars.some(([day,p], i) => day !== dates[i] || !Number.isFinite(p) || p <= 0)) continue;
    for (let i = 0; i < n; i++) sums[i] += bars[i][1] / bars[0][1];
    used.add(id);
    members.push(symbol);
  }
  if (members.length < 5) return null;
  const peer = sums.map(s => 100 * s / members.length);
  if (peer.some(v => !Number.isFinite(v) || v <= 0)) return null;
  const daily = (p) => p.slice(1).map((v,i) => 100 * (v / p[i] - 1));
  const center = (a) => {
    const m = a.reduce((sum,v) => sum + v,0) / a.length;
    return a.map(v => v - m);
  };
  const dot = (a,b) => a.reduce((total,v,i) => total + v * b[i],0);
  const a = center(daily(path)), b = center(daily(peer));
  const diff = a.map((v,i) => v - b[i]);
  const aa = dot(a,a), bb = dot(b,b), ab = dot(a,b);
  if (![aa,bb,ab].every(Number.isFinite)) return null;
  const usable = a.length >= 8 && bb > 1e-20;
  const change = peer.at(-1) - 100;
  return {
    members, path: peer, change, spread: model.change - change,
    beta: usable ? ab / bb : null,
    correlation: usable && aa > 1e-20 ? Math.max(-1,Math.min(1,ab / Math.sqrt(aa * bb))) : null,
    trackingError: a.length >= 8 ? Math.sqrt(dot(diff,diff) / (a.length - 1)) : null,
  };
}

if (typeof module !== "undefined") module.exports = {benchmarkStudy};

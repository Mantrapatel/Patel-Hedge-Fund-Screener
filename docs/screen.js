"use strict";

// All comparisons use unrounded data in the displayed unit.
const screenFactors = new Map([
  ["margin", ["Net margin", "%"]],
  ["cash", ["Operating cash flow", "$bn", 1e9]],
  ["revenue", ["Revenue", "$bn", 1e9]],
  ["profit", ["Net income", "$bn", 1e9]],
  ["assets", ["Assets", "$bn", 1e9]],
  ["eps", ["Diluted EPS", "$"]],
  ["close", ["Close", "$"]],
  ["gap", ["Gap to SMA5", "%"]],
  ["move", ["4-session return", "%"]],
  ["vol", ["10-return daily volatility", "%"]],
  ["draw", ["10-session drawdown", "%"]],
]);
// Compute once per loaded edition. Never mutate the trusted source snapshot.
const rankedMetrics = ["margin", "move", "vol", "gap", "draw", "cash"];
const sectorStats = new WeakMap();
for (const metric of rankedMetrics) {
  screenFactors.set(metric + "Rank", [screenFactors.get(metric)[0] + " · sector percentile", " pctile"]);
}
function indexSectorRanks(universe) {
  const groups = new Map();
  for (const row of universe) {
    if (!groups.has(row.sector)) groups.set(row.sector, []);
    groups.get(row.sector).push(row);
  }
  for (const row of universe) {
    const peers = groups.get(row.sector);
    const stats = {};
    for (const metric of rankedMetrics) {
      stats[metric] = row.sector ? peerSummary(peers, row, metric) : null;
    }
    sectorStats.set(row,stats);
  }
}
function screenValue(row, key) {
  return key.endsWith("Rank") ? sectorStats.get(row)?.[key.slice(0,-4)]?.rank : row[key];
}

const screenOperators = new Map([
  ["min", ["≥", (v, n) => v >= n]],
  ["max", ["≤", (v, n) => v <= n]],
  ["above", [">", (v, n) => v > n]],
  ["below", ["<", (v, n) => v < n]],
]);

function validRule(rule) {
  return !!rule && screenFactors.has(rule.key) && screenOperators.has(rule.op) &&
    typeof rule.value === "string" && rule.value.length <= 32 &&
    /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(rule.value) && Number.isFinite(Number(rule.value)) &&
    (!rule.key.endsWith("Rank") || (Number(rule.value) >= 0 && Number(rule.value) <= 100));
}

function applyRules(base, rules) {
  let matches = base;
  const steps = rules.map(rule => {
    const count = matches.length;
    let missing = 0;
    const invalid = !validRule(rule);
    matches = invalid ? [] : matches.filter(row => {
      const raw = screenValue(row, rule.key);
      if (!Number.isFinite(raw)) {
        missing++;
        return false;
      }
      const scale = screenFactors.get(rule.key)[2] || 1;
      return screenOperators.get(rule.op)[1](raw / scale, Number(rule.value));
    });
    return {count, missing, invalid, passed: matches.length};
  });
  return {matches, steps};
}

function validScreen(screen, allowed) {
  return screen && typeof screen.name === "string" && screen.name.trim().length > 0 &&
    screen.name.length <= 40 && typeof screen.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(screen.date) &&
    Array.isArray(screen.rules) && screen.rules.length <= 8 && screen.rules.every(validRule) &&
    typeof screen.query === "string" && screen.query.length <= 120 &&
    screen.filters && Object.entries(allowed).every(([k, values]) => values.includes(screen.filters[k])) &&
    ["symbol", ...screenFactors.keys()].includes(screen.sort) && [1,-1].includes(screen.direction);
}

if (typeof module !== "undefined") module.exports = {applyRules, validRule, validScreen, indexSectorRanks, screenValue};

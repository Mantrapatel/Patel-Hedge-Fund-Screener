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
const screenOperators = new Map([
  ["min", ["≥", (v, n) => v >= n]],
  ["max", ["≤", (v, n) => v <= n]],
  ["above", [">", (v, n) => v > n]],
  ["below", ["<", (v, n) => v < n]],
]);

function validRule(rule) {
  return !!rule && screenFactors.has(rule.key) && screenOperators.has(rule.op) &&
    typeof rule.value === "string" && rule.value.length <= 32 &&
    /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(rule.value) && Number.isFinite(Number(rule.value));
}

function applyRules(base, rules) {
  let matches = base;
  const steps = rules.map(rule => {
    const count = matches.length;
    let missing = 0;
    const invalid = !validRule(rule);
    matches = invalid ? [] : matches.filter(row => {
      const raw = row[rule.key];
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

if (typeof module !== "undefined") module.exports = {applyRules, validRule, validScreen};

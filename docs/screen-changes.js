"use strict";

const comparisonIssuer = row => /^\d+$/.test(row.issuer) ? String(row.issuer).replace(/^0+/,"") : "";

// Keep split classes distinct and quarantine reused symbols.
function screenChanges(before, after, left, right, rules, controls, feedsPresent = true) {
  const older = new Map(before.map(row => [row.symbol,row]));
  const newer = new Map(after.map(row => [row.symbol,row]));
  const was = new Set(left.map(r=>r.symbol)), now = new Set(right.map(r=>r.symbol));
  const changes = {entered:[], exited:[], coverage:[], identity:[], retained:0, revised:[]};
  const quick = {
    profit:["profit","above","0"], loss:["profit","below","0"],
    margin:["margin","min","20"], cash:["cash","above","0"],
    above:["gap","above","0"], below:["gap","below","0"],
    low:["vol","below","2"], gain:["move","above","0"],
  };
  const checks = [...rules];
  for (const option of [controls.trend,controls.finance]) {
    if (!option || option === "priced" || option === "unpriced") continue;
    const [key,op,value] = quick[option];
    checks.push({key,op,value});
  }
  function explain(a,b) {
    const reasons = [];
    let missing = false;
    if (["priced","unpriced"].includes(controls.trend) && !!a.bars !== !!b.bars) {
      reasons.push(b.bars ? "Price history became available" : "Price history became unavailable");
      missing = true;
    }
    for (const rule of checks) {
      const x = ruleValue(a,rule), y = ruleValue(b,rule);
      if (passes(x,rule) === passes(y,rule)) continue;
      const [name,unit] = screenFactors.get(rule.key);
      const show = v => v === null ? "unavailable" : v + unit;
      reasons.push(name+" "+screenOperators.get(rule.op)[0]+" "+rule.value+unit+" · "+show(x)+" → "+show(y));
      missing ||= x === null || y === null;
    }
    if (controls.sector && a.sector !== b.sector) reasons.push(a.sector+" → "+b.sector);
    if (controls.query && a.name !== b.name) reasons.push("Company name changed");
    if (controls.news === "has" && Boolean(a.filings.length) !== Boolean(b.filings.length)) {
      reasons.push(feedsPresent ? "SEC links in feed · "+a.filings.length+" → "+b.filings.length :
        "SEC activity unavailable in one snapshot");
      missing = true;
    }
    if (controls.news === "posts" && !!a.room !== !!b.room) {
      reasons.push("Company posts · "+(a.roomCheck?.state || "uncovered")+" → "+(b.roomCheck?.state || "uncovered"));
      missing = true;
    }
    return {missing,reasons};
  }
  for (const symbol of [...new Set([...was,...now])].sort()) {
    const a = older.get(symbol), b = newer.get(symbol);
    const status = was.has(symbol) ? now.has(symbol) ? "Both" : "Baseline only" : "Loaded only";
    const item = {symbol,status,name:(b || a).name};
    if (!a || !b || !comparisonIssuer(a) || comparisonIssuer(a)!==comparisonIssuer(b)) {
      changes.identity.push({...item,reasons:[!a || !b ? "Listing absent in one universe" :
        "Issuer IDs differ or are unavailable. No comparison made."]});
      continue;
    }
    if (was.has(symbol) && now.has(symbol)) {
      changes.retained++;
      const reasons = [];
      if (a.close !== b.close)
        reasons.push("Close · "+(a.close ?? "unavailable")+" → "+(b.close ?? "unavailable"));
      if (a.filed !== b.filed)
        reasons.push("Annual filing · "+(a.filed || "unavailable")+" → "+(b.filed || "unavailable"));
      const links = row => row.filings.map(f=>f.url).sort().join("|");
      if (feedsPresent && links(a)!==links(b))
        reasons.push("SEC link set changed · "+a.filings.length+" → "+b.filings.length);
      if (reasons.length) changes.revised.push({...item,reasons});
      continue;
    }
    const {missing,reasons} = explain(a,b);
    const bucket = missing ? "coverage" : now.has(symbol) ? "entered" : "exited";
    changes[bucket].push({...item,reasons:reasons.length ? reasons : ["Search scope changed"]});
  }
  return changes;
}

// Rank against the whole sector, even when the screen selects just one listing.
function rankChanges(before,after,left,right,key) {
  const newer = new Map(after.map(r=>[r.symbol,r]));
  const was = new Set(left.map(r=>r.symbol)), now = new Set(right.map(r=>r.symbol));
  const pairs = [];
  for (const a of before) {
    const b = newer.get(a.symbol);
    if (b && a.sector && a.sector===b.sector && comparisonIssuer(a) &&
        comparisonIssuer(a)===comparisonIssuer(b) &&
        Number.isFinite(a[key]) && Number.isFinite(b[key])) pairs.push([a,b]);
  }
  const first = pairs.map(pair=>pair[0]), second = pairs.map(pair=>pair[1]);
  const results = [];
  for (const [a,b] of pairs) {
    if (!was.has(a.symbol) || !now.has(a.symbol)) continue;
    const saved = peerSummary(before,a,key), loaded = peerSummary(after,b,key);
    if (!saved || !loaded) continue;
    results.push({a,b,saved,loaded,delta:loaded.rank-saved.rank,
      fixedSaved:peerSummary(first,a,key),fixedLoaded:peerSummary(second,b,key)});
  }
  return results.sort((x,y)=>Math.abs(y.delta)-Math.abs(x.delta) || x.a.symbol.localeCompare(y.a.symbol));
}

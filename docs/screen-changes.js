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
  // A changed percentile rule may depend on which listings have measurements.
  // Keep actual membership intact and retest only that rule with shared peers.
  const comparisons = new Map();
  function crossing(a,b,rule,historyPeers) {
    if (a.sector!==b.sector) return "Sector changed · shared comparison withheld";
    const key = rule.key.slice(0,-4);
    if (!comparisons.has(key)) {
      const targets = before.filter(row=>was.has(row.symbol)!==now.has(row.symbol));
      const pairs = rankChanges(before,after,targets,targets,key);
      comparisons.set(key,new Map(pairs.map(pair=>[pair.a.symbol,pair])));
    }
    const pair = comparisons.get(key)?.get(a.symbol);
    if (!pair) return "Shared comparison unavailable";
    for (const peer of pair.historyPeers) historyPeers.add(peer);
    const {saved,loaded,fixedSaved:first,fixedLoaded:last} = pair;
    const [,unit,scale=1] = screenFactors.get(key);
    const value = row=>(row[key]/scale).toLocaleString("en-US",{maximumSignificantDigits:7})+unit;
    const raw = a[key]===b[key] ? "Unchanged at "+value(a) : value(a)+" → "+value(b);
    const counts = [raw,saved.n+" → "+loaded.n+" sector peers",...pair.peerNotes].join(" · ");
    if (!first || !last) return counts+" · Fewer than five shared peers";
    const pass = stats=>passes(stats.rank,rule) ? "pass" : "fail";
    return counts+" · "+first.n+" shared peers · "+first.rank.toFixed(2)+" ("+pass(first)+
      ") → "+last.rank.toFixed(2)+" ("+pass(last)+")";
  }
  function explain(a,b) {
    const reasons = [];
    const historyPeers = new Set();
    let missing = false, rankCrossing = false;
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
      if (rule.key.endsWith("Rank") && x!==null && y!==null) {
        rankCrossing = true;
        reasons.push(crossing(a,b,rule,historyPeers));
      }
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
    return {missing,reasons,rankCrossing,historyPeers};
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
    const {missing,reasons,rankCrossing,historyPeers} = explain(a,b);
    if (rankCrossing) item.rankCrossing = true;
    if (historyPeers.size) item.historyPeers = [...historyPeers];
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
  // Every target is shared, so one exclusion list applies to its whole sector.
  const shared = new Set(pairs.map(([a])=>a.symbol));
  const notes = new Map(), historyBySector = new Map();
  function recordPeers(rows,other,side,opposite) {
    for (const row of rows) {
      if (shared.has(row.symbol) || !row.sector || !Number.isFinite(row[key])) continue;
      const match = other.get(row.symbol);
      const reason = !match ? "ticker absent from "+opposite :
        !comparisonIssuer(row) || !comparisonIssuer(match) ? "issuer unverified" :
        comparisonIssuer(row)!==comparisonIssuer(match) ? "different issuer" :
        row.sector!==match.sector ? "different sector" : "value missing in "+opposite;
      // Only loaded edition references can open charts. Never use an uploaded URL.
      if (rows===before && ["move","vol","gap","draw"].includes(key) &&
          match?.priorHistory && !match.bars && !Number.isFinite(match[key]) &&
          match.sector===row.sector && comparisonIssuer(row) &&
          comparisonIssuer(row)===comparisonIssuer(match)) {
        if (!historyBySector.has(row.sector)) historyBySector.set(row.sector,[]);
        historyBySector.get(row.sector).push(match);
      }
      if (!notes.has(row.sector)) notes.set(row.sector,new Map());
      const sector = notes.get(row.sector);
      const label = side+" ("+reason+")";
      if (!sector.has(label)) sector.set(label,[]);
      sector.get(label).push(row.symbol);
    }
  }
  recordPeers(before,newer,"Prior peers only","loaded edition");
  recordPeers(after,new Map(before.map(r=>[r.symbol,r])),"Loaded peers only","prior edition");
  const peerNotes = new Map();
  for (const [sector,groups] of notes)
    peerNotes.set(sector,Array.from(groups,([label,symbols])=>label+" · "+symbols.sort().join(", ")));
  const first = pairs.map(pair=>pair[0]), second = pairs.map(pair=>pair[1]);
  const results = [];
  for (const [a,b] of pairs) {
    if (!was.has(a.symbol) || !now.has(a.symbol)) continue;
    const saved = peerSummary(before,a,key), loaded = peerSummary(after,b,key);
    if (!saved || !loaded) continue;
    results.push({a,b,saved,loaded,historyPeers:historyBySector.get(a.sector) || [],
      peerNotes:peerNotes.get(a.sector) || [],delta:loaded.rank-saved.rank,
      fixedSaved:peerSummary(first,a,key),fixedLoaded:peerSummary(second,b,key)});
  }
  return results.sort((x,y)=>Math.abs(y.delta)-Math.abs(x.delta) || x.a.symbol.localeCompare(y.a.symbol));
}

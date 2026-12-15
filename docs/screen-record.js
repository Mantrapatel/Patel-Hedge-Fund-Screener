"use strict";

// Bind the record to the exact downloaded bytes, including the original JSON formatting.
function bindScreenRecord(bytes) {
  bindReplay(bytes);
  const day = edition.asOf.slice(0,10);
  const stem = "patel-" + (archived ? "archive" : "daily") + "-" + day;
  const message = $("recordStatus");
  const recordButton = $("recordDownload");
  $("recordSource").onclick = () => {
    const url = URL.createObjectURL(new Blob([bytes], {type:"application/json"}));
    const link = el("a");
    link.href = url;
    link.download = stem + "-source.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),2000);
  };
  recordButton.onclick = async () => {
    // Capture all user inputs synchronously, before the hash promise can yield.
    const record = screenDesk.record();
    if (!record) {
      message.textContent = "Complete all rules before saving this record.";
      return;
    }
    recordButton.disabled = true;
    try {
      const digest = await crypto.subtle.digest("SHA-256",bytes);
      const sha256 = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
      savePortfolioFile({...record,sha256}, stem + "-screen.json");
      message.textContent = "Record prepared · " + record.symbols.length + " matches · SHA-256 " +
        sha256.slice(0,12) + "…";
    } catch {
      message.textContent = "Could not create the record. Use HTTPS and allow browser downloads.";
    } finally {
      recordButton.disabled = false;
    }
  };
}

function screenResult(snapshot,archive,controls,watchlist,rules,sort,direction) {
  const watch = watchlist && new Set(watchlist);
  const exact = snapshot.rows.find(r=>r.symbol===controls.query.toUpperCase());
  const base = (exact ? [exact] : snapshot.rows).filter(r=>matchesScreen(r,controls,watch,archive));
  const {matches,steps} = applyRules(base,rules);
  order(matches,sort,direction);
  const audit = auditScreen(base,rules);
  const record = {
    schema:"psu-screen-v1", edition:archive ? "screen" : "daily", asOf:snapshot.asOf,
    filters:controls, watchlist, rules:rules.map(({key,op,value})=>({key,op,value})),
    sort, direction, base:base.length, steps,
    exclusions:audit ? {
      multiple:audit.multiple,
      groups:audit.groups.map(g=>({
        outside:g.misses.map(m=>m.row.symbol).sort(),
        unavailable:g.missing.map(r=>r.symbol).sort(),
      })),
    } : null,
    symbols:matches.map(r=>r.symbol),
  };
  return {record,matches};
}

function replayScreen(record,snapshot) {
  const archive = record.edition==="screen";
  verifyEdition(snapshot,archive);
  const {filters:c,watchlist,rules,sort,direction} = record;
  const allowed = {
    sector:["",...new Set(snapshot.rows.map(r=>r.sector))],
    finance:["","profit","margin","loss","cash"],
    trend:["","priced","unpriced","above","below","gain","low"],
    news:archive ? ["","has","Positive","Negative","Mixed","Unclassified"] : ["","has","posts"]
  };
  const symbols = new Set(snapshot.rows.map(r=>r.symbol));
  if (record.schema!=="psu-screen-v1" || record.edition!==(archive?"screen":"daily") ||
      record.asOf!==snapshot.asOf || Object.keys(c).length!==5 ||
      typeof c.query!=="string" || c.query!==c.query.trim() ||
      !Object.entries(allowed).every(([key,options])=>options.includes(c[key])) ||
      !Array.isArray(rules) || rules.length>8 || !rules.every(validRule) ||
      ![1,-1].includes(direction) || ![...Object.keys(fields).slice(0,8),...Object.keys(rankLabels)].includes(sort) ||
      (watchlist!==null && (!Array.isArray(watchlist) ||
        !watchlist.every((s,i)=>symbols.has(s) && (!i || watchlist[i-1]<s))))) throw Error();
  indexSectorRanks(snapshot.rows);
  const result = screenResult(snapshot,archive,c,watchlist,rules,sort,direction);
  if (JSON.stringify({...result.record,sha256:record.sha256})!==JSON.stringify(record)) throw Error();
  return result.matches;
}

function bindReplay(loadedBytes) {
  const input = $("replayFiles"), status = $("replayStatus"), output = $("replayResults");
  let generation = 0;
  function clear() {
    generation++;
    output.replaceChildren();
    status.textContent = "";
    $("clearReplay").disabled = true;
  }
  $("clearReplay").onclick = clear;
  $("replayRecord").onclick = ()=>input.click();
  input.onchange = async ()=>{
    const files = [...input.files];
    input.value = "";
    if (!files.length) return;
    clear();
    const token = generation;
    $("clearReplay").disabled = false;
    status.textContent = "Checking source and recalculating…";
    try {
      if (files.length>2 || files.some(f=>f.size>15000000)) throw Error();
      const buffers = await Promise.all(files.map(f=>f.arrayBuffer()));
      if (token!==generation) return;
      const parse = bytes=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
      const objects = buffers.map(parse);
      const i = objects.findIndex(o=>o?.schema==="psu-screen-v1");
      if (i<0) throw Error();
      const record = objects[i], bytes = buffers[1-i] || loadedBytes;
      const hash = await crypto.subtle.digest("SHA-256",bytes);
      if (token!==generation) return;
      const id = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
      if (record.sha256!==id) {
        status.textContent = "Source fingerprint differs. Choose the record and the original source file together.";
        return;
      }
      const source = parse(bytes);
      const matches = replayScreen(record,source);
      const panel = el("section",null,"replayedScreen");
      panel.append(el("b",record.asOf.slice(0,10)+" · "+matches.length+" matches · "+record.edition),
        el("p","SHA-256 "+id+" · Matching files do not establish source authenticity."));
      const summary = Object.entries(record.filters).filter(([,v])=>v).map(([k,v])=>k+" "+v);
      if (record.watchlist) summary.push("Watchlist · "+record.watchlist.length);
      for (const rule of record.rules) {
        const [name,unit] = screenFactors.get(rule.key);
        summary.push(name+" "+screenOperators.get(rule.op)[0]+" "+rule.value+unit);
      }
      panel.append(el("p",summary.join(" · ") || "All listings"));
      if (!archived && record.edition==="daily") {
        try {
          panel.append(screenHistory.compareReplay(source,record,matches));
        } catch {
          panel.append(el("p","The saved source could not be compared with the loaded edition."));
        }
      }
      const list = el("ol");
      const label = fields[record.sort] || rankLabels[record.sort];
      panel.append(el("b","Ordered by "+label+(record.direction===1?" ↑":" ↓")));
      for (const r of matches) {
        const item = el("li");
        const rank = screenValue(r,record.sort);
        const value = rankLabels[record.sort] ? (num(rank) ? rank.toFixed(1) : "—") : format(r,record.sort);
        item.append(el("b",r.symbol+" · "+r.name),
          el("small",record.sort==="symbol" ? r.sector : label+" "+value));
        list.append(item);
      }
      panel.append(matches.length ? list : el("p","No listings matched the saved rules."));
      output.append(panel);
      status.textContent = "Replay matched · Source, rule counts, exclusions and order agree.";
    } catch {
      if (token===generation) status.textContent = "Replay failed. Choose an unedited screen record and its matching source.";
    }
  };
}

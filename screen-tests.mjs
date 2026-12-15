import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
const context = {module:{exports:{}}};
vm.runInNewContext(fs.readFileSync("docs/screen.js","utf8"),context);
const {applyRules,validRule,validScreen} = context.module.exports;
const rule = (key,op,value) => ({key,op,value});
test("Exclude missing measurements, preserve zero, and count sequential losses", () => {
  const rows = [null, undefined, NaN, "0", false, 0, -1, 1].map((margin,i)=>({margin,i}));
  const result = applyRules(rows,[rule("margin","max","0"),rule("margin","above","-1")]);
  assert.deepEqual(result.matches,[rows[5]]);
  assert.deepEqual(Array.from(result.steps,s=>[s.count,s.missing,s.passed]),[[8,5,2],[2,0,1]]);
});
test("Unrounded billion thresholds and signed drawdowns", () => {
  const r = [{cash:1.5e9,draw:-5},{cash:1499999999,draw:-5},{cash:2e9,draw:-5.00001}];
  const result = applyRules(r,[rule("draw","min","-5"),rule("cash","min","1.5")]);
  assert.deepEqual(result.matches,[r[0]]);
  assert.equal(applyRules(r,[rule("cash","min","2"),rule("cash","below","1")]).matches.length,0);
});
test("Incomplete or malformed rules withhold all results", () => {
  for (const value of ["", " ", "1e9", "0x12", ".", "-", null, "Infinity","2%"]) {
    assert.equal(validRule(rule("gap","min",value)),false);
    assert.equal(applyRules([{gap:1}], [rule("gap","min",value)]).matches.length,0);
  }
  assert.equal(validRule(rule("__proto__","min","1")), false);
});
test("Do not apply obsolete saved options or unrecognized rule operators", () => {
  const s = {name:"study",date:"2026-12-11",query:"",sort:"symbol",direction:1,
    filters:{sector:"Energy"},rules:[rule("move","min",".5")]};
  const options = {sector:["Energy"]};
  assert.ok(validScreen(s,options));
  assert.equal(validScreen(s,{sector:["Other"]}),false);
  assert.equal(validScreen({...s,rules:[rule("move","eval","1")]},options),false);
  assert.equal(validScreen({...s,rules:Array(9).fill(s.rules[0])},options),false);
});

vm.runInNewContext(fs.readFileSync("docs/lab.js","utf8"),context);
const {indexSectorRanks,screenValue} = context;
test("Rank is independent of prior filters and ignores missing or out-of-sector listings", () => {
  const rows = [1,2,3,3,3,7,8,null].map((margin,i)=>Object.freeze({margin,sector:"A",symbol:"S"+i}));
  rows.push({margin:100,sector:"B",symbol:"X"});
  indexSectorRanks(rows);
  const target = rows[2];
  assert.equal(screenValue(target,"marginRank"),50);
  assert.equal(screenValue(rows[0],"marginRank"),0);
  assert.equal(screenValue(rows[6],"marginRank"),100);
  assert.equal(screenValue(rows[7],"marginRank"),undefined);
  assert.equal(screenValue(rows[8],"marginRank"),undefined);
  assert.equal(applyRules([target],[rule("marginRank","min","50")]).matches.length,1);
  assert.equal(applyRules([target],[rule("marginRank","above","50")]).matches.length,0);
  assert.equal(validRule(rule("marginRank","min","100.1")),false);
  assert.equal(validRule(rule("volRank","max","-1")),false);
});
test("Every daily rank matches independent pair counts in the full sector", () => {
  const rows = JSON.parse(fs.readFileSync("docs/daily.json","utf8")).rows;
  indexSectorRanks(rows);
  for (const row of rows) {
    for (const metric of ["margin","move","gap","draw","cash","vol"]) {
      const peers = rows.filter(p => p !== row && row.sector === p.sector && Number.isFinite(p[metric]));
      const rank = screenValue(row, metric + "Rank");
      if (!Number.isFinite(row[metric]) || peers.length < 5) assert.equal(rank,undefined);
      else {
        const sum = peers.reduce((count,p)=>count + Math.sign(row[metric]-p[metric]),0);
        assert.ok(Math.abs(rank - (50 + sum * 50 / peers.length)) < 1e-10);
      }
    }
  }
});

const {auditScreen} = context;
test("Audit separates one missing input, one measured failure and multiple exclusions", () => {
  const factors = [rule("margin","min","15"),rule("vol","max","2")];
  const rows = [[15,2],[null,1],[14,2],[13,3],[null,null],[20,3],[15,null]]
    .map(([margin,vol],i)=>({symbol:"R"+i,margin,vol}));
  for (const rules of [factors,[...factors].reverse()]) {
    const result = auditScreen(rows,rules);
    assert.equal(result.matched,1);
    assert.equal(result.multiple,2);
    for (const group of result.groups) {
      assert.equal(group.misses.length,1);
      assert.equal(group.missing.length,1);
      assert.equal(group.misses[0].row.symbol,group.rule.key==="vol" ? "R5" : "R2");
    }
  }
  assert.equal(auditScreen(rows,[]),null);
  assert.equal(auditScreen(rows,[rule("vol","min","")]),null);
});
test("Strict equality, ties and negative drawdowns use inclusive previews", () => {
  const values = [-3,-5,-5,-8,-9,-9,-11];
  const rows = values.map((draw,i)=>({symbol:"R"+i,draw}));
  const {groups:[{misses}]} = auditScreen(rows,[rule("draw","above","-5")]);
  assert.deepEqual(Array.from(misses,m=>m.added),[2,2,3,5,5,6]);
  assert.equal(misses[0].gap,0);
  assert.equal(misses[2].gap,3);
});
test("Every preview agrees with rescanning the full snapshot with one changed rule", () => {
  const rows = JSON.parse(fs.readFileSync("docs/daily.json","utf8")).rows;
  indexSectorRanks(rows);
  for (const rules of [
    [rule("margin","min","15.5"),rule("vol","max","2")],
    [rule("marginRank","above","75"),rule("moveRank","min","75")],
    [rule("cash","below","1.5"),rule("cash","above","-1"),rule("draw","min","-10")],
  ]) {
    const audit = auditScreen(rows,rules);
    assert.equal(audit.matched,applyRules(rows,rules).matches.length);
    let count = audit.matched + audit.multiple;
    for (const group of audit.groups) {
      count += group.missing.length + group.misses.length;
      for (const item of group.misses) {
        const changed = rules.map(r=>r===group.rule ?
          rule(r.key,["above","min"].includes(r.op)?"min":"max",String(item.value)) : r);
        assert.equal(applyRules(rows,changed).matches.length,audit.matched+item.added);
      }
    }
    assert.equal(count,rows.length);
  }
});

vm.runInNewContext(fs.readFileSync("docs/screen-changes.js","utf8"),context);
const {screenChanges} = context;
test("Screen change accounting separates thresholds, missing values, new listings and recycled symbols", () => {
  const make = (symbol,issuer,margin) => ({symbol,issuer,name:symbol,margin,filings:[]});
  const a = [make("OLD","1",20),make("IN","2",5),make("OUT","3",20),
    make("X","4",20),make("Z","5",null),make("B","06",15)];
  const b = [make("NEW","8",20),make("IN","2",25),make("OUT","3",2),
    make("X","7",20),make("Z","5",30),make("B","6",15)];
  const rules = [rule("margin","min","10")];
  const diff = screenChanges(a,b,applyRules(a,rules).matches,applyRules(b,rules).matches,rules,{});
  assert.equal(diff.retained,1);
  assert.deepEqual(Array.from(diff.identity,r=>r.symbol),["NEW","OLD","X"]);
  assert.deepEqual(Array.from(diff.coverage,r=>r.symbol),["Z"]);
  assert.deepEqual(Array.from(diff.entered,r=>r.symbol),["IN"]);
  assert.deepEqual(Array.from(diff.exited,r=>r.symbol),["OUT"]);
  assert.match(diff.entered[0].reasons[0],/5% → 25%/);
});
test("A changed SEC link set can leave membership unchanged", () => {
  const a = [{symbol:"ONE",issuer:"1",filings:[{url:"a"}]}];
  const b = [{...a[0],filings:[{url:"b"}]}];
  const diff = screenChanges(a,b,a,b,[],{news:"has"});
  assert.equal(diff.retained,1);
  assert.equal(diff.revised.length,1);
  assert.equal(diff.entered.length+diff.exited.length,0);
});

test("A feed outage cannot turn existing links into apparent removals",()=>{
  const a = [{symbol:"ONE",issuer:"1",filings:[{url:"a"}]}];
  const b = [{...a[0],filings:[]}];
  const changed = screenChanges(a,b,a,[],[],{news:"has"},false);
  assert.deepEqual(Array.from(changed.coverage[0].reasons),["SEC activity unavailable in one snapshot"]);
  assert.equal(screenChanges(a,b,a,b,[],{},false).revised.length,0);
});

test("Price history availability changes remain coverage events in either direction",()=>{
  const a = [{symbol:"ONE",issuer:"1",filings:[]}];
  const b = [{...a[0],bars:[["2026-12-14",1]]}];
  for (const trend of ["priced","unpriced"]) {
    const diff = screenChanges(a,b,trend==="priced"?[]:a,trend==="priced"?b:[],[],{trend});
    assert.equal(diff.coverage[0].reasons[0],"Price history became available");
    assert.equal(diff.entered.length+diff.exited.length,0);
  }
});

test("Fixed peers isolate coverage changes even with equal sector sizes and ties",()=>{
  const before = [3,1,2,3,4,5,0].map((move,i)=>({symbol:"S"+i,issuer:String(i+1),sector:"A",move}));
  const after = before.map(r=>({...r}));
  after[0].issuer="001";
  after[6].issuer="99";
  after[6].move=7;
  const compare = ()=>context.rankChanges(before,after,[before[0]],[after[0]],"move");
  const [row]=compare();
  assert.equal(row.saved.n,6);
  assert.equal(row.loaded.n,6);
  assert.ok(row.delta<0);
  assert.equal(row.fixedSaved.rank,50);
  assert.equal(row.fixedLoaded.rank,50);
  assert.equal(row.fixedLoaded.n,5);
  after[1].sector="B";
  assert.equal(compare()[0].fixedSaved,null);
  after[2].move=null;
  assert.equal(compare().length,0);
  after[1].sector="A";
  after[2].move=2;
  for (const patch of [{issuer:"99"},{issuer:"000"},{sector:"B"},{move:null}]) {
    after[0]={...before[0],...patch};
    assert.equal(compare().length,0);
  }
});

test("Percentile exits can disappear with shared peers without changing screen membership",()=>{
  const before = [3,1,2,3,4,5,0].map((move,i)=>({symbol:"S"+i,issuer:String(i+1),sector:"A",move,filings:[]}));
  const after = before.map(r=>({...r}));
  after[6].issuer="99";
  after[6].move=7;
  const compare = (left,right,op="min")=>{
    const rules = [rule("moveRank",op,"50")];
    for (const rows of [left,right]) context.indexSectorRanks(rows);
    return screenChanges(left,right,applyRules(left,rules).matches,applyRules(right,rules).matches,rules,{});
  };
  const reason = items=>items.find(r=>r.symbol==="S0").reasons.join(" ");
  assert.match(reason(compare(before,after).exited),/Unchanged at 3%.*5 shared peers · 50.00 \(pass\) → 50.00 \(pass\)/);
  assert.match(reason(compare(after,before,"above").entered),/50.00 \(fail\) → 50.00 \(fail\)/);
  after[1].issuer="88";
  assert.match(reason(compare(before,after).exited),/Fewer than five shared peers/);
  after[0].move=null;
  assert.doesNotMatch(reason(compare(before,after).coverage),/shared peers/);
});

test("Peer coverage separates missing metrics, sector moves, ticker loss and issuer conflicts",()=>{
  const a = Array.from({length:12},(_,i)=>({symbol:"T"+i,issuer:String(i+1),sector:"A",draw:i}));
  const b = a.map(r=>({...r}));
  b[1].issuer="002";
  b[6].draw=null;
  a[7].draw=null;
  b[8].sector="B";
  b[9].issuer="777";
  b[10].issuer="0";
  b.pop();
  const [pair] = context.rankChanges(a,b,[a[0]],[b[0]],"draw");
  assert.equal(pair.fixedSaved.n,5);
  assert.deepEqual([...pair.peerNotes].sort(),[
    "Prior peers only (value missing in loaded edition) · T6",
    "Loaded peers only (value missing in prior edition) · T7",
    "Prior peers only (different sector) · T8",
    "Prior peers only (different issuer) · T9",
    "Loaded peers only (different issuer) · T9",
    "Prior peers only (issuer unverified) · T10",
    "Loaded peers only (issuer unverified) · T10",
    "Prior peers only (ticker absent from loaded edition) · T11",
  ].sort());
  assert.equal(context.rankChanges(a,a,a,a,"draw")[0].peerNotes.length,0);
});

test("Peer chart requests use the loaded listing and exclude ambiguous or unrelated gaps",()=>{
  const a = Array.from({length:8},(_,i)=>({symbol:"P"+i,issuer:String(i+1),sector:"A",draw:i,margin:i}));
  const b = a.map(r=>({...r}));
  a[1].priorHistory={revision:"untrusted"};
  b[1]={...b[1],draw:null,margin:null,issuer:"002",priorHistory:{revision:"loaded"}};
  const peers = (key="draw")=>context.rankChanges(a,b,[a[0]],[b[0]],key)[0].historyPeers;
  assert.equal(peers()[0],b[1]);
  assert.equal(peers("margin").length,0);
  const original = b[1];
  for (const patch of [{issuer:"0"},{issuer:"99"},{sector:"B"},{bars:[[1,2]]},{priorHistory:null}]) {
    b[1]={...original,...patch};
    assert.equal(peers().length,0);
  }
});

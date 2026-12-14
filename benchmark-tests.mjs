import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import fs from "node:fs";
const env = { module: {exports:{}} };
for (const file of ["lab","benchmark"]) vm.runInNewContext(fs.readFileSync("docs/"+file+".js","utf8"),env);
const {basket, benchmarkStudy} = env;
const values = [100,110,99,99,99,99,99,99,99];
function row(i, prices = values) {
  return {symbol: "R"+i, issuer: String(i), sector:"Test",source:"test",
    bars:prices.map((p,j)=>["2026-01-0"+(j+1),p])};
}
const held = row(9,[100,120,96,96,96,96,96,96,96]);
const model = basket([held],[1]);
const peers = [1,2,3,4,5].map(i=>row(i));
const rows = [...peers,held];
const close = (x,y)=>assert.ok(Math.abs(x-y)<1e-9,x+" vs "+y);
test("Known daily changes give beta 2 and sample tracking error in daily percentage points",()=>{
  const m=benchmarkStudy(model,rows);
  close(m.beta,2);
  close(m.correlation,1);
  close(m.trackingError,Math.sqrt(200/7));
  close(m.change,-1);
  close(m.spread,-3);
});
test("Other share classes, stale dates and incomplete identities cannot fill the cohort",()=>{
  const duplicate={...row(6),issuer:"0009"};
  const same={...row(7),issuer:"1"};
  const wrong=row(8);
  wrong.bars[2][0]="2025-12-31";
  const pool=[...rows,duplicate,same,wrong,{...row(10),source:null}];
  assert.equal(benchmarkStudy(model,pool).members.join(), "R1,R2,R3,R4,R5");
  assert.equal(benchmarkStudy(model,pool.slice(2)),null);
  assert.equal(benchmarkStudy(model,peers),null);
  assert.equal(benchmarkStudy(model,rows,"Unknown"),null);
});
test("Flat peers suppress undefined statistics and short windows suppress all risk metrics",()=>{
  const s=benchmarkStudy(model,[held,...peers.map((p,i)=>row(i+1,values.map(()=>1)))]);
  assert.equal(s.beta,null);
  assert.equal(s.correlation,null);
  close(s.change,0);
  const short = basket([{...held,bars:held.bars.slice(-5)}],[1]);
  assert.equal(benchmarkStudy(short,rows).trackingError,null);
});
test("Real daily cohort aligns every date, excludes Alphabet share classes and reconciles ending value",()=>{
  const all=JSON.parse(fs.readFileSync("docs/daily.json")).rows;
  const m=basket([all.find(r=>r.symbol==="GOOG")],[1]);
  const result=benchmarkStudy(m,all);
  assert.ok(result.members.length>400);
  assert.ok(!result.members.includes("GOOG") && !result.members.includes("GOOGL"));
  const selected = all.filter(r=>result.members.includes(r.symbol));
  assert.equal(new Set(selected.map(r=>r.issuer)).size,selected.length);
  for(const [i,d] of m.dates.entries()){
    const relative=selected.map(r=>new Map(r.bars)).map(b=>b.get(d)/b.get(m.dates[0]));
    close(result.path[i],relative.reduce((a,b)=>a+b,0)*100/selected.length);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
const context = {module:{exports:{}}};
vm.runInNewContext(fs.readFileSync("docs/lab.js","utf8"),context);
const {basket,peerSummary,datedPosition}=context.module.exports;
const a={symbol:"A",bars:[100,90,80,100,120].map((v,i)=>[String(i),v])};
const b={symbol:"B",bars:[100,110,120,100,80].map((v,i)=>[String(i),v])};
test("Equal offsetting moves conserve basket value",()=>{
 const m=basket([a,b],[1,1]);
 assert.equal(m.change,0);
 assert.equal(m.volatility,0);
 assert.equal(m.drawdown,0);
 assert.equal(basket([a,b],[3,1]).change,10);
});
test("Incompatible histories with positive weights suppress basket",()=>{
 assert.equal(basket([a,{}],[1,1]),null);
 assert.equal(basket([a],[0]),null);
 assert.ok(basket([a,{}],[1,0]));
 assert.equal(basket([a,{...b,bars:b.bars.slice().reverse()}],[1,1]),null);
});
test("Replay requires five observations through the requested date",()=>{
 assert.equal(datedPosition(a,'3'),null);
 assert.ok(Math.abs(datedPosition(a,'4').move-20)<1e-8);
});
test("Peer calculation excludes selected security and missing data",()=>{
 const peers=[1,2,3,4,5,null].map((move,i)=>({move,symbol:String(i),sector:'X'}));
 const selected={sector:'X',symbol:'A',move:3};
 const g=peerSummary([...peers,selected],selected,'move');
 assert.equal(g.n,5);
 assert.equal(g.median,3);
 assert.equal(g.rank,50);
});

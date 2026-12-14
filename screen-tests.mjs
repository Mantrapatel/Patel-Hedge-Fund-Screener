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

import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const context = { module: { exports: {} } };
for (const file of ["lab", "portfolio"]) {
  vm.runInNewContext(fs.readFileSync("docs/" + file + ".js", "utf8"), context);
}
const {portfolioRecord, reopenPortfolio} = context.module.exports;
for (const source of ["daily", "screen"]) {
  const snapshot = JSON.parse(fs.readFileSync("docs/" + source + ".json"));
  const items = snapshot.rows.filter(r => r.bars && r.bars.length >= 5).slice(0,4);
  const record = portfolioRecord(items, [20,0,60,5], snapshot, source);
  test(source + " basket round trip preserves relative weights and omits exclusions", () => {
    const result = reopenPortfolio(JSON.stringify(record), snapshot, source);
    assert.deepEqual([...result.weights], [20,60,5]);
    assert.equal(result.items[1], items[2]);
    assert.equal(result.items.length, 3);
    assert.equal(portfolioRecord(items, [0,0,0,0], snapshot, source), null);
    assert.equal(portfolioRecord(items, [1,1,1,101], snapshot, source), null);
  });
  test(source + " edited report, duplicate symbols and mismatched edition cannot replace the basket", () => {
    for (const edit of [
      r => r.holdings[0].issuer = "wrong",
      r => r.holdings[0].source = "https://invalid.example/",
      r => r.holdings[0].bars[0][1] += 1,
      r => r.holdings[0].weight = 0,
      r => r.holdings[1] = r.holdings[0],
      r => r.model.path[1] += 1,
      r => r.asOf = "1999-01-01",
      r => r.edition = "other",
    ]) {
      const copy = structuredClone(record);
      edit(copy);
      assert.throws(() => reopenPortfolio(JSON.stringify(copy), snapshot, source));
    }
  });
}

test("Earlier baskets propose weights only for the same issuer and listing",()=>{
  const {earlierWeights} = context.module.exports;
  const past = JSON.parse(fs.readFileSync("docs/daily.json"));
  const rows = past.rows.filter(r=>r.bars).slice(0,2);
  const record = portfolioRecord(rows,[31,70],past,"daily");
  const now = {asOf:"2099-12-30",rows:rows.map(({symbol,issuer})=>({symbol,issuer}))};
  const proposed = earlierWeights(JSON.stringify(record),now);
  assert.deepEqual([...proposed.weights],[31,70]);
  assert.equal(proposed.items[0],now.rows[0]);
  assert.equal(proposed.items[0].bars,undefined);
  assert.equal(portfolioRecord(proposed.items,proposed.weights,now,"daily"),null);
  for (const change of [
    x=>x.holdings[0].issuer="9999999999", x=>x.holdings[0].weight=0,
    x=>x.holdings[0].bars.pop(), x=>x.model.change++, x=>x.edition="screen",
    x=>x.holdings.push(x.holdings[0]), x=>x.asOf="2026-02-31"
  ]) {
    const altered=structuredClone(record);
    change(altered);
    assert.throws(()=>earlierWeights(JSON.stringify(altered),now));
  }
  assert.throws(()=>earlierWeights(JSON.stringify(record),past));
  assert.throws(()=>earlierWeights(JSON.stringify(record),{...now,rows:now.rows.slice(1)}));
});

test("Same date previews require one earlier price version and consistent report",()=>{
  const {earlierWeights} = context.module.exports;
  const daily = JSON.parse(fs.readFileSync("docs/daily.json"));
  const rows = daily.rows.filter(r=>r.bars).slice(0,2);
  const prior = structuredClone(rows);
  for (const row of prior) row.source = row.source.replace(/\d+$/, "1");
  const report = portfolioRecord(prior,[20,80],daily,"daily");
  const preview = value=>earlierWeights(JSON.stringify(value),daily,true);
  assert.throws(()=>reopenPortfolio(JSON.stringify(report),daily,"daily"));
  const checked = preview(report);
  assert.equal(checked.items[0],rows[0]);
  assert.equal(checked.revision.notes[0],"Identical close history");
  for (const edit of [
    r=>r.holdings[0].issuer="9999999999",r=>r.holdings[0].name="Other",
    r=>r.holdings[0].source="https://example.org/versions/1",
    r=>r.holdings[1].source=rows[1].source,r=>r.model.path[1]+=1,
    r=>r.holdings.forEach(h=>h.source=h.source.replace(/1$/,"99999999"))
  ]) {
    const bad=structuredClone(report);
    edit(bad);
    assert.throws(()=>preview(bad));
  }
});

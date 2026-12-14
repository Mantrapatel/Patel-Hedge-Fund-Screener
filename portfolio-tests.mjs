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

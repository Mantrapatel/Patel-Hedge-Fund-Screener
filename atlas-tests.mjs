import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
const context = { module: { exports: {} } };
vm.runInNewContext(fs.readFileSync("docs/lab.js", "utf8"), context);
const { basket, peerSummary, datedPosition } = context.module.exports;
const a = {
  symbol: "A",
  bars: [100, 90, 80, 100, 120].map((v, i) => [String(i), v]),
};
const b = {
  symbol: "B",
  bars: [100, 110, 120, 100, 80].map((v, i) => [String(i), v]),
};
test("Equal offsetting moves conserve basket value", () => {
  const m = basket([a, b], [1, 1]);
  assert.equal(m.change, 0);
  assert.equal(m.volatility, 0);
  assert.equal(m.drawdown, 0);
  assert.equal(basket([a, b], [3, 1]).change, 10);
});
test("Incompatible histories with positive weights suppress basket", () => {
  assert.equal(basket([a, {}], [1, 1]), null);
  assert.equal(basket([a], [0]), null);
  assert.ok(basket([a, {}], [1, 0]));
  assert.equal(
    basket([a, { ...b, bars: b.bars.slice().reverse() }], [1, 1]),
    null,
  );
});
test("Replay requires five observations through the requested date", () => {
  assert.equal(datedPosition(a, "3"), null);
  assert.ok(Math.abs(datedPosition(a, "4").move - 20) < 1e-8);
});
test("Peer calculation excludes selected security and missing data", () => {
  const peers = [1, 2, 3, 4, 5, null].map((move, i) => ({
    move,
    symbol: String(i),
    sector: "X",
  }));
  const selected = { sector: "X", symbol: "A", move: 3 };
  const g = peerSummary([...peers, selected], selected, "move");
  assert.equal(g.n, 5);
  assert.equal(g.median, 3);
  assert.equal(g.rank, 50);
});
function series(symbol, prices) {
  return {
    symbol,
    bars: prices.map((v, i) => [String(i).padStart(2, "0"), v]),
  };
}
const rising = series(
  "R",
  [100, 101, 99, 104, 108, 103, 102, 100, 105, 120, 125],
);
const flat = series("F", Array(11).fill(100));
const declining = series("D", [100, 99, 101, 96, 92, 97, 98, 100, 95, 80, 75]);
test("Constant returns do not create spurious correlation", () => {
  const m = basket([rising, flat], [1, 2]);
  assert.equal(m.risk[1].correlations[0], null);
  assert.equal(m.risk[1].contribution, 0);
  assert.ok(Math.abs(m.risk[0].contribution - m.volatility) < 1e-10);
});
test("Covariance contributions conserve basket risk at drifting weights", () => {
  const m = basket([rising, declining], [4, 1]);
  assert.ok(m.risk[1].contribution < 0);
  assert.ok(
    Math.abs(m.risk.reduce((s, p) => s + p.contribution, 0) - m.volatility) <
      1e-10,
  );
  assert.equal(m.risk[1].correlations[0], m.risk[0].correlations[1]);
  assert.ok(m.risk[0].correlations[1] < -0.9);
  assert.equal(basket([rising, declining], [1, 1]).risk[0].contribution, null);
});
test("Zero weights, short samples and repeated dates do not produce a risk matrix", () => {
  assert.equal(basket([a, b], [1, 1]).risk, null);
  assert.equal(basket([rising, declining], [1, 0]).risk, null);
  const duplicate = { ...rising, bars: [...rising.bars, rising.bars.at(-1)] };
  assert.equal(basket([duplicate, duplicate], [1, 1]), null);
});
const sessionStudy = context.sessionStudy;
test("Sector band uses a fixed group, excludes self and rejects unmatched sessions", () => {
  const selected = { ...rising, sector: "X" };
  const sample = [1, 2, 3, 4, 5].map((i) => ({
    ...series(String(i), [100, 100, 100, 100, 100 + i]),
    sector: "X",
  }));
  for (const x of sample)
    x.bars.forEach((b, i) => (b[0] = selected.bars.slice(-5)[i][0]));
  const rows = [
    selected,
    ...sample,
    { ...selected, sector: "Y", symbol: "Z" },
    { ...selected, symbol: "bad", bars: selected.bars.slice(0, -1) },
  ];
  const result = sessionStudy(rows, selected, 5);
  assert.equal(result.peers.length, 5);
  assert.ok(Math.abs(result.points.at(-1).median - 3) < 1e-10);
  assert.ok(Math.abs(result.points.at(-1).lower - 2) < 1e-10);
  assert.ok(Math.abs(result.points.at(-1).upper - 4) < 1e-10);
  assert.equal(result.points[0].sma, (99 + 104 + 108 + 103 + 102) / 5);
  assert.equal(sessionStudy(rows, selected, 10).points[0].median, null);
  assert.equal(sessionStudy(rows, selected, 10).points[0].sma, null);
});

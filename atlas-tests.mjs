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

test("Drawdowns use last high, first low and first full recovery, deepest first", () => {
  const prices = [100, 100, 90, 90, 95, 100, 120, 102, 96, 115, 108];
  const m = basket([series("A", prices)], [1]);
  assert.equal(m.drawdown, -20);
  assert.deepEqual(
    Array.from(m.episodes, (e) => [e.peak, e.trough, e.recovery, e.depth]),
    [[6, 8, null, -20], [1, 2, 5, -10]],
  );
});

test("Tied drawdowns stay chronological and rising or flat baskets have no episodes", () => {
  const m = basket([series("A", [100, 90, 110, 99, 111])], [1]);
  assert.deepEqual(Array.from(m.episodes, (e) => e.peak), [0, 2]);
  assert.equal(m.episodes[1].recovery, 4);
  assert.equal(basket([a, b], [1, 1]).episodes.length, 0);
  assert.equal(basket([series("A", [1, 2, 3, 4, 5])], [1]).episodes.length, 0);
});

test("Drawdown contributions use the peak basket value including drift, not initial weights", () => {
  // At the peak the holdings are worth 100 and 50, then 60 and 60.
  const m = basket([
    series("X", [100, 200, 120, 150, 190]),
    series("Y", [100, 100, 120, 130, 120]),
    {},
  ], [1, 1, 0]);
  const [e] = m.episodes;
  assert.equal(e.depth, -20);
  assert.deepEqual(Array.from(e.contributions, (c) => c.symbol), ["X", "Y"]);
  assert.ok(Math.abs(e.contributions[0].points + 100 * 40 / 150) < 1e-10);
  assert.ok(Math.abs(e.contributions[1].points - 100 * 10 / 150) < 1e-10);
  assert.equal(e.recovery, 4);
});

test("Drawdown attribution matches exhaustive peak/trough search on the public snapshot", () => {
  const { rows } = JSON.parse(fs.readFileSync("docs/daily.json", "utf8"));
  const priced = rows.filter((r) => r.bars?.length >= 5);
  assert.ok(priced.length >= 3);
  for (let i = 0; i + 2 < priced.length; i += 3) {
    const m = basket(priced.slice(i, i + 3), [2, 3, 7]);
    let worst = 0;
    for (let j = 0; j < m.path.length; j++)
      for (let k = j + 1; k < m.path.length; k++)
        worst = Math.min(worst, 100 * (m.path[k] / m.path[j] - 1));
    assert.ok(Math.abs(m.drawdown - worst) < 1e-10);
    for (const e of m.episodes) {
      const total = e.contributions.reduce((sum, c) => sum + c.points, 0);
      assert.ok(Math.abs(total - e.depth) < 1e-10);
      assert.ok(e.peak < e.trough && e.depth < 0);
      if (e.recovery !== null) {
        assert.ok(e.recovery > e.trough);
        assert.ok(m.path[e.recovery] >= m.path[e.peak] - 1e-10);
      }
    }
  }
});

test("Price release must cover the regular close in New York across DST", () => {
  const scope = {location: {search: ""}, URLSearchParams};
  vm.runInNewContext(fs.readFileSync("docs/edition.js", "utf8"), scope);
  const check = (day, instant) => scope.verifyPriceTime(day, instant, Date.parse("2026-12-15T00:00:00Z"));
  for (const [day, before, close] of [
    ["2026-12-11", "20:59:59.99", "21:00:00"],
    ["2026-07-08", "19:59:59", "20:00:00"],
  ]) {
    assert.throws(() => check(day, day+"T"+before+"Z"), /publication/);
    check(day, day+"T"+close+"Z");
  }
  check("2026-12-11", "2026-12-14T18:54:18.89Z");
  for (const bad of ["2026-12-16T18:00:00Z", "2026-12-11T21:00:00", "2026-11-31T20:00:00Z"])
    assert.throws(() => check("2026-11-25", bad));
  assert.throws(() => check("2026-12-12", "2026-12-14T18:54:18Z"));
});

test("Scheduled close gap follows Eastern time, DST, holidays and short days",()=>{
  const scope = {location:{search:""},URLSearchParams};
  vm.runInNewContext(fs.readFileSync("docs/edition.js","utf8"),scope);
  const gap = (day,time)=>scope.closeGap(day,Date.parse(time));
  for (const [day,time,expected] of [
    ["2026-12-11","2026-12-14T20:59:59Z",0],
    ["2026-12-11","2026-12-14T21:00:00Z",1],
    ["2026-12-11","2026-12-15T21:00:00Z",2],
    ["2026-07-02","2026-07-06T19:59:59Z",0],
    ["2026-07-02","2026-07-06T20:00:00Z",1],
    ["2026-11-25","2026-11-27T17:59:59Z",0],
    ["2026-11-25","2026-11-27T18:00:00Z",1],
    ["2026-12-23","2026-12-26T00:00:00Z",1],
    ["2026-12-31","2027-01-04T17:00:00Z",0],
    ["2027-12-30","2028-01-01T00:00:00Z",1],
    ["2028-06-30","2028-07-03T17:00:00Z",1],
  ]) assert.equal(gap(day,time).missing,expected,time);
  assert.equal(gap("2026-12-11","2026-12-15T16:00:00Z").latest,"2026-12-14");
  assert.equal(gap("2028-12-29","2029-01-02T22:00:00Z"),null);
  assert.throws(()=>scope.verifyPriceTime("2026-12-25","2026-12-26T21:00:00Z",Date.parse("2026-12-27")));
});

test("Price updates separate same-day revisions, coverage and issuer changes",()=>{
  const scope = {module:{exports:{}}, location:{search:""}, URLSearchParams};
  for (const name of ["portfolio","edition"])
    vm.runInNewContext(fs.readFileSync("docs/"+name+".js","utf8"),scope);
  const change = scope.publishedPriceChange;
  const old = JSON.parse(fs.readFileSync("docs/daily.json"));
  old.rows = old.rows.filter(r=>r.bars).slice(0,5);
  const next = structuredClone(old);
  const price = next.sources.prices;
  price.url = price.url.replace(/\d+$/,n=>String(Number(n)+1));
  price.updated = new Date(Date.parse(price.updated)+60000).toISOString();
  price.sha256 = "b".repeat(64);
  assert.equal(change(old,old),null);
  assert.match(change(old,next).message,/No changes/);
  const [revised,gained,lost,changed,removed] = next.rows;
  revised.bars[2][1] += 1;
  delete old.rows[1].bars;
  delete lost.bars;
  changed.issuer = "999999999";
  next.rows.pop();
  const result = change(old,next);
  assert.equal(result.kind,"revision");
  for (const [label,symbol] of [["Revised history",revised.symbol],
    ["Coverage gained",gained.symbol],["Coverage lost",lost.symbol],
    ["Unmatched listings",[changed.symbol,removed.symbol].sort().join(", ")]])
    assert.ok(result.message.includes(label+" ("+(label==="Unmatched listings"?2:1)+") · "+symbol));
  assert.throws(()=>change(next,old));
  for(const edit of [p=>p.sha256="a".repeat(64),p=>p.updated=price.updated,
    p=>p.url="https://invalid.example/1"]) {
    const bad=structuredClone(old);
    edit(bad.sources.prices);
    assert.throws(()=>change(old,bad));
  }
});

test("Daily indicator windows reject truncated, missing and altered measurements",()=>{
  const scope = {location:{search:""},URLSearchParams};
  vm.runInNewContext(fs.readFileSync("docs/edition.js","utf8"),scope);
  const row = JSON.parse(fs.readFileSync("docs/daily.json","utf8")).rows.find(r=>r.bars?.length>=11);
  const check = scope.verifyIndicators;
  check({...row,bars:row.bars.slice(-11)});
  for (const n of [5,10]) {
    const short = {...row,bars:row.bars.slice(-n)};
    assert.throws(()=>check(short),/eleven/);
    check({...short,vol:null,draw:null});
  }
  for (const key of ["sma","gap","move","vol","draw"]) {
    assert.throws(()=>check({...row,[key]:row[key]+0.01}),/Invalid daily indicator/);
    assert.throws(()=>check({...row,[key]:null}),/Invalid daily indicator/);
  }
});

test("Daily series may start later but must agree on the dates they overlap",()=>{
  const scope = {location:{search:""},URLSearchParams};
  vm.runInNewContext(fs.readFileSync("docs/edition.js","utf8"),scope);
  const check = scope.verifySessions;
  const make = dates=>({bars:dates.map(day=>[day,10])});
  const days = ["2026-11-25","2026-11-27","2026-11-30","2026-12-01"];
  const all = make(days), late = make(days.slice(1)), gap = make(days.filter((_,i)=>i!==1));
  check([{},late,all]);
  check([all,late]);
  for (const rows of [[gap,all],[all,gap]]) assert.throws(()=>check(rows),/do not align/);
  for (const day of ["2026-11-28","2026-11-31","20261201",null])
    assert.throws(()=>check([make([day])]),/Invalid daily session/);
});

test("Shared calendar gaps reject missing early closes and unexpected holidays within bounds", async ()=>{
  const scope = vm.createContext({location:{search:""},URLSearchParams});
  vm.runInContext(fs.readFileSync("docs/edition.js","utf8"),scope);
  const {execFileSync} = await import("node:child_process");
  const python = execFileSync("python3",["-B","-c","from market_calendar import HOLIDAYS; print(*sorted(HOLIDAYS))"],{encoding:"utf8"});
  assert.deepEqual(Array.from(vm.runInContext("[...marketHolidays]",scope)).sort(),python.trim().split(" "));
  const check = (...days)=>scope.verifySessions([{bars:days.map(day=>[day,10])}]);
  check("2026-11-25","2026-11-27","2026-11-30");
  check("2025-12-24","2026-01-02");
  check("2028-12-29","2029-01-08");
  assert.throws(()=>check("2026-11-25","2026-11-30"),/mismatch on 2026-11-27/);
  assert.throws(()=>check("2027-03-26"),/mismatch on 2027-03-26/);
  assert.throws(()=>check("2028-06-30","2028-07-05"),/mismatch on 2028-07-03/);
});

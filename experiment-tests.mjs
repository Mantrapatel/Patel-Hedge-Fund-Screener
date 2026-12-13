import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
const c = {};
vm.runInNewContext(fs.readFileSync("docs/experiment.js", "utf8"), c);
const { readHistory, simulate } = c;
const today = "2026-12-13";
const settings = { rule: "trend", bps: 0, period: 2, tail: 1 };
const daily = (prices) =>
  prices.map((v, i) => ["2026-01-" + String(i + 1).padStart(2, "0"), v]);
test("CSV requires the selected symbol, calendar dates, unique order and valid prices", () => {
  const header = "Date,Symbol,Close\n";
  for (const line of [
    "2026-02-29,A,4",
    "2026-01-01,B,4",
    "2026-12-13,A,4",
    "2026-01-01,A,1\n2026-01-01,A,2",
    "2026-01-01,A,1\n2025-01-02,A,2",
    "2026-01-01,A,",
    "2026-01-01,A,-1",
    "2026-01-01,A,Infinity",
    "2026-01-01,A,0x10",
    "2026-01-01,A,=4",
  ]) {
    assert.throws(() => readHistory(header + line, "A", today));
  }
  assert.equal(
    readHistory('Symbol,Close,Date\n"a",3.5,2026-01-01', "A", today)[0][1],
    3.5,
  );
});
test("No return is credited before the next close and a fixed terminal sale is charged", () => {
  const m = simulate(
    daily([100, 110, 220, 242, 266.2]),
    { ...settings, bps: 100 },
    today,
  );
  assert.equal(m.log[0].decision, "2026-01-02");
  assert.equal(m.log[0].date, "2026-01-03");
  assert.equal(m.log[0].net, 99);
  assert.equal(m.log.at(-1).action, "Liquidate");
  assert.equal(m.trades, 2);
  assert.equal(m.exposure, 100);
  assert.ok(Math.abs(m.net - (121 * 0.99 * 0.99 - 100)) < 1e-9);
  assert.ok(Math.abs(m.hold - m.net) < 1e-9);
});
test("Intraperiod loss remains until exit fills, next interval is cash", () => {
  const m = simulate(daily([10, 11, 10, 8, 4, 2]), settings, today);
  assert.equal(m.log[1].action, "Exit");
  assert.equal(m.net, -20);
  assert.equal(m.exposure, 100 / 3);
  assert.ok(Math.abs(m.drawdown + 20) < 1e-10);
  assert.equal(m.hold, -80);
});
test("Changing the execution close cannot change the order submitted the previous day", () => {
  for (const rule of ["trend", "reversal"]) {
    const actions = [1, 10, 100].map(
      (v) =>
        simulate(daily([10, 11, v, 15, 16]), { ...settings, rule }, today)
          .log[0].action,
    );
    assert.equal(new Set(actions).size, 1);
  }
});
test("Final segment starts flat and consumes prior prices only for warmup", () => {
  const m = simulate(
    daily([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    { ...settings, tail: 0.5 },
    today,
  );
  assert.equal(m.log[0].date, "2026-01-06");
  assert.equal(m.log[0].average, 4.5);
  assert.equal(m.log[0].net, 100);
  assert.equal(m.log[0].action, "Enter");
});
test("Too little history or invalid configuration cannot return performance", () => {
  for (const change of [
    { period: 5 },
    { period: 0 },
    { bps: NaN },
    { bps: -1 },
    { rule: "other" },
    { tail: 0.3 },
  ]) {
    assert.throws(() =>
      simulate(daily([1, 2, 3, 4, 5]), { ...settings, ...change }, today),
    );
  }
});
test("Flat prices stay in cash on equality", () => {
  for (const rule of ["trend", "reversal"]) {
    const m = simulate(
      daily([1, 1, 1, 1, 1]),
      { ...settings, rule, bps: 10 },
      today,
    );
    assert.equal(m.trades, 0);
    assert.equal(m.net, 0);
    assert.ok(m.hold < 0);
  }
});

import { spawnSync } from "node:child_process";
test("Decimal ledger independently reconciles archive values and rejects tampering", () => {
  const rows = JSON.parse(fs.readFileSync("docs/screen.json")).rows;
  const records = [];
  for (const { symbol, bars, source } of rows.filter(
    (r) => r.bars?.length >= 14,
  )) {
    for (const rule of ["trend", "reversal"]) {
      const params = {
        period: 5,
        bps: 10,
        rule,
        tail: rule === "trend" ? 1 : 0.5,
      };
      records.push({
        version: 1,
        symbol,
        source,
        bars,
        settings: params,
        model: simulate(bars, params, today),
      });
    }
  }
  assert.ok(records.length > 500);
  const result = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `
from verify_experiment import *
records=json.load(sys.stdin,parse_float=D)
for record in records:
    verify(record)
for item,key in [(record["model"],"net"),(record["model"]["log"][0],"decision"),(record,"symbol")]:
    previous=item[key]
    item[key]=0
    try:
        verify(record)
    except (ValueError,TypeError):
        pass
    else:
        raise AssertionError("Undetected change")
    item[key]=previous
print(len(records))
`,
    ],
    { input: JSON.stringify(records), encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(+result.stdout, records.length);
});
test("Rounding noise at a flat average does not create an order", () => {
  const m = simulate(
    daily([0.1, 0.1, 0.1, 0.1, 0.1, 0.1]),
    { ...settings, period: 3, rule: "reversal" },
    today,
  );
  assert.equal(m.trades, 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { buildCompanyFinancials } from "./company-financials.mjs";
// Fictional financial statements. Never loaded into live research.
const now = Date.parse("2026-11-05T20:00:00Z");
const v = (
  val,
  start = "2025-01-01",
  end = "2025-12-31",
  filed = "2026-02-01",
  form = "10-K",
  fp = "FY",
) => ({ val, start, end, filed, form, fp, accn: "FICTIONAL" });
const data = (tags) => ({
  facts: {
    "us-gaap": Object.fromEntries(
      Object.entries(tags).map(([k, rows]) => [k, { units: { USD: rows } }]),
    ),
  },
});
const metric = (r, id, period = "annual") =>
  r.frequencies[period].metrics.find((m) => m.id === id);
test("annual financial facts retain exact periods and current restatement dates", () => {
  const r = buildCompanyFinancials(
    data({
      Revenues: [v(100), v(110, "2025-01-01", "2025-12-31", "2026-03-01")],
    }),
    now,
  );
  assert.equal(metric(r, "revenue").periods.length, 1);
  assert.equal(metric(r, "revenue").periods[0].value, 110);
  assert.equal(metric(r, "revenue").periods[0].filed, "2026-03-01");
  assert.match(r.method, /latest filed/);
});
test("revenue alias resolver prefers the freshest eligible tag series without mixing tags", () => {
  const r = buildCompanyFinancials(
      data({
        RevenueFromContractWithCustomerExcludingAssessedTax: [
          v(7, "2015-01-01", "2015-12-31", "2016-02-01"),
        ],
        Revenues: [
          v(90, "2024-01-01", "2024-12-31", "2025-02-01"),
          v(100, "2025-01-01", "2025-12-31", "2026-02-01"),
        ],
        SalesRevenueNet: [v(95, "2025-01-01", "2025-12-31", "2026-01-30")],
      }),
      now,
    ),
    m = metric(r, "revenue");
  assert.equal(m.tag, "Revenues");
  assert.equal(m.periods[0].end, "2025-12-31");
  assert.equal(m.periods[0].value, 100);
  assert.ok(m.periods.every((p) => p.value !== 7));
});
test("cash fallback selects one fresh restricted-cash-inclusive tag series and labels its scope", () => {
  const r = buildCompanyFinancials(
      data({
        CashAndCashEquivalentsAtCarryingValue: [
          v(700, "2022-01-01", "2022-12-31", "2023-02-01", "10-K", "FY"),
        ],
        CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents: [
          v(971, "2023-01-01", "2023-12-31", "2026-02-01", "10-K", "FY"),
          v(
            14987000000,
            "2024-01-01",
            "2024-12-31",
            "2026-02-01",
            "10-K",
            "FY",
          ),
          v(1396000000, "2025-01-01", "2025-12-31", "2026-02-01", "10-K", "FY"),
        ],
      }),
      now,
    ),
    m = metric(r, "cash");
  assert.equal(
    m.tag,
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
  );
  assert.equal(m.name, "Cash, cash equivalents & restricted cash");
  assert.deepEqual(
    m.periods.map((x) => x.value),
    [1396000000, 14987000000, 971],
  );
  assert.ok(m.periods.every((x) => x.accession === "FICTIONAL"));
});
test("AJG 2025 SEC companyfacts cash value keeps its exact filing identity and scope label", () => {
  const filing = "0001628280-26-008662",
    filed = "2026-02-17",
    cash = [
      {
        val: 971000000,
        end: "2023-12-31",
        filed,
        form: "10-K",
        fp: "FY",
        accn: filing,
      },
      {
        val: 14987000000,
        end: "2024-12-31",
        filed,
        form: "10-K",
        fp: "FY",
        accn: filing,
      },
      {
        val: 1396000000,
        end: "2025-12-31",
        filed,
        form: "10-K",
        fp: "FY",
        accn: filing,
      },
    ],
    r = buildCompanyFinancials(
      {
        facts: {
          "us-gaap": {
            CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents: {
              units: { USD: cash },
            },
          },
        },
      },
      Date.parse("2026-11-28T23:59:59Z"),
    ),
    m = metric(r, "cash");
  assert.equal(m.periods[0].value, 1396000000);
  assert.equal(m.periods[0].end, "2025-12-31");
  assert.equal(m.periods[0].accession, filing);
  assert.equal(m.name, "Cash, cash equivalents & restricted cash");
});
test("standalone quarter rejects YTD and does not infer a fourth quarter", () => {
  const r = buildCompanyFinancials(
    data({
      Revenues: [
        v(100),
        v(70, "2026-01-01", "2026-09-30", "2026-11-01", "10-Q", "Q3"),
      ],
    }),
    now,
  );
  assert.equal(metric(r, "revenue", "quarterly").available, false);
  assert.match(metric(r, "revenue", "quarterly").reason, /Q4 is not invented/);
});
test("valid 13-week quarter remains separate from reported annual values", () => {
  const r = buildCompanyFinancials(
    data({
      Revenues: [
        v(100),
        v(30, "2026-07-01", "2026-09-30", "2026-11-01", "10-Q", "Q3"),
      ],
    }),
    now,
  );
  assert.equal(metric(r, "revenue").periods[0].value, 100);
  assert.equal(metric(r, "revenue", "quarterly").periods[0].value, 30);
  assert.equal(metric(r, "revenue", "quarterly").periods[0].days, 92);
});
test("future filings, impossible dates and nonnumeric facts are rejected", () => {
  const r = buildCompanyFinancials(
    data({
      Revenues: [
        v(200, "2026-01-01", "2026-12-31", "2027-02-01"),
        v("100"),
        v(300, "2025-01-01", "2025-12-32"),
      ],
    }),
    now,
  );
  assert.equal(metric(r, "revenue").available, false);
});
test("year-over-year compares matched prior-year durations, not prior quarter", () => {
  const r = buildCompanyFinancials(
      data({
        Revenues: [
          v(130, "2026-07-01", "2026-09-30", "2026-11-01", "10-Q", "Q3"),
          v(90, "2026-04-01", "2026-06-30", "2026-08-01", "10-Q", "Q2"),
          v(100, "2025-07-01", "2025-09-30", "2025-11-01", "10-Q", "Q3"),
        ],
      }),
      now,
    ),
    m = metric(r, "revenue", "quarterly");
  assert.equal(m.yoy.pct, 30);
  assert.equal(m.yoy.prior.end, "2025-09-30");
});
test("negative or zero prior values suppress misleading growth percentage", () => {
  for (const prior of [0, -10]) {
    const r = buildCompanyFinancials(
        data({
          NetIncomeLoss: [
            v(20),
            v(prior, "2024-01-01", "2024-12-31", "2025-02-01"),
          ],
        }),
        now,
      ),
      m = metric(r, "netIncome");
    assert.equal(m.yoy.pct, null);
    assert.equal(m.yoy.delta, 20 - prior);
  }
});
test("margin uses same-period facts and prints raw inputs", () => {
  const r = buildCompanyFinancials(
      data({ Revenues: [v(100)], NetIncomeLoss: [v(-10)] }),
      now,
    ),
    m = r.frequencies.annual.ratios[0];
  assert.equal(m.value, -10);
  assert.equal(m.inputs[0].value, -10);
  assert.ok(
    r.frequencies.annual.checks.some((x) =>
      x.includes("Negative reported net margin"),
    ),
  );
});
test("mixed fiscal periods never produce a margin", () => {
  const r = buildCompanyFinancials(
    data({
      Revenues: [v(100)],
      NetIncomeLoss: [v(10, "2024-01-01", "2024-12-31", "2025-02-01")],
    }),
    now,
  );
  assert.equal(r.frequencies.annual.ratios[0].available, false);
});
test("missing capex does not become zero free cash flow", () => {
  const r = buildCompanyFinancials(
    data({ NetCashProvidedByUsedInOperatingActivities: [v(20)] }),
    now,
  );
  assert.equal(r.frequencies.annual.freeCashFlow.available, false);
});
test("free cash flow retains cash outflow inputs and can be negative", () => {
  const r = buildCompanyFinancials(
      data({
        NetCashProvidedByUsedInOperatingActivities: [v(20)],
        PaymentsToAcquirePropertyPlantAndEquipment: [v(30)],
      }),
      now,
    ),
    f = r.frequencies.annual.freeCashFlow;
  assert.equal(f.value, -10);
  assert.equal(f.inputs.length, 2);
  assert.ok(
    r.frequencies.annual.checks.some((x) =>
      x.includes("Negative analytical free cash flow"),
    ),
  );
});
test("negative capex payments and period mismatch suppress FCF", () => {
  for (const capex of [v(-5), v(5, "2024-01-01", "2024-12-31", "2025-02-01")]) {
    const r = buildCompanyFinancials(
      data({
        NetCashProvidedByUsedInOperatingActivities: [v(20)],
        PaymentsToAcquirePropertyPlantAndEquipment: [capex],
      }),
      now,
    );
    assert.equal(r.frequencies.annual.freeCashFlow.available, false);
  }
});
test("instant balance facts are not summed into quarterly cash flow", () => {
  const r = buildCompanyFinancials(
    data({
      CashAndCashEquivalentsAtCarryingValue: [
        v(50, undefined, "2026-09-30", "2026-11-01", "10-Q", "Q3"),
      ],
    }),
    now,
  );
  assert.equal(metric(r, "cash", "quarterly").periods[0].start, null);
  assert.equal(metric(r, "operatingCash", "quarterly").available, false);
});
test("foreign currency and missing facts remain explicit unavailable records", () => {
  const r = buildCompanyFinancials(
    { facts: { "us-gaap": { Revenues: { units: { EUR: [v(100)] } } } } },
    now,
  );
  assert.equal(metric(r, "revenue").available, false);
  assert.equal(r.frequencies.annual.coverage.available, 0);
  assert.equal(r.frequencies.annual.coverage.total, 9);
});
test("financial context never supplies an analyst target, probability or playable verdict", () => {
  const r = buildCompanyFinancials(data({ Revenues: [v(100)] }), now);
  assert.equal(r.verdict, undefined);
  assert.equal(r.probability, undefined);
  assert.equal(r.target, undefined);
  assert.ok(r.limits.some((x) => x.includes("No consensus")));
});

test("different filing cohorts suppress a superficially same-period margin", () => {
  const r = buildCompanyFinancials(
    data({
      Revenues: [v(100)],
      NetIncomeLoss: [v(10, "2025-01-01", "2025-12-31", "2026-03-01")],
    }),
    now,
  );
  assert.equal(r.frequencies.annual.ratios[0].available, false);
});

test("stale historical metrics are counted separately from present coverage", () => {
  const r = buildCompanyFinancials(
    data({ Revenues: [v(100, "2020-01-01", "2020-12-31", "2021-02-01")] }),
    now,
  );
  assert.equal(r.frequencies.annual.coverage.stale, 1);
  assert.equal(r.frequencies.annual.coverage.available, 1);
});

test("missing accession does not establish a filing cohort", () => {
  const a = { ...v(100), accn: undefined },
    b = { ...v(10), accn: undefined };
  const r = buildCompanyFinancials(
    data({ Revenues: [a], NetIncomeLoss: [b] }),
    now,
  );
  assert.equal(r.frequencies.annual.ratios[0].available, false);
});

test("growth arithmetic never emits numeric overflow", () => {
  const r = buildCompanyFinancials(
    data({
      NetIncomeLoss: [
        v(1e308),
        v(-1e308, "2024-01-01", "2024-12-31", "2025-02-01"),
      ],
    }),
    now,
  );
  assert.equal(metric(r, "netIncome").yoy.available, false);
});

test("staggered metric periods and old standalone cash quarters are explicit", () => {
  const r = buildCompanyFinancials(
    data({
      Revenues: [
        v(100, "2026-07-01", "2026-09-30", "2026-11-01", "10-Q", "Q3"),
      ],
      NetCashProvidedByUsedInOperatingActivities: [
        v(10, "2026-01-01", "2026-03-31", "2026-05-01", "10-Q", "Q1"),
      ],
    }),
    now,
  ).frequencies.quarterly;
  assert.equal(r.coverage.stale, 1);
  assert.equal(r.coverage.maxAgeDays, 180);
  assert.ok(r.checks.some((x) => x.includes("not one synchronized")));
});

// Point-in-time-aware extraction is NOT a point-in-time archive: current facts may restate history.
const DAY = 86400000;
const SPECS = [
  [
    "revenue",
    "Revenue",
    [
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "Revenues",
      "SalesRevenueNet",
    ],
    "duration",
  ],
  ["netIncome", "Net income", ["NetIncomeLoss"], "duration"],
  ["operatingIncome", "Operating income", ["OperatingIncomeLoss"], "duration"],
  [
    "operatingCash",
    "Operating cash flow",
    ["NetCashProvidedByUsedInOperatingActivities"],
    "duration",
  ],
  [
    "capex",
    "Capital expenditure",
    ["PaymentsToAcquirePropertyPlantAndEquipment"],
    "duration",
  ],
  [
    "cash",
    "Cash & equivalents",
    [
      "CashAndCashEquivalentsAtCarryingValue",
      "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    ],
    "instant",
  ],
  ["assets", "Total assets", ["Assets"], "instant"],
  ["currentDebt", "Current long-term debt", ["LongTermDebtCurrent"], "instant"],
  [
    "noncurrentDebt",
    "Noncurrent long-term debt",
    ["LongTermDebtNoncurrent"],
    "instant",
  ],
];
function date(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + "T12:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s
    ? t
    : null;
}
function observations(facts, tags, kind, frequency, now) {
  const available = [];
  for (const [priority, tag] of tags.entries()) {
    const raw = facts?.["us-gaap"]?.[tag]?.units?.USD;
    if (!Array.isArray(raw)) continue;
    const candidates = raw
      .filter((v) => {
        const end = date(v.end),
          filed = date(v.filed),
          start = date(v.start),
          days = start === null ? null : (end - start) / DAY + 1;
        return (
          Number.isFinite(v.val) &&
          end !== null &&
          filed !== null &&
          filed <= now &&
          end <= now &&
          filed >= end &&
          ["10-K", "10-K/A", "10-Q", "10-Q/A"].includes(v.form) &&
          (kind === "instant"
            ? frequency === "annual"
              ? /^10-K/.test(v.form) && v.fp === "FY"
              : true
            : frequency === "annual"
              ? /^10-K/.test(v.form) &&
                v.fp === "FY" &&
                days >= 300 &&
                days <= 400
              : days >= 70 && days <= 110)
        );
      })
      .sort(
        (a, b) =>
          b.end.localeCompare(a.end) ||
          b.filed.localeCompare(a.filed) ||
          String(b.accn || "").localeCompare(String(a.accn || "")),
      );
    if (!candidates.length) continue;
    const unique = new Map();
    for (const v of candidates) {
      const key = (kind === "instant" ? "" : v.start) + ":" + v.end;
      if (!unique.has(key)) unique.set(key, v);
    }
    const periods = [...unique.values()]
      .slice(0, frequency === "annual" ? 6 : 12)
      .map((v) => ({
        value: v.val,
        start: kind === "instant" ? null : v.start,
        end: v.end,
        filed: v.filed,
        form: v.form,
        accession: v.accn || null,
        days:
          kind === "instant"
            ? null
            : Math.round((date(v.end) - date(v.start)) / DAY) + 1,
      }));
    available.push({ tag, periods, priority });
  }
  // A preferred taxonomy alias may exist but stop years before a later equivalent tag.
  // Select one complete tag series by freshness; never splice tags across periods.
  available.sort(
    (a, b) =>
      b.periods[0].end.localeCompare(a.periods[0].end) ||
      b.periods[0].filed.localeCompare(a.periods[0].filed) ||
      a.priority - b.priority,
  );
  const chosen = available[0];
  return chosen ? { tag: chosen.tag, periods: chosen.periods } : null;
}
const samePeriod = (a, b) => a && b && a.start === b.start && a.end === b.end;
const sameFiling = (a, b) =>
  a &&
  b &&
  a.filed === b.filed &&
  typeof a.accession === "string" &&
  a.accession.length > 0 &&
  a.accession === b.accession;
function change(periods, kind) {
  const current = periods[0];
  if (!current) return { available: false, reason: "No current observation." };
  const prior = periods.find((p) => {
    const gap = (date(current.end) - date(p.end)) / DAY;
    return (
      gap >= 330 &&
      gap <= 400 &&
      (kind === "instant" || Math.abs(current.days - p.days) <= 15)
    );
  });
  if (!prior)
    return {
      available: false,
      reason:
        "Comparable prior-year period absent; no year-over-year value inferred.",
    };
  const delta = current.value - prior.value;
  if (!Number.isFinite(delta))
    return {
      available: false,
      reason: "Year-over-year difference exceeds supported numeric range.",
    };
  const pct = prior.value > 0 ? (100 * delta) / prior.value : null;
  return {
    available: true,
    current,
    prior,
    delta,
    pct: Number.isFinite(pct) ? pct : null,
    percentReason:
      prior.value <= 0
        ? "Prior value is zero or negative; percentage growth withheld."
        : !Number.isFinite(pct)
          ? "Percentage exceeds supported numeric range."
          : null,
    formula: "(current − comparable prior-year value) / prior-year value × 100",
  };
}
function ratio(label, numerator, denominator, transform = "ratio") {
  const a = numerator?.periods?.[0],
    b = denominator?.periods?.[0];
  if (!a || !b || !samePeriod(a, b) || !sameFiling(a, b) || b.value <= 0)
    return {
      label,
      available: false,
      reason:
        "Same-period facts from the same filing cohort and a positive denominator required; no mixed-period or mixed-filing ratio.",
    };
  const value = (a.value / b.value) * (transform === "percent" ? 100 : 1);
  if (!Number.isFinite(value))
    return { label, available: false, reason: "Unsupported numeric range." };
  return {
    label,
    available: true,
    value,
    unit: transform === "percent" ? "%" : "×",
    start: a.start,
    end: a.end,
    inputs: [
      {
        name: numerator.name,
        value: a.value,
        tag: numerator.tag,
        filed: a.filed,
      },
      {
        name: denominator.name,
        value: b.value,
        tag: denominator.tag,
        filed: b.filed,
      },
    ],
    formula:
      numerator.name +
      " / " +
      denominator.name +
      (transform === "percent" ? " × 100" : ""),
  };
}
export function buildCompanyFinancials(data, now = Date.now()) {
  const frequencies = {};
  for (const frequency of ["annual", "quarterly"]) {
    const metrics = SPECS.map(([id, name, tags, kind]) => {
      const o = observations(data?.facts, tags, kind, frequency, now),
        displayName =
          id === "cash" &&
          o?.tag ===
            "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"
            ? "Cash, cash equivalents & restricted cash"
            : name;
      return o
        ? {
            id,
            name: displayName,
            kind,
            unit: "USD",
            available: true,
            ...o,
            yoy: change(o.periods, kind),
          }
        : {
            id,
            name,
            kind,
            unit: "USD",
            available: false,
            periods: [],
            reason:
              frequency === "quarterly" && kind === "duration"
                ? "Standalone 70–110 day period absent. Year-to-date values are not treated as quarters; Q4 is not invented."
                : "Compatible US-GAAP USD observation absent.",
          };
    });
    const by = Object.fromEntries(metrics.map((m) => [m.id, m]));
    const ratios = [
      ratio("Net margin", by.netIncome, by.revenue, "percent"),
      ratio("Operating margin", by.operatingIncome, by.revenue, "percent"),
      ratio("Operating cash / net income", by.operatingCash, by.netIncome),
    ];
    const ocf = by.operatingCash.periods[0],
      capex = by.capex.periods[0];
    const freeCashFlow =
      ocf &&
      capex &&
      samePeriod(ocf, capex) &&
      sameFiling(ocf, capex) &&
      capex.value >= 0 &&
      Number.isFinite(ocf.value - capex.value)
        ? {
            available: true,
            value: ocf.value - capex.value,
            unit: "USD",
            start: ocf.start,
            end: ocf.end,
            inputs: [
              { name: "Operating cash flow", ...ocf },
              { name: "Capital expenditure", ...capex },
            ],
            formula:
              "Operating cash flow − reported cash payments for property, plant & equipment",
            limit:
              "Analytical free cash flow proxy, not a standardized GAAP measure; acquisitions, leases and other investing flows are excluded.",
          }
        : {
            available: false,
            reason:
              "Same-period, same-filing operating cash and nonnegative capex payments required. Missing capex is not zero.",
          };
    const maxAgeDays = frequency === "annual" ? 550 : 180,
      latestEnds = [
        ...new Set(
          metrics.filter((m) => m.available).map((m) => m.periods[0].end),
        ),
      ].sort(),
      checks = [];
    if (latestEnds.length > 1)
      checks.push(
        "Latest metrics span " +
          latestEnds.length +
          " different fiscal end dates (" +
          latestEnds.join(", ") +
          "). This is not one synchronized financial period.",
      );
    for (const m of metrics.filter((m) => m.available)) {
      const p = m.periods[0];
      if (now - date(p.end) > maxAgeDays * DAY)
        checks.push(
          m.name + ": latest period is more than " + maxAgeDays + " days old.",
        );
      if (m.yoy.available && m.yoy.current.value < 0)
        checks.push(
          m.name + ": current value is negative; inspect business context.",
        );
      if (!m.yoy.available) checks.push(m.name + ": " + m.yoy.reason);
    }
    const net = ratios.find((x) => x.label === "Net margin");
    if (net?.available && net.value < 0)
      checks.push("Negative reported net margin in the displayed period.");
    if (freeCashFlow.available && freeCashFlow.value < 0)
      checks.push(
        "Negative analytical free cash flow in the displayed period.",
      );
    frequencies[frequency] = {
      metrics,
      ratios,
      freeCashFlow,
      checks,
      coverage: {
        available: metrics.filter((m) => m.available).length,
        maxAgeDays,
        stale: metrics.filter(
          (m) => m.available && now - date(m.periods[0].end) > maxAgeDays * DAY,
        ).length,
        total: metrics.length,
      },
      latestPeriodEnd:
        metrics
          .filter((m) => m.available)
          .map((m) => m.periods[0].end)
          .sort()
          .at(-1) || null,
    };
  }
  return {
    schema: "patel.company-financials.v1",
    frequencies,
    method:
      "Current SEC companyfacts; latest filed observation for each compatible tag and period. Annual and standalone quarterly durations are separate. Period labels follow issuer dates, not calendar-quarter guesses.",
    limits: [
      "No consensus estimates, analyst targets, float, short interest or market-cap calculation is inferred from SEC annual facts.",
      "Current facts may restate prior periods. Filing date is when a statement was filed, not necessarily first public disclosure of its results.",
      "Consolidated US-GAAP USD facts only. Comparisons need issuer context; margins and cash flow do not validate a short-horizon return forecast.",
      "The cash fallback includes restricted cash and is labeled separately; it is not treated as freely available cash in the cash-versus-debt comparison.",
      "A missing standalone quarter stays missing. Instant balance-sheet facts are not flows; year-over-year denominators at or below zero suppress percentage growth.",
    ],
  };
}

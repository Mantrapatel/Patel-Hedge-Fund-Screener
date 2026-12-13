const REQUIRED = ["revenue", "netIncome", "operatingCash"];
const key = (p) =>
  p &&
  typeof p.accession === "string" &&
  p.accession &&
  p.start &&
  p.end &&
  p.filed &&
  p.form
    ? [p.start, p.end, p.filed, p.form, p.accession].join("|")
    : null;
const same = (a, b) => key(a) !== null && key(a) === key(b);
const sameInstant = (a, b) =>
  a &&
  b &&
  a.end &&
  a.end === b.end &&
  a.filed === b.filed &&
  a.form === b.form &&
  typeof a.accession === "string" &&
  a.accession.length > 0 &&
  a.accession === b.accession;

// Build a synchronized annual view only from facts filed together for the same issuer,
// fiscal period, USD unit, form, filing date, and accession. Never substitute zero.
export function buildCashFunnel(financials) {
  const metrics = financials?.frequencies?.annual?.metrics || [],
    byId = Object.fromEntries(metrics.map((m) => [m.id, m]));
  const diagnostics = [];
  for (const id of REQUIRED) {
    const m = byId[id];
    if (!m?.available || m.unit !== "USD" || !m.periods?.length)
      diagnostics.push({
        id,
        status: "UNAVAILABLE",
        detail: m?.reason || "USD observations unavailable.",
      });
  }
  const revenue = byId.revenue,
    net = byId.netIncome,
    cash = byId.operatingCash;
  if (
    revenue?.available &&
    net?.available &&
    cash?.available &&
    revenue.unit === "USD" &&
    net.unit === "USD" &&
    cash.unit === "USD"
  ) {
    for (const rp of revenue.periods) {
      const np = net.periods.find((p) => same(rp, p)),
        cp = cash.periods.find((p) => same(rp, p));
      if (np && cp) continue;
      const diagnose = (m, p) => {
        if (!m?.available || !m.periods?.length)
          return m?.reason || "No compatible USD observation.";
        const sameEnd = m.periods.filter((x) => x.end === p.end);
        if (!sameEnd.length) return "No same fiscal end date.";
        if (!sameEnd.some((x) => x.start === p.start))
          return "Fiscal-period start differs.";
        if (!sameEnd.some((x) => x.accession === p.accession))
          return "SEC filing accession differs.";
        if (!sameEnd.some((x) => x.filed === p.filed && x.form === p.form))
          return "SEC filing date or form differs.";
        return "Observation does not match the revenue fact cohort.";
      };
      diagnostics.push({
        id: "cohort",
        status: "UNAVAILABLE",
        end: rp.end,
        detail: [
          !np ? "Net income: " + diagnose(net, rp) : "",
          !cp ? "Operating cash flow: " + diagnose(cash, rp) : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
    }
  }
  const points = [];
  if (
    revenue?.available &&
    net?.available &&
    cash?.available &&
    revenue.unit === "USD" &&
    net.unit === "USD" &&
    cash.unit === "USD"
  )
    for (const rp of revenue.periods) {
      const np = net.periods.find((p) => same(rp, p)),
        cp = cash.periods.find((p) => same(rp, p));
      if (!np || !cp) continue;
      const values = { revenue: rp, netIncome: np, operatingCash: cp };
      const instant = (id) => {
        const metric = byId[id];
        if (!metric?.available || metric.unit !== "USD") return null;
        const value = metric.periods?.find((v) => sameInstant(rp, v));
        return value ? { value, tag: metric.tag } : null;
      };
      const cashBalance = instant("cash"),
        currentDebt = instant("currentDebt"),
        noncurrentDebt = instant("noncurrentDebt"),
        cashIsRestrictedInclusive =
          cashBalance?.tag ===
          "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents";
      const balanceSheet =
        !cashIsRestrictedInclusive &&
        cashBalance &&
        currentDebt &&
        noncurrentDebt &&
        cashBalance.value.value >= 0 &&
        currentDebt.value.value >= 0 &&
        noncurrentDebt.value.value >= 0
          ? {
              cash: cashBalance.value.value,
              currentLongTermDebt: currentDebt.value.value,
              noncurrentLongTermDebt: noncurrentDebt.value.value,
              totalReportedLongTermDebt:
                currentDebt.value.value + noncurrentDebt.value.value,
              tags: {
                cash: cashBalance.tag,
                currentDebt: currentDebt.tag,
                noncurrentDebt: noncurrentDebt.tag,
              },
            }
          : null;
      const balanceSheetReason = cashIsRestrictedInclusive
        ? "Cash fact includes restricted cash; it is not treated as freely available funds in the cash-versus-debt comparison."
        : "Matched cash/debt comparison unavailable for this filing. No debt or cash value is inferred.";
      points.push({
        period: {
          start: rp.start,
          end: rp.end,
          filed: rp.filed,
          form: rp.form,
          accession: rp.accession,
        },
        values,
        tags: {
          revenue: revenue.tag,
          netIncome: net.tag,
          operatingCash: cash.tag,
        },
        balanceSheet,
        balanceSheetReason,
        netMargin: rp.value > 0 ? (np.value / rp.value) * 100 : null,
        cashConversion: np.value > 0 ? cp.value / np.value : null,
      });
    }
  points.sort(
    (a, b) =>
      b.period.end.localeCompare(a.period.end) ||
      b.period.filed.localeCompare(a.period.filed),
  );
  return {
    points,
    diagnostics,
    metricCount: REQUIRED.filter(
      (id) =>
        byId[id]?.available &&
        byId[id]?.unit === "USD" &&
        byId[id]?.periods?.length,
    ).length,
    latestPeriod: points[0]?.period || null,
    limits: [
      "Latest filed SEC XBRL facts may restate earlier fiscal years; this timeline is not point-in-time history.",
      "Bar widths use one shared linear USD scale for the selected year. A visual difference is not a cash-flow statement reconciliation or an earnings-quality verdict.",
      "Cash conversion is operating cash flow divided by positive net income for the same filing cohort; it is not a forecast or truth test.",
    ],
  };
}

export function cashFunnelPoint(model, index) {
  if (!model?.points?.length) return null;
  const i = Number.isFinite(index)
    ? Math.max(0, Math.min(model.points.length - 1, Math.trunc(index)))
    : 0;
  return model.points[i];
}

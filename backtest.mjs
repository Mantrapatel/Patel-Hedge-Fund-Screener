/* Descriptive outcome audit. Never grants a trading verdict or a validated edge. */
const DAY = 86400000;
const positive = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
const timestamp = (s) =>
  typeof s === "string" &&
  /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) &&
  Number.isFinite(Date.parse(s))
    ? Date.parse(s)
    : null;
export function costAdjustedReturn(entry, exit, bps) {
  if (
    !positive(entry) ||
    !positive(exit) ||
    !Number.isFinite(bps) ||
    bps < 0 ||
    bps >= 10000
  )
    throw Error("Invalid price or cost assumption");
  const cost = bps / 10000;
  return 100 * ((exit * (1 - cost)) / (entry * (1 + cost)) - 1);
}
export function auditHistoricalCase(candidate, asOf) {
  const out = {
    symbol: candidate.company?.symbol || "UNKNOWN",
    venue: candidate.company?.venue || "UNKNOWN",
    currency: candidate.company?.currency || "UNKNOWN",
    eligible: false,
    reason: null,
  };
  const reject = (reason) => ({ ...out, reason });
  const now = timestamp(asOf);
  if (now === null) return reject("Audit as-of timestamp missing or invalid.");
  const sources = (candidate.sources || [])
    .filter((s) => s.contentRead && timestamp(s.publishedAt) !== null)
    .sort((a, b) => timestamp(a.publishedAt) - timestamp(b.publishedAt));
  if (!sources.length)
    return reject(
      "No read article with a timezone-aware publication timestamp.",
    );
  const source = sources[0],
    published = timestamp(source.publishedAt);
  if (published > now) return reject("Article publication is in the future.");
  const price = candidate.price;
  if (!price?.historyIdentityVerified)
    return reject("Daily-history symbol and currency are not verified.");
  if (!price.corporateActionsRequested)
    return reject(
      "Provider corporate-action history was not requested; calculations withheld.",
    );
  const history = price.history || [];
  const seen = new Set();
  for (const b of history) {
    if (
      !Number.isFinite(b.t) ||
      seen.has(b.t) ||
      !["open", "high", "low", "close"].every((k) => positive(b[k])) ||
      b.low > Math.min(b.open, b.close) ||
      b.high < Math.max(b.open, b.close) ||
      b.high < b.low
    )
      return reject("Missing, duplicate or inconsistent daily OHLC bars.");
    seen.add(b.t);
  }
  const ordered = [...history].sort((a, b) => a.t - b.t);
  if (!ordered.some((b) => b.t <= published))
    return reject(
      "History starts after publication; the first following session cannot be established.",
    );
  // Require a full 24 hours after bar start: conservative completion, never a partial current day.
  const after = ordered.filter((b) => b.t > published && b.t + DAY <= now);
  if (after.length < 4)
    return reject(
      "Fewer than four conservatively completed daily bars after article publication.",
    );
  const window = after.slice(0, 4),
    entry = window[0];
  if (entry.t - published > 7 * DAY || window[3].t - entry.t > 10 * DAY)
    return reject(
      "History gap or possible trading suspension; consecutive-session horizon is unverified.",
    );
  const actions = price.corporateActions || {};
  for (const group of Object.values(actions))
    for (const action of Object.values(group || {})) {
      const at = Number(action.date) * 1000;
      if (!Number.isFinite(at) || (at >= entry.t && at <= window[3].t + DAY))
        return reject(
          "Corporate action in the observation window or undated action; comparable-price math withheld.",
        );
    }
  const pct = (exit) => 100 * (exit / entry.open - 1),
    maximum = Math.max(...window.map((b) => b.high)),
    minimum = Math.min(...window.map((b) => b.low));
  const horizons = [3, 4].map((n) => ({
    observedSessions: n,
    exitAt: window[n - 1].at,
    entryPrice: entry.open,
    exitClose: window[n - 1].close,
    grossReturnPct: pct(window[n - 1].close),
    costSensitivity: [0, 10, 25, 50].map((bps) => ({
      bpsEachSide: bps,
      netReturnPct: costAdjustedReturn(entry.open, window[n - 1].close, bps),
    })),
  }));
  return {
    ...out,
    eligible: true,
    sourceURL: source.url,
    articleAt: source.publishedAt,
    entryAt: entry.at,
    entryPrice: entry.open,
    priceSource: price.historySource,
    observedThrough: window[3].at,
    horizons,
    maxHighMovePct: pct(maximum),
    worstLowMovePct: pct(minimum),
    touched15: maximum >= entry.open * 1.15,
    closedAt15: window[3].close >= entry.open * 1.15,
    entryRule:
      "First available daily-bar open strictly after the read article timestamp; not first disclosure or a verified fill.",
    interpretation:
      "Descriptive price outcome of a lead selected after the event. Not strategy performance, causality, or forecast accuracy.",
    bars: window.map(({ at, open, high, low, close }) => ({
      at,
      open,
      high,
      low,
      close,
    })),
  };
}
export function buildValidationAudit(cases, asOf) {
  const rows = cases.map((c) => auditHistoricalCase(c, asOf));
  return {
    asOf,
    status: "NOT VALIDATED",
    label: "Historical outcome audit — not a strategy backtest",
    strategyTradesTested: 0,
    accuracyPct: null,
    validatedEdge: false,
    cohortSize: cases.length,
    measurableCases: rows.filter((r) => r.eligible).length,
    rows,
    blockers: [
      "No point-in-time historical discovery/news archive including rejected candidates.",
      "No frozen historical prediction rule and untouched out-of-sample test cohort.",
      "No historical universe including delisted stocks; current listings can introduce survivorship bias.",
      "No verified executable fills or measured historical spread, slippage and fee model.",
      "No independent audit; current software cannot produce a validated predictive hit rate.",
    ],
    methodology: [
      "Cases are selected by the current scan, after their historical events: selection bias prevents predictive accuracy claims.",
      "Entry is the first observed session open after a read article, which may be a recap; it is not an event-time executable price.",
      "Three/four observed trading bars are used; exchange holiday and missing-session completeness are not independently verified.",
      "Daily bar timestamps are session starts, not timestamps of executable closing fills.",
      "Daily bars must be at least 24 hours old; immature outcomes are excluded rather than counted as losses or wins.",
      "Gross returns use closing prices. Intraday +15% touches are shown separately and do not imply a realizable 15% return.",
      "Cost sensitivities assume 0, 10, 25 or 50 basis points each side, not observed costs; financing costs and fixed fees are not modeled.",
      "Corporate-action windows, inconsistent bars, identity mismatches and missing data suppress numeric results.",
      "No win rate, average expected return, probabilities or PLAYABLE override is generated.",
    ],
  };
}

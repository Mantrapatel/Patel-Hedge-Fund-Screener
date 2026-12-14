/* Pure calculations for aligned completed-session observations. */
function basket(series, weights) {
  if (
    !series.length ||
    series.length !== weights.length ||
    !weights.every((w) => Number.isFinite(w) && w >= 0)
  )
    return null;
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || !Number.isFinite(total)) return null;
  const assets = series
    .map((r, i) => ({ r, w: weights[i] / total }))
    .filter((t) => t.w > 0);
  if (
    assets.some(
      ({ r }) =>
        !Array.isArray(r.bars) ||
        r.bars.some(
          (b, i) =>
            !Array.isArray(b) ||
            typeof b[0] !== "string" ||
            !b[0] ||
            (i > 0 && b[0] <= r.bars[i - 1][0]),
        ),
    )
  )
    return null;
  const n = Math.min(...assets.map((t) => t.r.bars.length));
  const dates = assets[0].r.bars.slice(-n).map((b) => b[0]);
  if (
    n < 5 ||
    assets.some((t) =>
      t.r.bars
        .slice(-n)
        .some(
          ([date, p], i) => date !== dates[i] || !Number.isFinite(p) || p <= 0,
        ),
    )
  )
    return null;
  const parts = assets.map(({ r, w }) => {
    const prices = r.bars.slice(-n).map((b) => b[1]);
    const values = prices.map((p) => (100 * w * p) / prices[0]);
    return {
      symbol: r.symbol,
      w,
      values,
      contribution: values.at(-1) - values[0],
    };
  });
  const path = dates.map((_, i) => parts.reduce((a, b) => a + b.values[i], 0));
  if (path.some((value) => !Number.isFinite(value) || value <= 0)) return null;
  const daily = path.slice(1).map((p, i) => 100 * (p / path[i] - 1));
  const mean = daily.reduce((a, b) => a + b, 0) / daily.length;
  const volatility = Math.sqrt(
    daily.reduce((s, x) => s + (x - mean) ** 2, 0) / (daily.length - 1),
  );
  if (!Number.isFinite(volatility)) return null;
  const episodes = drawdownEpisodes(parts, path);
  return {
    dates,
    path,
    parts,
    volatility,
    drawdown: episodes[0]?.depth ?? 0,
    episodes,
    change: path.at(-1) - 100,
    risk: attribution(parts, path, daily, volatility),
  };
}
// Non-overlapping declines from a running high. Use the last close on a
// peak plateau and the first low on a trough plateau. Treat machine-scale
// rounding in an otherwise flat or fully recovered portfolio as a tie.
function drawdownEpisodes(parts, path) {
  const episodes = [];
  let peak = 0;
  let trough = 0;
  function record(recovery) {
    if (peak === trough) return;
    const base = path[peak];
    episodes.push({
      peak,
      trough,
      recovery,
      depth: ((path[trough] - base) / base) * 100,
      // Each value includes the holding's drift up to the portfolio peak.
      // Individual asset highs and initial weights would not reconcile.
      contributions: parts.map(({ symbol, values }) => ({
        symbol,
        points: ((values[trough] - values[peak]) / base) * 100,
      })),
    });
  }
  for (let i = 1; i < path.length; i++) {
    const tolerance = 32 * Number.EPSILON * path[peak];
    if (path[i] >= path[peak] - tolerance) {
      record(i);
      peak = trough = i;
    } else if (path[i] < path[trough] - tolerance) {
      trough = i;
    }
  }
  record(null);
  return episodes.sort((a, b) => a.depth - b.depth || a.peak - b.peak);
}

// Let each holding drift with its price. Daily contributions sum to the
// basket return because every dollar change uses the prior basket value.
function attribution(parts, path, daily, volatility) {
  if (parts.length < 2 || daily.length < 8) return null;
  function centered(a) {
    const average = a.reduce((sum, v) => sum + v, 0) / a.length;
    return a.map((v) => v - average);
  }
  function dot(a, b) {
    return a.reduce((s, v, i) => s + v * b[i], 0);
  }
  const portfolio = centered(daily);
  const assets = parts.map(({ values, symbol }) => {
    const returns = centered(
      values.slice(1).map((v, i) => 100 * (v / values[i] - 1)),
    );
    const effects = centered(
      values.slice(1).map((v, i) => (100 * (v - values[i])) / path[i]),
    );
    const contribution =
      volatility > 1e-10
        ? dot(effects, portfolio) / (daily.length - 1) / volatility
        : null;
    return {
      symbol,
      returns,
      contribution,
      length: Math.sqrt(dot(returns, returns)),
    };
  });
  return assets.map((a) => ({
    symbol: a.symbol,
    contribution: a.contribution,
    correlations: assets.map((b) =>
      a.length < 1e-10 || b.length < 1e-10
        ? null
        : Math.max(
            -1,
            Math.min(1, dot(a.returns, b.returns) / (a.length * b.length)),
          ),
    ),
  }));
}
function peerSummary(rows, r, key) {
  const values = rows
    .filter(
      (x) =>
        x.sector === r.sector &&
        Number.isFinite(x[key]) &&
        x.symbol !== r.symbol,
    )
    .map((x) => x[key])
    .sort((a, b) => a - b);
  if (values.length < 5 || !Number.isFinite(r[key])) return null;
  const n = values.length,
    mid = Math.floor(n / 2);
  const lower = values.filter(v => v < r[key]).length;
  const tied = values.filter(v => v === r[key]).length;
  return {
    n, lower, tied, higher: n - lower - tied,
    median: n % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2,
    rank: 100 * (lower + tied / 2) / n,
  };
}
function datedPosition(r, date) {
  if (!r.bars) return null;
  const i = r.bars.findIndex((b) => b[0] === date);
  if (i < 4) return null;
  const values = r.bars.slice(i - 4, i + 1).map((b) => b[1]);
  return {
    move: 100 * (values[4] / values[0] - 1),
    gap: 100 * (values[4] / (values.reduce((s, x) => s + x) / 5) - 1),
  };
}
if (typeof module !== "undefined")
  module.exports = { basket, peerSummary, datedPosition };

// Hold the peer set fixed for an entire window. A mid-window addition can
// otherwise change the comparison even if no underlying prices moved.
function sessionStudy(rows, selected, limit) {
  const bars = selected.bars;
  const start = Math.max(0, bars.length - limit);
  const window = bars.slice(start);
  const peers = rows
    .filter(
      (r) =>
        r.symbol !== selected.symbol &&
        r.sector === selected.sector &&
        Array.isArray(r.bars),
    )
    .map((r) => ({ symbol: r.symbol, bars: r.bars.slice(-window.length) }))
    .filter(
      (p) =>
        p.bars.length === window.length &&
        p.bars.every(
          ([day, v], i) => day === window[i][0] && Number.isFinite(v) && v > 0,
        ),
    );
  const enough = peers.length >= 5;
  const points = window.map(([date, close], i) => {
    const fullIndex = start + i;
    const sma =
      fullIndex < 4
        ? null
        : bars
            .slice(fullIndex - 4, fullIndex + 1)
            .reduce((sum, b) => sum + b[1], 0) / 5;
    const returns = peers
      .map((p) => 100 * (p.bars[i][1] / p.bars[0][1] - 1))
      .sort((a, b) => a - b);
    function quantile(p) {
      if (!enough) return null;
      const j = p * (returns.length - 1),
        lo = Math.floor(j);
      return returns[lo] + (returns[Math.ceil(j)] - returns[lo]) * (j - lo);
    }
    return {
      date,
      close,
      sma,
      move: 100 * (close / window[0][1] - 1),
      median: quantile(0.5),
      lower: quantile(0.25),
      upper: quantile(0.75),
    };
  });
  return { points, peers: peers.map((p) => p.symbol), enough };
}

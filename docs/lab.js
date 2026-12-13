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
  if (assets.some((t) => !t.r.bars)) return null;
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
  const daily = path.slice(1).map((p, i) => 100 * (p / path[i] - 1));
  const mean = daily.reduce((a, b) => a + b, 0) / daily.length;
  const volatility = Math.sqrt(
    daily.reduce((s, x) => s + (x - mean) ** 2, 0) / (daily.length - 1),
  );
  const drawdown = Math.min(
    ...path.map((v, i) => 100 * (v / Math.max(...path.slice(0, i + 1)) - 1)),
  );
  return {
    dates,
    path,
    parts,
    volatility,
    drawdown,
    change: path.at(-1) - 100,
  };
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
  return {
    n,
    median: n % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2,
    rank:
      (100 *
        (values.filter((v) => v < r[key]).length +
          values.filter((v) => v === r[key]).length / 2)) /
      n,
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

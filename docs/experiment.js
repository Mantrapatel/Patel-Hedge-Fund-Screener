/* The strategy sees only observations through the decision date. Execution
   and valuation at the following close are separate operations. */
function validateCloses(bars, today) {
  if (!Array.isArray(bars) || !bars.length || bars.length > 10000)
    throw Error("Provide 1 to 10,000 daily closes.");
  let previous = "";
  for (const [i, row] of bars.entries()) {
    const [date, close] = row;
    const dt = new Date(date + "T00:00:00Z");
    const rowNumber = i + 2;
    if (
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(+dt) ||
      dt.toISOString().slice(0, 10) !== date ||
      date >= today
    )
      throw Error(
        "Row " +
          rowNumber +
          " needs an existing date before today in YYYY-MM-DD format.",
      );
    if (date <= previous)
      throw Error(
        "Row " +
          rowNumber +
          " repeats a date or is out of order. Sort oldest first.",
      );
    if (!Number.isFinite(close) || close <= 0 || close > 1e10)
      throw Error("Invalid closing price on row " + rowNumber + ".");
    previous = date;
  }
}
function readHistory(text, symbol, today) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const split = (line) =>
    line.split(",").map((v) => v.trim().replace(/^"([^"]*)"$/, "$1"));
  const keys = split(head).map((v) => v.toLowerCase());
  if (
    keys.length !== 3 ||
    !["date", "symbol", "close"].every((k) => keys.includes(k))
  )
    throw Error("Use exactly three columns named Date, Symbol and Close.");
  const bars = lines.map((line, i) => {
    const cols = split(line);
    if (cols.length !== 3)
      throw Error("Expected three fields on row " + (i + 2) + ".");
    if (cols[keys.indexOf("symbol")].toUpperCase() !== symbol)
      throw Error(
        "Row " +
          (i + 2) +
          " does not match " +
          symbol +
          ". Select the correct security first.",
      );
    const raw = cols[keys.indexOf("close")];
    return [
      cols[keys.indexOf("date")],
      /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN,
    ];
  });
  validateCloses(bars, today);
  return bars;
}
function simulate(bars, { period, bps, rule, tail }, today) {
  validateCloses(bars, today);
  if (!Number.isInteger(period) || period < 2 || period > 250)
    throw Error("Use a whole lookback from 2 to 250 sessions.");
  if (!Number.isInteger(bps) || bps < 0 || bps > 500)
    throw Error("Enter 0 to 500 whole basis points.");
  if (!["trend", "reversal"].includes(rule) || ![1, 0.5, 0.25].includes(tail))
    throw Error("Unknown strategy settings.");
  const start = period + Math.floor((bars.length - period - 1) * (1 - tail));
  if (bars.length - start < 3)
    throw Error(
      "This test needs more observations. Shorten the lookback, expand the window or import longer history.",
    );
  const fee = 1 - bps / 10000;
  const log = [];
  let invested = false,
    net = 100,
    gross = 100,
    hold = 100,
    trades = 0,
    exposed = 0,
    peak = 100,
    drawdown = 0,
    holdPeak = 100,
    holdDrawdown = 0;
  for (let i = start; i < bars.length; i++) {
    const [date, close] = bars[i];
    const [decision, last] = bars[i - 1];
    const average =
      bars.slice(i - period, i).reduce((s, row) => s + row[1], 0) / period;
    const final = i === bars.length - 1;
    const tolerance = Math.max(last, average) * 1e-12;
    const target =
      !final &&
      (rule === "trend"
        ? last > average + tolerance
        : last < average - tolerance);
    const action =
      invested === target
        ? "—"
        : target
          ? "Enter"
          : final
            ? "Liquidate"
            : "Exit";
    if (i > start) hold *= close / last;
    if (i === start || final) hold *= fee;
    if (invested) {
      net *= close / last;
      gross *= close / last;
      exposed++;
    }
    if (invested !== target) {
      trades++;
      net *= fee;
    }
    if (![net, gross, hold].every((v) => Number.isFinite(v) && v > 0))
      throw Error("The price series exceeds the supported numeric range.");
    peak = Math.max(peak, net);
    drawdown = Math.min(drawdown, 100 * (net / peak - 1));
    holdPeak = Math.max(holdPeak, hold);
    holdDrawdown = Math.min(holdDrawdown, 100 * (hold / holdPeak - 1));
    invested = target;
    log.push({
      date,
      close,
      decision: final ? null : decision,
      signalClose: final ? null : last,
      average: final ? null : average,
      action,
      invested,
      net,
      gross,
      hold,
    });
  }
  return {
    log,
    net: net - 100,
    gross: gross - 100,
    hold: hold - 100,
    trades,
    exposure: (100 * exposed) / (log.length - 1),
    drawdown,
    holdDrawdown,
    drag: gross - net,
  };
}

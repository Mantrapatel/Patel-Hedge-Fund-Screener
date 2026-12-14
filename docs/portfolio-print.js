// A print-only document. Never read weights or selected rows from the live UI.
function printPortfolio({ edition, asOf, holdings, model }) {
  const { path, dates, parts, change, volatility, drawdown, episodes, risk } = model;
  const loss = episodes[0];
  const report = document.createElement("article");
  report.id = "portfolio-print";
  const put = (parent, tag, value, cls) => {
    const element = document.createElement(tag);
    if (value != null) element.textContent = value;
    if (cls) element.className = cls;
    parent.append(element);
    return element;
  };
  const format = (value, unit = "%") => Number.isFinite(value) ? value.toFixed(2) + unit : "—";
  const signed = (value) => format(value, " pp");
  const heading = (title, note) => {
    const row = put(report, "div", null, "folio-rule");
    put(row, "b", title);
    put(row, "span", note);
  };
  const mast = put(report, "div", null, "folio-mast");
  put(mast, "strong", "Patel Stock Universe");
  put(mast, "span", (edition === "daily" ? "Daily edition" : "Historical archive") + " / " + asOf.slice(0, 10));
  put(report, "h1", "Portfolio study");
  const subtitle = dates[0] + " — " + dates.at(-1) + "   /   " + dates.length + " shared closes";
  put(report, "div", subtitle, "folio-range");

  const strip = put(report, "div", null, "folio-kpi");
  for (const [key, value] of [
    ["Price return", format(change)], ["Daily volatility", format(volatility)],
    ["Max drawdown", format(drawdown)], ["End value per 100", format(path.at(-1), "")],
  ]) {
    const block = put(strip, "div");
    put(block, "span", key);
    put(block, "strong", value);
  }

  heading("01 / Basket path", loss ? "Shading marks the deepest decline" : "No decline below a prior high");
  const chart = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  chart.setAttribute("viewBox", "0 0 660 162");
  chart.setAttribute("role", "img");
  chart.setAttribute("aria-label", "Basket value per 100 starting units, " + subtitle);
  report.append(chart);
  function draw(tag, props, text) {
    const elem = document.createElementNS(chart.namespaceURI, tag);
    for (const [k, v] of Object.entries(props)) elem.setAttribute(k, v);
    if (text != null) elem.textContent = text;
    chart.append(elem);
  }
  const lo = Math.min(...path), hi = Math.max(...path);
  const x = (i) => 49 + (608 * i) / (path.length - 1);
  const y = (v) => hi === lo ? 70 : 129 - (117 * (v - lo)) / (hi - lo);
  if (loss) draw("rect", {
    x: x(loss.peak), width: x(loss.trough) - x(loss.peak), y: 4, height: 132, fill: "#fbe9df",
  });
  for (const v of hi === lo ? [hi] : [hi, (hi + lo) / 2, lo]) {
    draw("line", { x1: 49, x2: 657, y1: y(v), y2: y(v), stroke: "#bfc8c4", "stroke-dasharray": "3 3" });
    draw("text", { x: 0, y: y(v) + 4 }, v.toFixed(2));
  }
  for (const [i, align] of [[0, "start"], [Math.floor(path.length / 2), "middle"], [path.length - 1, "end"]])
    draw("text", { x: x(i), y: 155, "text-anchor": align }, dates[i]);
  draw("polyline", { points: path.map((v, i) => x(i) + "," + y(v)).join(" "),
    fill: "none", stroke: "#006649", "stroke-width": 2.4, "stroke-linejoin": "round" });
  if (loss) {
    for (const i of [loss.peak, loss.trough])
      draw("circle", { cx: x(i), cy: y(path[i]), r: 3.7, fill: "#a43312" });
    put(report, "p", "Peak " + dates[loss.peak] + "   /   Low " + dates[loss.trough] +
      "   /   " + (loss.recovery == null ? "Unrecovered at window end" : "Recovered " + dates[loss.recovery]), "folio-range");
  }

  heading("02 / Holdings & attribution", "Contributions in percentage points (pp)");
  const table = put(report, "table");
  const head = put(put(table, "thead"), "tr");
  for (const col of ["Security", "Initial weight", "Return", "Volatility", "Drawdown"]) put(head, "th", col);
  const body = put(table, "tbody");
  const sources = new Map();
  for (const part of parts) {
    const holding = holdings.find((item) => item.symbol === part.symbol);
    const row = put(body, "tr");
    const id = put(row, "td");
    put(id, "b", part.symbol);
    put(id, "span", "  " + holding.name);
    put(row, "td", format(part.w * 100));
    put(row, "td", signed(part.contribution));
    put(row, "td", signed(risk?.find((item) => item.symbol === part.symbol)?.contribution));
    put(row, "td", signed(loss?.contributions.find((item) => item.symbol === part.symbol)?.points));
    const url = holding.source;
    if (!sources.has(url)) sources.set(url, []);
    sources.get(url).push(part.symbol);
  }
  put(report, "p", "The last three columns show each holding’s contribution to the basket. Volatility uses sample covariance with basket returns. Drawdown uses changes from the basket peak to its low, divided by peak value. Dashes indicate unavailable measures. Rounded figures may differ from totals.");
  heading("03 / Source notes", "Retrospective simulation");
  const links = put(report, "div", null, "folio-links");
  for (const [url, symbols] of sources) {
    const text = symbols.join(" · ") + " / ";
    if (typeof url !== "string" || !url.startsWith("https://")) {
      put(links, "div", text + "Price source unavailable");
      continue;
    }
    const version = url.match(/\/versions\/(\d+)$/);
    const label = edition === "daily"
      ? "darkmatternet · Kaggle" + (version ? " v" + version[1] : "")
      : "Yahoo Finance · archived chart";
    const source = put(links, "a", text + label + " ↗");
    source.href = url;
  }
  put(report, "p", "Buy and hold with drifting weights, no rebalancing, transaction costs or added dividend cash flows. Price adjustments may vary. Gaps or corporate actions can distort comparisons. This short historical window does not forecast future results.");
  const tail = put(report, "div", null, "folio-tail");
  put(tail, "b", "Mantra Patel");
  put(tail, "span", "Market Atlas / Compare");

  // Some browsers return from print() while their preview is still open.
  const cleanup = () => {
    report.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  document.getElementById(report.id)?.remove();
  document.body.append(report);
  window.addEventListener("afterprint", cleanup, { once: true });
  try {
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}

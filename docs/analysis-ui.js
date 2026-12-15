const allocations = new Map();
function renderBasket() {
  const host = $("basket");
  resetPortfolioActions();
  host.replaceChildren();
  const items = [...pinned];
  const picker = $("addHolding");
  picker.disabled = pinned.size >= 4;
  picker.replaceChildren(new Option(picker.disabled ? "Four stocks selected" : "+ Add stock", ""));
  if (!picker.disabled) {
    for (const r of data) {
      if (!pinned.has(r)) picker.add(new Option(r.symbol + " · " + r.name, r.symbol));
    }
  }
  picker.onchange = () => {
    const row = data.find((r) => r.symbol === picker.value);
    if (!row || pinned.has(row) || pinned.size >= 4) return;
    pinned.add(row);
    compare();
    detail();
  };
  if (!items.length) return;
  host.append(
    el("div", "02 / HISTORICAL EXPERIMENT", "label"),
    el("h3", "What if you held these together?"),
    el(
      "p",
      "Adjust relative weights. Each path starts at 100 on the first shared close.",
    ),
  );
  const result = el("div");
  const inputs = [];
  function recalculate() {
    resetPortfolioActions();
    result.replaceChildren();
    const values = inputs.map((input) => input.valueAsNumber);
    const model = basket(items, values);
    if (!model) {
      const missing = items.filter((r,i)=>values[i]>0 && !r.bars).map(r=>r.symbol);
      result.append(
        el(
          "p",
          values.every((v) => v === 0)
            ? "Set at least one positive weight."
            : missing.length
              ? "Missing price history · "+missing.join(", ")+". Set these weights to zero or remove the stocks."
              : "The selected stocks need at least five matching closes. Review the holdings.",
        ),
      );
      return;
    }
    showPortfolioActions(items, values);
    const { dates, path, parts, volatility, drawdown, change } = model;
    result.append(
      el(
        "small",
        dates[0] +
          " → " +
          dates.at(-1) +
          " · " +
          (dates.length - 1) +
          " daily returns",
      ),
    );
    if (!archived) {
      renderBenchmark(result, model, data);
    } else {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 520 145");
      svg.setAttribute("role", "img");
      svg.setAttribute(
        "aria-label",
        "Weighted basket path from a starting value of 100",
      );
      const lo = Math.min(...path),
        hi = Math.max(...path);
      const y = (v) => (hi === lo ? 70 : 120 - (105 * (v - lo)) / (hi - lo));
      const coords = path
        .map((v, i) => [10 + (437 * i) / (path.length - 1), y(v)].join(","))
        .join(" ");
      svg.innerHTML =
        '<line x1="10" x2="450" y1="' +
        y(100) +
        '" y2="' +
        y(100) +
        '" stroke="#7083a8" stroke-dasharray="3 5"/><polyline points="' +
        coords +
        '" stroke="#96ffe1" fill="none" stroke-width="2"/><text x="457" y="' +
        (y(path.at(-1)) + 4) +
        '" fill="#96ffe1" font-size="13">' +
        path.at(-1).toFixed(2) +
        "</text>";
      result.append(svg);
    }
    result.append(el("h3", "Basket statistics"));
    const grid = el("div", null, "stats");
    for (const [label, value] of [
      ["Price return", change],
      ["Max drawdown", drawdown],
      ["Daily volatility", volatility],
      ["Largest initial weight", 100 * Math.max(...parts.map((p) => p.w))],
    ]) {
      const cell = el("div");
      cell.append(el("small", label), el("b", pct(value)));
      grid.append(cell);
    }
    result.append(grid);
    renderDrawdowns(result, model);
    result.append(el("h3", "Contribution to return"));
    for (const p of parts) {
      const line = el("div", null, "line");
      line.append(
        el("span", p.symbol + " · " + (p.w * 100).toFixed(1) + "% weight"),
        el(
          "span",
          p.contribution.toFixed(2) + " pp",
          p.contribution >= 0 ? "mint" : "violet",
        ),
      );
      result.append(line);
    }
    result.append(
      el(
        "small",
        "Retrospective buy and hold · No rebalancing, fees or dividend cash flows. Changing the holdings can change the common window.",
      ),
    );
    renderRisk(result, model);
  }
  for (const r of items) {
    const label = el("label", r.symbol, "line");
    const input = el("input");
    input.type = "range";
    input.min = 0;
    input.max = 100;
    input.value = allocations.get(r.symbol) ?? 50;
    const out = el("output", input.value);
    input.oninput = () => {
      allocations.set(r.symbol, input.valueAsNumber);
      out.value = input.value;
      recalculate();
    };
    inputs.push(input);
    label.append(input, out);
    host.append(label);
  }
  host.append(
    button("Equal weights", () => {
      for (const r of items) allocations.delete(r.symbol);
      renderBasket();
    }),
    result,
  );
  recalculate();
}
function renderPeers(d, r) {
  const panel = el("div", null, "peer");
  const stats = sectorStats.get(r);
  if (!stats || !rankedMetrics.some(k => stats[k])) return;
  panel.append(el("div", "Sector percentile · 0 to 100", "label"),
    el("h3", r.sector), el("p", "Select a row for the peer counts. Higher means a larger value, including risk."));
  for (const k of rankedMetrics) {
    const group = stats[k];
    const row = el("details");
    row.dataset.metric = k;
    const head = el("summary");
    const scale = el("span", null, "rankScale");
    scale.setAttribute("aria-hidden", "true");
    head.append(el("span", fields[k]), scale,
      el("b", group ? group.rank.toFixed(1) : "—"));
    row.append(head);
    if (group) {
      scale.style.setProperty("--rank", group.rank + "%");
      scale.append(el("i"));
      const value = v => k === "cash" ? compact(v) : pct(v);
      row.append(el("p", r.symbol + " " + value(r[k]) + " · Median " + value(group.median)),
        el("p", group.n + " peers · " + group.lower + " below · " +
          group.tied + " tied · " + group.higher + " above"));
    } else {
      row.append(el("p", num(r[k]) ? "Fewer than five covered peers." : "Company value unavailable."));
    }
    panel.append(row);
  }
  panel.append(el("p", "All other covered listings in this sector, including separate share classes. Each tie counts half. Annual reporting periods can differ."));
  d.append(panel);
}
let replayTimer = null;
function pauseReplay() {
  clearInterval(replayTimer);
  replayTimer = null;
  $("play").textContent = "▷ Replay";
}
function initReplay() {
  const dates = [
    ...new Set(data.flatMap((r) => r.bars?.map((b) => b[0]) || [])),
  ]
    .sort()
    .slice(-10);
  const slider = $("time");
  slider.max = dates.length - 1;
  slider.value = slider.max;
  function refresh() {
    const date = dates[slider.valueAsNumber];
    $("date").value = date;
    const prior = slider.value !== slider.max;
    $("axis").disabled = prior;
    $("replayInfo").hidden = !prior;
    $("plane").dataset.date = prior ? date : "";
    draw();
  }
  slider.oninput = () => {
    pauseReplay();
    refresh();
  };
  $("play").onclick = () => {
    if (replayTimer) {
      pauseReplay();
      return;
    }
    if (slider.value === slider.max) slider.value = 0;
    refresh();
    $("play").textContent = "Ⅱ Pause";
    replayTimer = setInterval(() => {
      slider.valueAsNumber++;
      refresh();
      if (slider.value === slider.max) pauseReplay();
    }, 950);
  };
  $("latest").onclick = () => {
    pauseReplay();
    slider.value = slider.max;
    refresh();
  };
  refresh();
}

function renderRisk(host, { risk, dates, parts, volatility }) {
  const section = el("section", null, "risk-panel");
  host.append(section);
  section.append(
    el("div", "03 / RISK DECOMPOSITION", "label"),
    el("h3", "Which holdings moved together?"),
  );
  if (!risk) {
    section.append(
      el(
        "p",
        parts.length < 2
          ? "Give at least two holdings a positive weight to compare their daily moves."
          : "At least eight matching daily returns are needed. This basket has " +
              (dates.length - 1) +
              ".",
      ),
    );
    return;
  }
  section.append(
    el(
      "p",
      "Correlation of daily returns over " +
        (dates.length - 1) +
        " sessions. +1 indicates moves in the same direction and −1 indicates opposite moves. Short samples can change sharply.",
    ),
  );
  const grid = el("table", null, "correlation");
  grid.setAttribute("aria-label", "Daily return correlations");
  const head = el("tr");
  head.append(el("th", "Pair"));
  for (const r of risk) head.append(el("th", r.symbol));
  grid.append(head);
  let undefinedCell = false;
  for (const r of risk) {
    const tr = el("tr");
    tr.append(el("th", r.symbol));
    r.correlations.forEach((value, j) => {
      const td = el("td", value === null ? "—" : value.toFixed(2));
      if (value === null) undefinedCell = true;
      else if (r.symbol !== risk[j].symbol) {
        td.style.backgroundColor =
          "rgba(" +
          (value >= 0 ? "54,178,155" : "137,100,226") +
          "," +
          (0.12 + 0.48 * Math.abs(value)) +
          ")";
      }
      td.title = r.symbol + " × " + risk[j].symbol;
      tr.append(td);
    });
    grid.append(tr);
  }
  const scroll = el("div", null, "scroll");
  scroll.append(grid);
  section.append(scroll);
  if (undefinedCell)
    section.append(
      el("small", "A constant return series has no defined correlation."),
    );
  section.append(el("h3", "Contribution to daily volatility"));
  if (risk.some((r) => r.contribution === null)) {
    section.append(
      el(
        "p",
        "The basket has essentially no variation. Individual contributions are undefined.",
      ),
    );
    return;
  }
  const max = Math.max(...risk.map((r) => Math.abs(r.contribution)));
  for (const r of risk) {
    const row = el("div", null, "risk-row");
    const rail = el("div", null, "risk-rail");
    const bar = el("div");
    bar.style.width = (50 * Math.abs(r.contribution)) / max + "%";
    bar.className = r.contribution >= 0 ? "increase" : "offset";
    rail.append(bar);
    row.append(
      el("span", r.symbol),
      rail,
      el(
        "span",
        (r.contribution > 0 ? "+" : "") + r.contribution.toFixed(3) + " pp",
      ),
    );
    section.append(row);
  }
  section.append(
    el(
      "small",
      "Together these contributions total " +
        volatility.toFixed(3) +
        " percentage points before rounding. A negative value offset some movement in this sample.",
    ),
  );
  const details = el("details");
  details.append(
    el("summary", "Inspect the calculation"),
    el(
      "p",
      "Daily contribution equals each holding’s change in value divided by the prior basket value. We divide its sample covariance with the basket return by basket volatility. This captures changing weights between sessions. The matrix above uses Pearson correlation of individual daily returns.",
    ),
  );
  section.append(details);
}

function renderDrawdowns(host, { episodes, dates, path }) {
  const panel = el("section", null, "drawdowns");
  host.append(panel);
  const head = el("div", null, "dd-head");
  head.append(el("h3", "Inside the drawdown"));
  panel.append(head);
  if (!episodes.length) {
    panel.append(el("p", "No decline below a prior closing high in this window."));
    return;
  }
  const picker = el("select");
  picker.setAttribute("aria-label", "Drawdown ranked by depth");
  episodes.forEach((e, i) =>
    picker.add(new Option((i + 1) + "  /  " + pct(e.depth) + "  ·  " + dates[e.trough], i)),
  );
  head.append(picker);
  const plot = el("div", null, "dd-plot");
  const report = el("div");
  report.setAttribute("aria-live", "polite");
  panel.append(plot, report);
  let high = path[0];
  const losses = path.map((value) => {
    high = Math.max(high, value);
    return 100 * (value / high - 1);
  });
  const x = (i) => (i * 596) / (path.length - 1) + 2;
  const y = (loss) => 9 + (loss * 86) / episodes[0].depth;
  function show() {
    const { peak, trough, recovery, contributions, depth } = episodes[picker.selectedIndex];
    const end = recovery ?? path.length - 1;
    const line = (a, b) => losses.slice(a, b + 1).map((loss, i) => x(i + a) + "," + y(loss)).join(" ");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 600 106");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Decline from each prior high. Selected low " + pct(depth) + " on " + dates[trough]);
    svg.innerHTML = `<path d="M2 9H598 M2 52H598 M2 95H598" stroke="var(--line)" stroke-dasharray="3 4"/>
      <polygon points="${line(0, path.length - 1)} 598,9" fill="var(--fade)" opacity=".13"/>
      <polygon points="${line(peak, end)} ${x(end)},9" fill="var(--violet)" opacity=".22"/>
      <polyline points="${line(0,path.length-1)}" fill="none" stroke="var(--fade)" stroke-width="1.5"/>
      <polyline points="${line(peak,trough)}" fill="none" stroke="var(--violet)" stroke-width="3"/>
      <polyline points="${line(trough,end)}" fill="none" stroke="var(--mint)" stroke-width="2"/>
      <circle cx="${x(trough)}" cy="${y(depth)}" r="4" fill="var(--gold,#daff53)"/>`;
    plot.replaceChildren(svg);
    const timeline = el("div", null, "dd-dates");
    for (const [label, value] of [["Peak", dates[peak]], ["Low", dates[trough]], ["Recovered", dates[recovery] ?? "Still below"]]) {
      const cell = el("div");
      cell.append(el("small", label), el("strong", value));
      timeline.append(cell);
    }
    report.replaceChildren(timeline);
    report.append(el("p", pct(depth) + " over " + (trough - peak) +
      ((trough - peak) === 1 ? " interval. " : " intervals. ") + (recovery == null ? "Below the peak through " + dates.at(-1) + "." :
      "Back to the peak " + (recovery - trough) + ((recovery - trough) === 1 ? " interval after the low." : " intervals after the low."))));
    const scale = Math.max(...contributions.map((c) => Math.abs(c.points)));
    for (const {symbol, points} of [...contributions].sort((a,b) => a.points - b.points)) {
      const row = el("div", null, "dd-holding");
      const rail = el("div", null, "risk-rail");
      const bar = el("div", null, points < 0 ? "offset" : "increase");
      bar.style.width = 50 * Math.abs(points) / scale + "%";
      rail.append(bar);
      row.append(el("span", symbol), rail, el("span", (points > 0 ? "+" : "") + points.toFixed(2) + " pp"));
      report.append(row);
    }
    report.append(el("small", "Each holding’s change from peak to low, divided by the basket’s peak value. Positive contributions offset losses. Values in percentage points."));
  }
  picker.onchange = show;
  show();
}

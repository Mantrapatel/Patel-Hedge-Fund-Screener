function chart(r, cohort = data) {
  const host = el("section", null, "study");
  const bar = el("div", null, "line");
  const label = el("span", "SESSION LENS", "label");
  const range = el("select");
  range.setAttribute("aria-label", "Chart window");
  const lengths = [
    ...new Set([5, 10, 20, r.bars.length].filter((n) => n <= r.bars.length)),
  ].sort((a, b) => a - b);
  for (const n of lengths) range.add(new Option(n + " closes", String(n)));
  range.value = String(r.bars.length);
  bar.append(label, range);
  const controls = el("div", null, "controls");
  const stage = el("div", null, "study-stage");
  const stamp = el("div", null, "line");
  const slide = el("input");
  slide.type = "range";
  slide.min = "0";
  slide.setAttribute("aria-label", "Inspect completed session");
  const readout = el("div", null, "study-readout");
  readout.setAttribute("aria-live", "polite");
  const explainer = el("small");
  const roster = el("details");
  const price = button("Price + SMA5", () => render(false));
  const peers = button("Sector range", () => render(true));
  controls.append(price, peers);
  host.append(bar, controls, stage, stamp, slide, readout, explainer, roster);
  let relative = false,
    study;
  function render(compare) {
    study = sessionStudy(cohort, r, Number(range.value));
    const { points, enough } = study;
    relative = compare && enough;
    peers.disabled = !enough;
    price.setAttribute("aria-pressed", !relative);
    peers.setAttribute("aria-pressed", relative);
    slide.max = String(points.length - 1);
    slide.value = slide.max;
    const values = points
      .flatMap((p) =>
        relative ? [p.move, p.upper, p.lower] : [p.close, p.sma],
      )
      .filter(Number.isFinite);
    const min = Math.min(...values),
      max = Math.max(...values);
    const x = (i) => 8 + (304 * i) / (points.length - 1);
    const y = (v) => (max === min ? 66 : 119 - ((v - min) / (max - min)) * 106);
    const path = (key) =>
      points
        .map((p, i) => (p[key] === null ? null : x(i) + "," + y(p[key])))
        .filter(Boolean);
    const coordinates = path(relative ? "move" : "close").join(" ");
    const secondary = path(relative ? "median" : "sma");
    const band = relative
      ? '<polygon fill="#ad99ff30" points="' +
        path("upper").concat(path("lower").reverse()).join(" ") +
        '"/>'
      : '<polygon fill="url(#wash)" points="8,130 ' +
        coordinates +
        ' 312,130"/>';
    const line =
      secondary.length === 1
        ? '<circle cx="312" cy="' +
          y(points.at(-1).sma) +
          '" r="2" fill="#ffd792"/>'
        : '<polyline fill="none" stroke="' +
          (relative ? "#c6abff" : "#ffd792") +
          '" stroke-linecap="round" stroke-dasharray="' +
          (relative ? "5 4" : "1 5") +
          '" stroke-width="2.2" points="' +
          secondary.join(" ") +
          '"/>';
    stage.innerHTML =
      '<svg class="chart" role="img" viewBox="0 0 320 132"><defs><linearGradient id="wash" x2="0" y2="1"><stop stop-color="#65ffce" stop-opacity=".27"/><stop offset="1" stop-color="#65ffce" stop-opacity="0"/></linearGradient></defs><path d="M8 13H312M8 66H312M8 119H312" stroke="#233449" stroke-dasharray="2 4"/>' +
      band +
      line +
      '<polyline fill="none" stroke="#87fada" stroke-width="2" points="' +
      coordinates +
      '"/><line class="cursor" y1="3" y2="129" stroke="#e8faff" stroke-dasharray="2 3"/><circle class="dot" r="4" stroke="#96ffe1" stroke-width="2" fill="#0d1828"/></svg>';
    const svg = stage.firstChild;
    svg.setAttribute(
      "aria-label",
      r.symbol +
        (relative
          ? " return against sector median and middle half of peer returns"
          : " price with dotted SMA5"),
    );
    const cursor = svg.querySelector(".cursor"),
      dot = svg.querySelector(".dot");
    stamp.replaceChildren(
      el("small", points[0].date),
      el("small", points.at(-1).date),
    );
    function inspect(index) {
      const p = points[index];
      slide.value = String(index);
      cursor.setAttribute("x1", x(index));
      cursor.setAttribute("x2", x(index));
      dot.setAttribute("cx", x(index));
      dot.setAttribute("cy", y(relative ? p.move : p.close));
      const text = relative
        ? r.symbol + " " + pct(p.move) + " · Median " + pct(p.median)
        : "Close " +
          money(p.close) +
          " · SMA5 " +
          (p.sma === null ? "warming up" : money(p.sma));
      const note = relative
        ? (p.move - p.median).toFixed(2) +
          " pp versus peers since " +
          points[0].date
        : pct(p.move) + " since " + points[0].date;
      readout.replaceChildren(
        el("small", p.date),
        el("strong", text),
        el("small", note),
      );
      slide.setAttribute("aria-valuetext", p.date + " " + text);
    }
    function pointer(e) {
      const rect = svg.getBoundingClientRect();
      inspect(
        Math.min(
          points.length - 1,
          Math.max(
            0,
            Math.round(
              ((((e.clientX - rect.left) * 320) / rect.width - 8) / 304) *
                (points.length - 1),
            ),
          ),
        ),
      );
    }
    svg.onpointermove = pointer;
    svg.onpointerdown = pointer;
    slide.oninput = () => inspect(slide.valueAsNumber);
    inspect(points.length - 1);
    explainer.textContent = relative
      ? "Violet shows the middle 50% of " +
        study.peers.length +
        " sector peers. The dashed line marks their median return. Each series starts at 0%."
      : enough
        ? "Drag to inspect a close. The dotted gold line averages the last five completed closes."
        : "Sector range needs five other securities with matching dates. Found " +
          study.peers.length +
          ".";
    roster.hidden = !relative;
    roster.open = false;
    roster.replaceChildren(
      el("summary", "Inspect peer group (" + study.peers.length + ")"),
      el("p", study.peers.sort().join(" · ")),
    );
  }
  range.onchange = () => render(relative);
  render(false);
  return host;
}

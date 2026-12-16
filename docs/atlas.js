"use strict";
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
function button(label, fn, pressed) {
  const b = el("button", label);
  b.onclick = fn;
  if (pressed !== undefined) b.setAttribute("aria-pressed", pressed);
  return b;
}
function link(label, url) {
  const n = el("a", label + " ↗");
  if (/^https:\/\//.test(url)) {
    n.href = url;
    n.target = "_blank";
    n.rel = "noopener noreferrer";
  }
  return n;
}
const num = Number.isFinite;
const pct = (v) => (num(v) ? (v > 0 ? "+" : "") + v.toFixed(2) + "%" : "—");
const money = (v) =>
  num(v)
    ? v.toLocaleString("en-US", { style: "currency", currency: "USD" })
    : "—";
const compact = (v) =>
  num(v)
    ? v.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        notation: "compact",
        maximumFractionDigits: 2,
      })
    : "—";
const fields = {
  symbol: "Symbol",
  close: "Close",
  move: "4 sessions",
  gap: "SMA5 gap",
  margin: "Net margin",
  vol: "Daily vol.",
  draw: "Drawdown",
  cash: "Op. cash",
  profit: "Net income",
  revenue: "Revenue",
  eps: "Diluted EPS",
  assets: "Assets",
  end: "FY end",
  filed: "10-K filed",
};
const format = (r, k) =>
  ["cash", "profit", "revenue", "assets"].includes(k)
    ? compact(r[k])
    : ["eps", "close"].includes(k)
      ? money(r[k])
      : ["symbol", "end", "filed"].includes(k)
        ? r[k] || "—"
        : pct(r[k]);
let data = [],
  rows = [],
  current,
  mode = "map",
  sort = "symbol",
  direction = 1,
  page = 0,
  points = [],
  savedOnly = false;
const saved = new Set(),
  pinned = new Set();
const filters = ["query", "sector", "finance", "trend", "news"];
function activeFilters() {
  return Object.fromEntries(filters.map(k=>[k,$(k).value.trim()]));
}
function activeMatcher() {
  const controls = activeFilters(), watch = savedOnly ? saved : null;
  return r=>matchesScreen(r,controls,watch,archived);
}
function matchesScreen(r,controls,watch,archive) {
  const {finance:f, trend:t, news:n, sector} = controls;
  const q = controls.query.toLowerCase();
  return (
    (r.symbol + " " + r.name).toLowerCase().includes(q) &&
    (!sector || r.sector === sector) &&
    (!watch || watch.has(r.symbol)) &&
    (!f ||
      {
        profit: r.profit > 0,
        margin: r.margin >= 20,
        loss: r.profit < 0,
        cash: r.cash > 0,
      }[f]) &&
    (!t ||
      {
        priced: !!r.bars,
        unpriced: !r.bars,
        above: r.gap > 0,
        below: r.gap < 0,
        gain: r.move > 0,
        low: num(r.vol) && r.vol < 2,
      }[t]) &&
    (!n ||
      (n === "has"
        ? archive
          ? r.news.length
          : r.filings.length
        : n === "posts" ? !!r.room : r.news.some((s) => s.tone === n)))
  );
}
function select(r, focus = true) {
  current = r;
  if (mode !== "test") experiment(current, false);
  draw();
  detail();
  chips();
  if (mode === "list") table();
  if (mode === "test") {
    experiment(current);
    if (focus && innerWidth <= 1000) $("testView").scrollIntoView();
    return;
  }
  if (focus && innerWidth <= 1000)
    $("detail").scrollIntoView({ block: "start" });
}
function screenBase() {
  const target = data.find(r => r.symbol === $("query").value.trim().toUpperCase());
  return (target ? [target] : data).filter(activeMatcher());
}
function update() {
  rows = screenDesk.filter(screenBase());
  order();
  page = 0;
  const exact = rows.find(
    (r) => r.symbol === $("query").value.trim().toUpperCase(),
  );
  current = exact || (rows.includes(current) ? current : rows[0]);
  renderPriceGaps();
  const measured = rows.filter((r) => num(r.gap));
  const above = measured.filter((r) => r.gap > 0).length;
  $("metrics").replaceChildren();
  for (const [label, value] of [
    ["MATCHES", rows.length],
    [
      "ABOVE SMA5",
      measured.length ? Math.round((100 * above) / measured.length) + "%" : "—",
    ],
    ["NET MARGINS", rows.filter((r) => num(r.margin)).length],
    [
      archived ? "WITH NEWS" : "SEC ACTIVITY",
      rows.filter((r) => (archived ? r.news.length : r.filings.length)).length,
    ],
  ]) {
    const d = el("div", label);
    d.append(el("b", value));
    $("metrics").append(d);
  }
  $("metrics").title =
    "Above SMA5 uses " +
    measured.length +
    " securities with valid five-session averages.";
  $("saved").setAttribute("aria-pressed", savedOnly);
  $("saved").textContent = "☆ Watchlist (" + saved.size + ")";
  view(mode);
  detail();
  chips();
}
function chips() {
  $("matches").textContent = rows.length
    ? "EXPLORE / " + rows.length + " MATCHES · 4-SESSION RETURN"
    : "NO MATCHES · RESET FILTERS TO START OVER";
  const box = $("chips");
  box.replaceChildren();
  const group = rows.slice(0, 12);
  if (current && !group.includes(current)) group.unshift(current);
  for (const r of group) {
    const b = button(r.symbol, () => select(r), current === r);
    b.append(
      el("span", pct(r.move), r.move > 0 ? "mint" : r.move < 0 ? "violet" : ""),
    );
    box.append(b);
  }
}
function view(v) {
  if (v !== "map") pauseReplay();
  mode = v;
  for (const id of ["map", "list", "compare", "test"]) {
    $(id + "Nav").setAttribute("aria-pressed", v === id);
    $(id + "View").hidden = v !== id;
  }
  if (v === "map") draw();
  if (v === "list") table();
  if (v === "compare") compare();
  experiment(current, v === "test");
}
function draw() {
  if (mode !== "map" || $("app").hidden) return;
  const canvas = $("map"),
    ctx = canvas.getContext("2d"),
    w = canvas.clientWidth,
    h = canvas.clientHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  const date = $("plane").dataset.date;
  const k = date ? "gap" : $("axis").value;
  $("axisTitle").textContent =
    "Momentum × " +
    { margin: "net margin", vol: "volatility", gap: "SMA5 gap" }[k];
  const positions = new Map(
    rows.map((r) => [r, date ? datedPosition(r, date) : r]),
  );
  const plot = rows.filter(
    (r) => num(positions.get(r)?.move) && num(positions.get(r)?.[k]),
  );
  $("coverage").textContent =
    plot.length +
    " plotted · " +
    (rows.length - plot.length) +
    " missing inputs";
  $("empty").hidden = !!plot.length;
  $("empty").textContent = rows.length
    ? "Missing paired values. Try another axis or open Screener."
    : "No matches. Reset the filters.";
  $("tip").hidden = true;
  const palette = getComputedStyle(canvas);
  const token = (name, fallback) => palette.getPropertyValue(name).trim() || fallback;
  const ground = token("--bg", "#10161b"),
    ink = token("--ink", "#e5eced"),
    dim = token("--muted", "#adbec2"),
    grid = token("--line", "#2a363d"),
    up = token("--mint", "#71e6c3"),
    down = token("--violet", "#ff8868"),
    focus = token("--gold", "#daff53");
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, w, h);
  points = [];
  if (!plot.length || w < 120 || h < 150) {
    canvas.setAttribute("aria-label", $("coverage").textContent);
    return;
  }

  const small = w < 500;
  const left = small ? 43 : 53, right = w - (small ? 12 : 24);
  const top = small ? 56 : 69, bottom = h - 30;
  const width = right - left;
  const mono = 'ui-monospace, "SFMono-Regular", Consolas, monospace';
  // Focus resolution near the median while keeping extreme values in view.
  // Both the ticks and markers use the same monotone transform.
  function scale(key, start, end, softness) {
    const values = plot.map((r) => positions.get(r)[key]).sort((a, b) => a - b);
    const center = values[Math.floor(values.length / 2)];
    const transform = (v) => Math.asinh((v - center) / softness);
    const low = transform(Math.min(key === "vol" ? 0 : -1, values[0]));
    const high = transform(Math.max(1, values.at(-1)));
    return (v) => start + ((transform(v) - low) / (high - low)) * (end - start);
  }
  const x = scale("move", left + 8, right - 8, 2.5);
  const y = scale(k, bottom - 9, top + 10, { margin: 7, gap: 1.5, vol: 1 }[k]);
  points = plot.map((r) => {
    const pos = positions.get(r);
    return {
      r, pos, k, a: x(pos.move), b: y(pos[k]),
      color: pos.gap > 0 ? up : pos.gap < 0 ? down : ink,
    };
  });
  const active = points.find((p) => p.r === current);
  function line(a, b, c, d, color) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(a, b);
    ctx.lineTo(c, d);
    ctx.stroke();
  }
  function text(label, a, b, color, align = "left", font = "11px") {
    ctx.font = font + " " + mono;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(label, a, b);
  }
  function circle(a, b, radius, fill, stroke) {
    ctx.beginPath();
    ctx.arc(a, b, radius, 0, 2 * Math.PI);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  // One count per marker. Equal screen bins have variable return widths.
  const bins = Array(Math.max(8, Math.floor(width / (small ? 7 : 9)))).fill(0);
  const step = width / bins.length;
  const bin = (p) => Math.floor((p.a - left) / step);
  for (const p of points) bins[bin(p)]++;
  const peak = Math.max(...bins);
  text(small ? "RETURN COUNTS" : "4-SESSION RETURN  /  COUNT BY COLUMN", left, 15, dim);
  if (width > 203) text("ASINH AXES", right, 15, dim, "right");
  canvas.setAttribute("aria-label",
    $("axisTitle").textContent + ". " + $("coverage").textContent +
    ". The histogram counts companies per column. Axis spacing expands near each median. " +
    "Use Screener for keyboard access to all companies.");
  for (const [i, n] of bins.entries()) {
    ctx.fillStyle = active && i === bin(active) ? focus : dim;
    const height = Math.ceil(((top - 28) * n) / peak);
    ctx.globalAlpha = active && i === bin(active) ? 1 : 0.56;
    ctx.fillRect(left + i * step, top - 5 - height, step - 2, height);
  }
  ctx.globalAlpha = 1;
  for (const edge of [top, bottom]) line(left, edge + 0.5, right, edge + 0.5, grid);
  for (const horizontal of [true, false]) {
    const labels = [];
    const values = [0, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 1, 2, 3, 4, 8, 15, 30, 40, 0.5];
    for (const v of values.flatMap((n) => n ? [n, -n] : [0])) {
      const a = Math.floor(horizontal ? x(v) : y(v)) + 0.5;
      if (a < (horizontal ? left : top + 2) || a > (horizontal ? right : bottom - 2) ||
          labels.some((p) => Math.abs(p - a) < (horizontal ? 45 : 25))) continue;
      labels.push(a);
      const color = v === 0 ? dim : grid;
      if (!v) ctx.setLineDash([2, 4]);
      if (horizontal) {
        line(a, top, a, bottom, color);
        text(v + "%", Math.min(a, w - 19), h - 11, v ? dim : ink, "center");
      } else {
        line(left, a, right, a, color);
        text(v + "%", left - 8, a + 3, v ? dim : ink, "right");
      }
      ctx.setLineDash([]);
    }
  }
  const radius = small ? 2 : 3;
  for (const { a, b, color } of points)
    circle(a, b, radius, color === ink ? ground : color, color === ink ? ink : ground);

  const tags = [];
  function tag(p, selected) {
    const { a, b, r, pos } = p;
    const space = Math.max(right - a, a - left) - 17;
    const label = r.symbol + (selected && space >= 122 ? "  " + pct(pos.move) : "");
    ctx.font = "bold 11px " + mono;
    const tw = Math.ceil(ctx.measureText(label).width) + 14;
    const options = [];
    for (const side of [1, -1]) {
      for (const rise of [-32, 10, -11]) {
        const l = side === 1 ? a + 17 : a - tw - 17, t = b + rise;
        if (l < left || l + tw > right || t < top || t + 22 > bottom) continue;
        if (tags.some((s) => l < s.l + s.tw + 4 && l + tw + 4 > s.l && Math.abs(t - s.t) < 26)) continue;
        const hits = points.filter((q) => q.a > l - 4 && q.a < l + tw + 4 && q.b > t - 4 && q.b < t + 26).length;
        options.push({ l, t, tw, hits, side });
      }
    }
    const best = options.sort((a, b) => a.hits - b.hits)[0];
    if (!best || (!selected && best.hits)) {
      if (selected) {
        circle(a, b, 8, ground, focus);
        circle(a, b, 4, focus);
      }
      return;
    }
    const { l, t, side } = best;
    tags.push({ ...best, p });
    const color = selected ? focus : dim;
    line(a, b, side === 1 ? l : l + tw, t + 11, color);
    ctx.fillStyle = selected ? focus : ground;
    ctx.fillRect(l, t, tw, 22);
    text(label, l + 7, t + 15, selected ? ground : ink, "left", "bold 11px");
    circle(a, b, selected ? 8 : 5, ground, selected ? focus : p.color);
    circle(a, b, selected ? 4 : 2.5, selected ? focus : p.color);
  }
  if (active) {
    ctx.setLineDash([3, 4]);
    ctx.globalAlpha = 0.64;
    line(active.a, top, active.a, bottom, focus);
    line(left, active.b, right, active.b, focus);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    tag(active, true);
  }
  if (!date && !small) {
    const extrema = new Set();
    for (const key of ["a", "b"]) {
      const ordered = [...points].sort((a, b) => a[key] - b[key]);
      extrema.add(ordered[0]);
      extrema.add(ordered.at(-1));
    }
    for (const p of extrema) if (p !== active) tag(p, false);
  }
  for (const { p, l, t, tw } of tags) p.tag = { l, t, tw };
}
function hit(event) {
  const rect = $("map").getBoundingClientRect();
  const x = event.clientX - rect.left,
    y = event.clientY - rect.top;
  let best = null,
    dist = 17;
  for (const p of points) {
    const box = p.tag;
    if (box && x >= box.l && x <= box.l + box.tw && y >= box.t && y <= box.t + 22)
      return p;
    const d = Math.hypot(p.a - x, p.b - y);
    if (d < dist) {
      best = p;
      dist = d;
    }
  }
  return best;
}
$("map").onpointermove = (e) => {
  const p = hit(e),
    tip = $("tip");
  tip.hidden = !p;
  if (!p) return;
  tip.textContent =
    p.r.symbol + " · 4-session " + pct(p.pos.move) + " · " +
    { margin: "Margin", vol: "Volatility", gap: "SMA5 gap" }[p.k] + " " + pct(p.pos[p.k]);
  tip.style.maxWidth = Math.min(270, $("map").clientWidth) + "px";
  tip.style.left =
    Math.max(0, Math.min(p.a + 12, $("map").clientWidth - tip.offsetWidth)) + "px";
  tip.style.top = Math.max(0, p.b - tip.offsetHeight - 10) + "px";
};
$("map").onpointerleave = () => ($("tip").hidden = true);
$("map").onclick = (e) => {
  const p = hit(e);
  if (p) select(p.r);
};
function priceGapReason(row) {
  if (row.bars) return "";
  if (row.missing === "Issuer name or ticker mismatch")
    return "Issuer or ticker could not be matched.";
  if (row.missing === "No valid closes in 60 sessions")
    return "No valid closes in the source’s 60 sessions through " + edition.asOf + ".";
  if (row.missing === "No valid close on market date")
    return "No valid close on " + edition.asOf + " despite earlier data in the 60-session window.";
  if (row.missing === "Short consecutive history" && Number.isInteger(row.consecutiveCloses) &&
      row.consecutiveCloses > 0 && row.consecutiveCloses < 5)
    return row.consecutiveCloses + " of 5 required consecutive closes through " + edition.asOf + ".";
  if (row.missing === "Fewer than five consecutive closes ending on the market date")
    return "Fewer than five consecutive valid closes through " + edition.asOf + ".";
  return "Comparable closing history unavailable.";
}
function renderPriceGaps() {
  const panel = $("priceGaps"), list = panel.querySelector("div");
  const gaps = archived ? [] : rows.filter(r=>!r.bars);
  list.replaceChildren();
  panel.hidden = !gaps.length;
  const heading = panel.querySelector("summary");
  heading.textContent = "";
  if (!gaps.length) {
    panel.open = false;
    return;
  }
  heading.textContent = "Price history unavailable for "+gaps.length+" of "+rows.length+
    " matches · "+edition.asOf;
  for (const row of gaps) {
    const line = el("div",null,"gapLine");
    const open = button(row.symbol,()=>{
      panel.open = false;
      select(row,false);
      $("detail").focus();
    });
    open.setAttribute("aria-label","Inspect "+row.symbol+" · "+row.name);
    const ref = screenHistory.priorReference(row);
    line.append(open,el("span",priceGapReason(row)),
      el("small",ref ? "Prior snapshot · "+ref.asOf : "No earlier chart linked"));
    list.append(line);
  }
  list.append(link("Price dataset",edition.sources.prices.url));
}
function detail() {
  const d = $("detail"),
    r = current;
  d.replaceChildren();
  if (!r) {
    d.append(
      el("h2", "No selection"),
      el("p", data.some(item => item.symbol === $("query").value.trim().toUpperCase())
        ? $("query").value.trim().toUpperCase() + " is excluded by the active filters."
        : "Change a filter to explore another company."),
    );
    return;
  }
  const top = el("div", null, "line");
  const save = button(
    saved.has(r.symbol) ? "★ Saved" : "☆ Save",
    () => {
      saved.has(r.symbol) ? saved.delete(r.symbol) : saved.add(r.symbol);
      let failed = false;
      try {
        localStorage.setItem("phf-watch", JSON.stringify([...saved]));
      } catch {
        failed = true;
      }
      update();
      if (failed) d.append(el("p", "Watchlist available for this visit only."));
    },
    saved.has(r.symbol),
  );
  const pin = button(
    pinned.has(r) ? "Remove" : "＋ Compare",
    () => {
      if (pinned.has(r)) pinned.delete(r);
      else if (pinned.size < 4) pinned.add(r);
      compare();
      detail();
    },
    pinned.has(r),
  );
  if (!pinned.has(r) && pinned.size >= 4) {
    pin.disabled = true;
    pin.textContent = "4 pinned";
  }
  top.append(el("h2", r.symbol), save, pin);
  d.append(el("div", r.sector.toUpperCase(), "label"), top, el("p", r.name));
  if (r.bars) {
    const price = el("div", null, "line");
    price.append(
      el("span", money(r.close), "price"),
      el(
        "span",
        pct(r.move) + " / 4 sessions",
        r.move >= 0 ? "mint" : "violet",
      ),
    );
    d.append(el("small", "Close · " + r.bars.at(-1)[0]));
    if (r.warning) d.append(el("p", r.warning));
    d.append(
      price,
      chart(r),
      el(
        "p",
        "The last close was " +
          Math.abs(r.gap).toFixed(2) +
          "% " +
          (r.gap > 0 ? "above" : r.gap < 0 ? "below" : "from") +
          " its five-session average.",
      ),
    );
    if (r.source) d.append(link("Price source", r.source));
  } else
    d.append(
      el(
        "p",
        priceGapReason(r) + " Price metrics withheld.", "priceGap",
      ),
    );
  if (!archived && !r.bars)
    d.append(screenHistory.priorChart(r));
  function stats(keys) {
    const box = el("div", null, "stats");
    for (const k of keys) {
      const cell = el("div");
      cell.append(el("small", fields[k]), el("b", format(r, k)));
      box.append(cell);
    }
    d.append(box);
  }
  if (r.bars) stats(["vol", "draw"]);
  d.append(el("h3", "Business fundamentals"));
  if (r.filed) {
    d.append(el("small", "FY " + r.end + " · Filed " + r.filed));
    stats(["revenue", "profit", "margin", "cash"]);
    if (num(r.margin))
      d.append(
        el(
          "p",
          "For each $100 of revenue, the company " +
            (r.margin < 0 ? "lost " : "earned ") +
            money(Math.abs(r.margin)) +
            " after expenses.",
        ),
      );
    d.append(
      link(
        "SEC filings",
        "https://www.sec.gov/edgar/browse/?CIK=" + r.cik + "&owner=exclude",
      ),
    );
  } else
    d.append(
      el("p", "No matching annual filing in this extract by the cutoff."),
    );
  renderPeers(d, r);
  if (!archived) {
    const checked = r.roomCheck ? "Checked " + r.roomCheck.day + " UTC" : "";
    if (r.room) {
      const publisher = publishers[r.issuer][1];
      const section = el("section", null, "newsroom");
      section.append(
        el("h3", publisher + " posts"),
        el("small", "Company source · Dates from feed (UTC) · Labels from URLs"),
      );
      if (checked) section.append(el("p", checked + " · Up to 3 posts from the preceding 14 days"));
      for (const post of r.room.posts) {
        const item = el("div", null, "story");
        const url = new URL(post.url);
        const slug = url.searchParams.has("item")
          ? "News release " + url.searchParams.get("item")
          : url.pathname.split("/").filter(Boolean).at(-1);
        item.append(el("small", post.at.slice(0, 10)), link(slug.replace(/[-_]+/g, " "), post.url));
        section.append(item);
      }
      section.append(link(publisher + " source feed", r.room.feed));
      d.append(section);
    } else if (r.roomCheck) {
      const [, publisher, feed] = publishers[r.issuer];
      d.append(
        el("h3", publisher + " posts"),
        el("p", r.roomCheck.state === "empty"
          ? "No matching posts in the preceding 14 days."
          : "Feed unavailable. Recent activity is unknown.", "feed-status"),
        el("small", checked),
        link(publisher + " source feed", "https://" + feed),
      );
    } else {
      d.append(el("p", "Company posts are outside this snapshot’s coverage for " + r.symbol + ".", "feed-status"));
    }
    d.append(el("h3", "SEC activity"));
    if (!r.filings.length)
      d.append(
        el(
          "p",
          edition.sources.filings
            ? "No issuer-matched link in the recent feed. Coverage is partial."
            : "Recent filing feed unavailable.",
        ),
      );
    const stories = r.filings.map(filing => {
      const story = el("div", null, "story");
      story.append(
        el("small", (filing.form ? "Feed form " + filing.form + " · " : "") +
          "Feed updated " + filing.at + " · CIK " + r.issuer),
        link(
          "Open filing " +
            filing.url.split("/").at(-1).replace("-index.htm", ""),
          filing.url,
        ),
      );
      return story;
    });
    if (stories.length) d.append(submissionsPanel(r, stories), ...stories);
    d.append(
      link(
        "All issuer filings",
        "https://www.sec.gov/edgar/browse/?CIK=" + r.issuer + "&owner=exclude",
      ),
    );
    d.append(
      el(
        "small",
        "Links only · Filing contents and sentiment have not been evaluated.",
      ),
    );
  } else d.append(el("h3", "Headline tone"));
  if (archived && !r.news.length)
    d.append(
      el("p", "No confirmed company story in this snapshot. Tone unavailable."),
    );
  for (const s of r.news) {
    const article = el("div", null, "story");
    article.append(
      el(
        "small",
        s.at +
          " · " +
          s.tone +
          " · " +
          (s.read ? "Content read" : "Headline only"),
      ),
      link(s.title, s.url),
      el(
        "small",
        s.words.length
          ? "Matched words · " + s.words.join(", ")
          : "No tone words matched",
      ),
    );
    d.append(article);
  }
  d.append(button("How these figures work", () => $("method").showModal()));
}
function order(list = rows, key = sort, sign = direction) {
  list.sort((a, b) => {
    const x = screenValue(a, key),
      y = screenValue(b, key);
    const tickerOrder = (a.symbol > b.symbol) - (a.symbol < b.symbol);
    if (x == null || y == null) return (x == null) - (y == null) || tickerOrder;
    return (
      sign * (typeof x === "string" ? tickerOrder : x - y) ||
      tickerOrder
    );
  });
}
const rankLabels = Object.fromEntries(rankedMetrics.map(k => [k+"Rank",fields[k]+" pctile"]));
function table() {
  $("head").replaceChildren();
  $("rows").replaceChildren();
  const columns = $("rankTable").checked
    ? ["symbol", "close", ...Object.keys(rankLabels)] : Object.keys(fields).slice(0, 8);
  for (const key of columns) {
    const th = el("th");
    th.append(
      button(
        (rankLabels[key] || fields[key]) + (sort === key ? (direction > 0 ? " ↑" : " ↓") : ""),
        () => {
          direction = sort === key ? -direction : key === "symbol" ? 1 : -1;
          sort = key;
          page = 0;
          order();
          table();
          chips();
        },
      ),
    );
    $("head").append(th);
  }
  for (const r of rows.slice(page * 12, page * 12 + 12)) {
    const tr = el("tr", null, current === r ? "active" : "");
    for (const k of columns) {
      const td = el("td");
      if (k === "symbol") td.append(button(r.symbol, () => select(r)));
      else if (rankLabels[k]) {
        const value = screenValue(r,k);
        td.textContent = num(value) ? value.toFixed(1) : "—";
        if (num(value)) td.style.setProperty("--rank",value+"%");
        td.className = "percentile";
      } else td.textContent = format(r, k);
      tr.append(td);
    }
    $("rows").append(tr);
  }
  $("count").textContent = rows.length + " securities";
  $("page").textContent = rows.length
    ? page + 1 + " / " + Math.ceil(rows.length / 12)
    : "No matches";
  $("prev").disabled = !page;
  $("next").disabled = (page + 1) * 12 >= rows.length;
  $("export").disabled = !rows.length;
}
function compare() {
  renderBasket();
  const box = $("compare");
  box.replaceChildren();
  $("clear").disabled = !pinned.size;
  if (!pinned.size) {
    box.append(el("caption", "No companies pinned"));
    return;
  }
  for (const [k, label] of Object.entries(fields)) {
    const tr = el("tr");
    tr.append(el("th", label));
    for (const r of pinned) {
      const td = el("td");
      if (k === "symbol")
        td.append(
          button(r.symbol + " ×", () => {
            pinned.delete(r);
            compare();
            detail();
          }),
        );
      else td.textContent = format(r, k);
      tr.append(td);
    }
    box.append(tr);
  }
}
function download() {
  const keys = [...Object.keys(fields), "priceDate", "source", "priceCoverageGap", "sector",
    ...Object.keys(rankLabels), ...rankedMetrics.map(k => k+"Peers")];
  function exportValue(row, key) {
    if (key === "priceCoverageGap") return priceGapReason(row);
    if (key === "priceDate") return row.bars?.at(-1)[0];
    if (key.endsWith("Peers")) return sectorStats.get(row)?.[key.slice(0,-5)]?.n;
    return screenValue(row,key);
  }
  const escaped = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"';
  const csv = [
    keys
      .map(
        (k) =>
          (rankLabels[k] || fields[k] || k) +
          (["move", "gap", "margin", "vol", "draw"].includes(k) ? " (%)" : ""),
      )
      .map(escaped)
      .join(","),
    ...rows.map((r) =>
      keys
        .map((k) => escaped(exportValue(r,k)))
        .join(","),
    ),
  ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const a = el("a");
  a.href = url;
  a.download =
    "patel-stock-universe-atlas-" + edition.asOf.slice(0, 10) + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
$("guide").onclick = () => $("method").showModal();
$("clear").onclick = () => {
  pinned.clear();
  compare();
  detail();
};
$("reset").onclick = () => {
  filters.forEach((k) => ($(k).value = ""));
  savedOnly = false;
  sort = "symbol";
  direction = 1;
  $("axis").value = "margin";
  $("latest").click();
  $("rankTable").checked = false;
  screenDesk.reset();
};
$("saved").onclick = () => {
  savedOnly = !savedOnly;
  update();
};
$("prev").onclick = () => {
  page--;
  table();
};
$("next").onclick = () => {
  page++;
  table();
};
$("rankTable").onchange = () => {
  sort = "symbol";
  direction = 1;
  page = 0;
  order();
  table();
  chips();
};
$("export").onclick = download;
$("axis").onchange = draw;
for (const k of filters) $(k).oninput = update;
for (const v of ["map", "list", "compare", "test"])
  $(v + "Nav").onclick = () => view(v);
new ResizeObserver(draw).observe($("plane"));
async function start() {
  const note = $("notice");
  note.textContent = "Reading the research snapshot…";
  try {
    const res = await fetch(archived ? "./screen.json" : "./daily.json", {
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw Error();
    const bytes = await res.arrayBuffer();
    const snapshot = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    verifyEdition(snapshot);
    showEdition(snapshot);
    data = snapshot.rows;
    indexSectorRanks(data);
    try {
      for (const symbol of JSON.parse(
        localStorage.getItem("phf-watch") || "[]",
      ))
        if (data.some((r) => r.symbol === symbol)) saved.add(symbol);
    } catch {}
    for (const s of [...new Set(data.map((r) => r.sector))].sort())
      $("sector").append(el("option", s));
    current = data.find((r) => r.symbol === "AVGO");
    $("app").hidden = false;
    note.hidden = true;
    bindScreenRecord(bytes);
    screenDesk.init();
    initReplay();
    update();
  } catch {
    $("app").hidden = true;
    note.hidden = false;
    note.textContent =
      "The snapshot could not be verified. Results are unavailable. ";
    note.append(button("Retry", start));
    if (!archived) {
      const old = el("a", " Open October archive");
      old.href = "?archive=1";
      note.append(old);
    }
  }
}
start();

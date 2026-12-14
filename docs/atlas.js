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
function matches(r) {
  const q = $("query").value.trim().toLowerCase();
  const f = $("finance").value,
    t = $("trend").value,
    n = $("news").value;
  return (
    (r.symbol + " " + r.name).toLowerCase().includes(q) &&
    (!$("sector").value || r.sector === $("sector").value) &&
    (!savedOnly || saved.has(r.symbol)) &&
    (!f ||
      {
        profit: r.profit > 0,
        margin: r.margin >= 20,
        loss: r.profit < 0,
        cash: r.cash > 0,
      }[f]) &&
    (!t ||
      {
        above: r.gap > 0,
        below: r.gap < 0,
        gain: r.move > 0,
        low: num(r.vol) && r.vol < 2,
      }[t]) &&
    (!n ||
      (n === "has"
        ? archived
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
function update() {
  rows = data.filter(matches);
  order();
  page = 0;
  const exact = rows.find(
    (r) => r.symbol === $("query").value.trim().toUpperCase(),
  );
  current = exact || (rows.includes(current) ? current : rows[0]);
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
const signed = (x) => Math.sign(x) * Math.log1p(Math.abs(x));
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
  const bounds = (key) => {
    const a = plot.map((r) => signed(positions.get(r)[key]));
    return [Math.min(-0.25, ...a), Math.max(0.25, ...a)];
  };
  const [x0, x1] = bounds("move"),
    [y0, y1] = bounds(k);
  const x = (v) => 51 + ((signed(v) - x0) / (x1 - x0)) * (w - 82);
  const y = (v) => h - 34 - ((signed(v) - y0) / (y1 - y0)) * (h - 65);
  function line(a, b, c, d, color) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(a, b);
    ctx.lineTo(c, d);
    ctx.stroke();
  }
  ctx.font = "10px monospace";
  ctx.fillStyle = "#8a9dbf";
  for (const [vertical, fn, limit] of [
    [true, x, w],
    [false, y, h],
  ]) {
    const labels = [];
    for (const v of [
      0, 1, -1, 5, -5, 20, -20, 100, -100, 500, -500, 2000, -2000,
    ]) {
      const a = fn(v);
      if (
        a < 20 ||
        a > limit - 20 ||
        labels.some((b) => Math.abs(b - a) < (vertical ? 42 : 21))
      )
        continue;
      labels.push(a);
      const color = v === 0 ? "#506682" : "#25364c";
      if (vertical) {
        line(a, 13, a, h - 25, color);
        ctx.textAlign = "center";
        ctx.fillText(v + "%", a, h - 7);
      } else {
        line(43, a, w - 12, a, color);
        ctx.textAlign = "right";
        ctx.fillText(v + "%", 39, a + 3);
      }
    }
  }
  function circle(a, b, r, fill, stroke) {
    ctx.beginPath();
    ctx.arc(a, b, r, 0, 2 * Math.PI);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }
  points = plot.map((r) => ({
    r,
    pos: positions.get(r),
    k,
    a: x(positions.get(r).move),
    b: y(positions.get(r)[k]),
  }));
  ctx.globalCompositeOperation = "lighter";
  for (const { pos: r, a, b } of points) {
    const hue = r.gap > 0 ? "#63ffce" : r.gap < 0 ? "#a784ff" : "#eeeeff";
    const g = ctx.createRadialGradient(a, b, 0, a, b, 13);
    g.addColorStop(0, hue + (w < 500 ? "19" : "38"));
    g.addColorStop(1, hue + "00");
    circle(a, b, 13, g);
    circle(a, b, w < 500 ? 1.55 : 2.55, hue);
  }
  ctx.globalCompositeOperation = "source-over";
  const active = points.find((p) => p.r === current);
  if (active) {
    const { a, b, r } = active;
    ctx.setLineDash([3, 5]);
    line(a, 14, a, h - 25, "#ffe7a3");
    line(43, b, w - 12, b, "#ffe7a3");
    ctx.setLineDash([]);
    circle(a, b, 16, null, "#ffe5a277");
    circle(a, b, 9, "#172335", "#ffe5a2");
    circle(a, b, 4, "#ffe5a2");
    const left = a > w - 100 ? a - 89 : a + 16,
      top = b < 45 ? b + 14 : b - 34;
    ctx.fillStyle = "#ffe5a2";
    ctx.fillRect(left, top, 70, 23);
    ctx.fillStyle = "#10172a";
    ctx.font = "bold 12px monospace";
    ctx.textAlign = "center";
    ctx.fillText(r.symbol, left + 35, top + 16);
  }
}
function hit(event) {
  const rect = $("map").getBoundingClientRect();
  const x = event.clientX - rect.left,
    y = event.clientY - rect.top;
  let best = null,
    dist = 17;
  for (const p of points) {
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
    p.r.symbol + " · " + pct(p.pos.move) + " / " + pct(p.pos[p.k]);
  tip.style.left =
    Math.max(0, Math.min(p.a + 12, $("map").clientWidth - 225)) + "px";
  tip.style.top = Math.max(0, p.b - 51) + "px";
};
$("map").onpointerleave = () => ($("tip").hidden = true);
$("map").onclick = (e) => {
  const p = hit(e);
  if (p) select(p.r);
};
function detail() {
  const d = $("detail"),
    r = current;
  d.replaceChildren();
  if (!r) {
    d.append(
      el("h2", "No selection"),
      el("p", "Change a filter to explore another company."),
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
        "Comparable closing history unavailable. Price metrics withheld.",
      ),
    );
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
    for (const filing of r.filings) {
      const story = el("div", null, "story");
      story.append(
        el("small", (filing.form ? "Form " + filing.form + " · " : "") +
          "Feed updated " + filing.at + " · CIK " + r.issuer),
        link(
          "Open filing " +
            filing.url.split("/").at(-1).replace("-index.htm", ""),
          filing.url,
        ),
      );
      d.append(story);
    }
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
function order() {
  rows.sort((a, b) => {
    const x = a[sort],
      y = b[sort];
    if (x == null || y == null) return (x == null) - (y == null);
    return (
      direction * (typeof x === "string" ? x.localeCompare(y) : x - y) ||
      a.symbol.localeCompare(b.symbol)
    );
  });
}
function table() {
  $("head").replaceChildren();
  $("rows").replaceChildren();
  const columns = Object.keys(fields).slice(0, 8);
  for (const key of columns) {
    const th = el("th");
    th.append(
      button(
        fields[key] + (sort === key ? (direction > 0 ? " ↑" : " ↓") : ""),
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
      else td.textContent = format(r, k);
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
  const keys = [...Object.keys(fields), "priceDate", "source"];
  const escaped = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"';
  const csv = [
    keys
      .map(
        (k) =>
          (fields[k] || k) +
          (["move", "gap", "margin", "vol", "draw"].includes(k) ? " (%)" : ""),
      )
      .map(escaped)
      .join(","),
    ...rows.map((r) =>
      keys
        .map((k) => escaped(k === "priceDate" ? r.bars?.at(-1)[0] : r[k]))
        .join(","),
    ),
  ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const a = el("a");
  a.href = url;
  a.download =
    "patel-research-universe-atlas-" + edition.asOf.slice(0, 10) + ".csv";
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
  update();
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
    const snapshot = await res.json();
    verifyEdition(snapshot);
    showEdition(snapshot);
    data = snapshot.rows;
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

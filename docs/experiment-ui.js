const experiment = (() => {
  let owner = null,
    uploaded = null,
    fingerprint = null,
    version = 0,
    loading = false,
    problem = "";
  const ids = ["lookback", "cost", "policy", "segment"];
  const input = document.getElementById("history");
  const node = (id) => document.getElementById(id);
  const basis = node("priceBasis");
  const basisNotes = {
    split: "Price changes exclude dividend cash flows.",
    total:
      "Dividends are embedded in adjusted values. Simulated fills use those values, not historical execution quotes.",
    unchanged:
      "Raw closes rely on your confirmation that the full series contains no splits. Dividends are excluded.",
  };
  basis.onchange = refresh;
  function reset() {
    version++;
    uploaded = null;
    fingerprint = null;
    basis.value = "";
    loading = false;
    problem = "";
    input.value = "";
  }
  async function importHistory() {
    const file = input.files[0];
    if (!file) return;
    const token = ++version;
    loading = true;
    uploaded = null;
    fingerprint = null;
    basis.value = "";
    problem = "";
    refresh();
    try {
      if (file.size > 1000000) throw Error("Choose a CSV smaller than 1 MB.");
      const bytes = await file.arrayBuffer();
      if (token !== version) return;
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      if (token !== version) return;
      fingerprint = Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (token !== version) return;
      uploaded = readHistory(
        text,
        owner.symbol,
        new Date().toISOString().slice(0, 10),
      );
    } catch (e) {
      if (token !== version) return;
      problem = e.message || "Could not read this file.";
    } finally {
      if (token === version) {
        loading = false;
        refresh();
      }
    }
  }
  function refresh() {
    const box = node("experimentResult");
    box.replaceChildren();
    node("experimentTitle").textContent = owner
      ? owner.symbol + " / Rule test"
      : "Select a security";
    input.disabled = !owner;
    node("basisPanel").hidden = !uploaded;
    node("restore").hidden = !uploaded && !problem && !loading;
    const source = node("experimentSource");
    source.textContent = "";
    if (!owner) {
      source.textContent = "Adjust your filters to select a company.";
      return;
    }
    if (loading) {
      source.textContent = "Checking history…";
      return;
    }
    if (problem) {
      source.textContent = "File rejected · " + problem;
      return;
    }
    const bars = uploaded || owner.bars;
    if (!bars) {
      source.textContent =
        "No archived closes. Import a matching file to start.";
      return;
    }
    source.textContent =
      (uploaded
        ? "Local file · SHA-256 " +
          fingerprint.slice(0, 12) +
          "… · Unverified · Other views use the selected edition"
        : archived
          ? "Archived prices"
          : "Daily closes · Adjustment basis unspecified") +
      " · " +
      bars.length +
      " closes · " +
      bars[0][0] +
      " → " +
      bars.at(-1)[0];
    if (uploaded) {
      const note = basisNotes[basis.value];
      node("basisStatus").textContent = note
        ? "User-declared · " + note
        : "Results withheld. An unadjusted split can appear as a large gain or loss. Check the provider’s documentation or import adjusted data.";
      if (!note) return;
    }
    const settings = {
      period: node("lookback").valueAsNumber,
      bps: node("cost").valueAsNumber,
      rule: node("policy").value,
      tail: Number(node("segment").value),
    };
    let model;
    try {
      model = simulate(
        bars,
        settings,
        new Date(Date.now() + (!uploaded && !archived ? 86400000 : 0))
          .toISOString()
          .slice(0, 10),
      );
    } catch (e) {
      box.append(el("p", e.message));
      return;
    }
    const { log } = model;
    box.append(
      el(
        "div",
        "SIMULATED · " + log[0].date + " → " + log.at(-1).date,
        "label",
      ),
    );
    if (log.length < 61)
      box.append(
        el(
          "p",
          "Only " +
            (log.length - 1) +
            " return intervals. Use this short example to inspect the mechanics.",
        ),
      );
    const grid = el("div", null, "stats");
    for (const [k, v] of [
      ["Strategy after costs", pct(model.net)],
      ["Buy and hold after costs", pct(model.hold)],
      ["Strategy drawdown", pct(model.drawdown)],
      ["Buy and hold drawdown", pct(model.holdDrawdown)],
      ["Cost drag", model.drag.toFixed(3) + " pp"],
      ["Exposure / orders", model.exposure.toFixed(1) + "% / " + model.trades],
    ]) {
      const cell = el("div");
      cell.append(el("small", k), el("b", v));
      grid.append(cell);
    }
    box.append(
      grid,
      el("h3", "Growth of 100"),
      el("div", "━ Strategy after costs    ┄ Buy and hold", "mono"),
    );
    const all = [100, ...log.flatMap((row) => [row.net, row.hold])];
    const min = Math.min(...all),
      max = Math.max(...all);
    const x = (i) => 10 + (i * 500) / (log.length - 1);
    const y = (v) => (max === min ? 84 : 156 - (140 * (v - min)) / (max - min));
    const coords = (k) => log.map((row, i) => x(i) + "," + y(row[k])).join(" ");
    const stage = el("div", null, "curve");
    stage.innerHTML =
      '<svg viewBox="0 0 520 170" role="img" aria-label="Simulated strategy and buy and hold values after costs"><path d="M10 ' +
      y(100) +
      'H510" stroke="#4a5872"/><polyline points="' +
      coords("net") +
      '" fill="none" stroke="#93ffe0" stroke-width="2.5"/><polyline points="' +
      coords("hold") +
      '" fill="none" stroke="#c2a1ff" stroke-dasharray="5 5" stroke-width="2"/><line y1="3" y2="164" stroke="#ffe09a" /></svg>';
    const seek = el("input");
    seek.type = "range";
    seek.min = 0;
    seek.max = log.length - 1;
    seek.value = seek.max;
    seek.setAttribute("aria-label", "Inspect strategy date");
    const readout = el("div", null, "study-readout");
    function inspect() {
      const i = seek.valueAsNumber,
        r = log[i];
      const line = stage.querySelector("line");
      line.setAttribute("x1", x(i));
      line.setAttribute("x2", x(i));
      readout.replaceChildren(
        el(
          "strong",
          r.date +
            " · Strategy " +
            r.net.toFixed(2) +
            " · Hold " +
            r.hold.toFixed(2),
        ),
        el(
          "small",
          r.decision
            ? "Decision " +
                r.decision +
                " · Close " +
                r.signalClose.toFixed(3) +
                " · SMA " +
                r.average.toFixed(3)
            : "End of test · All holdings converted to cash",
        ),
        el(
          "small",
          "Close " +
            r.close.toFixed(3) +
            " · " +
            (r.action === "—" ? "No order" : r.action) +
            " · " +
            (r.invested ? "Invested" : "Cash"),
        ),
      );
      seek.setAttribute("aria-valuetext", r.date);
    }
    seek.oninput = inspect;
    inspect();
    const svg = stage.firstChild;
    svg.onpointerdown = svg.onpointermove = (e) => {
      const rect = svg.getBoundingClientRect();
      seek.value = Math.round(
        ((((e.clientX - rect.left) * 520) / rect.width - 10) / 500) *
          (log.length - 1),
      );
      inspect();
    };
    box.append(stage, seek, readout);
    const orders = el("details");
    orders.append(el("summary", "Execution log · " + model.trades + " orders"));
    orders.ontoggle = () => {
      if (!orders.open || orders.children.length > 1) return;
      const wrap = el("div", null, "scroll"),
        table = el("table"),
        head = el("tr");
      for (const h of ["Order", "Decision", "Execution", "Close", "Net value"])
        head.append(el("th", h));
      table.append(head);
      for (const r of log.filter((r) => r.action !== "—")) {
        const tr = el("tr");
        for (const v of [
          r.action,
          r.decision || "End",
          r.date,
          r.close.toFixed(3),
          r.net.toFixed(2),
        ])
          tr.append(el("td", v));
        table.append(tr);
      }
      wrap.append(table);
      orders.append(wrap);
    };
    const symbol = owner.symbol;
    const record = {
      version: uploaded ? 3 : archived ? 1 : 4,
      ...(uploaded
        ? { csvSha256: fingerprint, declaredPriceBasis: basis.value }
        : {}),
      ...(!uploaded && !archived
        ? { asOf: edition.asOf, issuer: owner.issuer }
        : {}),
      symbol,
      source: uploaded ? "local CSV" : owner.source,
      settings,
      bars,
      model,
    };
    box.append(
      orders,
      button("Download experiment JSON", () => {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(record)], { type: "application/json" }),
        );
        const a = el("a");
        a.href = url;
        a.download = symbol + "-experiment.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }),
    );
  }
  input.onchange = importHistory;
  node("restore").onclick = () => {
    reset();
    refresh();
  };
  for (const id of ids) node(id).oninput = refresh;
  return (r, visible = true) => {
    if (owner !== r) reset();
    owner = r;
    if (visible) refresh();
    else node("experimentResult").replaceChildren();
  };
})();

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
  TERMINAL_MODES,
  terminalCalendarRefresh,
  terminalReportIsUsable,
  terminalScannerStatus,
  terminalScannerCoverage,
  terminalScannerDiagnostics,
  terminalSelectionLabel,
  terminalFreshSelection,
  terminalChartSelection,
  terminalBars,
  terminalMove,
  terminalSignalField,
  terminalVolume,
  terminalBreadth,
  terminalScanner,
  terminalReplay,
  terminalReplayOutcome,
  terminalOptionRisk,
} from "./terminal-model.mjs";
import {
  terminalAnnualFacts,
  terminalMarket,
  terminalOwnershipXML,
  terminalFundamentals,
  terminalInsider,
  terminalIssuerIdentity,
} from "./terminal-data.mjs";
import { buildCashFunnel, cashFunnelPoint } from "./cash-funnel.mjs";
import { TERMINAL_FEATURES } from "./terminal-catalog.mjs";
import { terminalPage } from "./terminal-ui.mjs";
import { enhancePage } from "./enhance-page.mjs";
import { handle } from "./worker.mjs";
import {
  parseDeskRule,
  deskMatches,
  deskCompanyMentions,
  deskHeadlineMatches,
} from "./desk-rules.mjs";
import { dedupeDesk } from "./desk.mjs";
// FICTIONAL deterministic fixtures; never loaded into live results.
const DAY = 86400000,
  NOW = Date.parse("2026-11-05T16:00:00Z"),
  bars = Array.from({ length: 25 }, (_, i) => ({
    t: NOW - (30 - i) * DAY,
    at: new Date(NOW - (30 - i) * DAY).toISOString(),
    open: 100 + i,
    high: 102 + i,
    low: 99 + i,
    close: 101 + i,
    volume: i === 24 ? 200 : 100,
    sma: i >= 4 ? 99 + i : null,
  }));
test("live signal-field rendering reads the report before declaring chart margins", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function renderSignalField(){"),
    end = source.indexOf("\nfunction renderPulseBoard()", start);
  assert.ok(start >= 0 && end > start);
  const fn = source.slice(start, end),
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls || "",
      children: [],
      style: {},
      attrs: {},
      classList: { add() {} },
      setAttribute(k, v) {
        this.attrs[k] = String(v);
      },
      append(...items) {
        this.children.push(...items);
      },
      replaceChildren(...items) {
        this.children = [...items];
      },
      addEventListener() {},
    }),
    host = node("div"),
    svgNodes = [],
    report = { startedAt: "2026-11-06T15:00:00Z", completedAt: null },
    company = { symbol: "FIX", name: "Fixture Co" },
    point = {
      row: company,
      close: 101,
      sma: 100,
      at: "2026-11-06T15:00:00Z",
      movePct: 1,
      from: "2026-11-05",
      to: "2026-11-06",
      gapPct: 1,
    },
    elements = { "pt-signal-field": host, "pt-horizon": { value: "1" } },
    sandbox = {
      R: report,
      E: (id) => elements[id],
      N: node,
      F: (x) => String(x),
      currentRows: () => [company],
      terminalReportIsUsable: () => false,
      terminalSignalField: () => ({ points: [point] }),
      open() {},
      document: {
        createElementNS() {
          const n = node("svg");
          n.namespaceURI = "fixture";
          svgNodes.push(n);
          return n;
        },
        createElement: (tag) => node(tag),
      },
    };
  vm.runInNewContext(fn + ";renderSignalField();", sandbox);
  assert.equal(host.children.length, 3);
  assert.equal(host.children[0].tag, "svg");
  assert.equal(host.children[0].attrs.viewBox, "0 0 960 500");
  assert.match(host.children[2].textContent, /LIVE PARTIAL SCAN/);
});
test("calendar refresh follows the selected calendar data source", () => {
  assert.equal(terminalCalendarRefresh("Economic").action, "feeds");
  assert.equal(
    terminalCalendarRefresh("IPO / registration leads").action,
    "feeds",
  );
  for (const kind of ["Earnings", "Dividends"])
    assert.equal(terminalCalendarRefresh(kind).action, "analyze");
  const client = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("function refreshCalendar(){"),
    end = client.indexOf(
      "E('pt-load-calendar').onclick=refreshCalendar",
      start,
    );
  assert.ok(start >= 0 && end > start);
  const fn = client.slice(start, end),
    run = (kind, disabled = false) => {
      let feeds = 0,
        scans = 0,
        renders = 0;
      const elements = {
        "pt-calendar-kind": { value: kind },
        "pt-calendar-refresh-note": { textContent: "" },
        analyze: {
          disabled,
          click() {
            scans++;
          },
        },
      };
      const sandbox = {
        E: (id) => elements[id],
        terminalCalendarRefresh,
        requestFeed() {
          feeds++;
        },
        renderCalendar() {
          renders++;
        },
      };
      vm.runInNewContext(fn + ";refreshCalendar()", sandbox);
      return {
        feeds,
        scans,
        renders,
        note: elements["pt-calendar-refresh-note"].textContent,
      };
    };
  assert.equal(run("Economic").feeds, 1);
  assert.equal(run("IPO / registration leads").feeds, 1);
  for (const kind of ["Earnings", "Dividends"]) {
    const out = run(kind);
    assert.equal(out.scans, 1);
    assert.equal(out.feeds, 0);
    assert.equal(out.renders, 1);
    assert.match(out.note, /full S&P 500 Analyze/i);
  }
  const blocked = run("Dividends", true);
  assert.equal(blocked.scans, 0);
  assert.equal(blocked.feeds, 0);
});
test("News calendar cutoff uses timezone date parts, not locale display order", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("function deskTodayDateKey("),
    end = client.indexOf("function drawWatch()", start);
  assert.ok(start >= 0 && end > start);
  const source = client.slice(start, end),
    RealDateTimeFormat = Intl.DateTimeFormat,
    localeHost = {
      Date,
      Intl: {
        DateTimeFormat: function (locale, options) {
          const real = new RealDateTimeFormat(locale, options);
          return {
            format: () => "11/17/2026",
            formatToParts: (date) => real.formatToParts(date),
          };
        },
      },
    },
    calendar = vm.runInNewContext(
      source + ";({deskTodayDateKey,deskUpcomingCalendarItems})",
      localeHost,
    ),
    items = [
      { category: "Calendar", dateKey: "20261116", title: "yesterday" },
      { category: "Calendar", dateKey: "20261117", title: "today" },
      { category: "Calendar", dateKey: "20261118", title: "tomorrow" },
      { category: "Calendar", dateKey: "2026111", title: "malformed" },
      { category: "Equities", dateKey: "20261119", title: "not calendar" },
    ];
  assert.equal(
    calendar.deskTodayDateKey(new Date("2026-11-17T15:00:00Z")),
    "20261117",
  );
  assert.deepEqual(
    Array.from(
      calendar.deskUpcomingCalendarItems(
        items,
        new Date("2026-11-17T15:00:00Z"),
      ),
      (x) => x.title,
    ),
    ["today", "tomorrow"],
  );
  assert.equal(
    calendar.deskTodayDateKey(new Date("2026-11-17T04:30:00Z")),
    "20261116",
  );
});
const row = {
  symbol: "FICT",
  name: "Fictional Systems",
  sector: "FICTIONAL",
  price: { historyIdentityVerified: true, corporateActionsRequested: true },
  technical: { available: true, points: bars, state: "CROSS ABOVE" },
  sources: [{ contentRead: true, subjectConfirmed: true, eventMatch: true }],
  research: { priority: 5 },
};
test("dated, incomplete, future and timestamp-less index reports cannot feed the current catalyst queue", () => {
  const now = Date.parse("2026-11-06T16:00:00Z");
  assert.equal(
    terminalReportIsUsable(
      { completedAt: "2026-11-06T15:00:00Z", status: "ALL ROWS ACCOUNTED FOR" },
      now,
    ),
    true,
  );
  for (const report of [
    { completedAt: "2026-10-06T16:00:00Z", status: "ALL ROWS ACCOUNTED FOR" },
    { completedAt: "2026-11-06T16:01:00Z", status: "ALL ROWS ACCOUNTED FOR" },
    { completedAt: "not-a-time", status: "ALL ROWS ACCOUNTED FOR" },
    { startedAt: "2026-11-06T15:00:00Z", status: "INCOMPLETE" },
    { completedAt: "2026-11-06T15:00:00Z", status: "SCAN INCOMPLETE" },
  ])
    assert.equal(terminalReportIsUsable(report, now), false);
});
test("visible dashboard recomputes report freshness periodically and when the page resumes", () => {
  const source = fs.readFileSync(
    new URL("./terminal-dashboard.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /setInterval\(refreshStaleness,60_000\)/);
  assert.match(source, /visibilitychange[^\n]*refreshStaleness/);
  const report = { completedAt: "2026-11-06T15:00:00Z", status: "COMPLETE" },
    limit = 36 * 3600000,
    now = Date.parse(report.completedAt);
  assert.equal(terminalReportIsUsable(report, now + limit - 1), true);
  assert.equal(terminalReportIsUsable(report, now + limit + 1), false);
});
test("stale company context labels its historical snapshot and never presents an old quote as current", () => {
  const company = { symbol: "FICT", name: "Fictional Systems" },
    old = { completedAt: "2026-10-06T16:30:00Z", status: "COMPLETE" },
    fresh = { completedAt: "2026-11-06T15:00:00Z", status: "COMPLETE" },
    now = Date.parse("2026-11-06T16:00:00Z");
  assert.match(
    terminalSelectionLabel(company, old, {
      quoteAt: "2026-10-06T16:27:56.000Z",
      now,
    }),
    /archived report 2026-10-06/,
  );
  assert.doesNotMatch(
    terminalSelectionLabel(company, old, {
      quoteAt: "2026-10-06T16:27:56.000Z",
      now,
    }),
    /quote/,
  );
  assert.match(
    terminalSelectionLabel(company, fresh, {
      quoteAt: "2026-11-06T15:59:00Z",
      now,
    }),
    /quote 2026-11-06/,
  );
  assert.match(
    terminalSelectionLabel(company, fresh, { historical: true, now }),
    /historical exercise/,
  );
  assert.equal(terminalSelectionLabel(null, fresh, { now }), "Index overview");
  assert.equal(terminalReportIsUsable(fresh, now), true);
});
test("scanner exposes archived report age beside snapshot-based rows", () => {
  const now = Date.parse("2026-11-06T16:00:00Z");
  assert.match(
    terminalScannerStatus(
      { completedAt: "2026-10-06T16:30:00Z", status: "COMPLETE" },
      now,
    ),
    /ARCHIVED SNAPSHOT.*not current/,
  );
  assert.match(
    terminalScannerStatus(
      { completedAt: "2026-11-06T15:00:00Z", status: "COMPLETE" },
      now,
    ),
    /RECENT SNAPSHOT.*per company/,
  );
  assert.match(
    fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    /terminalScannerStatus\(R\)/,
  );
});
test("scanner coverage counts only available prices, SMA5, fetched feeds and attributed read evidence", () => {
  const rows = [
    {
      price: { available: true },
      technical: { available: true },
      newsRetrieved: true,
      leads: [{}],
      sources: [{ contentRead: true, subjectConfirmed: true }],
    },
    {
      price: { available: false },
      technical: { available: false },
      newsRetrieved: false,
      leads: [{}],
      sources: [{ contentRead: true, subjectConfirmed: false }],
    },
    {},
  ];
  assert.deepEqual(terminalScannerCoverage(rows), {
    rows: 3,
    prices: 1,
    sma5: 1,
    news: 1,
    readEvidence: 1,
    matchedLeads: 2,
  });
  assert.deepEqual(terminalScannerCoverage(null), {
    rows: 0,
    prices: 0,
    sma5: 0,
    news: 0,
    readEvidence: 0,
    matchedLeads: 0,
  });
  const ui = fs.readFileSync(
    new URL("./terminal-dashboard.js", import.meta.url),
    "utf8",
  );
  assert.match(ui, /terminalScannerCoverage\(currentRows\(\)\)/);
  assert.match(ui, /coverage: prices /);
});
test("returns compare observed completed closes with raw inputs", () => {
  const x = terminalMove(row, 5);
  assert.equal(x.fromClose, bars.at(-6).close);
  assert.equal(x.pct, 100 * (125 / 120 - 1));
  assert.equal(x.sessions, 5);
});
test("company selection remains identity-stable when its price history is unavailable", () => {
  const a = { ...row, symbol: "FICT_A" },
    b = {
      symbol: "FICT_B",
      name: "Selected without bars",
      price: { available: false },
      technical: { available: false },
    };
  assert.equal(terminalFreshSelection([a, b], "FICT_B"), b);
  assert.equal(terminalFreshSelection([a, b], "FICT_A"), a);
  assert.equal(terminalFreshSelection([a, b], "MISSING"), null);
  assert.equal(terminalFreshSelection([a], "FICT_B"), null);
});
test("company chart keeps the explicitly selected event snapshot instead of substituting a same-ticker report row", () => {
  const selected = {
      ...row,
      catalyst: { title: "New selected event", url: "https://example.com/new" },
      price: { ...row.price, last: 120 },
    },
    report = {
      ...row,
      catalyst: { title: "Old report event", url: "https://example.com/old" },
      price: { ...row.price, last: 100 },
    },
    benchmark = { ...row, symbol: "SPY" };
  assert.equal(terminalChartSelection(selected, benchmark, false), selected);
  assert.equal(terminalChartSelection(selected, benchmark, true), selected);
  assert.equal(terminalChartSelection(null, benchmark, false), benchmark);
  assert.equal(terminalChartSelection(null, benchmark, true), null);
  const source = fs.readFileSync(
    new URL("./terminal-dashboard.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /function renderBreadth\(\)\{const sessions=/);
  assert.match(
    source,
    /terminalChartSelection\(selected,benchmark,chartMode\)/,
  );
});
test("chart draw mode label resets on toggle-off, history change, clear, and company switch", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    cancelStart = source.indexOf("const cancelDrawing="),
    cancelEnd = source.indexOf("\nconst currentRows", cancelStart),
    handlerStart = source.indexOf("E('pt-horizon').onchange="),
    handlerEnd = source.indexOf("\nconst mobile=", handlerStart),
    refreshStart = source.indexOf("function refreshContext(){"),
    refreshEnd = source.indexOf("\n", refreshStart),
    nodes = new Map(),
    elements = {},
    node = () => ({ textContent: "", disabled: false }),
    E = (id) => {
      if (!elements[id]) elements[id] = node();
      return elements[id];
    };
  assert.ok(
    cancelStart >= 0 &&
      cancelEnd > cancelStart &&
      handlerStart >= 0 &&
      handlerEnd > handlerStart &&
      refreshStart >= 0 &&
      refreshEnd > refreshStart,
  );
  elements["pt-draw"] = {
    textContent: "Add a two-point trend line",
    disabled: false,
  };
  elements["pt-chart-title"] = node();
  const sandbox = {
    E,
    drawing: false,
    drawPoints: [],
    drawings: new Map([["FICT|20", []]]),
    selected: { symbol: "FICT_B" },
    replaySymbol: "FICT_A",
    replayIndex: 8,
    selectionLabel() {},
    renderBreadth() {},
    renderCharts() {},
    renderReplay() {},
    renderFundamentals() {},
    renderAtlas() {},
    renderInsiders() {},
  };
  vm.runInNewContext(
    source.slice(cancelStart, cancelEnd) +
      source.slice(handlerStart, handlerEnd) +
      source.slice(refreshStart, refreshEnd),
    sandbox,
  );
  elements["pt-draw"].onclick();
  assert.equal(sandbox.drawing, true);
  assert.equal(elements["pt-draw"].textContent, "Choose first point on chart");
  sandbox.drawPoints.push({ index: 2 });
  elements["pt-draw"].onclick();
  assert.equal(sandbox.drawing, false);
  assert.deepEqual(Array.from(sandbox.drawPoints), []);
  assert.equal(elements["pt-draw"].textContent, "Add a two-point trend line");
  elements["pt-draw"].onclick();
  elements["pt-chart-window"].onchange();
  assert.equal(sandbox.drawing, false);
  assert.equal(elements["pt-draw"].textContent, "Add a two-point trend line");
  elements["pt-draw"].onclick();
  elements["pt-clear-drawing"].onclick();
  assert.equal(sandbox.drawing, false);
  assert.equal(elements["pt-draw"].textContent, "Add a two-point trend line");
  assert.equal(sandbox.drawings.size, 0);
  elements["pt-draw"].onclick();
  vm.runInNewContext("refreshContext()", sandbox);
  assert.equal(sandbox.drawing, false);
  assert.equal(elements["pt-draw"].textContent, "Add a two-point trend line");
  assert.equal(sandbox.replaySymbol, "FICT_B");
});
test("breadth refresh is observational and cannot replace a selected same-ticker case snapshot", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function renderBreadth(){"),
    end = source.indexOf("\nfunction ", start + 10),
    fn = source.slice(start, end),
    selected = {
      ...row,
      catalyst: {
        title: "Fictional selected event",
        url: "https://example.com/selected",
      },
      price: { ...row.price, last: 120 },
    },
    oldReport = {
      ...row,
      catalyst: {
        title: "Fictional old event",
        url: "https://example.com/old",
      },
      price: { ...row.price, last: 100 },
    },
    nodes = new Map(),
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      style: {},
      children: [],
      replaceChildren() {
        this.children = [];
      },
      append(...xs) {
        this.children.push(...xs);
      },
    }),
    sandbox = {
      selected,
      currentRows: () => [oldReport],
      terminalBreadth: () => ({
        measured: 1,
        total: 1,
        up: 1,
        down: 0,
        flat: 0,
        missing: 0,
        sectors: [],
        method: "fixture",
      }),
      E: (id) => {
        if (!nodes.has(id))
          nodes.set(id, id === "pt-horizon" ? { value: "5" } : node("div"));
        return nodes.get(id);
      },
      N: node,
      F: (x) => String(x),
      renderMap() {},
      renderSignalField() {},
      renderPulseBoard() {},
    };
  assert.ok(fn.includes("function renderBreadth"));
  vm.runInNewContext(fn + ";renderBreadth();", sandbox);
  assert.equal(sandbox.selected, selected);
  assert.equal(sandbox.selected.catalyst.title, "Fictional selected event");
  assert.equal(sandbox.selected.price.last, 120);
});
test("shared context strip names company/event, pinned snapshot and view scope while retaining audio ticker prefix", () => {
  const client = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    html = fs.readFileSync(
      new URL("./terminal-dashboard.html", import.meta.url),
      "utf8",
    ),
    css = fs.readFileSync(
      new URL("./command-desk.css", import.meta.url),
      "utf8",
    ),
    voice = fs.readFileSync(new URL("./voice-lab.js", import.meta.url), "utf8");
  assert.match(html, /id="pt-case-context"/);
  assert.match(client, /selectedReportAt/);
  assert.match(
    client,
    /selectedFollowReport\?'follows newer same-event reports':'pinned snapshot'/,
  );
  assert.match(client, /company selection does not filter results/);
  assert.match(client, /detail\.dataset\.eventKey=selectedEventKey/);
  assert.match(css, /pt-case-context\{grid-column:1\/-1/);
  assert.match(voice, /e\.detail\?\.symbol\|\|'Company'/);
});
test("unverified and insufficient history produces unknown, never zero", () => {
  assert.equal(
    terminalMove({ ...row, price: { historyIdentityVerified: false } }),
    null,
  );
  assert.equal(
    terminalMove(
      { ...row, technical: { available: true, points: bars.slice(0, 4) } },
      5,
    ),
    null,
  );
  assert.equal(terminalMove(row, 250), null);
});
test("volume ratio compares one completed session with prior twenty", () => {
  const r = terminalVolume(row);
  assert.equal(r.ratio, 2);
  assert.equal(r.normal, 100);
  assert.equal(r.current, 200);
  assert.equal(
    terminalVolume({
      ...row,
      technical: {
        ...row.technical,
        points: bars.map((b) => ({ ...b, volume: null })),
      },
    }),
    null,
  );
});
test("breadth keeps missing denominator and is not a sentiment score", () => {
  const b = terminalBreadth([
    row,
    { ...row, symbol: "FICT2", technical: { available: false } },
  ]);
  assert.equal(b.total, 2);
  assert.equal(b.measured, 1);
  assert.equal(b.missing, 1);
  assert.equal(b.up, 1);
  assert.equal(b.sectors[0].count, 1);
});
test("scanner applies query and sector to every setup branch", () => {
  assert.equal(
    terminalScanner([row], { query: "absent", setup: "CROSS ABOVE" }).length,
    0,
  );
  assert.equal(
    terminalScanner([row], { sector: "Other", setup: "Evidence" }).length,
    0,
  );
  assert.equal(terminalScanner([row], { setup: "Evidence" }).length, 1);
  assert.equal(terminalScanner([row], { setup: "CROSS BELOW" }).length, 0);
});
test("scanner missing values include specific data requirements instead of unknown placeholders", () => {
  const sparse = {
      ...row,
      price: { available: false, historyIdentityVerified: false },
      technical: { available: false, reason: "Price source unavailable." },
      verdict: "WATCH",
      reason: "No event-matched source text was confirmed.",
      sources: [],
    },
    d = terminalScannerDiagnostics(sparse);
  assert.match(d.smaReason, /Price source unavailable/);
  assert.match(d.moveReason, /identity was not verified/);
  assert.match(d.volumeReason, /identity was not verified/);
  assert.equal(d.status, "Source review pending");
  assert.doesNotMatch(JSON.stringify(d), /UNKNOWN|\?|Research needed/);
});
test("scanner renders a visible, accessible reason line for each unresolved data class", () => {
  const client = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("function renderScanner(){"),
    brace = client.indexOf("{", start);
  let depth = 0,
    end = brace;
  for (; end < client.length; end++) {
    if (client[end] === "{") depth++;
    else if (client[end] === "}" && --depth === 0) {
      end++;
      break;
    }
  }
  const fn = client.slice(start, end),
    nodes = [],
    node = (tag, text, cls) => {
      const n = {
        tag,
        textContent: String(text ?? ""),
        className: cls || "",
        children: [],
        attributes: {},
        append(...items) {
          this.children.push(...items);
        },
        replaceChildren(...items) {
          this.children = [...items];
        },
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
      };
      nodes.push(n);
      return n;
    },
    list = node("div"),
    count = node("span"),
    rowFixture = {
      ...row,
      price: { available: false, historyIdentityVerified: false },
      technical: {
        available: false,
        reason: "Price provider did not return verified daily bars.",
      },
      verdict: "WATCH",
      reason: "No company news lead in the bounded feed.",
      sources: [],
    },
    els = {
      "wf-company-list": list,
      "wf-company-count": count,
      "wf-company-search": { value: "" },
      "pt-scan-sector": { value: "All" },
      "pt-scan-setup": { value: "All" },
      "pt-scan-sort": { value: "priority" },
    },
    sandbox = {
      E: (id) => els[id],
      N: node,
      B: (text, click) => {
        const b = node("button", text);
        b.onclick = click;
        return b;
      },
      F: (x) => String(x),
      R: { completedAt: "2026-11-06T16:00:00Z", status: "COMPLETE" },
      currentRows: () => [rowFixture],
      terminalScanner,
      terminalScannerCoverage,
      terminalScannerStatus,
      terminalReportIsUsable,
      terminalScannerDiagnostics,
      open() {},
    };
  vm.runInNewContext(fn + ";renderScanner();", sandbox);
  const rendered = list.children[0],
    content = [
      rendered.textContent,
      ...rendered.children.map((x) => x.textContent),
    ].join(" ");
  assert.match(content, /SMA5 unavailable/);
  assert.match(content, /Move unavailable/);
  assert.match(content, /Volume unavailable/);
  assert.match(content, /Source review pending/);
  assert.match(content, /Price provider did not return verified daily bars/);
  assert.doesNotMatch(content, /UNKNOWN|\?|Research needed/);
  assert.ok(
    rendered.attributes["aria-label"].includes(
      "No company news lead in the bounded feed",
    ),
  );
});
test("replay recomputes SMA only from visible prefix and hides later bars", () => {
  const a = terminalReplay(row, 6),
    changed = {
      ...row,
      technical: {
        ...row.technical,
        points: bars.map((b, i) =>
          i > 6 ? { ...b, close: 999999, sma: 999999 } : b,
        ),
      },
    },
    b = terminalReplay(changed, 6);
  assert.deepEqual(a, b);
  assert.equal(a.points.length, 7);
  assert.equal(a.last.sma, (103 + 104 + 105 + 106 + 107) / 5);
  assert.equal(a.knownAfter, new Date(bars[6].t + DAY).toISOString());
});
test("replay invalid cursor does not reveal an outcome", () => {
  for (const cursor of [-1, 100, 1.2])
    assert.equal(terminalReplay(row, cursor).available, false);
});
test("scenario outcome is withheld until the entry session is revealed", () => {
  const record = { symbol: "FICT", index: 5, signalAt: bars[5].at };
  assert.equal(terminalReplayOutcome(row, record, 5).available, false);
  const o = terminalReplayOutcome(row, record, 9);
  assert.equal(o.entry, bars[6].open);
  assert.equal(o.exit, bars[9].close);
  assert.equal(o.complete, true);
  assert.ok(o.netPct < o.grossPct);
});
test("replay journal refuses shifted dataset and other company outcomes", () => {
  assert.equal(
    terminalReplayOutcome(row, { symbol: "OTHER", index: 5 }, 9).available,
    false,
  );
  assert.equal(
    terminalReplayOutcome(
      row,
      { symbol: "FICT", index: 5, signalAt: "2020-01-01" },
      9,
    ).available,
    false,
  );
});
const opt = {
  type: "call",
  underlying: "FICT",
  contract: "FICTFICTIONAL",
  strike: 100,
  bid: 2,
  ask: 3,
  multiplier: 10,
  fees: 1,
  quoteAt: "2026-11-05T15:59:00Z",
  expiry: "2026-12-18",
  openInterest: 1000,
  volume: 100,
  standard: true,
  deliverableVerified: true,
  deliverable: "Verified fictional standard units",
  currency: "USD",
};
test("long call risk uses actual verified multiplier rather than assuming 100", () => {
  const x = terminalOptionRisk(opt, NOW);
  assert.equal(x.available, true);
  assert.equal(x.maxLoss, 31);
  assert.equal(x.breakeven, 103.1);
});
test("long put expiry breakeven subtracts premium and fees per multiplier", () =>
  assert.equal(
    terminalOptionRisk({ ...opt, type: "put" }, NOW).breakeven,
    96.9,
  ));
test("stale, crossed, unknown multiplier and nonstandard contracts suppress numeric risk", () => {
  for (const v of [
    { quoteAt: "2026-11-05T14:00:00Z" },
    { bid: 4 },
    { multiplier: null },
    { standard: false },
    { deliverableVerified: false },
    { fees: null },
    { currency: "UNKNOWN" },
    { underlying: "UNKNOWN" },
    { contract: "UNKNOWN" },
    { deliverable: "UNKNOWN" },
    { quoteAt: "2026-11-05T15:59:00" },
  ]) {
    const x = terminalOptionRisk({ ...opt, ...v }, NOW);
    assert.equal(x.available, false);
    assert.equal(x.maxLoss, undefined);
  }
});
const value = (
  val,
  end = "2025-12-31",
  start = "2025-01-01",
  filed = "2026-02-01",
) => ({ val, end, start, filed, form: "10-K", fp: "FY", accn: "FICT" });
test("SEC annual facts reject quarter and future filings and preserve units/periods", () => {
  const data = {
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [
                value(100),
                value(999, "2026-03-31", "2026-01-01"),
                value(888, "2026-12-31", "2026-01-01", "2027-01-01"),
              ],
            },
          },
        },
      },
    },
    metrics = terminalAnnualFacts(data, NOW);
  assert.equal(metrics[0].periods.length, 1);
  assert.equal(metrics[0].periods[0].value, 100);
  assert.equal(metrics[0].unit, "USD");
});
test("restated annual values are chosen by filed date and not called point-in-time", () => {
  const m = terminalAnnualFacts(
    {
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [
                value(100),
                value(90, "2025-12-31", "2025-01-01", "2026-03-01"),
              ],
            },
          },
        },
      },
    },
    NOW,
  )[0];
  assert.equal(m.periods[0].value, 90);
  assert.match(m.basis, /restatements/);
});
test("annual revenue resolver chooses freshest compatible alias, not first nonempty alias", () => {
  const old = value(7, "2016-12-31", "2016-01-01", "2017-02-01"),
    fresh = value(700, "2025-12-31", "2025-01-01", "2026-02-01"),
    m = terminalAnnualFacts(
      {
        facts: {
          "us-gaap": {
            RevenueFromContractWithCustomerExcludingAssessedTax: {
              units: { USD: [old] },
            },
            Revenues: { units: { USD: [fresh] } },
          },
        },
      },
      NOW,
    )[0];
  assert.equal(m.tag, "Revenues");
  assert.equal(m.periods[0].value, 700);
});
test("missing financial fact or foreign currency is not filled with zero", () => {
  assert.equal(
    terminalAnnualFacts(
      { facts: { "us-gaap": { Assets: { units: { EUR: [value(100)] } } } } },
      NOW,
    )[3].available,
    false,
  );
});
const xml =
  "<ownershipDocument><documentType>4</documentType><issuer><issuerCik>0000704440</issuerCik><issuerName>Fictional Systems</issuerName><issuerTradingSymbol>FICT</issuerTradingSymbol></issuer><reportingOwner><rptOwnerName>Fictional Owner</rptOwnerName></reportingOwner><nonDerivativeTransaction><securityTitle><value>Common</value></securityTitle><transactionDate><value>2026-11-03</value></transactionDate><transactionCode>A</transactionCode><transactionShares><value>100</value></transactionShares><transactionPricePerShare><value>0</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode><postTransactionAmounts><sharesOwnedFollowingTransaction><value>0</value></sharesOwnedFollowingTransaction></postTransactionAmounts></nonDerivativeTransaction><nonDerivativeTransaction><securityTitle><value>Common</value></securityTitle><transactionDate><value>2026-11-04</value></transactionDate><transactionCode>S</transactionCode><transactionShares><value>5</value></transactionShares><transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode></nonDerivativeTransaction><nonDerivativeTransaction><securityTitle><value>Common</value></securityTitle><transactionDate><value>2026-11-05</value></transactionDate><transactionCode>P</transactionCode><transactionShares><value>5</value></transactionShares><transactionPricePerShare><value>12</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode><postTransactionAmounts><sharesOwnedFollowingTransaction><value>-2</value></sharesOwnedFollowingTransaction></postTransactionAmounts></nonDerivativeTransaction><derivativeTransaction></derivativeTransaction></ownershipDocument>";
const footnoteXml =
  '<ownershipDocument><documentType>4</documentType><issuer><issuerCik>0000704440</issuerCik><issuerName>Fictional Systems</issuerName><issuerTradingSymbol>FICT</issuerTradingSymbol></issuer><reportingOwner><rptOwnerName>Fictional Owner</rptOwnerName></reportingOwner><nonDerivativeTable><nonDerivativeTransaction><securityTitle><value>Common</value></securityTitle><transactionCode>P</transactionCode><transactionShares><value>10</value><footnoteId id="F1"/></transactionShares><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode><ownershipNature><directOrIndirectOwnership><value>I</value></directOrIndirectOwnership><natureOfOwnership><value>FOOTNOTE</value><footnoteId id="F1"/></natureOfOwnership></ownershipNature></nonDerivativeTransaction><nonDerivativeTransaction><securityTitle><value>Common</value></securityTitle><transactionCode>S</transactionCode><transactionShares><value>5</value></transactionShares><transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode><ownershipNature><directOrIndirectOwnership><value>I</value></directOrIndirectOwnership><natureOfOwnership><value>By spouse</value><footnoteId id="F2"/></natureOfOwnership></ownershipNature></nonDerivativeTransaction><nonDerivativeTransaction><securityTitle><value>Common</value></securityTitle><transactionCode>S</transactionCode><transactionShares><value>1</value></transactionShares><ownershipNature><directOrIndirectOwnership><value>D</value></directOrIndirectOwnership></ownershipNature><transactionDate><value>2026-11-20</value><footnoteId id="F9"/></transactionDate></nonDerivativeTransaction></nonDerivativeTable><footnotes><footnote id="F1">Plan &amp; note &lt;literal&gt; &#x26; safe.</footnote><footnote id="F2">By spouse as filed.</footnote></footnotes></ownershipDocument>';
const multiOwnerXml =
  '<ownershipDocument><documentType>4</documentType><issuer><issuerCik>0000704440</issuerCik><issuerName>Fictional Systems</issuerName><issuerTradingSymbol>FICT</issuerTradingSymbol></issuer><reportingOwner><reportingOwnerId><rptOwnerCik>0000000101</rptOwnerCik><rptOwnerName><value>Owner Alpha</value><footnoteId id="O1"/></rptOwnerName></reportingOwnerId><reportingOwnerRelationship><isDirector>1</isDirector><isOfficer>0</isOfficer><isTenPercentOwner>1</isTenPercentOwner><isOther>0</isOther></reportingOwnerRelationship></reportingOwner><reportingOwner><reportingOwnerId><rptOwnerCik>0000000202</rptOwnerCik><rptOwnerName><value>Owner Beta</value></rptOwnerName></reportingOwnerId><reportingOwnerRelationship><isDirector>0</isDirector><isOfficer>1</isOfficer><officerTitle><value>Chief Executive Officer</value><footnoteId id="O2"/></officerTitle><isTenPercentOwner>0</isTenPercentOwner><isOther>0</isOther></reportingOwnerRelationship></reportingOwner><nonDerivativeTable><nonDerivativeTransaction><securityTitle><value>Common</value></securityTitle><transactionCode>P</transactionCode><transactionShares><value>10</value></transactionShares><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></nonDerivativeTransaction></nonDerivativeTable><footnotes><footnote id="O1">Trust account as filed.</footnote><footnote id="O2">Title stated by filer.</footnote></footnotes></ownershipDocument>';
const derivativeXml =
  '<ownershipDocument><documentType>4</documentType><issuer><issuerCik>0000704440</issuerCik><issuerName>Fictional Systems</issuerName><issuerTradingSymbol>FICT</issuerTradingSymbol></issuer><reportingOwner><rptOwnerName>Fictional Owner</rptOwnerName></reportingOwner><derivativeTable><derivativeTransaction><securityTitle><value>Option (Right to Buy)</value><footnoteId id="D1"/></securityTitle><conversionOrExercisePrice><value>12.00</value></conversionOrExercisePrice><transactionDate><value>2026-11-19</value></transactionDate><deemedExecutionDate><value>2026-11-18</value></deemedExecutionDate><transactionCoding><transactionCode>A</transactionCode></transactionCoding><transactionAmounts><transactionShares><value>100</value></transactionShares><transactionPricePerShare><value>4.50</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></transactionAmounts><exerciseDate><value>2027-01-01</value></exerciseDate><expirationDate><value>2030-01-01</value></expirationDate><underlyingSecurity><underlyingSecurityTitle><value>Common Stock</value></underlyingSecurityTitle><underlyingSecurityShares><value>100</value></underlyingSecurityShares></underlyingSecurity><postTransactionAmounts><sharesOwnedFollowingTransaction><value>150</value></sharesOwnedFollowingTransaction></postTransactionAmounts><ownershipNature><directOrIndirectOwnership><value>I</value></directOrIndirectOwnership><natureOfOwnership><value>By trust</value></natureOfOwnership></ownershipNature></derivativeTransaction><derivativeTransaction><securityTitle><value>Convertible Note</value></securityTitle><transactionCoding><transactionCode>M</transactionCode></transactionCoding><transactionAmounts><transactionShares><value>3</value></transactionShares><transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode></transactionAmounts><underlyingSecurity><underlyingSecurityShares><value>UNKNOWN</value></underlyingSecurityShares></underlyingSecurity><transactionDate><value>2026-11-20</value><footnoteId id="D9"/></transactionDate></derivativeTransaction></derivativeTable><footnotes><footnote id="D1">Vesting terms &amp; retention.</footnote></footnotes></ownershipDocument>';
test("Form 4 parser resolves only row-referenced footnotes and preserves unresolved refs and ownership nature", () => {
  const r = terminalOwnershipXML(footnoteXml);
  assert.deepEqual(
    r.transactions.map((t) => t.footnoteIds),
    [["F1"], ["F2"], ["F9"]],
  );
  assert.equal(r.footnotes.definitions.F1, "Plan & note <literal> & safe.");
  assert.equal(r.footnotes.definitions.F2, "By spouse as filed.");
  assert.equal(r.transactions[0].ownership, "I");
  assert.equal(r.transactions[0].ownershipNature, "FOOTNOTE");
  assert.equal(r.transactions[1].ownershipNature, "By spouse");
  assert.equal(r.footnotes.definitions.F9, undefined);
  const duplicated = terminalOwnershipXML(
    footnoteXml.replace(
      "</footnotes>",
      '<footnote id="F2">Conflicting duplicate</footnote></footnotes>',
    ),
  );
  assert.deepEqual(duplicated.footnotes.duplicateIds, ["F2"]);
  assert.equal(duplicated.footnotes.definitions.F2, undefined);
});
test("Form 4 parser preserves every reporting person as filing-level identity with roles and owner-only notes", () => {
  const r = terminalOwnershipXML(multiOwnerXml);
  assert.equal(r.reportingOwnerCount, 2);
  assert.equal(r.reportingOwners.length, 2);
  assert.equal(r.owner, null);
  assert.deepEqual(
    r.reportingOwners.map((x) => x.name),
    ["Owner Alpha", "Owner Beta"],
  );
  assert.deepEqual(
    r.reportingOwners.map((x) => x.cik),
    ["0000000101", "0000000202"],
  );
  assert.equal(r.reportingOwners[0].isDirector, "1");
  assert.equal(r.reportingOwners[0].isTenPercentOwner, "1");
  assert.equal(r.reportingOwners[1].isOfficer, "1");
  assert.equal(r.reportingOwners[1].officerTitle, "Chief Executive Officer");
  assert.deepEqual(
    r.reportingOwners.map((x) => x.footnoteIds),
    [["O1"], ["O2"]],
  );
  assert.equal(r.footnotes.definitions.O1, "Trust account as filed.");
  assert.equal(r.footnotes.definitions.O2, "Title stated by filer.");
  assert.equal(Object.hasOwn(r.transactions[0], "owner"), false);
  const duplicate = terminalOwnershipXML(
    multiOwnerXml.replace("0000000202", "0000000101"),
  );
  assert.equal(duplicate.reportingOwners[0].identityDuplicate, true);
  assert.equal(duplicate.reportingOwners[1].identityDuplicate, true);
  const missing = terminalOwnershipXML(
    multiOwnerXml.replace("<value>Owner Beta</value>", "<value></value>"),
  );
  assert.equal(missing.reportingOwners[1].name, "");
  assert.equal(missing.reportingOwners[1].cik, "0000000202");
  const single = terminalOwnershipXML(xml);
  assert.equal(single.owner, "Fictional Owner");
  assert.equal(single.reportingOwners.length, 1);
  const noOwner = terminalOwnershipXML(
    xml
      .replace(/<reportingOwner>[\s\S]*?<\/reportingOwner>/, "")
      .replace(/<derivativeTransaction><\/derivativeTransaction>/, ""),
  );
  assert.equal(noOwner.reportingOwnerCount, 0);
  assert.equal(noOwner.owner, null);
});
test("Form 4 parser keeps derivative Table II fields, notes and units separate from Table I", () => {
  const r = terminalOwnershipXML(derivativeXml);
  assert.equal(r.transactions.length, 0);
  assert.equal(r.derivativeTransactions, 2);
  assert.equal(r.derivativeRows.length, 2);
  assert.equal(r.derivativeRows[0].security, "Option (Right to Buy)");
  assert.equal(r.derivativeRows[0].conversionOrExercisePrice, 12);
  assert.equal(r.derivativeRows[0].date, "2026-11-19");
  assert.equal(r.derivativeRows[0].deemedExecutionDate, "2026-11-18");
  assert.equal(r.derivativeRows[0].code, "A");
  assert.equal(r.derivativeRows[0].shares, 100);
  assert.equal(r.derivativeRows[0].price, 4.5);
  assert.equal(r.derivativeRows[0].underlyingSecurityTitle, "Common Stock");
  assert.equal(r.derivativeRows[0].underlyingShares, 100);
  assert.equal(r.derivativeRows[0].exerciseDate, "2027-01-01");
  assert.equal(r.derivativeRows[0].expirationDate, "2030-01-01");
  assert.equal(r.derivativeRows[0].postTransactionShares, 150);
  assert.equal(r.derivativeRows[0].ownership, "I");
  assert.equal(r.derivativeRows[0].ownershipNature, "By trust");
  assert.deepEqual(
    r.derivativeRows.map((x) => x.footnoteIds),
    [["D1"], ["D9"]],
  );
  assert.equal(r.footnotes.definitions.D1, "Vesting terms & retention.");
  assert.equal(r.footnotes.definitions.D9, undefined);
  assert.equal(r.derivativeRows[1].underlyingShares, null);
  const overflow = terminalOwnershipXML(
    derivativeXml.replace(
      "</derivativeTable>",
      Array.from(
        { length: 59 },
        () => "<derivativeTransaction></derivativeTransaction>",
      ).join("") + "</derivativeTable>",
    ),
  );
  assert.equal(overflow.derivativeTransactions, 61);
  assert.equal(overflow.derivativeRows.length, 60);
});
test("ownership XML distinguishes awards from purchases and preserves transaction date", () => {
  const r = terminalOwnershipXML(xml);
  assert.equal(r.transactions[0].code, "A");
  assert.match(r.transactions[0].classification, /award/);
  assert.equal(r.transactions[0].price, 0);
  assert.equal(r.transactions[0].date, "2026-11-03");
  assert.equal(r.derivativeTransactions, 1);
});
test("reported post-transaction shares preserve explicit zero and do not leak across rows", () => {
  const r = terminalOwnershipXML(xml);
  assert.equal(r.transactions[0].postTransactionShares, 0);
  assert.equal(r.transactions[1].postTransactionShares, null);
  assert.equal(r.transactions[2].postTransactionShares, null);
});
test("ownership parser rejects challenge HTML rather than declaring no insider trades", () =>
  assert.throws(() => terminalOwnershipXML("<html>Access denied</html>")));
test("arbitrary ownership URLs rejected before fetching", async () => {
  await assert.rejects(terminalInsider("https://evil.example/x"), /Invalid/);
  await assert.rejects(
    terminalInsider("https://www.sec.gov/Archives/edgar/data/1/2/x.xml"),
    /Invalid/,
  );
  await assert.rejects(
    terminalInsider(
      "https://www.sec.gov/Archives/edgar/data/704440/000116169726000122/0001161697-26-000122-index.html?next=evil",
    ),
    /Invalid/,
  );
});
test("ownership UI verifies an archived company without a saved CIK using its exact name", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function normalizeCik("),
    end = source.indexOf("function resetOwnershipOnIdentityChange(", start),
    fn = source.slice(start, end),
    checks = new Map(),
    calls = [],
    row = { symbol: "FICT", name: "Fictional Systems", venue: "NYSE" },
    sandbox = {
      ownershipIdentityChecks: checks,
      ownershipContextToken: 0,
      selected: row,
      AbortSignal,
      fetch: async (_url, init) => {
        calls.push(JSON.parse(init.body));
        return {
          ok: true,
          json: async () => ({
            symbol: "FICT",
            cik: "0000001234",
            secUrl: "https://data.sec.gov/submissions/CIK0000001234.json",
            listingSource: "https://example.com/list.csv",
            checkedAt: "2026-11-07T08:00:00Z",
          }),
        };
      },
      renderInsiders() {},
    };
  vm.runInNewContext(
    fn + ";checkOwnershipIdentity(selected,{cik:null});",
    sandbox,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [{ symbol: "FICT", name: "Fictional Systems" }]);
  assert.equal(
    checks.get("FICT|FICTIONAL SYSTEMS|NYSE|UNKNOWN").status,
    "verified",
  );
  assert.equal(
    checks.get("FICT|FICTIONAL SYSTEMS|NYSE|UNKNOWN").data.cik,
    "0000001234",
  );
});
test("selected Form 4 is read by exact accession even when the rolling ownership feed no longer contains it", async () => {
  const index =
      "https://www.sec.gov/Archives/edgar/data/704440/000116169726000122/0001161697-26-000122-index.html",
    raw =
      "https://www.sec.gov/Archives/edgar/data/704440/000116169726000122/form_4.xml",
    page =
      '<div class="formGrouping"><div class="infoHead">Filing Date</div><div class="info">2026-05-20</div></div><a href="' +
      raw +
      '">Form 4</a>',
    calls = [],
    r = await terminalInsider(index, {
      cache: false,
      fetcher: async (url) => {
        calls.push(url);
        return new Response(url === index ? page : xml, { status: 200 });
      },
      now: () => NOW,
    });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls, [index, raw]);
  assert.equal(r.accession, "0001161697-26-000122");
  assert.equal(r.symbol, "FICT");
  assert.equal(r.filingPublishedAt, "2026-05-20");
  assert.equal(r.issuerCik, "0000704440");
  assert.equal(r.formType, "4");
});
test("Form 4 XML filed under reporting-owner CIK resolves by exact accession and validates issuer CIK in document", async () => {
  const index =
      "https://www.sec.gov/Archives/edgar/data/1843724/000119312526456010/0001193125-26-456010-index.html",
    raw =
      "https://www.sec.gov/Archives/edgar/data/1032453/000119312526456010/ownership.xml",
    page =
      '<a href="/Archives/edgar/data/1032453/000119312526456010/xslF345X06/ownership.xml">ownership.html</a><a href="' +
      raw +
      '">ownership.xml</a>',
    issuerXml = xml.replace("0000704440", "0001843724"),
    calls = [],
    r = await terminalInsider(index, {
      cache: false,
      fetcher: async (url) => {
        calls.push(url);
        return new Response(url === index ? page : issuerXml, { status: 200 });
      },
      now: () => NOW,
    });
  assert.deepEqual(calls, [index, raw]);
  assert.equal(r.issuerCik, "0001843724");
  assert.equal(r.accession, "0001193125-26-456010");
});
test("SEC automated-access challenge is reported as blocked, never mistaken for a missing Form 4 XML link", async () => {
  const index =
      "https://www.sec.gov/Archives/edgar/data/704440/000116169726000122/0001161697-26-000122-index.html",
    calls = [];
  await assert.rejects(
    terminalInsider(index, {
      cache: false,
      fetcher: async (url) => {
        calls.push(url);
        return new Response(
          "<html><title>SEC.gov | Your Request Originates from an Undeclared Automated Tool</title></html>",
          { status: 200 },
        );
      },
      now: () => NOW,
    }),
    /SEC blocked automated access to this exact filing index/,
  );
  assert.deepEqual(calls, [index]);
});
test("Form 4 reader rejects issuer mismatch, wrong form and XML outside the exact accession directory", async () => {
  const index =
      "https://www.sec.gov/Archives/edgar/data/704440/000116169726000122/0001161697-26-000122-index.html",
    raw =
      "https://www.sec.gov/Archives/edgar/data/704440/000116169726000122/form_4.xml",
    page = '<a href="' + raw + '">Form 4</a>',
    mismatch = xml.replace("0000704440", "0000000001"),
    wrong = xml.replace(
      "<documentType>4</documentType>",
      "<documentType>5</documentType>",
    );
  for (const body of [mismatch, wrong])
    await assert.rejects(
      terminalInsider(index, {
        cache: false,
        fetcher: async (url) => new Response(url === index ? page : body),
        now: () => NOW,
      }),
      /issuer CIK|Form 4/,
    );
  const escaped =
    '<a href="/Archives/edgar/data/704440/0000000000000000/form_4.xml">XML</a>';
  await assert.rejects(
    terminalInsider(index, {
      cache: false,
      fetcher: async () => new Response(escaped),
      now: () => NOW,
    }),
    /same-filing raw XML/,
  );
});
test("benchmark provider failures remain INCOMPLETE and do not create zero quotes", async () => {
  let count = 0;
  const r = await terminalMarket({
    cache: false,
    fetcher: async () => {
      count++;
      return new Response("", { status: 429 });
    },
    now: () => NOW,
  });
  assert.equal(count, 3);
  assert.equal(r.status, "INCOMPLETE");
  assert.equal(r.rows.length, 0);
  assert.match(r.health[0].detail, /rate limited/);
});
test("benchmark quote identity mismatch is withheld", async () => {
  const r = await terminalMarket({
    cache: false,
    fetcher: async () =>
      new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: {
                  symbol: "OTHER",
                  currency: "USD",
                  regularMarketTime: NOW / 1000,
                  regularMarketPrice: 100,
                },
              },
            ],
          },
        }),
      ),
    now: () => NOW,
  });
  assert.equal(r.rows.length, 0);
});
const SEC_TAGS = [
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "NetIncomeLoss",
  "OperatingIncomeLoss",
  "NetCashProvidedByUsedInOperatingActivities",
  "PaymentsToAcquirePropertyPlantAndEquipment",
  "CashAndCashEquivalentsAtCarryingValue",
  "Assets",
  "LongTermDebtCurrent",
  "LongTermDebtNoncurrent",
  "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
];
function fakeFundamentals(options = {}) {
  const calls = [],
    filing = (tag) => {
      const instant = [
          "CashAndCashEquivalentsAtCarryingValue",
          "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
          "Assets",
          "LongTermDebtCurrent",
          "LongTermDebtNoncurrent",
        ].includes(tag),
        current = {
          val:
            tag === "RevenueFromContractWithCustomerExcludingAssessedTax"
              ? 1000
              : 100,
          end: "2025-12-31",
          filed: "2026-02-01",
          form: "10-K",
          fp: "FY",
          accn: "FICT2025",
        },
        prior = {
          val:
            tag === "RevenueFromContractWithCustomerExcludingAssessedTax"
              ? 900
              : 90,
          end: "2024-12-31",
          filed: "2025-02-01",
          form: "10-K",
          fp: "FY",
          accn: "FICT2024",
        };
      if (instant) {
        delete current.start;
        delete prior.start;
      } else {
        current.start = "2025-01-01";
        prior.start = "2024-01-01";
      }
      return [current, prior];
    };
  return {
    calls,
    fetcher: async (url) => {
      calls.push(url);
      if (url.includes("/submissions/"))
        return new Response(
          JSON.stringify({
            cik: options.submissionCik ?? 1234,
            tickers: options.submissionTickers || ["FICT"],
            name: "Fictional Systems",
            filings: {
              recent: {
                form: [],
                filingDate: [],
                reportDate: [],
                accessionNumber: [],
                primaryDocument: [],
              },
            },
          }),
          { status: options.submissionStatus || 200 },
        );
      const tag = decodeURIComponent(
        url
          .split("/")
          .at(-1)
          .replace(/\.json$/, ""),
      );
      if (options.rateLimit) return new Response("", { status: 429 });
      const oversizedTag =
        options.tooLarge === true ? SEC_TAGS[0] : options.tooLarge;
      if (oversizedTag === tag)
        return new Response(
          JSON.stringify({
            cik: 1234,
            taxonomy: "us-gaap",
            tag,
            description: "x".repeat(4_000_100),
            units: { USD: filing(tag) },
          }),
          { status: 200 },
        );
      if (options.missing === tag)
        return new Response("not found", { status: 404 });
      const value = {
        cik: options.wrongCik && tag === SEC_TAGS[0] ? 9876 : 1234,
        taxonomy: "us-gaap",
        tag,
        label: tag,
        entityName: "Fictional Systems",
        description: options.padBytes ? "x".repeat(options.padBytes) : "",
        units: { USD: filing(tag) },
      };
      return new Response(JSON.stringify(value), { status: 200 });
    },
  };
}
const fakeUniverse = async () => ({
  rows: [
    {
      symbol: "FICT",
      name: "Fictional Systems",
      cik: "1234",
      company: { quoteSymbol: "FICT", currency: "USD" },
      cikSource: "https://example.com/constituents.csv",
    },
  ],
});
test("ownership CIK is exposed only after current listing and SEC submissions agree", async () => {
  const fx = fakeFundamentals(),
    result = await terminalIssuerIdentity("FICT", "Fictional Systems", "1234", {
      now: () => NOW,
      fetcher: fx.fetcher,
      universeLoader: fakeUniverse,
    });
  assert.equal(result.symbol, "FICT");
  assert.equal(result.cik, "0000001234");
  assert.equal(result.issuer, "Fictional Systems");
  assert.equal(
    result.secUrl,
    "https://data.sec.gov/submissions/CIK0000001234.json",
  );
  assert.equal(result.listingSource, "https://example.com/constituents.csv");
  assert.equal(fx.calls.length, 1);
});
test("issuer identity rejects invalid candidate, listing name/CIK conflicts, SEC CIK mismatch, and ticker mismatch", async () => {
  for (const cik of ["0", "0000000000", "12345678901", "12-34"])
    await assert.rejects(
      terminalIssuerIdentity("FICT", "Fictional Systems", cik, {
        universeLoader: fakeUniverse,
      }),
      /Candidate CIK/,
    );
  await assert.rejects(
    terminalIssuerIdentity("FICT", "Different Company", null, {
      universeLoader: fakeUniverse,
    }),
    /company name/,
  );
  await assert.rejects(
    terminalIssuerIdentity("FICT", "Fictional Systems", null, {
      universeLoader: async () => ({
        rows: [...(await fakeUniverse()).rows, ...(await fakeUniverse()).rows],
      }),
    }),
    /ambiguous/,
  );
  await assert.rejects(
    terminalIssuerIdentity("FICT", "Fictional Systems", "9876", {
      universeLoader: fakeUniverse,
    }),
    /current listing identity/,
  );
  for (const option of [
    { submissionCik: 9999 },
    { submissionTickers: ["OTHER"] },
    { submissionStatus: 429 },
  ]) {
    const fx = fakeFundamentals(option);
    await assert.rejects(
      terminalIssuerIdentity("FICT", "Fictional Systems", "1234", {
        now: () => NOW,
        fetcher: fx.fetcher,
        universeLoader: fakeUniverse,
      }),
      option.submissionStatus === 429 ? /rate limited/ : /identity mismatch/,
    );
  }
});
test("archived selected company with no stored CIK resolves only through exact current listing name and SEC identity", async () => {
  const fx = fakeFundamentals(),
    report = await terminalIssuerIdentity("FICT", "Fictional Systems", null, {
      now: () => NOW,
      fetcher: fx.fetcher,
      universeLoader: fakeUniverse,
    });
  assert.equal(report.cik, "0000001234");
  assert.match(report.identity, /Selected symbol and company name matched/);
  assert.equal(fx.calls.length, 1);
});
test("fundamentals use identity-checked per-tag SEC endpoints without downloading full companyfacts", async () => {
  const fx = fakeFundamentals(),
    report = await terminalFundamentals("FICT", {
      cache: false,
      now: () => NOW,
      fetcher: fx.fetcher,
      universeLoader: fakeUniverse,
      conceptPaceMs: 0,
    });
  assert.equal(report.symbol, "FICT");
  assert.equal(report.cik, "0000001234");
  assert.equal(report.financials.schema, "patel.company-financials.v1");
  assert.equal(
    report.financials.frequencies.annual.metrics.find((x) => x.id === "revenue")
      .periods[0].value,
    1000,
  );
  assert.ok(
    report.conceptReads.length >= SEC_TAGS.length &&
      report.conceptReads.length <= 12,
  );
  assert.ok(
    report.conceptReads.every((x) => x.status === "read" && x.bytes > 0),
  );
  assert.ok(fx.calls.every((url) => !url.includes("/companyfacts/")));
  assert.equal(
    fx.calls.filter((url) => url.includes("/companyconcept/")).length,
    report.conceptReads.length,
  );
  assert.ok(report.conceptReads.some((x) => x.tag === "Revenues"));
  assert.ok(report.conceptReads.some((x) => x.tag === "SalesRevenueNet"));
});
test("restricted-cash fallback repairs old balance facts without treating them as free cash", async () => {
  const fx = fakeFundamentals({
      missing: "CashAndCashEquivalentsAtCarryingValue",
    }),
    report = await terminalFundamentals("FICT", {
      cache: false,
      now: () => NOW,
      fetcher: fx.fetcher,
      universeLoader: fakeUniverse,
      conceptPaceMs: 0,
    }),
    cash = report.financials.frequencies.annual.metrics.find(
      (x) => x.id === "cash",
    ),
    point = buildCashFunnel(report.financials).points[0];
  assert.equal(cash.available, true);
  assert.equal(
    cash.tag,
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
  );
  assert.equal(cash.name, "Cash, cash equivalents & restricted cash");
  assert.ok(
    report.conceptReads.some((x) => x.tag === cash.tag && x.status === "read"),
  );
  assert.equal(point.balanceSheet, null);
  assert.match(point.balanceSheetReason, /includes restricted cash/);
  assert.equal(report.coverage.available, 9);
});
test("missing SEC concept is labeled unavailable and never filled with zero", async () => {
  const fx = fakeFundamentals({ missing: "Assets" }),
    report = await terminalFundamentals("FICT", {
      cache: false,
      now: () => NOW,
      fetcher: fx.fetcher,
      universeLoader: fakeUniverse,
      conceptPaceMs: 0,
    });
  assert.equal(
    report.financials.frequencies.annual.metrics.find((x) => x.id === "assets")
      .available,
    false,
  );
  assert.ok(
    report.conceptReads.some(
      (x) => x.tag === "Assets" && x.status === "tag unavailable (HTTP 404)",
    ),
  );
  assert.equal(
    report.financials.frequencies.annual.metrics.find((x) => x.id === "revenue")
      .periods[0].value,
    1000,
  );
});
test("SEC per-concept response rejects a mismatched issuer before constructing a dossier", async () => {
  const fx = fakeFundamentals({ wrongCik: true });
  await assert.rejects(
    terminalFundamentals("FICT", {
      cache: false,
      now: () => NOW,
      fetcher: fx.fetcher,
      universeLoader: fakeUniverse,
      conceptPaceMs: 0,
    }),
    /issuer or tag mismatch/,
  );
});
test("oversized concept keeps earlier data, records the capped field, and continues safe SEC reads", async () => {
  const big = fakeFundamentals({ tooLarge: "Assets" }),
    report = await terminalFundamentals("FICT", {
      cache: false,
      now: () => NOW,
      fetcher: big.fetcher,
      universeLoader: fakeUniverse,
      conceptPaceMs: 0,
    });
  assert.equal(report.partial, true);
  assert.equal(
    report.financials.frequencies.annual.metrics.find((x) => x.id === "revenue")
      .periods[0].value,
    1000,
  );
  assert.ok(
    report.conceptReads.some(
      (x) =>
        x.tag === "Assets" &&
        x.status.includes("response exceeds 4,000,000 byte limit"),
    ),
  );
  assert.ok(big.calls.some((url) => url.endsWith("/NetIncomeLoss.json")));
  assert.ok(big.calls.every((url) => !url.includes("/companyfacts/")));
});
test("oversized preferred revenue tag can use a later SEC alias without losing the dossier", async () => {
  const big = fakeFundamentals({ tooLarge: SEC_TAGS[0] }),
    report = await terminalFundamentals("FICT", {
      cache: false,
      now: () => NOW,
      fetcher: big.fetcher,
      universeLoader: fakeUniverse,
      conceptPaceMs: 0,
    });
  assert.equal(report.partial, true);
  assert.equal(
    report.financials.frequencies.annual.metrics.find((x) => x.id === "revenue")
      .periods[0].value,
    100,
  );
  assert.ok(
    report.conceptReads.some(
      (x) => x.tag === SEC_TAGS[0] && x.status.includes("response exceeds"),
    ),
  );
  assert.ok(
    report.conceptReads.some(
      (x) => x.tag === "Revenues" && x.status.startsWith("read"),
    ),
  );
});
test("SEC 429 stops further calls without retry and preserves a labeled partial dossier", async () => {
  const limited = fakeFundamentals({ rateLimit: true }),
    report = await terminalFundamentals("FICT", {
      cache: false,
      now: () => NOW,
      fetcher: limited.fetcher,
      universeLoader: fakeUniverse,
      conceptPaceMs: 0,
    });
  assert.equal(report.partial, true);
  assert.match(report.partialReason, /rate limited/);
  assert.equal(
    limited.calls.filter((url) => url.includes("/companyconcept/")).length,
    1,
  );
  assert.ok(
    report.conceptReads.some((x) => x.status.includes("Provider rate limited")),
  );
});
test("SEC concept total response budget stops network work and labels skipped metrics", async () => {
  const fx = fakeFundamentals({ padBytes: 3000000 }),
    report = await terminalFundamentals("FICT", {
      cache: false,
      now: () => NOW,
      fetcher: fx.fetcher,
      universeLoader: fakeUniverse,
      conceptPaceMs: 0,
    });
  assert.equal(report.partial, true);
  assert.match(report.partialReason, /20 MB/);
  assert.equal(
    fx.calls.filter((url) => url.includes("/companyconcept/")).length,
    7,
  );
  assert.ok(
    report.conceptReads.some(
      (x) =>
        x.status.includes("20 MB response budget exhausted") ||
        x.status.includes("prior SEC request stopped"),
    ),
  );
  assert.equal(
    report.financials.frequencies.annual.metrics.find((x) => x.id === "revenue")
      .periods[0].value,
    1000,
  );
});
test("slow SEC concepts time out at the remaining aggregate budget and preserve a partial dossier", async () => {
  const fx = fakeFundamentals(),
    timeouts = [],
    conceptCalls = [];
  let elapsed = 0;
  const makeTimeoutSignal = (timeoutMs) => ({
      timeoutMs,
      listeners: [],
      addEventListener(type, listener) {
        if (type === "abort") this.listeners.push(listener);
      },
      abort() {
        for (const listener of this.listeners) listener();
      },
    }),
    fetcher = async (url, init) => {
      if (!url.includes("/companyconcept/")) return fx.fetcher(url);
      conceptCalls.push(url);
      timeouts.push(init.signal.timeoutMs);
      if (conceptCalls.length < 3) {
        elapsed += 10000;
        return fx.fetcher(url);
      }
      return new Promise((_, reject) => {
        init.signal.addEventListener(
          "abort",
          () => {
            elapsed += init.signal.timeoutMs;
            reject(
              Object.assign(Error("The operation was aborted due to timeout"), {
                name: "TimeoutError",
              }),
            );
          },
          { once: true },
        );
        init.signal.abort();
      });
    };
  const report = await terminalFundamentals("FICT", {
    cache: false,
    now: () => NOW,
    monotonicNow: () => elapsed,
    makeTimeoutSignal,
    fetcher,
    universeLoader: fakeUniverse,
    conceptPaceMs: 0,
  });
  assert.deepEqual(timeouts, [12000, 12000, 10000]);
  assert.equal(conceptCalls.length, 3);
  assert.ok(elapsed <= 30000);
  assert.equal(report.partial, true);
  assert.match(report.partialReason, /30 second aggregate time budget/);
  assert.equal(
    report.financials.frequencies.annual.metrics.find((x) => x.id === "revenue")
      .periods[0].value,
    1000,
  );
  assert.ok(
    report.conceptReads.some(
      (x) =>
        x.status ===
          "request failed · aggregate SEC concept time budget reached" &&
        x.attempted,
    ),
  );
});
test("fundamentals validate symbol before contacting a provider", async () => {
  for (const s of ["../../etc", "UNKNOWN?", ""])
    await assert.rejects(terminalFundamentals(s), /Invalid/);
});
test("published SEC fundamentals controls are connected to reload and redraw actions", () => {
  const source = fs.readFileSync(
    new URL("./terminal-dashboard.js", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /E\('pt-load-fundamentals'\)\.onclick=\(\)=>loadFundamentals\(\)/,
  );
  assert.match(source, /E\('pt-fund-period'\)\.onchange=/);
  assert.match(source, /E\('pt-fund-metric'\)\.onchange=/);
});
test("fundamentals refresh failure labels retained figures as the last successful dataset", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function syncCashMetricOption("),
    end = source.indexOf("function renderInsiders(){", start),
    fn = source.slice(start, end);
  assert.ok(start >= 0 && end > start);
  const host = {
      children: [],
      replaceChildren() {
        this.children = [];
      },
      append(...items) {
        this.children.push(...items);
      },
    },
    status = { textContent: "" },
    node = (tag, text, cls) => ({
      tag,
      text: String(text ?? ""),
      cls,
      children: [],
      setAttribute(k, v) {
        this[k] = v;
      },
      append(...items) {
        this.children.push(...items);
      },
    }),
    data = {
      symbol: "FICT",
      issuer: "Fictional Systems",
      cik: "0000000001",
      completedAt: "2026-11-05T16:00:00.000Z",
      financials: { schema: "patel.company-financials.v1" },
    },
    sandbox = {
      current: () => ({ symbol: "FICT" }),
      fundCache: new Map([["FICT", data]]),
      fundFailures: new Map([
        [
          "FICT",
          {
            failedAt: "2026-11-06T16:00:00.000Z",
            message: "Response exceeds byte limit",
          },
        ],
      ]),
      fundBusy: false,
      fundBusySymbol: null,
      E: (id) => (id === "pt-fund-results" ? host : status),
      N: node,
      F: String,
      A: (label, url) => ({ label, url }),
      renderFinancialDossier: (x, h) => h.append(node("dossier", x.symbol)),
    };
  vm.runInNewContext(fn + "; renderFundamentals();", sandbox);
  assert.match(
    status.textContent,
    /REFRESH FAILED.*last successful dataset retained/,
  );
  assert.match(
    host.children[0].text,
    /Response exceeds byte limit.*last successful dataset retrieved 2026-11-05/,
  );
  assert.equal(host.children.at(-1).tag, "dossier");
  sandbox.fundCache.clear();
  sandbox.renderFinancialDossier = () => {
    throw Error("should not render missing data");
  };
  vm.runInNewContext(fn + "; renderFundamentals();", sandbox);
  assert.match(status.textContent, /FUNDAMENTALS UNAVAILABLE.*retry/);
  assert.match(
    host.children[0].text,
    /No earlier successful financial dataset/,
  );
});
test("company switch during an SEC request queues the selected issuer without rendering the prior issuer under it", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("async function loadFundamentals(){"),
    end = source.indexOf("function financialPlot(", start),
    fn = source.slice(start, end);
  assert.ok(start >= 0 && end > start);
  async function exercise(failA) {
    let selected = { symbol: "FICT_A" },
      resolveA,
      rejectA,
      finishB;
    const gateA = new Promise((resolve, reject) => {
        resolveA = resolve;
        rejectA = reject;
      }),
      doneB = new Promise((resolve) => {
        finishB = resolve;
      }),
      calls = [],
      rendered = [],
      cache = new Map(),
      failures = new Map(),
      status = { textContent: "" },
      button = { disabled: false };
    const sandbox = {
      current: () => selected,
      fundBusy: false,
      fundBusySymbol: null,
      fundCache: cache,
      fundFailures: failures,
      E: (id) => (id === "pt-load-fundamentals" ? button : status),
      fetch: async (_url, init) => {
        const symbol = JSON.parse(init.body).symbol;
        calls.push(symbol);
        return symbol === "FICT_A"
          ? gateA
          : {
              ok: true,
              json: async () => ({
                symbol,
                issuer: "Fictional " + symbol,
                cik: "0000000002",
                completedAt: "2026-11-06T16:00:00Z",
              }),
            };
      },
      renderFundamentals() {
        rendered.push(selected.symbol + ":" + [...cache.keys()].join(","));
        if (selected.symbol === "FICT_B" && cache.has("FICT_B")) finishB();
      },
      location: { hash: "#fundamentals" },
      AbortSignal,
    };
    const first = vm.runInNewContext(fn + "; loadFundamentals();", sandbox);
    selected = { symbol: "FICT_B" };
    sandbox.renderFundamentals();
    assert.match(status.textContent, /Checking FICT_A/);
    assert.equal(sandbox.fundBusySymbol, "FICT_A");
    if (failA) rejectA(Error("simulated timeout"));
    else
      resolveA({
        ok: true,
        json: async () => ({
          symbol: "FICT_A",
          issuer: "Fictional A",
          cik: "0000000001",
          completedAt: "2026-11-06T15:00:00Z",
        }),
      });
    await first;
    await doneB;
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, ["FICT_A", "FICT_B"]);
    assert.ok(cache.has("FICT_B"));
    assert.ok(rendered.every((x) => x.startsWith("FICT_B:")));
    assert.ok(!rendered.some((x) => x.startsWith("FICT_A:")));
    assert.equal(cache.has("FICT_A"), !failA);
    if (failA) assert.equal(failures.has("FICT_A"), true);
  }
  await exercise(false);
  await exercise(true);
});
test("queued fundamentals view explains company switching and suppresses cross-company numbers", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function syncCashMetricOption("),
    end = source.indexOf("function renderInsiders(){", start),
    fn = source.slice(start, end),
    host = {
      children: [],
      replaceChildren() {
        this.children = [];
      },
      append(...items) {
        this.children.push(...items);
      },
    },
    status = { textContent: "" },
    node = (tag, text) => ({
      tag,
      text: String(text ?? ""),
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute(k, v) {
        this[k] = v;
      },
    }),
    sandbox = {
      current: () => ({ symbol: "FICT_B" }),
      fundCache: new Map(),
      fundFailures: new Map(),
      fundBusy: true,
      fundBusySymbol: "FICT_A",
      E: (id) => (id === "pt-fund-results" ? host : status),
      N: node,
      F: String,
      A: (label, url) => ({ label, url }),
    };
  vm.runInNewContext(fn + "; renderFundamentals();", sandbox);
  assert.match(status.textContent, /FICT_B will load after FICT_A finishes/);
  assert.match(
    host.children[0].text,
    /waiting for the current SEC request to finish/,
  );
  assert.equal(
    host.children.some((x) => x.tag === "dossier"),
    false,
  );
});
test("SEC concept audit renders request state, retrieval time, and source links inside the dossier", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    funnelStart = source.indexOf("function renderCashFunnel("),
    start = source.indexOf("function renderFinancialDossier("),
    end = source.indexOf("function renderFundamentals(", start),
    fn = source.slice(start, end),
    funnel = source.slice(funnelStart, start),
    host = {
      children: [],
      append(...items) {
        this.children.push(...items);
      },
    },
    nodes = [],
    node = (tag, text, cls) => {
      const x = {
        tag,
        text: String(text ?? ""),
        className: cls,
        children: [],
        hidden: false,
        style: { setProperty() {} },
        append(...items) {
          this.children.push(...items);
        },
        replaceChildren(...items) {
          this.children = [...items];
        },
        setAttribute(k, v) {
          this[k] = v;
        },
      };
      nodes.push(x);
      return x;
    },
    els = {
      "pt-fund-period": { value: "annual" },
      "pt-fund-metric": { value: "revenue" },
    },
    data = {
      symbol: "FICT",
      identity: "Ticker and CIK matched.",
      cik: "0000000001",
      issuer: "Fictional issuer",
      partial: true,
      partialReason:
        "20 MB SEC response-text budget exhausted; remaining concepts were not requested.",
      coverage: { available: 3, total: 9 },
      sources: ["https://data.sec.gov/submissions/CIK0000000001.json"],
      conceptReads: [
        {
          tag: "Assets",
          url: "https://data.sec.gov/api/xbrl/companyconcept/CIK0000000001/us-gaap/Assets.json",
          status: "read",
          attempted: true,
          retrievedAt: "2026-11-06T16:00:00Z",
          bytes: 100,
        },
        {
          tag: "Cash",
          url: "https://data.sec.gov/api/xbrl/companyconcept/CIK0000000001/us-gaap/Cash.json",
          status: "tag unavailable (HTTP 404)",
          attempted: true,
          retrievedAt: "2026-11-06T16:00:01Z",
        },
      ],
      financials: {
        frequencies: {
          annual: {
            metrics: [
              {
                id: "assets",
                name: "Assets",
                available: false,
                periods: [],
                reason: "Compatible fact absent.",
              },
            ],
            ratios: [],
            freeCashFlow: { available: false, reason: "No same-period facts." },
            checks: [],
            coverage: { available: 0, total: 9, stale: 0, maxAgeDays: 550 },
            latestPeriodEnd: null,
          },
        },
        method: "Current SEC concept facts.",
        limits: [],
      },
    },
    links = [],
    sandbox = {
      E: (id) => els[id],
      N: node,
      A: (label, url) => {
        links.push({ label, url });
        return node("a", label);
      },
      B: (label) => node("button", label),
      F: String,
      eventTitle: () => "No catalyst established",
      current: () => ({}),
      financialPlot: () => node("chart", "history"),
      buildCashFunnel,
      cashFunnelPoint,
      clearInterval,
      setInterval,
      document: { hidden: false },
      location: { hash: "#fundamentals" },
      data,
      host,
    };
  vm.runInNewContext(
    "let cashFunnelTimer=null;" +
      funnel +
      ";" +
      fn +
      "; renderFinancialDossier(data,host);",
    sandbox,
  );
  const text = nodes.map((n) => n.text).join(" ");
  assert.ok(
    text.includes("SEC concept retrieval · 1/2 tag requests returned data"),
  );
  assert.ok(
    text.includes("PARTIAL SEC DATA · 3 / 9 annual metrics are available."),
  );
  assert.match(text, /A 404 means this tag endpoint returned no concept/);
  assert.ok(nodes.some((n) => n.text.includes("2026-11-06T16:00:00Z")));
  assert.equal(
    links.filter((x) => x.label === "Attempted SEC concept endpoint ↗").length,
    2,
  );
  assert.ok(links.some((x) => x.url.endsWith("/Assets.json")));
});
test("financial endpoints reject cross-origin and extra payloads before network access", async () => {
  for (const path of [
    "/api/fundamentals",
    "/api/ownership",
    "/api/filing-compare",
    "/api/issuer-identity",
  ]) {
    assert.equal(
      (await handle(new Request("https://example.com" + path))).status,
      405,
    );
    assert.equal(
      (
        await handle(
          new Request("https://example.com" + path, {
            method: "POST",
            headers: { Origin: "https://evil.example" },
            body: "{}",
          }),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await handle(
          new Request("https://example.com" + path, {
            method: "POST",
            body: '{"symbol":"FICT","credentials":"x"}',
          }),
        )
      ).status,
      400,
    );
  }
});
test("every researched feature maps to a mode and names its dependency", () => {
  const ids = new Set(TERMINAL_MODES.map((m) => m[0]));
  assert.ok(TERMINAL_FEATURES.length >= 30);
  for (const f of TERMINAL_FEATURES) {
    assert.ok(ids.has(f.mode));
    assert.ok(f.dependency.length > 10);
    assert.ok(f.source.startsWith("https://"));
  }
  assert.equal(
    TERMINAL_FEATURES.find((f) => f.name === "Market Atlas / depth").state,
    "Blocked",
  );
  const prints = TERMINAL_FEATURES.find(
    (f) => f.name === "Off-exchange transaction tape",
  );
  assert.equal(prints.state, "Blocked");
  assert.equal(prints.mode, "capabilities");
  assert.match(
    prints.dependency,
    /no transaction-level print feed is connected/i,
  );
  assert.match(prints.dependency, /weekly aggregate/);
});
test("coverage UI renders the off-exchange tape dependency after removing its News placeholder", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("E('pt-capability-count').textContent="),
    end = source.indexOf("\nE('pt-load-fundamentals')", start),
    elements = {
      "pt-capability-count": { textContent: "" },
      "pt-capability-list": {
        children: [],
        append(...nodes) {
          this.children.push(...nodes);
        },
      },
    },
    N = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls || "",
      children: [],
      append(...nodes) {
        this.children.push(...nodes);
      },
    }),
    A = (text, url) => ({ tag: "a", textContent: text, href: url }),
    E = (id) => elements[id];
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(source.slice(start, end), { TERMINAL_FEATURES, N, A, E });
  const visit = (n) =>
      [n.textContent || "", ...(n.children || []).flatMap(visit)].join(" "),
    rendered = elements["pt-capability-list"].children.map(visit).join(" ");
  assert.match(rendered, /Off-exchange transaction tape/);
  assert.match(rendered, /No transaction-level print feed is connected/);
  assert.match(rendered, /weekly aggregate ATS\/firm trade data/);
  assert.match(rendered, /Observed public source/);
});
test("relationships mode contains no dead market-depth placeholder and blocked depth links stay in coverage", () => {
  const section = fs
    .readFileSync(new URL("./terminal-dashboard.html", import.meta.url), "utf8")
    .match(
      /<section data-view="atlas" id="pt-atlas">[\s\S]*?<\/section><\/section>/,
    )?.[0];
  assert.ok(section);
  assert.match(section, /Company relationships/);
  assert.match(section, /pt-atlas-links/);
  assert.doesNotMatch(
    section,
    /DEPTH FEED NOT CONNECTED|Market depth \/ footprint|Order flow requires order-flow data/,
  );
  assert.equal(
    TERMINAL_MODES.find((x) => x[0] === "atlas")[1],
    "Company relationships",
  );
  for (const name of [
    "Market Atlas / depth",
    "Footprint / executed flow",
    "Futures depth",
  ])
    assert.equal(
      TERMINAL_FEATURES.find((x) => x.name === name).mode,
      "capabilities",
    );
});
test("company relationships renderer keeps cited edges isolated on company switch and states when none exist", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function renderAtlas(){"),
    end = source.indexOf("\nE('pt-option-form')", start);
  assert.ok(start >= 0 && end > start);
  const fn = source.slice(start, end),
    host = {
      children: [],
      replaceChildren() {
        this.children = [];
      },
      append(...items) {
        this.children.push(...items);
      },
    },
    nodes = [],
    node = (tag, text) => {
      const v = { tag, text: String(text ?? "") };
      nodes.push(v);
      return v;
    },
    edgeBySymbol = {
      FICT: [
        {
          condition: "supplier disruption",
          company: "Other Fictional Corp",
          url: "https://sec.example/fict-exhibit",
        },
      ],
      OTHR: [],
    };
  let selected = { symbol: "FICT" };
  const sandbox = {
      E: (id) => (id === "pt-atlas-links" ? host : null),
      current: () => selected,
      currentRows: () => [selected],
      companyInfluence: (row) => ({ edges: edgeBySymbol[row.symbol] || [] }),
      N: node,
      A: (text, url) => ({ tag: "a", text, url }),
    },
    context = vm.createContext(sandbox);
  vm.runInContext(fn + ";renderAtlas()", context);
  assert.match(
    host.children[0].text,
    /FICT → supplier disruption → Other Fictional Corp/,
  );
  assert.equal(host.children[1].url, "https://sec.example/fict-exhibit");
  selected = { symbol: "OTHR" };
  vm.runInContext("renderAtlas()", context);
  assert.match(
    host.children[0].text,
    /No explicit source-backed cross-company relationship established for OTHR/,
  );
  assert.equal(host.children.length, 1);
  selected = null;
  vm.runInContext("renderAtlas()", context);
  assert.match(host.children[0].text, /Select a company/);
});
test("generated terminal scripts compile and every mode has a real panel", () => {
  const h = terminalPage(
    enhancePage(
      fs.readFileSync(new URL("./sp500.html", import.meta.url), "utf8"),
    ),
  );
  const js = [...h.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(
    -1,
  )[1];
  new vm.Script(js);
  for (const [id] of TERMINAL_MODES)
    assert.ok(h.includes('data-view="' + id + '"'));
  const ids = [...h.matchAll(/\bid="(pt-[^"]+)"/g)].map((x) => x[1]);
  assert.equal(ids.length, new Set(ids).size);
  assert.ok(!/innerHTML|insertAdjacentHTML|eval\(/.test(js));
});

test("invalid calendar expiry and numeric overflow suppress risk", () => {
  for (const v of [{ expiry: "2027-02-30" }, { ask: 1e308, multiplier: 1e308 }])
    assert.equal(terminalOptionRisk({ ...opt, ...v }, NOW).available, false);
});

test("mobile context puts selected case, timestamp and provenance on full-width rows", () => {
  const css = fs.readFileSync(
    new URL("./command-desk.css", import.meta.url),
    "utf8",
  );
  assert.match(
    css,
    /pt-context #pt-selection\{grid-column:1\/\-1;grid-row:2\}/,
  );
  assert.match(css, /pt-context #pt-clock\{grid-column:1\/\-1;grid-row:3/);
  assert.match(
    css,
    /pt-context #pt-case-context\{grid-column:1\/\-1;grid-row:4\}/,
  );
});
test("historical UI delegates quote suppression to the tested selection label and desktop sidebar has full height", () => {
  assert.match(
    fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    /terminalSelectionLabel\(selected,contextReport/,
  );
  assert.match(
    fs.readFileSync(new URL("./terminal-model.mjs", import.meta.url), "utf8"),
    /historical exercise; current quote withheld/,
  );
  assert.match(
    fs.readFileSync(
      new URL("./terminal-dashboard.css", import.meta.url),
      "utf8",
    ),
    /height:100dvh/,
  );
});

test("option risk rejects malformed input types without throwing", () => {
  for (const v of [
    null,
    [],
    { ...opt, underlying: 23 },
    { ...opt, deliverable: {} },
    { ...opt, contract: 42 },
  ])
    assert.equal(terminalOptionRisk(v, NOW).available, false);
});
test("production Worker bundle exposes the issuer identity resolver used by its route", () => {
  const source = fs.readFileSync(
      new URL("./build.mjs", import.meta.url),
      "utf8",
    ),
    bundle = fs.readFileSync(
      new URL("./dist/server/index.js", import.meta.url),
      "utf8",
    );
  assert.match(
    source,
    /return \{terminalMarket,terminalFundamentals,terminalInsider,terminalIssuerIdentity\}/,
  );
  assert.match(bundle, /async function terminalIssuerIdentity\(/);
  assert.match(
    bundle,
    /terminalIssuerIdentity\(input\.symbol,input\.name,input\.cik\?\?null\)/,
  );
});
test("Ownership brief uses neutral code language, separates three dates, and leaves source links secondary", () => {
  const client = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    html = fs.readFileSync(
      new URL("./terminal-dashboard.html", import.meta.url),
      "utf8",
    );
  assert.match(client, /Read filing summary/);
  assert.doesNotMatch(
    client,
    /Read ownership XML|Transaction XML \(technical detail\)/,
  );
  assert.match(client, /approx\. row value/);
  assert.match(client, /MAKEOVER V1 · FILING BRIEF/);
  assert.match(client, /Purchase reported · code P · venue not established/);
  assert.doesNotMatch(client, /Open-market purchase code reported/);
  assert.match(client, /Transaction date\(s\)/);
  assert.match(client, /Filed with SEC/);
  assert.match(client, /Retrieved in Patel/);
  assert.match(client, /Open SEC filing index/);
  assert.match(html, /Advances &amp; pullbacks/);
  assert.match(html, /Observed completed-session moves/);
});
test("ownership brief keeps reported post-transaction share counts row-specific and distinguishes zero from unknown", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("async function readOwnership("),
    end = source.indexOf("\n", start),
    fn = source.slice(start, end),
    host = {
      children: [],
      replaceChildren(...items) {
        this.children = [...items];
      },
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
      removeAttribute() {},
      scrollIntoView() {},
    },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    data = {
      symbol: "FICT",
      issuer: "Fictional Systems",
      formType: "4",
      accession: "0000000000-26-000001",
      owner: "Fictional Owner",
      filingPublishedAt: "2026-11-06",
      retrievedAt: "2026-11-06T18:00:00Z",
      transactions: [
        {
          security: "Common",
          date: "2026-11-03",
          code: "A",
          shares: 10,
          price: 0,
          postTransactionShares: 0,
          acquiredDisposed: "A",
          ownership: "D",
        },
        {
          security: "Common",
          date: "2026-11-04",
          code: "P",
          shares: 5,
          price: 12,
          postTransactionShares: null,
          acquiredDisposed: "A",
          ownership: "I",
        },
      ],
      derivativeTransactions: 0,
      planStatus: "UNKNOWN",
      index:
        "https://www.sec.gov/Archives/edgar/data/1/000000000026000001/0000000000-26-000001-index.html",
    },
    sandbox = {
      normalizeCik: (x) =>
        x
          ? String(x)
              .replace(/\D/g, "")
              .replace(/^0+(?=\d)/, "")
          : null,
      ownershipContextToken: 0,
      selected: { symbol: "FICT", cik: "1" },
      ownershipBusy: false,
      renderInsiders() {},
      E: () => host,
      N: node,
      A: (label, url) => Object.assign(node("a", label), { href: url }),
      F: (x, d = 2) =>
        typeof x === "number" && Number.isFinite(x)
          ? x.toLocaleString("en-US", {
              maximumFractionDigits: d,
              minimumFractionDigits: d,
            })
          : "UNKNOWN",
      at: (x) => x || "UNKNOWN",
      fetch: async () => ({ ok: true, json: async () => data }),
      AbortSignal,
    };
  await vm.runInNewContext(
    "const data=" +
      JSON.stringify(data) +
      ";" +
      fn +
      ';readOwnership({url:data.index},{textContent:"Read filing summary"});',
    sandbox,
  );
  const textOf = (n) =>
      [n.textContent, ...(n.children || []).map(textOf)]
        .filter(Boolean)
        .join(" "),
    text = host.children.map(textOf).join(" ");
  assert.match(
    text,
    /Reported shares following this transaction: 0 shares · direct · as filed/,
  );
  assert.match(
    text,
    /Reported shares following this transaction: UNKNOWN · no usable share count in parsed row · indirect · as filed/,
  );
  assert.match(text, /Source · U\.S\. Securities and Exchange Commission/);
});
test("Ownership read failures keep the exact filing lead useful in-page and never invent transaction details", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function ownershipFailureState("),
    end = source.indexOf("\nfunction renderReplay(", start),
    fn = source.slice(start, end);
  assert.ok(start >= 0 && end > start);
  const host = {
      children: [],
      replaceChildren(...items) {
        this.children = [...items];
      },
      setAttribute() {},
      removeAttribute() {},
      scrollIntoView() {},
    },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    item = {
      title: "Form 4 · Fictional Systems · fictional owner",
      publishedAt: "2026-11-20",
      url: "https://www.sec.gov/Archives/edgar/data/1234/000000000026000001/0000000000-26-000001-index.html",
    },
    row = { symbol: "FICT", name: "Fictional Systems" },
    button = { textContent: "Read filing summary", disabled: false },
    sandbox = {
      ownershipBusy: false,
      ownershipContextToken: 4,
      selected: row,
      renderInsiders() {},
      E: () => host,
      N: node,
      A: (label, url) => Object.assign(node("a", label), { href: url }),
      at: (x) => x || "UNKNOWN",
      fetch: async () => ({
        ok: false,
        json: async () => ({
          error: "SEC blocked automated access to this exact filing index.",
        }),
      }),
      AbortSignal: { timeout: () => ({}) },
    };
  await vm.runInNewContext(
    fn +
      ";readOwnership(" +
      JSON.stringify(item) +
      ',{textContent:"Read filing summary",disabled:false});',
    sandbox,
  );
  const flatten = (n) =>
      [n.textContent, ...(n.children || []).map(flatten)]
        .filter(Boolean)
        .join(" "),
    text = host.children.map(flatten).join(" ");
  assert.match(text, /FILING CONTENT NOT READ/);
  assert.match(text, /SEC did not provide the exact filing content/);
  assert.match(text, /FICT · Fictional Systems/);
  assert.match(text, /Form 4 · Fictional Systems/);
  assert.match(text, /SEC feed timestamp · 2026-11-20/);
  assert.match(text, /no transaction details were read/);
  assert.match(text, /Source · U\.S\. Securities and Exchange Commission/);
  assert.doesNotMatch(
    text,
    /shares reported|transaction date 2026|\b91%\b|\$\d/,
  );
  const link = host.children
    .flatMap((x) => [x, ...(x.children || [])])
    .find((x) => x.href === item.url);
  assert.ok(link);
  assert.equal(link.textContent, "SEC filing index");
  assert.equal(sandbox.ownershipBusy, false);
  assert.equal(button.disabled, false);
  const states = vm.runInNewContext(
    fn +
      ";[" +
      JSON.stringify(
        "The exact SEC index was reached, but no same-filing raw XML link was found.",
      ) +
      "," +
      JSON.stringify(
        "Filing issuer CIK does not match the selected SEC accession.",
      ) +
      "," +
      JSON.stringify("SEC request timed out") +
      "].map(x=>ownershipFailureState(x).title)",
    sandbox,
  );
  assert.deepEqual(Array.from(states), [
    "SEC index found; filing content unavailable",
    "Filing did not pass identity or format checks",
    "SEC request did not complete",
  ]);
});
test("Ownership UI shows each exact filing footnote under its transaction and keeps missing refs explicit", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("async function readOwnership("),
    end = source.indexOf("\n", start),
    fn = source.slice(start, end),
    data = {
      ...terminalOwnershipXML(footnoteXml),
      accession: "0000000000-26-000001",
      filingPublishedAt: "2026-11-20",
      retrievedAt: "2026-11-20T18:00:00Z",
      index:
        "https://www.sec.gov/Archives/edgar/data/704440/000000000026000001/0000000000-26-000001-index.html",
    },
    host = {
      children: [],
      replaceChildren(...items) {
        this.children = [...items];
      },
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
      removeAttribute() {},
      scrollIntoView() {},
    },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    sandbox = {
      ownershipContextToken: 0,
      ownershipBusy: false,
      renderInsiders() {},
      E: () => host,
      N: node,
      A: (label, url) => Object.assign(node("a", label), { href: url }),
      F: (x, d = 2) =>
        typeof x === "number" && Number.isFinite(x)
          ? x.toLocaleString("en-US", {
              maximumFractionDigits: d,
              minimumFractionDigits: d,
            })
          : "UNKNOWN",
      at: (x) => x || "UNKNOWN",
      fetch: async () => ({ ok: true, json: async () => data }),
      AbortSignal: { timeout: () => ({}) },
    };
  await vm.runInNewContext(
    "const data=" +
      JSON.stringify(data) +
      ";" +
      fn +
      ';readOwnership({url:data.index},{textContent:"Read filing summary"});',
    sandbox,
  );
  const cards = host.children.filter(
      (x) => x.className === "pt-transaction-summary",
    ),
    flatten = (n) =>
      [n.textContent, ...(n.children || []).map(flatten)]
        .filter(Boolean)
        .join(" "),
    first = flatten(cards[0]),
    second = flatten(cards[1]),
    third = flatten(cards[2]),
    all = host.children.map(flatten).join(" ");
  assert.equal(cards.length, 3);
  assert.match(first, /SEC filing notes attached to this transaction/);
  assert.match(first, /Plan & note <literal> & safe\./);
  assert.match(
    first,
    /Ownership nature is described in a filed footnote below/,
  );
  assert.doesNotMatch(first, /By spouse as filed|Footnote F2/);
  assert.match(second, /Reported ownership nature: By spouse/);
  assert.match(second, /By spouse as filed/);
  assert.doesNotMatch(second, /Plan & note <literal>|Footnote F1/);
  assert.match(third, /Footnote F9/);
  assert.match(third, /text was not present in the parsed filing/);
  assert.match(
    all,
    /no underlying notional, net exposure, or trade direction is inferred/,
  );
  assert.ok(host.children.some((x) => x.href === data.index));
  assert.equal(sandbox.ownershipBusy, false);
});
test("Ownership UI shows every reporting person at filing level and keeps owner notes separate from transactions", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("async function readOwnership("),
    end = source.indexOf("\n", start),
    fn = source.slice(start, end),
    data = {
      ...terminalOwnershipXML(multiOwnerXml),
      accession: "0000000000-26-000001",
      filingPublishedAt: "2026-11-20",
      retrievedAt: "2026-11-20T18:00:00Z",
      index:
        "https://www.sec.gov/Archives/edgar/data/704440/000000000026000001/0000000000-26-000001-index.html",
    },
    host = {
      children: [],
      replaceChildren(...items) {
        this.children = items;
      },
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
      removeAttribute() {},
      scrollIntoView() {},
    },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    sandbox = {
      ownershipContextToken: 0,
      ownershipBusy: false,
      renderInsiders() {},
      E: () => host,
      N: node,
      A: (label, url) => Object.assign(node("a", label), { href: url }),
      F: (x, d = 2) =>
        typeof x === "number" && Number.isFinite(x)
          ? x.toLocaleString("en-US", {
              maximumFractionDigits: d,
              minimumFractionDigits: d,
            })
          : "UNKNOWN",
      at: (x) => x || "UNKNOWN",
      fetch: async () => ({ ok: true, json: async () => data }),
      AbortSignal: { timeout: () => ({}) },
    };
  await vm.runInNewContext(
    "const data=" +
      JSON.stringify(data) +
      ";" +
      fn +
      ';readOwnership({url:data.index},{textContent:"Read filing summary"});',
    sandbox,
  );
  const roster = host.children.find(
      (x) => x.className === "pt-reporting-owner-roster",
    ),
    cards = roster.children.filter(
      (x) => x.className === "pt-reporting-person",
    ),
    flatten = (n) =>
      [n.textContent, ...(n.children || []).map(flatten)]
        .filter(Boolean)
        .join(" "),
    all = host.children.map(flatten).join(" ");
  assert.ok(roster);
  assert.equal(cards.length, 2);
  assert.match(flatten(cards[0]), /Owner Alpha/);
  assert.match(flatten(cards[0]), /Director · 10% owner/);
  assert.match(flatten(cards[0]), /Trust account as filed/);
  assert.match(flatten(cards[1]), /Owner Beta/);
  assert.match(flatten(cards[1]), /Officer · Chief Executive Officer/);
  assert.match(flatten(cards[1]), /Title stated by filer/);
  assert.match(
    flatten(roster),
    /This filing names multiple reporting persons.*does not assign rows to a person/,
  );
  assert.doesNotMatch(all, /reported by Owner Alpha/);
  assert.doesNotMatch(
    flatten(
      host.children.find((x) => x.className === "pt-transaction-summary"),
    ),
    /Owner Alpha|Owner Beta|Trust account as filed|Title stated by filer/,
  );
  assert.ok(host.children.some((x) => x.href === data.index));
});
test("Ownership roster marks missing and duplicate reporting identities as unresolved in the actual handler", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("async function readOwnership("),
    end = source.indexOf("\n", start),
    fn = source.slice(start, end),
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    flatten = (n) =>
      [n.textContent, ...(n.children || []).map(flatten)]
        .filter(Boolean)
        .join(" ");
  async function render(data) {
    const host = {
        children: [],
        replaceChildren(...items) {
          this.children = items;
        },
        append(...items) {
          this.children.push(...items);
        },
        setAttribute() {},
        removeAttribute() {},
        scrollIntoView() {},
      },
      sandbox = {
        ownershipContextToken: 0,
        ownershipBusy: false,
        renderInsiders() {},
        E: () => host,
        N: node,
        A: (label, url) => Object.assign(node("a", label), { href: url }),
        F: (x, d = 2) =>
          typeof x === "number" && Number.isFinite(x)
            ? x.toLocaleString("en-US", {
                maximumFractionDigits: d,
                minimumFractionDigits: d,
              })
            : "UNKNOWN",
        at: (x) => x || "UNKNOWN",
        fetch: async () => ({ ok: true, json: async () => data }),
        AbortSignal: { timeout: () => ({}) },
      };
    await vm.runInNewContext(
      "const data=" +
        JSON.stringify(data) +
        ";" +
        fn +
        ';readOwnership({url:data.index},{textContent:"Read filing summary"});',
      sandbox,
    );
    return host.children.find(
      (x) => x.className === "pt-reporting-owner-roster",
    );
  }
  const base = {
      ...terminalOwnershipXML(multiOwnerXml),
      accession: "0000000000-26-000001",
      filingPublishedAt: "2026-11-20",
      retrievedAt: "2026-11-20T18:00:00Z",
      index:
        "https://www.sec.gov/Archives/edgar/data/704440/000000000026000001/0000000000-26-000001-index.html",
    },
    duplicate = terminalOwnershipXML(
      multiOwnerXml.replace("0000000202", "0000000101"),
    ),
    missing = terminalOwnershipXML(
      multiOwnerXml.replace("<value>Owner Beta</value>", "<value></value>"),
    ),
    unresolved = terminalOwnershipXML(
      multiOwnerXml
        .replace("0000000202", "")
        .replace("<value>Owner Beta</value>", "<value></value>"),
    ),
    dupRoster = await render({ ...base, ...duplicate }),
    missingRoster = await render({ ...base, ...missing }),
    unresolvedRoster = await render({ ...base, ...unresolved });
  assert.match(flatten(dupRoster), /identity repeated in filing/);
  assert.match(flatten(missingRoster), /Name unavailable in parsed filing/);
  assert.match(
    flatten(missingRoster),
    /Reporting-owner CIK as filed · 0000000202/,
  );
  assert.doesNotMatch(flatten(missingRoster), /Reporter identity unresolved/);
  assert.match(
    flatten(unresolvedRoster),
    /Reporter identity unresolved in parsed filing/,
  );
});
test("Ownership UI renders derivative-only Form 4 Table II rows in-page without inventing underlying notional", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("async function readOwnership("),
    end = source.indexOf("\n", start),
    fn = source.slice(start, end),
    data = {
      ...terminalOwnershipXML(derivativeXml),
      accession: "0000000000-26-000001",
      filingPublishedAt: "2026-11-20",
      retrievedAt: "2026-11-20T18:00:00Z",
      index:
        "https://www.sec.gov/Archives/edgar/data/704440/000000000026000001/0000000000-26-000001-index.html",
    },
    host = {
      children: [],
      replaceChildren(...items) {
        this.children = items;
      },
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
      removeAttribute() {},
      scrollIntoView() {},
    },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    sandbox = {
      ownershipContextToken: 0,
      ownershipBusy: false,
      renderInsiders() {},
      E: () => host,
      N: node,
      A: (label, url) => Object.assign(node("a", label), { href: url }),
      F: (x, d = 2) =>
        typeof x === "number" && Number.isFinite(x)
          ? x.toLocaleString("en-US", {
              maximumFractionDigits: d,
              minimumFractionDigits: d,
            })
          : "UNKNOWN",
      at: (x) => x || "UNKNOWN",
      fetch: async () => ({ ok: true, json: async () => data }),
      AbortSignal: { timeout: () => ({}) },
    };
  await vm.runInNewContext(
    "const data=" +
      JSON.stringify(data) +
      ";" +
      fn +
      ';readOwnership({url:data.index},{textContent:"Read filing summary"});',
    sandbox,
  );
  const cards = host.children.filter(
      (x) => x.className === "pt-transaction-summary pt-derivative-summary",
    ),
    card = cards[0],
    flatten = (n) =>
      [n.textContent, ...(n.children || []).map(flatten)]
        .filter(Boolean)
        .join(" "),
    text = host.children.map(flatten).join(" ");
  assert.equal(cards.length, 2);
  assert.ok(card);
  assert.match(text, /Table II · derivative securities/);
  assert.match(text, /No non-derivative Table I rows were parsed/);
  assert.match(flatten(card), /Option \(Right to Buy\)/);
  assert.match(flatten(card), /Vesting terms & retention\./);
  assert.match(flatten(cards[1]), /UNKNOWN · UNKNOWN underlying shares/);
  assert.doesNotMatch(text, /approx\. row value|\$450\.00/);
  assert.match(
    text,
    /no underlying notional, net exposure, or trade direction is inferred/,
  );
  assert.ok(host.children.some((x) => x.href === data.index));
  assert.equal(sandbox.ownershipBusy, false);
});
test("Ownership list visibly disables secondary filing buttons while a brief is loading", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function normalizeCik("),
    end = source.indexOf("\nasync function readOwnership(", start),
    fn = source.slice(start, end),
    host = {
      children: [],
      replaceChildren() {
        this.children = [];
      },
      append(...items) {
        this.children.push(...items);
      },
    },
    search = { value: "", oninput: null },
    scope = { replaceChildren() {}, append() {} },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
    }),
    button = (text, fn) => ({
      textContent: text,
      onclick: fn,
      disabled: false,
    }),
    sandbox = {
      URL,
      selected: null,
      currentRows: () => [],
      R: { universeSources: [] },
      E: (id) =>
        id === "pt-insider-list"
          ? host
          : id === "pt-insider-scope"
            ? scope
            : search,
      N: node,
      B: button,
      at: (x) => x,
      desk: {
        items: [
          {
            category: "Insiders",
            title: "Fictional filing",
            publishedAt: "2026-11-06",
            url: "https://www.sec.gov/Archives/edgar/data/1/111111111111111111/1-26-111111-index.html",
          },
        ],
      },
      ownershipBusy: true,
      readOwnership() {},
    };
  vm.runInNewContext(fn + ";renderInsiders();", sandbox);
  assert.match(
    host.children[0].textContent,
    /Other filing actions are temporarily disabled/,
  );
  assert.equal(host.children[1].children.at(-1).disabled, true);
  assert.match(
    host.children[1].children.at(-1).textContent,
    /Wait for current filing/,
  );
});

test("signal field pairs completed-session return with latest completed close versus SMA5 and excludes missing rows", () => {
  const result = terminalSignalField([row], 5);
  assert.equal(result.points.length, 1);
  assert.equal(result.excluded, 0);
  assert.equal(result.points[0].direction, "advance");
  assert.equal(result.points[0].position, "Above");
  assert.ok(result.points[0].movePct > 0);
  assert.ok(result.points[0].gapPct > 0);
  assert.equal(result.counts.advanceAbove, 1);
  const missing = {
    ...row,
    technical: {
      ...row.technical,
      points: row.technical.points.map((p) => ({ ...p, sma: null })),
    },
  };
  const sparse = terminalSignalField([row, missing], 5);
  assert.equal(sparse.points.length, 1);
  assert.equal(sparse.excluded, 1);
  assert.equal(terminalSignalField([row], 3).available, false);
});
test("market constellation renders during partial collection, charts never stay on an archived row, and SMA5 remains dotted", () => {
  const client = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    html = fs.readFileSync(
      new URL("./terminal-dashboard.html", import.meta.url),
      "utf8",
    ),
    css = fs.readFileSync(
      new URL("./terminal-dashboard.css", import.meta.url),
      "utf8",
    );
  assert.match(client, /terminalSignalField\(currentRows\(\),horizon\)/);
  assert.match(
    client,
    /circle\.addEventListener\('click',\(\)=>open\(rec\.row\)\)/,
  );
  assert.match(client, /livePartial=!!R\.startedAt&&!R\.completedAt/);
  assert.match(
    client,
    /terminalChartSelection\(selected,benchmark,chartMode\)/,
  );
  assert.match(
    client,
    /terminalChartSelection\(selected,benchmark,chartMode\)/,
  );
  assert.match(client, /chartMode=location.hash==='\#charts'/);
  assert.match(client, /E\('pt-chart-readout'\)\.textContent=''/);
  assert.match(client, /no other company’s price is substituted/);
  assert.match(html, /Market constellation/);
  assert.ok(html.indexOf("pt-signal-field") < html.indexOf("pt-home-grid"));
  assert.match(css, /pt-signal-sma\{[^}]*stroke-dasharray:2 6/);
  assert.match(css, /\.pt-sector-track/);
});

test("ownership feed stays hidden until SEC verification and then filters only the verified issuer", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function normalizeCik("),
    end = source.indexOf("\nasync function readOwnership(", start),
    fn = source.slice(start, end),
    rows = [
      {
        symbol: "FICT",
        name: "Fictional Systems",
        venue: "NYSE",
        cik: "0000000123",
        cikSource: "https://example.com/constituents.csv",
      },
      {
        symbol: "OTHR",
        name: "Other Issuer",
        venue: "NASDAQ",
        cik: "456",
        cikSource: "https://example.com/constituents.csv",
      },
    ],
    host = {
      children: [],
      replaceChildren() {
        this.children = [];
      },
      append(...items) {
        this.children.push(...items);
      },
    },
    scope = {
      children: [],
      replaceChildren(...items) {
        this.children = items;
      },
      append(...items) {
        this.children.push(...items);
      },
    },
    search = { value: "", oninput: null },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
    }),
    button = (text, fn) => ({
      textContent: text,
      onclick: fn,
      disabled: false,
    }),
    scopeText = () => scope.children.map((x) => x.textContent).join(" "),
    text = () =>
      host.children
        .map((x) =>
          [x.textContent, ...(x.children || []).map((y) => y.textContent)].join(
            " ",
          ),
        )
        .join(" "),
    sandbox = {
      URL,
      selected: { symbol: "FICT", name: "Fictional Systems", venue: "NYSE" },
      currentRows: () => rows,
      R: { universeSources: ["https://example.com/constituents.csv"] },
      ownershipIdentityChecks: new Map(),
      ownershipBusy: false,
      ownershipContextToken: 0,
      AbortSignal,
      fetch: () => new Promise(() => {}),
      E: (id) =>
        id === "pt-insider-list"
          ? host
          : id === "pt-insider-scope"
            ? scope
            : search,
      N: node,
      A: (label, url) => Object.assign(node("a", label), { href: url }),
      B: button,
      at: (x) => x,
      desk: {
        items: [
          {
            category: "Insiders",
            title: "Fictional Systems Form 4",
            publishedAt: "2026-11-06",
            url: "https://www.sec.gov/Archives/edgar/data/123/000000012326000001/0000000123-26-000001-index.html",
          },
          {
            category: "Insiders",
            title: "Other Issuer Form 4",
            publishedAt: "2026-11-06",
            url: "https://www.sec.gov/Archives/edgar/data/456/000000045626000001/0000000456-26-000001-index.html",
          },
        ],
      },
      readOwnership() {},
    };
  vm.runInNewContext(fn + ";renderInsiders();", sandbox);
  assert.match(scopeText(), /VERIFYING CURRENT LISTING AND SEC SUBMISSIONS/g);
  assert.doesNotMatch(text(), /Fictional Systems Form 4/);
  const key = "FICT|FICTIONAL SYSTEMS|NYSE|UNKNOWN";
  sandbox.ownershipIdentityChecks.set(key, {
    status: "verified",
    data: {
      cik: "0000000123",
      checkedAt: "2026-11-06T16:00:00Z",
      secUrl: "https://data.sec.gov/submissions/CIK0000000123.json",
    },
  });
  vm.runInNewContext("renderInsiders();", sandbox);
  assert.match(scopeText(), /SEC VERIFIED/);
  assert.match(scopeText(), /current listing source/);
  assert.match(scopeText(), /SEC submissions/);
  assert.match(text(), /Fictional Systems Form 4/);
  assert.doesNotMatch(text(), /Other Issuer Form 4/);
  sandbox.selected = { symbol: "OTHR", name: "Other Issuer", venue: "NASDAQ" };
  vm.runInNewContext("renderInsiders();", sandbox);
  assert.match(scopeText(), /VERIFYING CURRENT LISTING AND SEC SUBMISSIONS/g);
  assert.doesNotMatch(text(), /Fictional Systems Form 4|Other Issuer Form 4/);
  sandbox.selected = {
    symbol: "FICT",
    name: "Fictional Systems",
    venue: "NYSE",
    cik: "999",
  };
  vm.runInNewContext("renderInsiders();", sandbox);
  assert.match(scopeText(), /ISSUER IDENTITY CONFLICT/);
  assert.doesNotMatch(text(), /Fictional Systems Form 4/);
  sandbox.selected = {
    symbol: "FICT",
    name: "Different Legal Entity",
    venue: "NYSE",
  };
  vm.runInNewContext("renderInsiders();", sandbox);
  assert.match(scopeText(), /VERIFYING CURRENT LISTING AND SEC SUBMISSIONS/);
  assert.doesNotMatch(text(), /Fictional Systems Form 4/);
  sandbox.selected = {
    symbol: "NONE",
    name: "Unmatched Company",
    venue: "NYSE",
  };
  vm.runInNewContext("renderInsiders();", sandbox);
  assert.match(scopeText(), /VERIFYING CURRENT LISTING AND SEC SUBMISSIONS/);
  assert.match(text(), /not a zero-activity result/);
  assert.doesNotMatch(text(), /Fictional Systems Form 4|Other Issuer Form 4/);
  sandbox.selected = null;
  vm.runInNewContext("renderInsiders();", sandbox);
  assert.match(text(), /Fictional Systems Form 4.*Other Issuer Form 4/);
  assert.equal(vm.runInNewContext("normalizeCik('CIK 123')", sandbox), null);
  assert.equal(vm.runInNewContext("normalizeCik('12-3')", sandbox), null);
  assert.equal(
    vm.runInNewContext("normalizeCik('0000000123')", sandbox),
    "123",
  );
  assert.equal(vm.runInNewContext("normalizeCik('0000000000')", sandbox), null);
});

test("switching between companies with no CIK clears the prior filing brief and increments the stale-request guard", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("function normalizeCik("),
    end = source.indexOf("function renderInsiders(", start),
    fn = source.slice(start, end),
    detail = {
      children: [],
      replaceChildren(...items) {
        this.children = items;
      },
    },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
    }),
    sandbox = {
      selected: { symbol: "FICT_A", name: "Fictional A", venue: "NYSE" },
      ownershipContextToken: 0,
      ownershipBusy: true,
      E: () => detail,
      N: node,
    };
  vm.runInNewContext(
    fn +
      ";resetOwnershipOnIdentityChange({symbol:'FICT_B',name:'Fictional B',venue:'NYSE'});",
    sandbox,
  );
  assert.equal(sandbox.selected.symbol, "FICT_B");
  assert.equal(sandbox.ownershipContextToken, 1);
  assert.equal(sandbox.ownershipBusy, false);
  assert.match(
    detail.children.map((x) => x.textContent).join(" "),
    /prior issuer summary was cleared/,
  );
});

test("a filing response from the previous issuer cannot overwrite the new company brief", async () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    start = source.indexOf("async function readOwnership("),
    end = source.indexOf("function renderReplay(", start),
    fn = source.slice(start, end);
  let release;
  const gate = new Promise((resolve) => (release = resolve)),
    host = {
      children: [],
      replaceChildren(...items) {
        this.children = items;
      },
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
      removeAttribute() {},
      scrollIntoView() {},
    },
    node = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    button = { textContent: "Read filing summary", disabled: false },
    sandbox = {
      ownershipContextToken: 0,
      ownershipBusy: false,
      renderInsiders() {},
      E: () => host,
      N: node,
      A: (label, url) => ({ textContent: label, href: url }),
      F: String,
      at: (x) => x || "UNKNOWN",
      fetch: () => gate,
      AbortSignal,
      item: {
        url: "https://www.sec.gov/Archives/edgar/data/123/000000012326000001/0000000123-26-000001-index.html",
      },
      button,
    };
  const pending = vm.runInNewContext(
    fn + ";readOwnership(item,button)",
    sandbox,
  );
  sandbox.ownershipContextToken = 1;
  sandbox.ownershipBusy = false;
  host.replaceChildren(node("h3", "New issuer brief"));
  release({
    ok: true,
    json: async () => ({
      symbol: "FICT_A",
      issuer: "Fictional A",
      owner: "OLD ISSUER REPORTER",
      reportingOwnerCount: 1,
      reportingOwners: [{ name: "OLD ISSUER REPORTER" }],
      derivativeRows: [{ security: "OLD ISSUER OPTION", shares: 100 }],
      derivativeTransactions: 1,
    }),
  });
  await pending;
  assert.equal(host.children[0].textContent, "New issuer brief");
  assert.doesNotMatch(
    host.children.map((x) => x.textContent).join(" "),
    /OLD ISSUER OPTION|OLD ISSUER REPORTER/,
  );
  assert.equal(button.textContent, "Reading filing…");
});

test("news refresh failure reaches home status, retains original timestamp, and restores refresh button", async () => {
  const client = fs.readFileSync(
    new URL("./newsdesk-client.js", import.meta.url),
    "utf8",
  );
  const start = client.indexOf("async function refresh(){"),
    end = client.indexOf("\nel('newsdesk-refresh').onclick=", start);
  assert.ok(start >= 0 && end > start);
  const elements = {
      "newsdesk-refresh": { disabled: false },
      "newsdesk-status": { textContent: "" },
      "newsdesk-alerts": { checked: false },
    },
    events = [];
  const previous = {
    completedAt: "2026-11-11T12:00:00Z",
    items: [],
    health: [],
  };
  const sandbox = {
    busy: false,
    lastRefreshError: null,
    report: previous,
    R: { completedAt: "2026-11-11T11:00:00Z" },
    companyItems: () => [],
    deskDisplayState: (feed, count, scanAt, error) => ({
      status:
        "DESK INCOMPLETE · " +
        error.message +
        " · Previous feed response " +
        feed.completedAt +
        " remains visible.",
    }),
    render() {},
    el: (id) => elements[id],
    fetch: async () => {
      throw Error("network unavailable");
    },
    AbortSignal,
    Date,
    window: { dispatchEvent: (e) => events.push(e) },
    CustomEvent: function (type, init) {
      this.type = type;
      this.detail = init.detail;
    },
  };
  await vm.runInNewContext(client.slice(start, end) + ";refresh()", sandbox);
  assert.equal(elements["newsdesk-refresh"].disabled, false);
  assert.match(
    elements["newsdesk-status"].textContent,
    /Previous feed response.*remains visible/,
  );
  assert.equal(events[0].type, "desk:failed");
  assert.equal(events[0].detail.message, "network unavailable");
  const dashboard = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    a = dashboard.indexOf("function renderFeed(){"),
    b = dashboard.indexOf("\nfunction renderTriggers()", a);
  const host = { replaceChildren() {}, append() {} },
    status = { textContent: "" },
    ctx = {
      desk: previous,
      deskFailure: events[0].detail,
      E: (id) => (id === "pt-home-news" ? host : status),
      N: () => ({ append() {} }),
      A: () => ({}),
      at: String,
      renderCalendar() {},
      renderInsiders() {},
      renderTriggers() {},
    };
  vm.runInNewContext(dashboard.slice(a, b) + ";renderFeed()", ctx);
  assert.match(status.textContent, /NEWS REFRESH FAILED/);
  assert.match(status.textContent, /network unavailable/);
  assert.match(status.textContent, /2026-11-11T12:00:00Z/);
  ctx.deskFailure = null;
  vm.runInNewContext("renderFeed()", ctx);
  assert.doesNotMatch(status.textContent, /FAILED/);
});

test("News tape distinguishes archived scan context from a refreshed feed through loading, failure, and recovery", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    html = fs.readFileSync(new URL("./newsdesk.html", import.meta.url), "utf8"),
    start = client.indexOf("function deskDisplayState("),
    end = client.indexOf("\nfunction matches(", start);
  assert.ok(start >= 0 && end > start);
  const state = vm.runInNewContext(
    client.slice(start, end) + ";deskDisplayState",
    {},
  );
  const initial = state(null, 1393, "2026-10-06T16:30:00.356Z", null),
    loading = state(null, 1393, "2026-10-06T16:30:00.356Z", null, true),
    failed = state(null, 1393, "2026-10-06T16:30:00.356Z", {
      message: "Service HTTP 503",
    }),
    prior = {
      status: "PARTIAL",
      completedAt: "2026-11-17T01:00:00Z",
      cacheHit: false,
    },
    failedAfterPrior = state(prior, 1393, "2026-10-06T16:30:00.356Z", {
      message: "network unavailable",
    }),
    recovered = state(
      { ...prior, status: "COMPLETE", completedAt: "2026-11-17T02:00:00Z" },
      1393,
      "2026-10-06T16:30:00.356Z",
      null,
    ),
    unavailable = {
      status: "INCOMPLETE",
      completedAt: "2026-11-17T03:00:00Z",
      cacheHit: false,
      items: [],
      health: Array.from({ length: 6 }, (_, i) => ({
        name: "Provider " + i,
        status: "UNAVAILABLE",
        detail: "HTTP 403",
      })),
    },
    allDown = state(unavailable, 1393, "2026-10-06T16:30:00.356Z", null),
    partial = state(
      {
        ...unavailable,
        status: "PARTIAL",
        health: [
          { name: "Provider A", status: "OK" },
          { name: "Provider B", status: "UNAVAILABLE" },
        ],
      },
      1393,
      "2026-10-06T16:30:00.356Z",
      null,
    );
  assert.match(initial.status, /No feed refresh has run/);
  assert.match(initial.tape, /1393 archived scan headlines/);
  assert.match(initial.tape, /not refreshed feed results/);
  assert.match(loading.tape, /REFRESH IN PROGRESS/);
  assert.match(failed.status, /DESK INCOMPLETE.*503/);
  assert.match(failed.tape, /No feed response was received/);
  assert.match(failedAfterPrior.tape, /REFRESH FAILED/);
  assert.match(
    failedAfterPrior.tape,
    /Previous feed response 2026-11-17T01:00:00Z remains visible/,
  );
  assert.match(recovered.status, /COMPLETE.*2026-11-17T02:00:00Z/);
  assert.doesNotMatch(recovered.tape, /REFRESH FAILED/);
  assert.match(recovered.tape, /archived scan headlines/);
  assert.match(allDown.status, /NO SOURCES AVAILABLE.*0\/6 sources responded/);
  assert.match(allDown.status, /Refresh sources/);
  assert.match(allDown.tape, /NO SOURCES AVAILABLE/);
  assert.match(allDown.tape, /2026-10-06T16:30:00.356Z/);
  assert.doesNotMatch(allDown.tape, /FEED RESPONSE/);
  assert.match(
    state(
      { ...unavailable, cacheHit: true },
      1393,
      "2026-10-06T16:30:00.356Z",
      null,
    ).status,
    /cached/,
  );
  assert.match(partial.status, /PARTIAL FEED.*1\/2 sources responded/);
  assert.match(partial.tape, /PARTIAL FEED RESPONSE/);
  assert.doesNotMatch(partial.tape, /^FEED RESPONSE/);
  assert.match(html, /id="newsdesk-tape-state"/);
  assert.match(html, /archived scan headlines, not current feed results/);
});

test("News render shows pending, recovered and failed refresh states with the correct provider-health time", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    css = fs.readFileSync(
      new URL("./command-desk.css", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("function deskDisplayState("),
    stateEnd = client.indexOf("\nfunction matches(", start),
    renderStart = client.indexOf("function render(){"),
    renderEnd = client.indexOf("\nasync function refresh()", renderStart);
  assert.ok(
    start >= 0 &&
      stateEnd > start &&
      renderStart > stateEnd &&
      renderEnd > renderStart,
  );
  const makeNode = (tag, text, cls) => ({
      tag,
      textContent: String(text ?? ""),
      className: cls || "",
      children: [],
      value: "",
      checked: false,
      append(...items) {
        this.children.push(...items);
      },
      replaceChildren(...items) {
        this.children = [...items];
      },
    }),
    ids = [
      "newsdesk-status",
      "newsdesk-tape-state",
      "newsdesk-tape",
      "newsdesk-match-count",
      "newsdesk-calendar",
      "newsdesk-health",
      "newsdesk-rule",
      "newsdesk-rule-preview",
    ],
    elements = Object.fromEntries(ids.map((id) => [id, makeNode("div")])),
    old = {
      status: "COMPLETE",
      completedAt: "2026-11-28T11:16:03Z",
      health: [
        {
          name: "SEC",
          status: "OK",
          count: 2,
          retrievedAt: "2026-11-28T11:16:03Z",
          url: "https://www.sec.gov",
        },
      ],
      items: [],
      budget: "bounded",
      latency: "unknown",
    },
    error = { message: "Service HTTP 503", failedAt: "2026-11-28T11:20:00Z" },
    sandbox = {
      Date,
      URL,
      Set,
      report: old,
      lastRefreshError: error,
      busy: false,
      R: { completedAt: "2026-11-28T11:00:00Z" },
      el: (id) => elements[id],
      node: makeNode,
      link: (text, url) => Object.assign(makeNode("a", text), { href: url }),
      document: { createTextNode: (text) => makeNode("#text", text) },
      companyItems: () => [],
      deskDisplayState: null,
      dedupeDesk: (items) => items,
      matches: () => true,
      setDeskMatchCount: (count) => {
        elements["newsdesk-match-count"].textContent = String(count);
      },
      deskUpcomingCalendarItems: () => [],
      deskBrief: () => "",
      parseDeskRule: () => ({ recognized: false }),
      rule: {
        recognized: false,
        tickerGroups: [],
        sectorGroups: [],
        termGroups: [],
      },
    };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(start, stateEnd) +
      ";" +
      client.slice(renderStart, renderEnd) +
      ";render()",
    ctx,
  );
  assert.equal(
    elements["newsdesk-status"].className,
    "newsdesk-status--danger",
  );
  assert.match(
    elements["newsdesk-status"].textContent,
    /DESK INCOMPLETE.*Service HTTP 503/,
  );
  let health = elements["newsdesk-health"].children
    .map((x) => x.textContent)
    .join(" ");
  assert.match(health, /Latest refresh failed at 2026-11-28T11:20:00Z/);
  assert.match(health, /last completed response at 2026-11-28T11:16:03Z/);
  assert.match(health, /do not describe this failed attempt/);
  assert.match(health, /SEC · OK/);
  for (const severity of ["neutral", "pending", "success", "warning", "danger"])
    assert.match(
      css,
      new RegExp(
        "newsdesk-status\\.newsdesk-status--" +
          severity +
          "\\{[^}]*color:#[0-9a-f]+",
        "i",
      ),
    );
  sandbox.report = null;
  sandbox.lastRefreshError = null;
  vm.runInContext("render()", ctx);
  assert.equal(
    elements["newsdesk-status"].className,
    "newsdesk-status--neutral",
  );
  assert.match(
    elements["newsdesk-status"].textContent,
    /No feed refresh has run/,
  );
  sandbox.report = old;
  sandbox.lastRefreshError = error;
  sandbox.busy = true;
  vm.runInContext("render()", ctx);
  assert.equal(
    elements["newsdesk-status"].className,
    "newsdesk-status--pending",
  );
  assert.match(
    elements["newsdesk-status"].textContent,
    /Fetching public sources/,
  );
  sandbox.busy = false;
  sandbox.lastRefreshError = null;
  vm.runInContext("render()", ctx);
  assert.equal(
    elements["newsdesk-status"].className,
    "newsdesk-status--success",
  );
  health = elements["newsdesk-health"].children
    .map((x) => x.textContent)
    .join(" ");
  assert.doesNotMatch(health, /Latest refresh failed/);
  sandbox.report = {
    ...old,
    status: "PARTIAL",
    completedAt: "2026-11-28T11:25:00Z",
  };
  vm.runInContext("render()", ctx);
  assert.equal(
    elements["newsdesk-status"].className,
    "newsdesk-status--warning",
  );
  assert.match(elements["newsdesk-status"].textContent, /PARTIAL FEED/);
  sandbox.lastRefreshError = {
    ...error,
    response: {
      status: "INCOMPLETE",
      completedAt: error.failedAt,
      health: [
        {
          name: "SEC",
          status: "UNAVAILABLE",
          count: 0,
          retrievedAt: error.failedAt,
          url: "https://www.sec.gov",
        },
      ],
    },
  };
  vm.runInContext("render()", ctx);
  assert.equal(
    elements["newsdesk-status"].className,
    "newsdesk-status--danger",
  );
  assert.match(elements["newsdesk-status"].textContent, /NO SOURCES AVAILABLE/);
  health = elements["newsdesk-health"].children
    .map((x) => x.textContent)
    .join(" ");
  assert.match(
    health,
    /Latest source health is from the failed refresh attempt/,
  );
  assert.doesNotMatch(health, /SEC · OK/);
  sandbox.report = null;
  sandbox.lastRefreshError = error;
  vm.runInContext("render()", ctx);
  health = elements["newsdesk-health"].children
    .map((x) => x.textContent)
    .join(" ");
  assert.match(health, /provider health is unavailable for this attempt/);
});

test("News desk states source scope before filters and gives mobile status text room to wrap", () => {
  const html = fs.readFileSync(
      new URL("./newsdesk.html", import.meta.url),
      "utf8",
    ),
    css = fs.readFileSync(
      new URL("./command-desk.css", import.meta.url),
      "utf8",
    ),
    scope = html.indexOf('id="newsdesk-scope"'),
    status = html.indexOf('id="newsdesk-status"'),
    filters = html.indexOf('class="newsdesk-controls"'),
    mobile = css.slice(css.lastIndexOf("@media(max-width:430px)"));
  assert.ok(scope >= 0 && scope < status && status < filters);
  for (const source of [
    "Federal Reserve releases",
    "EIA Today in Energy",
    "CoinDesk RSS",
    "SEC current filings",
    "SEC Form 4",
    "BLS schedule",
  ])
    assert.ok(html.slice(scope, status).includes(source), source);
  assert.match(
    html.slice(scope, status),
    /not comprehensive company-news coverage/,
  );
  assert.match(
    html.slice(scope, status),
    /cannot guarantee upstream freshness/,
  );
  assert.match(
    mobile,
    /newsdesk #newsdesk-status\{font:14px\/1\.55 system-ui,sans-serif/,
  );
  assert.match(css, /newsdesk \.newsdesk-tape-state\{font-size:14px/);
  assert.match(css, /\.newsdesk \.newsdesk-story>h3\{font-size:16px/);
  assert.match(
    css,
    /\.newsdesk \.newsdesk-story button,.terminal-v29 \.newsdesk button\{min-height:44px;font-size:14px/,
  );
  assert.match(
    css,
    /\.newsdesk \.newsdesk-controls select,.terminal-v29 \.newsdesk \.newsdesk-controls input:not\(\[type=checkbox\]\)[^}]*font-size:16px/,
  );
  assert.match(css, /\.newsdesk \.newsdesk-controls label[^}]*font-size:14px/);
  assert.match(css, /\.newsdesk \.newsdesk-module \.stamp\{font-size:14px/);
  assert.match(
    css,
    /\.newsdesk \.newsdesk-title button\{max-width:none;min-height:44px/,
  );
  assert.match(
    css,
    /\.newsdesk \.newsdesk-story>small,.terminal-v29 \.newsdesk \.newsdesk-source-cite\{font-size:12px!important/,
  );
  assert.match(
    css,
    /\.newsdesk-scope p,.terminal-v29 \.newsdesk-scope small\{font-size:14px/,
  );
});

test("in-page News alert status is announced and reflects toggles and new matches", async () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    html = fs.readFileSync(new URL("./newsdesk.html", import.meta.url), "utf8"),
    toggleStart = client.indexOf("el('newsdesk-alerts').onchange="),
    toggleEnd = client.indexOf("\nsetInterval", toggleStart),
    refreshStart = client.indexOf("async function refresh(){"),
    refreshEnd = client.indexOf(
      "\nel('newsdesk-refresh').onclick=",
      refreshStart,
    ),
    alertStatus = { textContent: "" },
    alerts = { checked: true },
    elements = {
      "newsdesk-alerts": alerts,
      "newsdesk-alert-status": alertStatus,
      "newsdesk-refresh": { disabled: false },
      "newsdesk-status": { textContent: "" },
      "newsdesk-inbox": {
        replaceChildren(...items) {
          this.items = items;
        },
      },
    },
    events = [],
    item = {
      id: "fixture-new",
      title: "Fictional observed headline",
      url: "https://example.com/fixture",
      category: "Macro",
    };
  assert.match(html, /id="newsdesk-alert-status" role="status"/);
  assert.ok(
    toggleStart >= 0 &&
      toggleEnd > toggleStart &&
      refreshStart >= 0 &&
      refreshEnd > refreshStart,
  );
  vm.runInNewContext(client.slice(toggleStart, toggleEnd), {
    busy: false,
    el: (id) => elements[id],
  });
  alerts.onchange();
  assert.match(alertStatus.textContent, /Enabled for the next refresh/);
  alerts.checked = false;
  alerts.onchange();
  assert.match(alertStatus.textContent, /Off\. No background/);
  alerts.checked = true;
  const sandbox = {
    busy: false,
    lastRefreshError: null,
    report: null,
    seen: new Set(["old"]),
    baseline: true,
    inbox: [],
    R: { completedAt: "2026-11-17T00:00:00Z" },
    companyItems: () => [],
    deskDisplayState: () => ({ status: "Refresh complete" }),
    deskNewItems: () => [item],
    matches: () => true,
    render() {},
    el: (id) => elements[id],
    fetch: async () => ({
      ok: true,
      json: async () => ({
        status: "COMPLETE",
        completedAt: "2026-11-17T01:00:00Z",
        items: [item],
        health: [],
      }),
    }),
    AbortSignal,
    Date,
    window: { dispatchEvent: (e) => events.push(e) },
    CustomEvent: function (type, init) {
      this.type = type;
      this.detail = init.detail;
    },
    link: (text, url) => ({ textContent: text, href: url }),
  };
  await vm.runInNewContext(
    client.slice(refreshStart, refreshEnd) + ";refresh()",
    sandbox,
  );
  assert.match(
    alertStatus.textContent,
    /1 newly observed matches this refresh/,
  );
  assert.equal(elements["newsdesk-inbox"].items.length, 1);
  assert.equal(elements["newsdesk-refresh"].disabled, false);
  assert.equal(events[0].type, "desk:updated");
});

test("News alerts use the setting from refresh start when toggled during a pending request", async () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    toggleStart = client.indexOf("el('newsdesk-alerts').onchange="),
    toggleEnd = client.indexOf("\nsetInterval", toggleStart),
    refreshStart = client.indexOf("async function refresh(){"),
    refreshEnd = client.indexOf(
      "\nel('newsdesk-refresh').onclick=",
      refreshStart,
    );
  assert.ok(
    toggleStart >= 0 &&
      toggleEnd > toggleStart &&
      refreshStart >= 0 &&
      refreshEnd > refreshStart,
  );
  const makeContext = (initialAlertState) => {
    let resolveFirst,
      fetchCount = 0;
    const alertStatus = { textContent: "" },
      inboxHost = {
        items: [],
        replaceChildren(...items) {
          this.items = items;
        },
      },
      alerts = { checked: initialAlertState, onchange: null },
      elements = {
        "newsdesk-alerts": alerts,
        "newsdesk-alert-status": alertStatus,
        "newsdesk-refresh": { disabled: false },
        "newsdesk-status": { textContent: "" },
        "newsdesk-inbox": inboxHost,
      },
      items = [
        {
          id: "arrived-in-flight",
          title: "Fictional item seen during first request",
          url: "https://example.com/first",
          category: "Equities",
        },
        {
          id: "arrived-later",
          title: "Fictional item from later request",
          url: "https://example.com/later",
          category: "Equities",
        },
      ],
      sandbox = {
        busy: false,
        lastRefreshError: null,
        report: null,
        seen: new Set(["old"]),
        baseline: true,
        inbox: [],
        R: { completedAt: "2026-11-17T00:00:00Z" },
        companyItems: () => [],
        deskDisplayState: () => ({ status: "Refresh complete" }),
        deskNewItems: (rows, seen) => rows.filter((x) => !seen.has(x.id)),
        matches: () => true,
        render() {},
        el: (id) => elements[id],
        fetch: () => {
          fetchCount++;
          if (fetchCount === 1)
            return new Promise((resolve) => {
              resolveFirst = resolve;
            });
          return Promise.resolve({
            ok: true,
            json: async () => ({
              status: "COMPLETE",
              completedAt: "2026-11-17T02:00:00Z",
              items: [items[1]],
              health: [],
            }),
          });
        },
        AbortSignal,
        Date,
        window: { dispatchEvent() {} },
        CustomEvent: function (type, init) {
          this.type = type;
          this.detail = init.detail;
        },
        link: (text, url) => ({ textContent: text, href: url }),
      },
      context = vm.createContext(sandbox);
    vm.runInContext(client.slice(toggleStart, toggleEnd), context);
    return {
      context,
      sandbox,
      alerts,
      alertStatus,
      inboxHost,
      items,
      firstResponse: () =>
        resolveFirst({
          ok: true,
          json: async () => ({
            status: "COMPLETE",
            completedAt: "2026-11-17T01:00:00Z",
            items: [items[0]],
            health: [],
          }),
        }),
    };
  };
  const enabledLate = makeContext(false),
    first = vm.runInContext(
      client.slice(refreshStart, refreshEnd) + ";refresh()",
      enabledLate.context,
    );
  assert.equal(enabledLate.sandbox.busy, true);
  enabledLate.alerts.checked = true;
  vm.runInContext("el('newsdesk-alerts').onchange()", enabledLate.context);
  assert.match(
    enabledLate.alertStatus.textContent,
    /Enabled for the next refresh.*Setting changed during this refresh.*on at start and remains on at completion/,
  );
  enabledLate.firstResponse();
  await first;
  assert.equal(enabledLate.inboxHost.items.length, 0);
  assert.ok(enabledLate.sandbox.seen.has("arrived-in-flight"));
  assert.equal(enabledLate.sandbox.baseline, true);
  assert.match(
    enabledLate.alertStatus.textContent,
    /Enabled for the next refresh.*Setting changed during this refresh.*on at start and remains on at completion/,
  );
  await vm.runInContext(
    client.slice(refreshStart, refreshEnd) + ";refresh()",
    enabledLate.context,
  );
  assert.equal(enabledLate.inboxHost.items.length, 1);
  assert.match(
    enabledLate.alertStatus.textContent,
    /1 newly observed matches this refresh/,
  );
  const disabledLate = makeContext(true),
    second = vm.runInContext(
      client.slice(refreshStart, refreshEnd) + ";refresh()",
      disabledLate.context,
    );
  disabledLate.alerts.checked = false;
  vm.runInContext("el('newsdesk-alerts').onchange()", disabledLate.context);
  assert.match(
    disabledLate.alertStatus.textContent,
    /Off for the next refresh.*Setting changed during this refresh.*on at start and remains on at completion/,
  );
  disabledLate.firstResponse();
  await second;
  assert.equal(disabledLate.inboxHost.items.length, 0);
  assert.ok(disabledLate.sandbox.seen.has("arrived-in-flight"));
  assert.match(
    disabledLate.alertStatus.textContent,
    /Off for the next refresh.*Setting changed during this refresh.*on at start and remains on at completion/,
  );
});

test("first successful News refresh establishes the alert baseline without claiming new matches", async () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("async function refresh(){"),
    end = client.indexOf("\nel('newsdesk-refresh').onclick=", start),
    alertStatus = { textContent: "" },
    inbox = {
      replaceChildren() {
        throw Error(
          "baseline must not add initial feed items to the alert inbox",
        );
      },
    },
    elements = {
      "newsdesk-refresh": { disabled: false },
      "newsdesk-status": { textContent: "" },
      "newsdesk-alert-status": alertStatus,
      "newsdesk-alerts": { checked: true },
      "newsdesk-inbox": inbox,
    },
    initial = {
      id: "initial-feed-item",
      title: "Fictional initial feed item",
      url: "https://example.com/initial",
      category: "Equities",
    },
    sandbox = {
      busy: false,
      lastRefreshError: null,
      report: null,
      seen: new Set(),
      baseline: false,
      inbox: [],
      R: { completedAt: "2026-11-17T00:00:00Z" },
      companyItems: () => [],
      deskDisplayState: () => ({ status: "Refresh complete" }),
      deskNewItems: (items, seen) => items.filter((x) => !seen.has(x.id)),
      matches: () => true,
      render() {},
      el: (id) => elements[id],
      fetch: async () => ({
        ok: true,
        json: async () => ({
          status: "COMPLETE",
          completedAt: "2026-11-17T01:00:00Z",
          items: [initial],
          health: [],
        }),
      }),
      AbortSignal,
      Date,
      window: { dispatchEvent() {} },
      CustomEvent: function (type, init) {
        this.type = type;
        this.detail = init.detail;
      },
    };
  assert.ok(start >= 0 && end > start);
  const pending = vm.runInNewContext(
    client.slice(start, end) + ";refresh()",
    sandbox,
  );
  assert.match(alertStatus.textContent, /Refresh in progress/);
  await pending;
  assert.match(alertStatus.textContent, /Baseline established/);
  assert.match(alertStatus.textContent, /not counted as new matches/);
  assert.doesNotMatch(alertStatus.textContent, /newly observed matches/);
  assert.equal(sandbox.baseline, true);
  assert.deepEqual(Array.from(sandbox.seen), ["initial-feed-item"]);
});

test("INCOMPLETE first News response does not establish an alert baseline or discard retained alerts", async () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("async function refresh(){"),
    end = client.indexOf("\nel('newsdesk-refresh').onclick=", start);
  assert.ok(start >= 0 && end > start);
  let attempt = 0;
  const alertStatus = { textContent: "" },
    retained = { textContent: "Previously observed item" },
    inboxHost = {
      items: [retained],
      replaceChildren(...items) {
        this.items = items;
      },
    },
    elements = {
      "newsdesk-refresh": { disabled: false },
      "newsdesk-status": { textContent: "" },
      "newsdesk-alert-status": alertStatus,
      "newsdesk-alerts": { checked: true },
      "newsdesk-inbox": inboxHost,
    },
    baselineItem = {
      id: "baseline-after-recovery",
      title: "Fictional baseline item",
      url: "https://example.com/base",
      category: "Equities",
    },
    newItem = {
      id: "new-after-baseline",
      title: "Fictional later item",
      url: "https://example.com/new",
      category: "Equities",
    },
    responses = [
      { status: "INCOMPLETE", items: [], health: [{ status: "UNAVAILABLE" }] },
      {
        status: "PARTIAL",
        items: [baselineItem],
        health: [{ status: "OK" }, { status: "UNAVAILABLE" }],
      },
      {
        status: "PARTIAL",
        items: [baselineItem, newItem],
        health: [{ status: "OK" }, { status: "UNAVAILABLE" }],
      },
    ],
    sandbox = {
      busy: false,
      lastRefreshError: null,
      report: null,
      seen: new Set(["already-seen"]),
      baseline: false,
      inbox: [{ id: "retained" }],
      R: { completedAt: "2026-11-17T00:00:00Z" },
      companyItems: () => [],
      deskDisplayState: (feed) => ({
        status:
          feed?.status === "INCOMPLETE"
            ? "NO SOURCES AVAILABLE"
            : "Refresh complete",
      }),
      deskNewItems: (items, seen) => items.filter((x) => !seen.has(x.id)),
      matches: () => true,
      render() {},
      el: (id) => elements[id],
      fetch: async () => ({ ok: true, json: async () => responses[attempt++] }),
      AbortSignal,
      Date,
      window: { dispatchEvent() {} },
      CustomEvent: function (type, init) {
        this.type = type;
        this.detail = init.detail;
      },
      link: (text, url) => ({ textContent: text, href: url }),
    },
    context = vm.createContext(sandbox);
  await vm.runInContext(client.slice(start, end) + ";refresh()", context);
  assert.match(
    alertStatus.textContent,
    /No sources available; no alert baseline was established/,
  );
  assert.match(alertStatus.textContent, /Existing alert entries are retained/);
  assert.equal(sandbox.baseline, false);
  assert.deepEqual(Array.from(sandbox.seen), ["already-seen"]);
  assert.deepEqual(inboxHost.items, [retained]);
  await vm.runInContext("refresh()", context);
  assert.match(alertStatus.textContent, /Baseline established/);
  assert.match(alertStatus.textContent, /unavailable sources were not checked/);
  assert.equal(sandbox.baseline, true);
  assert.ok(sandbox.seen.has("baseline-after-recovery"));
  assert.deepEqual(inboxHost.items, [retained]);
  await vm.runInContext("refresh()", context);
  assert.match(
    alertStatus.textContent,
    /1 newly observed matches this refresh/,
  );
  assert.match(
    alertStatus.textContent,
    /Some sources were unavailable and were not checked/,
  );
  assert.equal(inboxHost.items.length, 2);
  assert.match(inboxHost.items[0].textContent, /Fictional later item/);
  assert.equal(sandbox.inbox[0].id, "new-after-baseline");
  assert.equal(sandbox.inbox[1].id, "retained");
});

test("News alert status replaces stale success copy on refresh failure and retains the inbox", async () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("async function refresh(){"),
    end = client.indexOf("\nel('newsdesk-refresh').onclick=", start);
  assert.ok(start >= 0 && end > start);
  let attempts = 0;
  const alertStatus = { textContent: "" },
    inboxHost = {
      items: [],
      replaceChildren(...items) {
        this.items = items;
      },
    },
    elements = {
      "newsdesk-refresh": { disabled: false },
      "newsdesk-status": { textContent: "" },
      "newsdesk-alert-status": alertStatus,
      "newsdesk-alerts": { checked: true },
      "newsdesk-inbox": inboxHost,
    },
    events = [],
    item = {
      id: "new-match",
      title: "Fictional observed item",
      url: "https://example.com/fictional",
      category: "Equities",
    },
    sandbox = {
      busy: false,
      lastRefreshError: null,
      report: null,
      seen: new Set(),
      baseline: true,
      inbox: [],
      R: { completedAt: "2026-11-17T00:00:00Z" },
      companyItems: () => [],
      deskDisplayState: (feed, count, scanAt, error) => ({
        status: error
          ? "DESK INCOMPLETE · " + error.message
          : "Refresh complete",
      }),
      deskNewItems: (items, seen) => items.filter((x) => !seen.has(x.id)),
      matches: () => true,
      render() {},
      el: (id) => elements[id],
      fetch: async () => {
        if (++attempts === 2) throw Error("network unavailable");
        return {
          ok: true,
          json: async () => ({
            status: "COMPLETE",
            completedAt: "2026-11-17T01:00:00Z",
            items: [item],
            health: [],
          }),
        };
      },
      AbortSignal,
      Date,
      window: { dispatchEvent: (e) => events.push(e) },
      CustomEvent: function (type, init) {
        this.type = type;
        this.detail = init.detail;
      },
      link: (text, url) => ({ textContent: text, href: url }),
    };
  const context = vm.createContext(sandbox),
    first = vm.runInContext(client.slice(start, end) + ";refresh()", context);
  assert.match(alertStatus.textContent, /Refresh in progress/);
  await first;
  assert.match(
    alertStatus.textContent,
    /1 newly observed matches this refresh/,
  );
  assert.equal(inboxHost.items.length, 1);
  const priorInboxItem = inboxHost.items[0];
  const second = vm.runInContext("refresh()", context);
  assert.match(alertStatus.textContent, /Refresh in progress/);
  await second;
  assert.match(
    alertStatus.textContent,
    /Refresh failed; no new matches were checked/,
  );
  assert.match(
    alertStatus.textContent,
    /Existing in-page alert entries.*retained/,
  );
  assert.doesNotMatch(
    alertStatus.textContent,
    /newly observed matches this refresh/,
  );
  assert.equal(inboxHost.items.length, 1);
  assert.equal(inboxHost.items[0], priorInboxItem);
  assert.equal(events.at(-1).type, "desk:failed");
  const third = vm.runInContext("refresh()", context);
  assert.match(alertStatus.textContent, /Refresh in progress/);
  await third;
  assert.match(
    alertStatus.textContent,
    /0 newly observed matches this refresh/,
  );
  assert.equal(inboxHost.items.length, 1);
  assert.equal(events.at(-1).type, "desk:updated");
});

test("News watchlist reports session-only state when browser storage rejects the write", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    saveStart = client.indexOf("function save(){"),
    saveEnd = client.indexOf("\ntry{const v=", saveStart),
    addStart = client.indexOf("el('newsdesk-add').onclick="),
    addEnd = client.indexOf("\nfunction apply()", addStart);
  assert.ok(
    saveStart >= 0 && saveEnd > saveStart && addStart >= 0 && addEnd > addStart,
  );
  const saveSource = client.slice(saveStart, saveEnd),
    addSource = client.slice(addStart, addEnd),
    rowFixture = { symbol: "FICT", name: "Fictional Systems" },
    run = (storage) => {
      const elements = {
          "newsdesk-company": { value: "fict" },
          "newsdesk-rule": { value: "" },
          "newsdesk-watch-status": { textContent: "" },
          "newsdesk-add": {},
        },
        sandbox = {
          watch: [],
          settings: {},
          el: (id) => elements[id],
          rowList: () => [rowFixture],
          localStorage: storage,
          drawWatch() {},
          render() {},
        };
      vm.runInNewContext(
        saveSource + "\n" + addSource + "\nel('newsdesk-add').onclick()",
        sandbox,
      );
      return {
        watch: sandbox.watch,
        status: elements["newsdesk-watch-status"].textContent,
      };
    },
    failed = run({
      setItem() {
        throw Error("storage blocked");
      },
    }),
    stored = new Map(),
    success = run({ setItem: (key, value) => stored.set(key, value) });
  assert.deepEqual(Array.from(failed.watch), ["FICT"]);
  assert.match(failed.status, /page session only/);
  assert.doesNotMatch(failed.status, /^Saved /);
  assert.deepEqual(Array.from(success.watch), ["FICT"]);
  assert.match(success.status, /^Saved FICT in this browser\.$/);
  assert.ok(stored.has("patel-newsdesk-v1"));
});

test("News watchlist removal announces whether the removal persisted", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    saveStart = client.indexOf("function save(){"),
    saveEnd = client.indexOf("\ntry{const v=", saveStart),
    drawStart = client.indexOf("function drawWatch(){"),
    drawEnd = client.indexOf("\nfunction companyItems()", drawStart);
  assert.ok(
    saveStart >= 0 &&
      saveEnd > saveStart &&
      drawStart >= 0 &&
      drawEnd > drawStart,
  );
  const run = (storage) => {
      const host = {
          children: [],
          replaceChildren(...items) {
            this.children = items;
          },
          append(item) {
            this.children.push(item);
          },
        },
        status = { textContent: "Saved FICT in this browser." },
        elements = {
          "newsdesk-rule": { value: "" },
          "newsdesk-watchlist": host,
          "newsdesk-watch-status": status,
        },
        sandbox = {
          watch: ["FICT"],
          settings: {},
          el: (id) => elements[id],
          node: (tag, text) => ({ tag, textContent: text }),
          rowList: () => [],
          localStorage: storage,
          render() {},
        };
      vm.runInNewContext(
        client.slice(saveStart, saveEnd) +
          "\n" +
          client.slice(drawStart, drawEnd) +
          "\ndrawWatch();",
        sandbox,
      );
      host.children[0].onclick();
      return {
        watch: sandbox.watch,
        status: status.textContent,
        stored: storage.values?.get("patel-newsdesk-v1"),
      };
    },
    stored = new Map(),
    success = run({
      values: stored,
      setItem: (key, value) => stored.set(key, value),
    }),
    failed = run({
      setItem() {
        throw Error("storage blocked");
      },
    });
  assert.deepEqual(Array.from(success.watch), []);
  assert.match(success.status, /Removed FICT from this browser’s watchlist/);
  assert.deepEqual(JSON.parse(success.stored).watch, []);
  assert.deepEqual(Array.from(failed.watch), []);
  assert.match(failed.status, /Removed FICT for this page session only/);
});

test("News Apply rule rejects a mixed valid/unknown expression and keeps the prior filter", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("function apply(){"),
    end = client.indexOf(
      "\nfor(const c of document.querySelectorAll('[data-panel]'))",
      start,
    );
  assert.ok(start >= 0 && end > start);
  const run = (value) => {
    let writes = 0,
      renders = 0;
    const elements = {
        "newsdesk-rule": { value },
        "newsdesk-rule-preview": { textContent: "" },
        "newsdesk-apply": {},
        "newsdesk-clear": {},
      },
      active = { recognized: true, tickers: ["OLD"], sectors: [], terms: [] },
      sandbox = {
        rule: active,
        parseDeskRule,
        el: (id) => elements[id],
        save() {
          writes++;
        },
        render() {
          renders++;
        },
        document: { querySelectorAll: () => [] },
      };
    vm.runInNewContext(
      client.slice(start, end) + "\nel('newsdesk-apply').onclick()",
      sandbox,
    );
    return {
      rule: sandbox.rule,
      status: elements["newsdesk-rule-preview"].textContent,
      writes,
      renders,
    };
  };
  const bad = run("term:guidance; bogus:thing");
  assert.deepEqual(Array.from(bad.rule.tickers), ["OLD"]);
  assert.match(bad.status, /Rule not recognized/);
  assert.equal(bad.writes, 0);
  assert.equal(bad.renders, 0);
  const good = run("sector:Energy; term:production|shortage");
  assert.equal(good.rule.recognized, true);
  assert.deepEqual(Array.from(good.rule.sectors), ["energy"]);
  assert.deepEqual(Array.from(good.rule.terms), ["production", "shortage"]);
  assert.equal(good.writes, 1);
  assert.equal(good.renders, 1);
});

test("News Apply labels an invalid draft as unfiltered when no prior rule exists", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("function apply(){"),
    end = client.indexOf(
      "\nfor(const c of document.querySelectorAll('[data-panel]'))",
      start,
    );
  assert.ok(start >= 0 && end > start);
  const elements = {
      "newsdesk-rule": { value: "term:guidance; unsupported:value" },
      "newsdesk-rule-preview": { textContent: "" },
      "newsdesk-apply": {},
      "newsdesk-clear": {},
    },
    sandbox = {
      rule: parseDeskRule(""),
      parseDeskRule,
      el: (id) => elements[id],
      save() {
        throw Error("invalid draft must not save");
      },
      render() {
        throw Error("invalid draft must not change the active render");
      },
      document: { querySelectorAll: () => [] },
    };
  vm.runInNewContext(
    client.slice(start, end) + "\nel('newsdesk-apply').onclick()",
    sandbox,
  );
  assert.equal(sandbox.rule.recognized, false);
  assert.deepEqual(Array.from(sandbox.rule.terms), []);
  assert.match(
    elements["newsdesk-rule-preview"].textContent,
    /No filter is active; results remain unfiltered/,
  );
  assert.match(
    elements["newsdesk-rule-preview"].textContent,
    /Rule not recognized/,
  );
});

test("News preview warns when an older invalid rule is loaded with no active filter", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    previewStart = client.indexOf(
      "const groupText=",
      client.indexOf("function render(){"),
    ),
    previewEnd = client.indexOf("\n", previewStart);
  assert.ok(previewStart >= 0 && previewEnd > previewStart);
  const elements = {
      "newsdesk-rule": { value: "term:guidance; bogus:topic" },
      "newsdesk-rule-preview": { textContent: "" },
    },
    sandbox = {
      rule: parseDeskRule(elements["newsdesk-rule"].value),
      parseDeskRule,
      el: (id) => elements[id],
    };
  vm.runInNewContext(client.slice(previewStart, previewEnd), sandbox);
  assert.equal(sandbox.rule.recognized, false);
  assert.match(
    elements["newsdesk-rule-preview"].textContent,
    /Rule not recognized/,
  );
  assert.match(
    elements["newsdesk-rule-preview"].textContent,
    /No filter is active; results remain unfiltered/,
  );
});

test("News filter Apply preserves separate clause groups in the active preview", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("function apply(){"),
    end = client.indexOf(
      "\nfor(const c of document.querySelectorAll('[data-panel]'))",
      start,
    ),
    previewStart = client.indexOf(
      "const groupText=",
      client.indexOf("function render(){"),
    ),
    previewEnd = client.indexOf("\n", previewStart);
  assert.ok(
    start >= 0 && end > start && previewStart >= 0 && previewEnd > previewStart,
  );
  const elements = {
    "newsdesk-rule": { value: "term:earnings|revenue; term:guidance" },
    "newsdesk-rule-preview": { textContent: "" },
    "newsdesk-apply": {},
    "newsdesk-clear": {},
  };
  let context;
  const sandbox = {
    rule: parseDeskRule(""),
    parseDeskRule,
    el: (id) => elements[id],
    save() {},
    render() {
      vm.runInContext(client.slice(previewStart, previewEnd), context);
    },
    document: { querySelectorAll: () => [] },
  };
  context = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(start, end) + "\nel('newsdesk-apply').onclick()",
    context,
  );
  assert.equal(
    deskMatches({ title: "Acme guidance only" }, sandbox.rule, []),
    false,
  );
  assert.equal(
    deskMatches({ title: "Acme revenue and guidance" }, sandbox.rule, []),
    true,
  );
  assert.match(
    elements["newsdesk-rule-preview"].textContent,
    /term:\(earnings OR revenue\) AND term:guidance/,
  );
  assert.match(
    elements["newsdesk-rule-preview"].textContent,
    /OR within each group; AND between groups/,
  );
});

test("News preset buttons apply their filters and Clear removes and persists them", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    saveStart = client.indexOf("function save(){"),
    saveEnd = client.indexOf("\ntry{const v=", saveStart),
    start = client.indexOf("function apply(){"),
    end = client.indexOf(
      "\nfor(const c of document.querySelectorAll('[data-panel]'))",
      start,
    ),
    previewStart = client.indexOf(
      "const groupText=",
      client.indexOf("function render(){"),
    ),
    previewEnd = client.indexOf("\n", previewStart);
  assert.ok(
    saveStart >= 0 &&
      saveEnd > saveStart &&
      start >= 0 &&
      end > start &&
      previewStart >= 0 &&
      previewEnd > previewStart,
  );
  const presets = [
      { dataset: { rule: "term:acquisition|merger|acquire" } },
      { dataset: { rule: "term:guidance|earnings|revenue" } },
      { dataset: { rule: "term:outage|recall|shortage|halt" } },
    ],
    elements = {
      "newsdesk-rule": { value: "" },
      "newsdesk-rule-preview": { textContent: "" },
      "newsdesk-apply": {},
      "newsdesk-clear": {},
    },
    saved = new Map();
  let context,
    renders = 0;
  const sandbox = {
    watch: [],
    settings: {},
    rule: parseDeskRule(""),
    parseDeskRule,
    localStorage: { setItem: (key, value) => saved.set(key, value) },
    el: (id) => elements[id],
    render() {
      renders++;
      vm.runInContext(
        "(()=>{" + client.slice(previewStart, previewEnd) + "})()",
        context,
      );
    },
    document: {
      querySelectorAll: (selector) =>
        selector === "[data-rule]" ? presets : [],
    },
  };
  context = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(saveStart, saveEnd) + "\n" + client.slice(start, end),
    context,
  );
  const expected = ["acquisition", "guidance", "outage"];
  for (let i = 0; i < presets.length; i++) {
    presets[i].onclick();
    assert.equal(sandbox.rule.recognized, true);
    assert.equal(
      JSON.parse(saved.get("patel-newsdesk-v1")).ruleText,
      presets[i].dataset.rule,
    );
    assert.equal(
      deskMatches(
        { title: "Fictional company " + expected[i] },
        sandbox.rule,
        [],
      ),
      true,
    );
    assert.equal(
      deskMatches({ title: "Routine dividend update" }, sandbox.rule, []),
      false,
    );
    assert.match(
      elements["newsdesk-rule-preview"].textContent,
      /^Applied: term:/,
    );
  }
  const beforeClear = renders;
  elements["newsdesk-clear"].onclick();
  assert.equal(elements["newsdesk-rule"].value, "");
  assert.equal(sandbox.rule.recognized, false);
  assert.equal(JSON.parse(saved.get("patel-newsdesk-v1")).ruleText, "");
  assert.equal(
    deskMatches({ title: "Routine dividend update" }, sandbox.rule, []),
    true,
  );
  assert.equal(renders, beforeClear + 1);
  assert.match(
    elements["newsdesk-rule-preview"].textContent,
    /^No structured rule applied\./,
  );
});

test("News search, channel, and watch-only inputs rerender without mixing issuers", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    matchStart = client.indexOf("function matches(x){"),
    matchEnd = client.indexOf("\nfunction setDeskMatchCount", matchStart),
    listenerStart = client.indexOf("for(const id of ['newsdesk-query'"),
    listenerEnd = client.indexOf("\n", listenerStart);
  assert.ok(
    matchStart >= 0 &&
      matchEnd > matchStart &&
      listenerStart >= 0 &&
      listenerEnd > listenerStart,
  );
  const rows = [
      { symbol: "FICT", name: "Fictional Systems", sector: "Technology" },
      { symbol: "OTHR", name: "Other Systems", sector: "Industrials" },
    ],
    items = [
      {
        id: "f-insider",
        title: "Fictional Systems reports guidance",
        category: "Insiders",
      },
      {
        id: "f-filing",
        title: "Fictional Systems annual filing",
        category: "Filings",
      },
      {
        id: "o-guidance",
        title: "Other Systems (OTHR) reports guidance",
        category: "Filings",
      },
      { id: "unconfirmed", title: "FICT energy update", category: "Energy" },
    ],
    elements = Object.fromEntries(
      ["newsdesk-query", "newsdesk-channel", "newsdesk-watch-only"].map(
        (id) => [
          id,
          {
            value: id === "newsdesk-channel" ? "All" : "",
            checked: false,
            listeners: {},
            addEventListener(type, fn) {
              this.listeners[type] = fn;
            },
          },
        ],
      ),
    );
  let context,
    visible = [];
  const sandbox = {
    el: (id) => elements[id],
    deskCompanyMentions,
    deskNewsMentionRows: (item) => deskCompanyMentions(item, rows),
    deskMatches,
    rowList: () => rows,
    watch: ["FICT"],
    rule: parseDeskRule(""),
    render() {
      visible = items.filter(context.matches);
    },
  };
  context = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(matchStart, matchEnd) +
      "\n" +
      client.slice(listenerStart, listenerEnd),
    context,
  );
  sandbox.render();
  assert.deepEqual(
    visible.map((x) => x.id),
    items.map((x) => x.id),
  );
  elements["newsdesk-channel"].value = "Filings";
  elements["newsdesk-channel"].listeners.input();
  assert.deepEqual(
    visible.map((x) => x.id),
    ["f-insider", "f-filing", "o-guidance"],
  );
  elements["newsdesk-query"].value = "guidance";
  elements["newsdesk-query"].listeners.input();
  assert.deepEqual(
    visible.map((x) => x.id),
    ["f-insider", "o-guidance"],
  );
  elements["newsdesk-watch-only"].checked = true;
  elements["newsdesk-watch-only"].listeners.input();
  assert.deepEqual(
    visible.map((x) => x.id),
    ["f-insider"],
  );
  sandbox.watch = ["OTHR"];
  elements["newsdesk-watch-only"].listeners.input();
  assert.deepEqual(
    visible.map((x) => x.id),
    ["o-guidance"],
  );
  elements["newsdesk-query"].value = "";
  elements["newsdesk-query"].listeners.input();
  assert.deepEqual(
    visible.map((x) => x.id),
    ["o-guidance"],
  );
});

test("News card displays only publisher feed text in place with safe text nodes and preserves company-specific headlines", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    helperStart = client.indexOf("function publisherTextNode("),
    helperEnd = client.indexOf("\nfunction deskTodayDateKey", helperStart),
    companyStart = client.indexOf("function companyItems()"),
    companyEnd = client.indexOf("\nfunction deskDisplayState", companyStart),
    renderStart = client.indexOf("function render(){"),
    renderEnd = client.indexOf("\nasync function refresh()", renderStart),
    sourceIndex = client.indexOf(
      "const source=node('p',null,'newsdesk-source-cite')",
      renderStart,
    );
  assert.ok(
    helperStart >= 0 &&
      helperEnd > helperStart &&
      companyStart >= 0 &&
      companyEnd > companyStart &&
      sourceIndex > renderStart &&
      renderEnd > renderStart,
  );
  const mkNode = (tag, text, cls) => ({
    tag,
    textContent: text == null ? "" : String(text),
    className: cls || "",
    children: [],
    append(...items) {
      this.children.push(...items);
    },
  });
  let rows = [
    {
      symbol: "FICT",
      name: "Fictional Systems",
      headlines: [
        {
          title: "Fictional launch",
          url: "https://example.com/fict",
          description: "Fictional Systems says a new product began shipping.",
        },
      ],
    },
    {
      symbol: "OTHR",
      name: "Other Systems",
      headlines: [
        {
          title: "Other launch",
          url: "https://example.com/other",
          description: "Other Systems reported a separate launch.",
        },
      ],
    },
  ];
  const sandbox = {
      node: mkNode,
      rowList: () => rows,
      deskURL: (url) => url.startsWith("https://"),
      deskHeadlineMatches: () => true,
      R: { completedAt: "2026-11-20T00:00:00Z" },
    },
    context = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(helperStart, helperEnd) +
      "\n" +
      client.slice(companyStart, companyEnd),
    context,
  );
  const panel = vm.runInContext(
    "publisherTextNode({feedText:'Company text <img src=x onerror=alert(1)>'})",
    context,
  );
  assert.equal(panel.className, "newsdesk-publisher-text");
  assert.match(
    panel.children[0].textContent,
    /PUBLISHER FEED TEXT · NOT THE FULL ARTICLE/,
  );
  assert.equal(
    panel.children[1].textContent,
    "Company text <img src=x onerror=alert(1)>",
  );
  assert.equal(Object.hasOwn(panel.children[1], "innerHTML"), false);
  const empty = vm.runInContext("publisherTextNode({feedText:null})", context);
  assert.match(empty.textContent, /headline only/);
  const longText = "Publisher detail ".repeat(40),
    expanded = vm.runInContext(
      "publisherTextNode({feedText:" + JSON.stringify(longText) + "})",
      context,
    );
  assert.equal(expanded.children[2].tag, "details");
  assert.equal(
    expanded.children[2].children[0].textContent,
    "Show complete feed text",
  );
  assert.equal(expanded.children[2].children[1].textContent, longText.trim());
  const first = vm.runInContext("companyItems()", context);
  assert.equal(
    first[0].feedText,
    "Fictional Systems says a new product began shipping.",
  );
  rows = [rows[1]];
  const switched = vm.runInContext("companyItems()", context);
  assert.equal(switched[0].companySymbol, "OTHR");
  assert.equal(
    switched[0].feedText,
    "Other Systems reported a separate launch.",
  );
  assert.doesNotMatch(switched[0].feedText, /Fictional/);
  assert.ok(
    client.indexOf("publisherTextNode(x)", renderStart) < sourceIndex,
    "rendered feed text must precede the source citation",
  );
  assert.match(
    client.slice(sourceIndex, renderEnd),
    /Feed text only · full article not read/,
  );
});

test("News exact-company research CTA is shown only for a URL in that company feed", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    helperStart = client.indexOf("function publisherTextNode("),
    helperEnd = client.indexOf("\nfunction deskDisplayState", helperStart),
    renderStart = client.indexOf("function render(){"),
    renderEnd = client.indexOf("\nasync function refresh()", renderStart);
  assert.ok(
    helperStart >= 0 &&
      helperEnd > helperStart &&
      renderStart > helperEnd &&
      renderEnd > renderStart,
  );
  const mkNode = (tag, text, cls) => ({
      tag,
      textContent: text == null ? "" : String(text),
      className: cls || "",
      children: [],
      disabled: false,
      value: "",
      checked: false,
      append(...items) {
        this.children.push(...items);
      },
      replaceChildren(...items) {
        this.children = [...items];
      },
    }),
    tape = mkNode("div"),
    state = mkNode("p"),
    elements = { "newsdesk-tape": tape, "newsdesk-tape-state": state },
    row = {
      symbol: "FICT",
      name: "Fictional Systems",
      headlines: [
        {
          title: "Fictional Systems contract",
          url: "https://wire.example/story?utm_source=scan#top",
        },
      ],
    },
    events = [];
  let currentRows = [row];
  const sandbox = {
    node: mkNode,
    link: (text, url) => Object.assign(mkNode("a", text), { href: url }),
    el: (id) => elements[id] || (elements[id] = mkNode("div")),
    report: {
      items: [
        {
          id: "macro-1",
          title: "Fictional Systems contract update",
          url: "https://wire.example/story",
          category: "Energy",
          source: "EIA",
          publishedAt: null,
          retrievedAt: "2026-11-20T18:00:00Z",
          feedText: "Publisher-provided text.",
          contentRead: false,
        },
      ],
    },
    R: { rows: currentRows, completedAt: "2026-11-20T18:00:00Z" },
    rowList: () => currentRows,
    lastRefreshError: null,
    busy: false,
    rule: {
      recognized: false,
      tickerGroups: [],
      sectorGroups: [],
      termGroups: [],
    },
    watch: [],
    parseDeskRule: () => ({ recognized: false }),
    matches: () => true,
    setDeskMatchCount() {},
    document: { createTextNode: (text) => mkNode("#text", text) },
    companyItems: () => [],
    deskDisplayState: () => ({ tape: "feed state" }),
    dedupeDesk: (xs) => xs,
    deskBrief: () => "Research checklist.",
    deskCompanyMentions,
    deskURL: (url) => {
      try {
        const u = new URL(url);
        return u.protocol === "https:" ? u.href : null;
      } catch {
        return null;
      }
    },
    deskHeadlineMatches: () => true,
    window: {
      dispatchEvent(event) {
        events.push(event);
      },
    },
    CustomEvent: function (type, init) {
      this.type = type;
      this.detail = init.detail;
    },
    location: { hash: "" },
  };
  sandbox.URL = URL;
  const context = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(helperStart, helperEnd) +
      "\n" +
      client.slice(renderStart, renderEnd) +
      "\nrender();",
    context,
  );
  assert.equal(
    vm.runInContext(
      "deskResearchableForRow({url:'https://wire.example/story'},rowList()[0])",
      context,
    ),
    true,
  );
  let card = tape.children[0],
    actions = card.children.filter((n) => n.tag === "button");
  const textIndex = card.children.findIndex(
      (n) => n.className === "newsdesk-publisher-text",
    ),
    sourceIndex = card.children.findIndex(
      (n) => n.className === "newsdesk-source-cite",
    );
  assert.ok(textIndex >= 0);
  assert.equal(
    sourceIndex,
    textIndex + 1,
    "source citation should sit immediately below the publisher text",
  );
  assert.equal(
    actions.some((n) => /^Research /.test(n.textContent)),
    true,
    "an exact URL match in the company feed remains actionable",
  );
  actions.find((n) => /^Research /.test(n.textContent)).onclick();
  assert.equal(events.length, 1);
  assert.equal(events[0].detail.row, row);
  assert.equal(events[0].detail.story, sandbox.report.items[0]);
  assert.equal(sandbox.location.hash, "overview");
  sandbox.report.items[0].feedText = null;
  context.render();
  card = tape.children[0];
  const headlineOnlyIndex = card.children.findIndex(
      (n) => n.className === "newsdesk-no-feed-text",
    ),
    headlineSourceIndex = card.children.findIndex(
      (n) => n.className === "newsdesk-source-cite",
    );
  assert.ok(headlineOnlyIndex >= 0);
  assert.equal(
    headlineSourceIndex,
    headlineOnlyIndex + 1,
    "headline-only state still keeps its source adjacent",
  );
  sandbox.report.items[0].feedText = "Publisher-provided text.";
  sandbox.report.items[0].url = "https://eia.gov/unrelated";
  sandbox.report.items[0].title = "Fictional Systems contract update";
  context.render();
  card = tape.children[0];
  actions = card.children.filter((n) => n.tag === "button");
  assert.equal(
    actions.some((n) => /^Research /.test(n.textContent)),
    false,
    "a name-only mention must not launch a request that the exact-feed API will reject",
  );
  assert.ok(
    card.children.some((n) =>
      /not in the displayed company feed/.test(n.textContent),
    ),
  );
  assert.ok(
    card.children.some((n) => n.className === "newsdesk-source-cite"),
    "the original source remains available",
  );
  const otherRow = {
    symbol: "OTHR",
    name: "Other Systems",
    headlines: [
      { title: "Other Systems contract", url: "https://other.example/story" },
    ],
  };
  currentRows = [otherRow];
  sandbox.R.rows = currentRows;
  context.render();
  const oldMention = tape.children[0],
    otherCard = tape.children.find(
      (c) => c.children[1]?.textContent === "Other Systems contract",
    );
  assert.equal(
    oldMention.children.some(
      (n) => n.tag === "button" && /^Research /.test(n.textContent),
    ),
    false,
    "switching companies cannot leave a Research action for the former issuer",
  );
  assert.ok(
    otherCard.children.some(
      (n) => n.tag === "button" && n.textContent === "Research OTHR",
    ),
    "the new company retains its exact-feed action",
  );
});

test("News matching count is a persistent polite live status and updates only when changed", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    html = fs.readFileSync(new URL("./newsdesk.html", import.meta.url), "utf8"),
    start = client.indexOf("function setDeskMatchCount("),
    end = client.indexOf("\nfunction render()", start);
  assert.ok(start >= 0 && end > start);
  assert.match(
    html,
    /id="newsdesk-match-count"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/,
  );
  let value = "No feed items evaluated yet.",
    writes = 0;
  const status = {
      get textContent() {
        return value;
      },
      set textContent(next) {
        writes++;
        value = next;
      },
    },
    sandbox = { el: (id) => (id === "newsdesk-match-count" ? status : null) };
  vm.runInNewContext(
    client.slice(start, end) +
      "\nsetDeskMatchCount(3);setDeskMatchCount(3);setDeskMatchCount(1);",
    sandbox,
  );
  assert.equal(
    value,
    "1 matching item · showing first 80 · feed windows are bounded",
  );
  assert.equal(writes, 2);
  vm.runInNewContext(
    client.slice(start, end) + "\nsetDeskMatchCount(0);",
    sandbox,
  );
  assert.equal(
    value,
    "0 matching items · showing first 80 · feed windows are bounded",
  );
  assert.equal(writes, 3);
});

test("HTTP-200 INCOMPLETE News refresh retains prior stories and alerts until a usable response returns", async () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    start = client.indexOf("async function refresh(){"),
    end = client.indexOf("\nel('newsdesk-refresh').onclick=", start),
    stateStart = client.indexOf("function deskDisplayState("),
    stateEnd = client.indexOf("\nfunction matches(", stateStart),
    elements = {
      "newsdesk-refresh": { disabled: false },
      "newsdesk-status": { textContent: "" },
      "newsdesk-alert-status": { textContent: "" },
      "newsdesk-alerts": { checked: true },
      "newsdesk-inbox": {
        replaceChildren(...items) {
          this.items = items;
        },
      },
    },
    events = [];
  assert.ok(
    start >= 0 && end > start && stateStart >= 0 && stateEnd > stateStart,
  );
  const state = vm.runInNewContext(
      client.slice(stateStart, stateEnd) + ";deskDisplayState",
      {},
    ),
    oldItem = {
      id: "old-story",
      title: "Previously available source story",
      category: "Equities",
      retrievedAt: "2026-11-17T03:00:00Z",
    },
    oldReport = {
      status: "COMPLETE",
      completedAt: "2026-11-17T03:10:00Z",
      items: [oldItem],
      health: [{ name: "Provider 1", status: "OK" }],
      budget: "old budget",
      latency: "old latency",
    },
    incomplete = {
      status: "INCOMPLETE",
      completedAt: "2026-11-17T04:00:00Z",
      cacheHit: false,
      items: [],
      health: Array.from({ length: 6 }, (_, i) => ({
        name: "Provider " + i,
        status: "UNAVAILABLE",
        count: 0,
        retrievedAt: "2026-11-17T04:00:00Z",
        detail: "HTTP 403",
        url: "https://example.com/feed",
      })),
    },
    baselineItem = {
      id: "baseline-after-recovery",
      title: "Fictional baseline item",
      url: "https://example.com/base",
      category: "Equities",
    },
    newItem = {
      id: "new-after-recovery",
      title: "Fictional later item",
      url: "https://example.com/new",
      category: "Equities",
    },
    recovered = {
      status: "PARTIAL",
      completedAt: "2026-11-17T05:00:00Z",
      items: [baselineItem, newItem],
      health: [
        { name: "Provider 1", status: "OK" },
        { name: "Provider 2", status: "UNAVAILABLE" },
      ],
    },
    responses = [incomplete, recovered];
  let attempt = 0,
    tape = "",
    visible = [];
  const sandbox = {
    busy: false,
    lastRefreshError: null,
    seen: new Set(["old-story", "already-seen"]),
    baseline: true,
    inbox: [{ id: "retained-alert" }],
    report: oldReport,
    R: { completedAt: "2026-10-06T16:30:00.356Z" },
    companyItems: () => [],
    deskDisplayState: state,
    deskNewItems: (items, seen) => items.filter((x) => !seen.has(x.id)),
    matches: () => true,
    render() {
      tape = state(
        sandbox.report,
        0,
        sandbox.R.completedAt,
        sandbox.lastRefreshError,
        sandbox.busy,
      ).tape;
      visible = (sandbox.report?.items || []).filter(
        (x) => x.category !== "Calendar",
      );
    },
    el: (id) => elements[id],
    fetch: async () => ({ ok: true, json: async () => responses[attempt++] }),
    AbortSignal,
    Date,
    window: { dispatchEvent: (e) => events.push(e) },
    CustomEvent: function (type, init) {
      this.type = type;
      this.detail = init.detail;
    },
    link: (text, url) => ({ textContent: text, href: url }),
  };
  const context = vm.createContext(sandbox);
  await vm.runInContext(client.slice(start, end) + ";refresh()", context);
  assert.equal(elements["newsdesk-refresh"].disabled, false);
  assert.equal(
    sandbox.report,
    oldReport,
    "provider-level failure must not replace the last successful report",
  );
  assert.deepEqual(visible, [oldItem]);
  assert.equal(visible[0].retrievedAt, "2026-11-17T03:00:00Z");
  assert.match(elements["newsdesk-status"].textContent, /NO SOURCES AVAILABLE/);
  assert.match(
    elements["newsdesk-status"].textContent,
    /last attempt 2026-11-17T04:00:00Z · 0\/6 sources responded/,
  );
  assert.match(
    elements["newsdesk-status"].textContent,
    /previous feed response 2026-11-17T03:10:00Z remains visible/i,
  );
  assert.match(tape, /NO SOURCES AVAILABLE/);
  assert.match(tape, /previous feed response 2026-11-17T03:10:00Z/i);
  assert.equal(
    sandbox.lastRefreshError.response,
    incomplete,
    "latest provider health remains available for the health panel",
  );
  assert.deepEqual(Array.from(sandbox.seen), ["old-story", "already-seen"]);
  assert.equal(sandbox.baseline, true);
  assert.deepEqual(sandbox.inbox, [{ id: "retained-alert" }]);
  assert.match(
    elements["newsdesk-alert-status"].textContent,
    /previous baseline and alert entries are retained/,
  );
  assert.equal(events[0].type, "desk:failed");
  await vm.runInContext("refresh()", context);
  assert.equal(
    sandbox.report,
    recovered,
    "first usable response replaces the retained report",
  );
  assert.equal(
    sandbox.lastRefreshError,
    null,
    "recovery clears the outage state",
  );
  assert.equal(events[1].type, "desk:updated");
  assert.ok(sandbox.seen.has("baseline-after-recovery"));
  assert.ok(sandbox.seen.has("new-after-recovery"));
  assert.equal(sandbox.inbox[0].id, "baseline-after-recovery");
  assert.equal(sandbox.inbox[1].id, "new-after-recovery");
  assert.equal(sandbox.inbox[2].id, "retained-alert");
  assert.match(
    elements["newsdesk-alert-status"].textContent,
    /2 newly observed matches this refresh/,
  );
});

test("News JSON export applies real structured rules with the active channel, query, watchlist, and panel settings", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    matchStart = client.indexOf("function matches("),
    matchEnd = client.indexOf("\nfunction render(", matchStart),
    exportStart = client.indexOf("el('newsdesk-export').onclick="),
    exportEnd = client.indexOf("\nnew MutationObserver", exportStart),
    elements = {
      "newsdesk-export": {},
      "newsdesk-channel": { value: "Insiders" },
      "newsdesk-query": { value: "Form 4" },
      "newsdesk-watch-only": { checked: true },
    },
    panelControls = [
      { dataset: { panel: "headlines" }, checked: true },
      { dataset: { panel: "calendar" }, checked: true },
      { dataset: { panel: "health" }, checked: true },
    ];
  assert.ok(
    matchStart >= 0 &&
      matchEnd > matchStart &&
      exportStart >= 0 &&
      exportEnd > exportStart,
  );
  let downloaded = "";
  const payload = JSON.stringify({
      status: "COMPLETE",
      startedAt: "2026-11-17T03:00:00Z",
      completedAt: "2026-11-17T03:00:08Z",
      cacheHit: false,
      health: [{ name: "SEC", status: "OK" }],
      items: [
        {
          id: "equities-1",
          category: "Equities",
          title: "Fictional Form 4 ownership roundup",
          companySymbol: "FICT",
          url: "https://example.com/equities",
        },
        {
          id: "insiders-1",
          category: "Insiders",
          title: "Fictional Systems Form 4 ownership",
          companySymbol: "FICT",
          url: "https://example.com/insiders",
        },
        {
          id: "insiders-2",
          category: "Insiders",
          title: "Other company Form 4 ownership",
          companySymbol: "OTHR",
          url: "https://example.com/other",
        },
        {
          id: "insiders-3",
          category: "Insiders",
          title: "Fictional Systems Form 4 leadership change",
          companySymbol: "FICT",
          url: "https://example.com/no-rule-match",
        },
      ],
    }),
    rows = [
      { symbol: "FICT", name: "Fictional Systems", sector: "Technology" },
      { symbol: "OTHR", name: "Other Company", sector: "Industrials" },
    ];
  const downloadLink = {
      clicked: false,
      click() {
        this.clicked = true;
      },
    },
    sandbox = {
      el: (id) => elements[id],
      document: { querySelectorAll: () => panelControls },
      report: JSON.parse(payload),
      watch: ["FICT"],
      rule: parseDeskRule("ticker:FICT; sector:Technology; term:ownership"),
      settings: {},
      companyItems: () => [],
      dedupeDesk: (xs) => xs,
      deskCompanyMentions: () => [],
      deskNewsMentionRows: (item) =>
        item.companySymbol
          ? rows.filter((r) => r.symbol === item.companySymbol)
          : [],
      rowList: () => rows,
      deskMatches,
      Blob: class {
        constructor(parts) {
          this.value = parts.join("");
        }
      },
      URL: {
        createObjectURL: (blob) => {
          downloaded = blob.value;
          return "blob:fixture";
        },
        revokeObjectURL() {},
      },
      node: () => downloadLink,
      setTimeout() {},
    };
  const context = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(matchStart, matchEnd) +
      ";" +
      client.slice(exportStart, exportEnd) +
      ";el('newsdesk-export').onclick()",
    context,
  );
  const out = JSON.parse(downloaded);
  assert.equal(downloadLink.clicked, true);
  assert.equal(downloadLink.download, "patel-research-desk.json");
  assert.equal(out.view.channel, "Insiders");
  assert.equal(out.view.query, "Form 4");
  assert.equal(out.view.watchOnly, true);
  assert.deepEqual(out.view.watchSymbols, ["FICT"]);
  assert.deepEqual(out.view.panels, {
    headlines: true,
    calendar: true,
    health: true,
  });
  assert.deepEqual(out.view.rule.tickerGroups, [["FICT"]]);
  assert.deepEqual(out.view.rule.sectorGroups, [["technology"]]);
  assert.deepEqual(out.view.rule.termGroups, [["ownership"]]);
  assert.equal(out.matchingItemCount, 1);
  assert.equal(out.visibleItemCount, 1);
  assert.equal(out.visibleItemsTruncated, false);
  assert.equal(
    out.sourceReportScope,
    "Unfiltered source response for audit context; active filters apply to visibleItems.",
  );
  assert.deepEqual(
    out.visibleItems.map((x) => x.id),
    ["insiders-1"],
  );
  assert.equal(out.source.completedAt, "2026-11-17T03:00:08Z");
  assert.equal(out.report.items.length, 4);
  panelControls[1].checked = false;
  downloaded = "";
  vm.runInContext("el('newsdesk-export').onclick()", context);
  assert.deepEqual(JSON.parse(downloaded).view.panels, {
    headlines: true,
    calendar: false,
    health: true,
  });
  sandbox.report = {
    ...JSON.parse(payload),
    items: Array.from({ length: 82 }, (_, i) => ({
      id: "large-" + i,
      category: "Insiders",
      title: "Fictional Systems Form 4 ownership " + i,
      companySymbol: "FICT",
      url: "https://example.com/" + i,
    })),
  };
  downloaded = "";
  vm.runInContext("el('newsdesk-export').onclick()", context);
  const large = JSON.parse(downloaded);
  assert.equal(large.matchingItemCount, 82);
  assert.equal(large.visibleItemCount, 80);
  assert.equal(large.visibleItems.length, 80);
  assert.equal(large.visibleItemsTruncated, true);
  sandbox.report = {
    ...JSON.parse(payload),
    items: [
      {
        id: "zero",
        category: "Insiders",
        title: "Fictional Systems routine update",
        companySymbol: "FICT",
        url: "https://example.com/zero",
      },
    ],
  };
  downloaded = "";
  vm.runInContext("el('newsdesk-export').onclick()", context);
  const empty = JSON.parse(downloaded);
  assert.equal(empty.matchingItemCount, 0);
  assert.equal(empty.visibleItemCount, 0);
  assert.equal(empty.visibleItemsTruncated, false);
  assert.deepEqual(empty.visibleItems, []);
});

test("Archived News cards retain the originating feed separately from the publisher", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    companyStart = client.indexOf("function companyItems()"),
    companyEnd = client.indexOf("\nfunction deskDisplayState", companyStart),
    renderStart = client.indexOf("function render(){"),
    renderEnd = client.indexOf("\nasync function refresh()", renderStart);
  assert.ok(
    companyStart >= 0 &&
      companyEnd > companyStart &&
      renderStart > companyEnd &&
      renderEnd > renderStart,
  );
  const mkNode = (tag, text, cls) => ({
      tag,
      textContent: text == null ? "" : String(text),
      className: cls || "",
      children: [],
      value: "",
      checked: false,
      append(...items) {
        this.children.push(...items);
      },
      replaceChildren(...items) {
        this.children = [...items];
      },
    }),
    tape = mkNode("div"),
    elements = new Map(),
    row = {
      symbol: "FICT",
      name: "Fictional Systems",
      headlines: [
        {
          title: "Fictional Systems acquisition",
          url: "https://wire.example/story",
          feed: "https://www.prnewswire.com/rss/news-releases-list.rss",
          sourceDomain: "wire.example",
          publishedAt: "2026-11-20T12:00:00Z",
          retrievedAt: "2026-11-20T12:01:00Z",
        },
      ],
    },
    sandbox = {
      URL,
      Date,
      node: mkNode,
      link: (text, url) => Object.assign(mkNode("a", text), { href: url }),
      el: (id) => {
        if (id === "newsdesk-tape") return tape;
        if (!elements.has(id)) elements.set(id, mkNode("div"));
        return elements.get(id);
      },
      R: { rows: [row], completedAt: "2026-11-20T12:01:00Z" },
      rowList: () => [row],
      deskURL: (url) => {
        try {
          const u = new URL(url);
          return u.protocol === "https:" && !u.username && !u.password
            ? u.href
            : null;
        } catch {
          return null;
        }
      },
      deskHeadlineMatches: () => true,
      deskDisplayState: () => ({ tape: "Archived context" }),
      report: null,
      lastRefreshError: null,
      busy: false,
      companyItems: null,
      dedupeDesk,
      matches: () => true,
      setDeskMatchCount() {},
      publisherTextNode: () => mkNode("div", "Feed text only"),
      deskBrief: () => "",
      deskUpcomingCalendarItems: () => [],
      deskResearchableForRow: () => false,
      deskCompanyMentions: () => [],
      deskMatches: () => true,
      parseDeskRule: () => ({ recognized: false }),
      rule: {
        recognized: false,
        tickerGroups: [],
        sectorGroups: [],
        termGroups: [],
      },
      watch: [],
      document: { createTextNode: (text) => mkNode("#text", text) },
      window: {},
      location: { hash: "" },
    };
  const context = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(companyStart, companyEnd) +
      "\n" +
      client.slice(renderStart, renderEnd),
    context,
  );
  sandbox.companyItems = vm.runInContext("companyItems", context);
  const mapped = sandbox.companyItems()[0];
  assert.equal(
    mapped.source,
    "Displayed scan · www.prnewswire.com · headline match only",
  );
  assert.equal(mapped.sourceDomain, "wire.example");
  assert.equal(
    mapped.feedUrl,
    "https://www.prnewswire.com/rss/news-releases-list.rss",
  );
  sandbox.report = { items: [] };
  vm.runInContext("render()", context);
  const card = tape.children.find((x) =>
      x.children?.some(
        (c) => c.textContent === "Fictional Systems acquisition",
      ),
    ),
    citation = card.children.find(
      (x) => x.className === "newsdesk-source-cite",
    );
  assert.ok(citation.children.some((x) => x.textContent === "wire.example ↗"));
  assert.ok(
    citation.children.some((x) => x.textContent === "www.prnewswire.com ↗"),
  );
  assert.ok(
    citation.children.some(
      (x) => x.href === "https://www.prnewswire.com/rss/news-releases-list.rss",
    ),
  );
  assert.ok(
    citation.children.some((x) => x.href === "https://wire.example/story"),
  );
});

test("Shared News URL preserves every exact company-row research action through deduplication", () => {
  const client = fs.readFileSync(
      new URL("./newsdesk-client.js", import.meta.url),
      "utf8",
    ),
    companyStart = client.indexOf("function companyItems()"),
    companyEnd = client.indexOf("\nfunction deskDisplayState", companyStart),
    renderStart = client.indexOf("function render(){"),
    renderEnd = client.indexOf("\nasync function refresh()", renderStart);
  assert.ok(
    companyStart >= 0 &&
      companyEnd > companyStart &&
      renderStart > companyEnd &&
      renderEnd > renderStart,
  );
  const mkNode = (tag, text, cls) => ({
      tag,
      textContent: text == null ? "" : String(text),
      className: cls || "",
      children: [],
      value: "",
      checked: false,
      append(...items) {
        this.children.push(...items);
      },
      replaceChildren(...items) {
        this.children = [...items];
      },
    }),
    tape = mkNode("div"),
    elements = new Map(),
    headline = {
      title: "Fictional Systems and Secondary Works Inc acquisition",
      url: "https://wire.example/shared-story",
      feed: "https://www.prnewswire.com/rss/news-releases-list.rss",
      sourceDomain: "wire.example",
      publishedAt: "2026-11-20T12:00:00Z",
      retrievedAt: "2026-11-20T12:01:00Z",
    },
    rows = [
      {
        symbol: "FICT",
        name: "Fictional Systems",
        headlines: [
          headline,
          {
            ...headline,
            feed: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=FICT&region=US&lang=en-US",
            retrievedAt: "2026-11-20T12:04:00Z",
          },
        ],
      },
      {
        symbol: "SECO",
        name: "Secondary Works Inc",
        headlines: [{ ...headline, retrievedAt: "2026-11-20T12:03:00Z" }],
      },
    ],
    events = [],
    sandbox = {
      URL,
      Date,
      node: mkNode,
      link: (text, url) => Object.assign(mkNode("a", text), { href: url }),
      el: (id) => {
        if (id === "newsdesk-tape") return tape;
        if (!elements.has(id)) elements.set(id, mkNode("div"));
        return elements.get(id);
      },
      R: { rows, completedAt: "2026-11-20T12:01:00Z" },
      rowList: () => rows,
      deskURL: (url) => {
        try {
          const u = new URL(url);
          return u.protocol === "https:" && !u.username && !u.password
            ? u.href
            : null;
        } catch {
          return null;
        }
      },
      deskHeadlineMatches,
      deskDisplayState: () => ({ tape: "Archived context" }),
      report: {
        items: [
          {
            id: "feed-copy",
            title: headline.title,
            url: headline.url,
            category: "Equities",
            source: "Newswire feed",
            publishedAt: headline.publishedAt,
            retrievedAt: "2026-11-20T12:02:00Z",
            contentRead: false,
          },
        ],
      },
      lastRefreshError: null,
      busy: false,
      dedupeDesk,
      matches: () => true,
      setDeskMatchCount() {},
      publisherTextNode: () => mkNode("div", "Feed text only"),
      deskBrief: () => "",
      deskUpcomingCalendarItems: () => [],
      deskCompanyMentions,
      deskMatches,
      parseDeskRule: () => ({ recognized: false }),
      rule: {
        recognized: false,
        tickerGroups: [],
        sectorGroups: [],
        termGroups: [],
      },
      watch: [],
      document: { createTextNode: (text) => mkNode("#text", text) },
      window: { dispatchEvent: (e) => events.push(e) },
      CustomEvent: function (type, init) {
        this.type = type;
        this.detail = init.detail;
      },
      location: { hash: "" },
    };
  const context = vm.createContext(sandbox);
  vm.runInContext(
    client.slice(companyStart, companyEnd) +
      "\n" +
      client.slice(renderStart, renderEnd),
    context,
  );
  const mapped = vm.runInContext("companyItems()", context);
  assert.equal(mapped.length, 1, "same publisher URL renders as one story");
  assert.deepEqual(
    Array.from(mapped[0].scanRows, (x) => x.symbol),
    ["FICT", "FICT", "SECO"],
  );
  assert.match(mapped[0].source, /2 company scan rows/);
  vm.runInContext("render()", context);
  const card = tape.children.find((x) =>
      x.children?.some((c) => c.textContent === headline.title),
    ),
    actions = card.children.filter(
      (x) => x.tag === "button" && /^Research /.test(x.textContent),
    );
  assert.deepEqual(
    actions.map((x) => x.textContent),
    ["Research FICT", "Research SECO"],
  );
  assert.ok(
    card.children.some(
      (x) =>
        /FICT.*headline match only/.test(x.textContent) &&
        /SECO.*headline match only/.test(x.textContent),
    ),
  );
  assert.ok(
    card.children.some(
      (x) =>
        /FICT · “Fictional Systems and Secondary Works Inc acquisition” · headline match only · www.prnewswire.com · published 2026-11-20T12:00:00Z · retrieved 2026-11-20T12:01:00Z/.test(
          x.textContent,
        ) &&
        /FICT · “Fictional Systems and Secondary Works Inc acquisition” · headline match only · feeds.finance.yahoo.com · published 2026-11-20T12:00:00Z · retrieved 2026-11-20T12:04:00Z/.test(
          x.textContent,
        ) &&
        /SECO · “Fictional Systems and Secondary Works Inc acquisition” · headline match only · www.prnewswire.com · published 2026-11-20T12:00:00Z · retrieved 2026-11-20T12:03:00Z/.test(
          x.textContent,
        ),
    ),
  );
  actions[0].onclick();
  actions[1].onclick();
  assert.deepEqual(
    events.map((x) => x.detail.row.symbol),
    ["FICT", "SECO"],
  );
  assert.equal(events[0].detail.story.url, headline.url);
  assert.equal(
    actions.length,
    2,
    "multiple feeds for FICT must not duplicate its Research action",
  );
  const feedLinks = card.children
    .find((x) => x.className === "newsdesk-source-cite")
    .children.filter((x) => x.tag === "a");
  assert.ok(
    feedLinks.some((x) => x.textContent === "feeds.finance.yahoo.com ↗"),
  );
  assert.ok(feedLinks.some((x) => x.textContent === "www.prnewswire.com ↗"));
  events.length = 0;
  sandbox.report.items = [];
  vm.runInContext("render()", context);
  const archived = tape.children.find((x) =>
      x.children?.some((c) => c.textContent === headline.title),
    ),
    archivedActions = archived.children.filter(
      (x) => x.tag === "button" && /^Research /.test(x.textContent),
    );
  assert.deepEqual(
    archivedActions.map((x) => x.textContent),
    ["Research FICT", "Research SECO"],
  );
  assert.ok(
    archived.children.some((x) =>
      /SECO · “Fictional Systems and Secondary Works Inc acquisition” · headline match only · www.prnewswire.com · published 2026-11-20T12:00:00Z · retrieved 2026-11-20T12:03:00Z/.test(
        x.textContent,
      ),
    ),
  );
});
test("cash metric selector follows the loaded issuer concept and resets across issuer changes", () => {
  const source = fs.readFileSync(
      new URL("./terminal-dashboard.js", import.meta.url),
      "utf8",
    ),
    plotStart = source.indexOf("function financialPlot("),
    timerStart = source.indexOf("let cashFunnelTimer=", plotStart),
    dossierStart = source.indexOf("function renderFinancialDossier("),
    renderStart = source.indexOf("function renderFundamentals(){"),
    renderEnd = source.indexOf("function normalizeCik(", renderStart);
  assert.ok(
    plotStart >= 0 &&
      timerStart > plotStart &&
      dossierStart > timerStart &&
      renderStart > dossierStart &&
      renderEnd > renderStart,
  );
  const ui =
      source.slice(plotStart, timerStart) +
      source.slice(dossierStart, renderEnd),
    cashOption = { value: "cash", textContent: "Cash & equivalents" },
    metricSelect = { value: "cash", querySelector: () => cashOption },
    periodSelect = { value: "annual" },
    status = { textContent: "" },
    host = {
      children: [],
      replaceChildren() {
        this.children = [];
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
    },
    elements = {
      "pt-fund-period": periodSelect,
      "pt-fund-metric": metricSelect,
      "pt-fund-status": status,
      "pt-fund-results": host,
    };
  const node = (tag, text, cls) => ({
    tag,
    text: String(text ?? ""),
    className: cls || "",
    children: [],
    hidden: false,
    style: { setProperty() {} },
    append(...items) {
      this.children.push(...items);
    },
    replaceChildren(...items) {
      this.children = [...items];
    },
    setAttribute(k, v) {
      this[k] = v;
    },
  });
  const cash = (name, tag) => ({
    id: "cash",
    name,
    kind: "instant",
    unit: "USD",
    tag,
    available: true,
    periods: [
      { value: 100, end: "2025-12-31", filed: "2026-02-17", form: "10-K" },
    ],
    yoy: { available: false, reason: "No comparable instant prior period." },
  });
  const data = (symbol, cashMetric) => ({
    symbol,
    issuer: symbol + " issuer",
    cik: "0000000001",
    completedAt: "2026-12-01T12:00:00Z",
    identity: "Ticker and CIK matched.",
    financials: {
      schema: "patel.company-financials.v1",
      method: "Current SEC facts.",
      limits: [],
      frequencies: {
        annual: {
          metrics: [cashMetric],
          ratios: [],
          freeCashFlow: {
            available: false,
            reason: "Same-filing inputs unavailable.",
          },
          checks: [],
          coverage: { available: 1, total: 1, stale: 0, maxAgeDays: 550 },
          latestPeriodEnd: "2025-12-31",
        },
        quarterly: {
          metrics: [cash("Cash & equivalents", "CashAndCashEquivalents")],
          ratios: [],
          freeCashFlow: {
            available: false,
            reason: "Same-filing inputs unavailable.",
          },
          checks: [],
          coverage: { available: 1, total: 1, stale: 0, maxAgeDays: 180 },
          latestPeriodEnd: "2025-12-31",
        },
      },
    },
  });
  const ajg = data(
      "AJG",
      cash(
        "Cash, cash equivalents & restricted cash",
        "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
      ),
    ),
    msft = data("MSFT", cash("Cash & equivalents", "CashAndCashEquivalents")),
    cache = new Map([
      ["AJG", ajg],
      ["MSFT", msft],
    ]);
  let selected = "AJG";
  const sandbox = {
    current: () => ({ symbol: selected }),
    fundCache: cache,
    fundFailures: new Map(),
    fundBusy: false,
    fundBusySymbol: null,
    E: (id) => elements[id],
    N: node,
    A: (label, url) => Object.assign(node("a", label), { href: url }),
    B: (label) => node("button", label),
    F: String,
    eventTitle: () => "No catalyst established",
    renderCashFunnel: () => node("section", "cash funnel"),
    document: {
      createElementNS: (namespace, tag) =>
        Object.assign(node(tag), { namespaceURI: namespace }),
    },
    location: { hash: "" },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(ui + "; renderFundamentals();", context);
  const chartHeading = () =>
    host.children
      .find((x) => x.className === "pt-panel pt-financial-chart")
      ?.children.find((x) => x.tag === "h3")?.text;
  assert.equal(
    cashOption.textContent,
    "Cash, cash equivalents & restricted cash",
  );
  assert.equal(chartHeading(), cashOption.textContent);
  periodSelect.value = "quarterly";
  vm.runInContext("renderFundamentals();", context);
  assert.equal(cashOption.textContent, "Cash & equivalents");
  assert.equal(chartHeading(), cashOption.textContent);
  selected = "MSFT";
  periodSelect.value = "annual";
  vm.runInContext("renderFundamentals();", context);
  assert.equal(cashOption.textContent, "Cash & equivalents");
  assert.equal(chartHeading(), cashOption.textContent);
  selected = "UNLOADED";
  vm.runInContext("renderFundamentals();", context);
  assert.equal(cashOption.textContent, "Cash & equivalents");
});

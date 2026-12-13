import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
  indexUniverse,
  indexBatch,
  indexRow,
  csvRows,
  INDEX_LIMITS,
} from "./index-scan.mjs";
import { Collector } from "./core.mjs";
import { handle } from "./worker.mjs";
import { localDatabase } from "./sqlite-local.mjs";
import { createScan, claimScan } from "./scan-store.mjs";
// FICTIONAL FIXTURES ONLY. Never used as live data.
const NOW = Date.parse("2026-10-04T12:00:00Z"),
  baseline = JSON.parse(
    fs.readFileSync(new URL("./data/sp500-universe.json", import.meta.url)),
  );
const fictional = baseline.map((x, i) => ({
  symbol: "FICT" + i,
  name: "Fictional Enterprise " + i,
  sector: "FICTIONAL TEST",
  company: {
    symbol: "FICT" + i,
    quoteSymbol: "FICT" + i,
    name: "Fictional Enterprise " + i,
    nameKey: "fictional enterprise " + i,
    venue: "NYSE",
    currency: "USD",
    listingSource:
      "https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt",
  },
}));
const csv =
  "Symbol,Security,GICS Sector\n" +
  fictional.map((x) => x.symbol + "," + x.name + "," + x.sector).join("\n");
const dir =
  "ACT Symbol|Security Name|Exchange|ETF|Test Issue\n" +
  fictional
    .map((x) => x.symbol + "|" + x.name + " Common Stock|N|N|N")
    .join("\n");
const bars = Array.from({ length: 40 }, (_, i) => ({
  t: NOW - (45 - i) * 86400000,
  close: 100 + (i % 5),
}));
const chart = (item) =>
  JSON.stringify({
    chart: {
      result: [
        {
          meta: {
            symbol: item.symbol,
            currency: "USD",
            regularMarketPrice: 104,
            regularMarketTime: (NOW - 86400000) / 1000,
            regularMarketVolume: 2000000,
          },
          timestamp: bars.map((x) => x.t / 1000),
          indicators: {
            quote: [
              {
                open: bars.map((x) => x.close),
                close: bars.map((x) => x.close),
                high: bars.map((x) => x.close + 1),
                low: bars.map((x) => x.close - 1),
                volume: bars.map(() => 2000000),
              },
            ],
          },
          events: {},
        },
      ],
    },
  });
const fake = async (url) =>
  new Response(
    url.includes("constituents.csv")
      ? csv
      : url.includes("otherlisted.txt")
        ? dir
        : url.includes("nasdaqlisted.txt")
          ? "Symbol|Security Name|ETF|Test Issue\n"
          : url.includes("/chart/")
            ? chart(
                fictional.find((x) => url.includes("/" + x.symbol + "?")) ||
                  fictional[0],
              )
            : "<rss></rss>",
  );
test("Universe discovery requires no ticker and preserves every unique constituent", async () => {
  const m = await indexUniverse({
    fetcher: fake,
    now: () => NOW,
    cacheEnabled: false,
  });
  assert.equal(m.rows.length, 504);
  assert.equal(m.rows.filter((x) => x.company).length, 504);
  assert.equal(m.membershipVerified, false);
});
test("Analyze batches call real collection functions and account for all rows", async () => {
  const m = await indexUniverse({
      fetcher: fake,
      now: () => NOW,
      cacheEnabled: false,
    }),
    rows = [];
  for (
    let offset = 0;
    offset < m.rows.length;
    offset += INDEX_LIMITS.batchSize
  ) {
    const b = await indexBatch(
      { session: m.session, offset },
      { fetcher: fake, now: () => NOW, cacheEnabled: false },
    );
    rows.push(...b.rows);
  }
  assert.equal(rows.length, m.rows.length);
  assert.equal(new Set(rows.map((x) => x.symbol)).size, 504);
  assert(rows.every((x) => x.price.available && x.newsRetrieved));
  assert(rows.every((x) => x.verdict !== "PLAYABLE FOR REVIEW"));
});
test("Repeated server errors stay paused across full-index batches", async () => {
  let yahoo = 0;
  const fetcher = async (url) =>
    url.includes("/chart/")
      ? (yahoo++, new Response("", { status: 520 }))
      : fake(url);
  const m = await indexUniverse({
    fetcher,
    now: () => NOW,
    cacheEnabled: false,
  });
  const first = await indexBatch(
    { session: m.session, offset: 0 },
    { fetcher, now: () => NOW, cacheEnabled: false },
  );
  assert.equal(
    yahoo,
    4,
    "two distinct failed quote URLs each receive one bounded retry",
  );
  assert(
    first.sourceHealth.some(
      (x) => x.status === "provider paused after repeated server errors",
    ),
  );
  const second = await indexBatch(
    { session: m.session, offset: INDEX_LIMITS.batchSize },
    { fetcher, now: () => NOW, cacheEnabled: false },
  );
  assert.equal(yahoo, 4, "later batch must not hit the failed host again");
  assert(
    second.sourceHealth.some(
      (x) => x.status === "provider paused after repeated server errors",
    ),
  );
});
test("Cached headline preserves original source retrieval and reports later cache check time", async () => {
  let clock = NOW,
    calls = 0;
  const item = {
    symbol: "PHF-TIME-CACHE-TEST",
    name: "Fictional Timestamp Enterprise",
    sector: "FICTIONAL TEST",
    company: {
      symbol: "PHF-TIME-CACHE-TEST",
      quoteSymbol: "PHF-TIME-CACHE-TEST",
      name: "Fictional Timestamp Enterprise",
      nameKey: "fictional timestamp enterprise",
      venue: "NYSE",
      currency: "USD",
    },
  };
  const xml =
    "<rss><item><title>Fictional Timestamp Enterprise announces manufacturing contract</title><description>Fictional Timestamp Enterprise reports a manufacturing contract.</description><link>https://www.prnewswire.com/news-releases/phf-time-cache-test.html</link><pubDate>Sun, 04 Oct 2026 10:00:00 GMT</pubDate></item></rss>";
  const first = new Collector({
    now: () => clock,
    cacheEnabled: true,
    fetcher: async (url) => {
      calls++;
      return url.includes("/chart/")
        ? new Response(chart(item))
        : new Response(xml);
    },
  });
  const a = await indexRow(item, first);
  const original = a.headlines[0].retrievedAt;
  clock = NOW + 60000;
  const second = new Collector({
    now: () => clock,
    cacheEnabled: true,
    fetcher: async () => {
      throw Error("cache should avoid another request");
    },
  });
  const b = await indexRow(item, second);
  assert.equal(b.headlines[0].retrievedAt, original);
  assert.equal(b.headlines[0].checkedAt, new Date(clock).toISOString());
  assert.equal(b.headlines[0].retrievedFromCache, true);
  assert.equal(calls, 2);
});
test("Batch rejects client-selected URLs, arbitrary phases, indices and expired sessions", async () => {
  await assert.rejects(indexBatch({ session: "no-such-session", offset: 0 }));
  const m = await indexUniverse({
    fetcher: fake,
    now: () => NOW,
    cacheEnabled: false,
  });
  await assert.rejects(indexBatch({ session: m.session, offset: -1 }));
  await assert.rejects(
    indexBatch({ session: m.session, offset: 0, phase: "buy" }),
  );
});
test("Identity failure suppresses price and SMA, never guesses", async () => {
  const c = new Collector({
    fetcher: fake,
    cacheEnabled: false,
    now: () => NOW,
  });
  const r = await indexRow({ ...fictional[0], company: null }, c);
  assert.equal(c.count, 0);
  assert.equal(r.verdict, "WATCH");
  assert.equal(r.price, null);
});
test("All source failure remains unresolved, not a successful recommendation", async () => {
  const c = new Collector({
    fetcher: async () => new Response("", { status: 404 }),
    cacheEnabled: false,
    now: () => NOW,
  });
  const r = await indexRow(fictional[0], c);
  assert.equal(r.price.available, false);
  assert.equal(r.newsRetrieved, false);
  assert.equal(r.verdict, "WATCH");
});
test("CSV parser handles quoted company punctuation", () =>
  assert.equal(
    csvRows('Symbol,Security\nFICT,"Fictional, Inc."\n')[0].Security,
    "Fictional, Inc.",
  ));
test("Full-index default page and script are safe, syntactically valid, and disclose real progress coverage", async () => {
  const r = await handle(new Request("https://hedge.example/"));
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.match(h, /S&amp;P 500-derived equity screen/);
  assert.match(h, /Analyze derived universe/);
  assert.match(h, /Membership may change after retrieval/);
  assert.doesNotMatch(h, /not independently audited/i);
  assert.doesNotMatch(
    h,
    /The full S&amp;P 500 screen|Every constituent accounted for|Analyze all S&amp;P 500 stocks/,
  );
  assert(h.includes("indexRequest('/api/index/universe')"));
  assert(h.includes("indexRequest('/api/index/batch'"));
  assert(
    h.includes("$('analyze').addEventListener('click',()=>startIndexScan())"),
  );
  assert(h.includes("Rows checked: '+R.rows.length"));
  assert(h.includes("' · SMA5 '+R.scope.smaAvailable+'/'+R.scope.rows"));
  assert(h.includes("' · news feeds '+R.scope.newsFetched+'/'+R.scope.rows"));
  assert(
    fs
      .readFileSync(new URL("./sp500.html", import.meta.url), "utf8")
      .includes("provider paused after repeated server errors"),
  );
  assert(!/innerHTML|eval\(/.test(h));
  const js = [...h.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(
    -1,
  )[1];
  new vm.Script(js);
});
test("Source health summarizes provider failure reasons without hiding individual checks", async () => {
  const h = await (await handle(new Request("https://hedge.example/"))).text(),
    start = h.indexOf("function health()"),
    end = h.indexOf("\n}health();", start);
  assert(start >= 0 && end > start);
  const nodes = new Map(),
    $ = (id) => {
      if (!nodes.has(id))
        nodes.set(id, {
          children: [],
          textContent: "",
          replaceChildren() {
            this.children = [];
          },
          append(...x) {
            this.children.push(...x);
          },
        });
      return nodes.get(id);
    },
    el = (tag, text) => ({ tag, text, children: [] }),
    add = (target, ...children) => {
      target.children.push(...children);
      return target;
    },
    link = (text, url) => ({ text, url }),
    R = {
      sourceHealth: [
        { status: "ok" },
        { status: "ok" },
        { status: "timeout" },
        { status: "timeout" },
        { status: "rate limited" },
        {},
      ],
    };
  vm.runInNewContext(h.slice(start, end + 2) + ";health();", {
    R,
    $,
    el,
    add,
    link,
  });
  const summary = $("health-summary").textContent;
  assert.match(summary, /2 successful source operations of 6/);
  assert.match(summary, /2 timeout/);
  assert.match(summary, /1 rate limited/);
  assert.match(summary, /1 UNKNOWN/);
  assert.equal($("health").children.length, 6);
});
test("Index batch API refuses extra client data and cross-origin requests", async () => {
  const r = await handle(
    new Request("https://hedge.example/api/index/batch", {
      method: "POST",
      body: JSON.stringify({ ticker: "FICT" }),
    }),
  );
  assert.equal(r.status, 400);
  const x = await handle(
    new Request("https://hedge.example/api/index/batch", {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: "{}",
    }),
  );
  assert.equal(x.status, 403);
});
test("Every stored index row has correct recomputed SMA and no PLAYABLE verdict", () => {
  const h = fs.readFileSync(new URL("./sp500.html", import.meta.url), "utf8"),
    r = JSON.parse(
      h.match(
        /<script type="application\/json" id="data">([\s\S]*?)<\/script>/,
      )[1],
    );
  assert.equal(r.rows.length, r.scope.securities);
  assert.equal(new Set(r.rows.map((x) => x.symbol)).size, r.scope.securities);
  for (const x of r.rows) {
    assert.notEqual(x.verdict, "PLAYABLE FOR REVIEW");
    if (x.technical?.available)
      assert(
        Math.abs(
          x.technical.sma -
            x.technical.inputs.reduce((n, b) => n + b.close, 0) / 5,
        ) < 1e-7,
      );
  }
});

test("company discovery rejects a shared-word namesake while keeping an explicit issuer headline", async () => {
  const item = {
    symbol: "SO",
    name: "Southern Company",
    sector: "Utilities",
    company: {
      symbol: "SO",
      quoteSymbol: "SO",
      name: "Southern Company Common Stock",
      nameKey: "southern",
      venue: "NYSE",
      currency: "USD",
    },
  };
  const feed =
    "<rss><item><title>CMA proposes accepting Co-op remedies over Southern Co-op acquisition</title><link>https://example.com/unrelated</link><pubDate>Sun, 04 Oct 2026 10:00:00 GMT</pubDate></item><item><title>Southern Company announces acquisition</title><link>https://example.com/issuer</link><pubDate>Sun, 04 Oct 2026 10:00:00 GMT</pubDate></item></rss>";
  const c = new Collector({
    now: () => NOW,
    cacheEnabled: false,
    fetcher: async (url) =>
      new Response(url.includes("/chart/") ? chart(item) : feed),
  });
  const result = await indexRow(item, c);
  assert.equal(result.headlineCount, 2);
  assert.equal(result.matchedHeadlineCount, 1);
  assert.equal(
    result.headlines[0].title,
    "Southern Company announces acquisition",
  );
  assert.equal(result.leads.length, 1);
  assert.equal(result.verdict, "WATCH");
});

test("Batch API gives stable client errors for invalid, expired, exhausted, and concurrent sessions", async () => {
  const post = (body, env = {}) =>
    handle(
      new Request("https://hedge.example/api/index/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      env,
    );
  const invalid = await post({
    session: "fictional",
    offset: 0,
    phase: "mystery",
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, "invalid_batch");
  const expired = await post({
    session: "missing-fictional-session",
    offset: 0,
    phase: "discover",
  });
  assert.equal(expired.status, 410);
  assert.equal((await expired.json()).code, "session_expired");
  const db = localDatabase();
  try {
    const future = Date.now() + 60000;
    await createScan(
      db,
      "fictional-budget-session",
      [{ symbol: "FICT" }],
      INDEX_LIMITS.requests,
      future,
    );
    const exhausted = await post(
      { session: "fictional-budget-session", offset: 0, phase: "discover" },
      { DB: db },
    );
    assert.equal(exhausted.status, 429);
    assert.equal((await exhausted.json()).code, "request_budget_exhausted");
    await createScan(
      db,
      "fictional-active-session",
      [{ symbol: "FICT" }],
      0,
      future,
    );
    const active = await claimScan(
      db,
      "fictional-active-session",
      0,
      "discover",
      INDEX_LIMITS,
    );
    const conflict = await post(
      { session: "fictional-active-session", offset: 0, phase: "discover" },
      { DB: db },
    );
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, "batch_conflict");
  } finally {
    db.close();
  }
});

test("Unexpected batch storage failures return generic 500 without leaking exception details", async () => {
  const response = await handle(
    new Request("https://hedge.example/api/index/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session: "fictional-session",
        offset: 0,
        phase: "discover",
      }),
    }),
    {
      DB: {
        prepare() {
          throw Error("fictional SQL secret");
        },
      },
    },
  );
  const payload = await response.json();
  assert.equal(response.status, 500);
  assert.equal(payload.code, "internal_error");
  assert.match(payload.error, /results remain partial/i);
  assert.doesNotMatch(JSON.stringify(payload), /fictional SQL secret/);
});

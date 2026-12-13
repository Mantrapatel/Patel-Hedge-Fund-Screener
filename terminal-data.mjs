import { buildCompanyFinancials } from "./company-financials.mjs";
import { parseChart, priceMath, normalizeName } from "./core.mjs";
import { analyzeSMA } from "./signals.mjs";
import { indexUniverse } from "./index-scan.mjs";
const terminalCache = new Map();
async function terminalFetch(
  url,
  {
    fetcher = fetch,
    maxBytes = 8000000,
    allow404 = false,
    timeoutMs = 12000,
    makeTimeoutSignal = (ms) => AbortSignal.timeout(ms),
  } = {},
) {
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    !["data.sec.gov", "www.sec.gov", "query1.finance.yahoo.com"].includes(
      u.hostname,
    ) ||
    u.username ||
    u.password
  )
    throw Error("Destination rejected.");
  const boundedTimeout = Math.max(
    1,
    Math.min(12000, Math.floor(Number.isFinite(timeoutMs) ? timeoutMs : 12000)),
  );
  const r = await fetcher(url, {
    redirect: "manual",
    headers: {
      Accept: "application/json,application/xml,text/html,text/xml",
      "User-Agent":
        "PatelHedgeFundResearch/1.0 https://hedge-catalyst-discovery.mpatel398.chatgpt.site",
    },
    signal: makeTimeoutSignal(boundedTimeout),
  });
  if (!r.ok) {
    if (allow404 && r.status === 404) return null;
    throw Error(
      r.status === 429
        ? "Provider rate limited; no retry"
        : r.status === 403
          ? "Provider access restricted; no bypass"
          : "Provider HTTP " + r.status,
    );
  }
  const reader = r.body?.getReader();
  if (!reader) throw Error("Empty response");
  let size = 0,
    parts = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        const error = Error("Response exceeds byte limit");
        error.code = "RESPONSE_TOO_LARGE";
        error.limitBytes = maxBytes;
        error.bytesRead = size;
        throw error;
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const p of parts) {
    bytes.set(p, offset);
    offset += p.length;
  }
  return new TextDecoder().decode(bytes);
}
export async function terminalMarket(options = {}) {
  const now = (options.now || Date.now)(),
    cached = terminalCache.get("market");
  if (options.cache !== false && cached && now - cached.time < 300000)
    return { ...cached.report, cacheHit: true };
  const rows = [],
    health = [];
  for (const [symbol, name] of [
    ["SPY", "S&P 500 proxy"],
    ["QQQ", "Nasdaq-100 proxy"],
    ["IWM", "Russell 2000 proxy"],
  ]) {
    const url =
        "https://query1.finance.yahoo.com/v8/finance/chart/" +
        symbol +
        "?interval=1d&range=3mo&events=div%2Csplits",
      at = new Date((options.now || Date.now)()).toISOString();
    try {
      const parsed = parseChart(JSON.parse(await terminalFetch(url, options)));
      if (
        !parsed ||
        parsed.symbol !== symbol ||
        parsed.currency !== "USD" ||
        !Number.isFinite(parsed.quoteT) ||
        parsed.quoteT > now
      )
        throw Error("Quote identity, currency or time unresolved");
      const price = priceMath(null, parsed, null, now, {
        quoteSymbol: symbol,
        currency: "USD",
      });
      Object.assign(price, {
        history: parsed.bars,
        historyIdentityVerified: true,
        corporateActionsRequested: true,
        corporateActions: parsed.events,
        historySource: url,
      });
      rows.push({
        symbol,
        name,
        venue: parsed.exchange,
        currency: "USD",
        price,
        technical: analyzeSMA(price, at),
        source: url,
        retrievedAt: at,
        role: "Benchmark proxy, not a stock selection",
      });
      health.push({ name: symbol, status: "OK", url, retrievedAt: at });
    } catch (e) {
      health.push({
        name: symbol,
        status: "UNAVAILABLE",
        detail: e.message,
        url,
        retrievedAt: at,
      });
    }
  }
  const report = {
    rows,
    health,
    completedAt: new Date((options.now || Date.now)()).toISOString(),
    cacheHit: false,
    status:
      rows.length === 3 ? "COMPLETE" : rows.length ? "PARTIAL" : "INCOMPLETE",
    latency:
      "Public display quotes; provider latency unknown. ETF proxies, not official index values. No bid/ask fabricated.",
  };
  if (options.cache !== false)
    terminalCache.set("market", { time: now, report });
  return report;
}
export function terminalAnnualFacts(data, now = Date.now()) {
  const specs = [
    [
      "Revenue",
      [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
      ],
      "duration",
    ],
    ["Net income", ["NetIncomeLoss"], "duration"],
    [
      "Operating cash flow",
      ["NetCashProvidedByUsedInOperatingActivities"],
      "duration",
    ],
    ["Total assets", ["Assets"], "instant"],
    ["Long-term debt", ["LongTermDebtNoncurrent", "LongTermDebt"], "instant"],
  ];
  return specs.map(([name, tags, kind]) => {
    const choices = [];
    for (const [priority, tag] of tags.entries()) {
      const raw = data.facts?.["us-gaap"]?.[tag]?.units?.USD;
      if (!Array.isArray(raw)) continue;
      const records = raw
        .filter(
          (v) =>
            typeof v.val === "number" &&
            Number.isFinite(v.val) &&
            ["10-K", "10-K/A"].includes(v.form) &&
            v.fp === "FY" &&
            /^\d{4}-\d{2}-\d{2}$/.test(v.end || "") &&
            /^\d{4}-\d{2}-\d{2}$/.test(v.filed || "") &&
            Date.parse(v.filed) <= now &&
            Date.parse(v.end) <= now &&
            (kind === "instant" ||
              ((Date.parse(v.end) - Date.parse(v.start)) / 86400000 >= 300 &&
                (Date.parse(v.end) - Date.parse(v.start)) / 86400000 <= 400)),
        )
        .sort(
          (a, b) =>
            b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed),
        );
      if (!records.length) continue;
      const unique = [
          ...new Map(
            records.map((v) => [v.end, records.find((y) => y.end === v.end)]),
          ).values(),
        ].slice(0, 4),
        periods = unique.map((v) => ({
          value: v.val,
          start: v.start || null,
          end: v.end,
          filed: v.filed,
          form: v.form,
          accession: v.accn || null,
        }));
      choices.push({
        name,
        tag,
        unit: "USD",
        kind,
        periods,
        basis:
          "Most recently filed annual values per period; may include restatements. Not point-in-time backtest data.",
        priority,
      });
    }
    choices.sort(
      (a, b) =>
        b.periods[0].end.localeCompare(a.periods[0].end) ||
        b.periods[0].filed.localeCompare(a.periods[0].filed) ||
        a.priority - b.priority,
    );
    const chosen = choices[0];
    if (chosen) delete chosen.priority;
    return (
      chosen || {
        name,
        available: false,
        reason: "Comparable annual US-GAAP USD facts not available.",
      }
    );
  });
}
export async function terminalIssuerIdentity(
  symbol,
  companyName,
  candidateCik = null,
  options = {},
) {
  if (typeof symbol !== "string" || !/^[A-Z0-9.\-]{1,12}$/.test(symbol))
    throw Error("Invalid index symbol");
  if (
    typeof companyName !== "string" ||
    !companyName.trim() ||
    companyName.length > 200
  )
    throw Error("A selected company name is required for identity matching.");
  const normalizeIdentityName = (value) =>
    String(value || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  const loadUniverse = options.universeLoader || indexUniverse,
    m = await loadUniverse(options),
    matches = m.rows.filter(
      (x) =>
        x.symbol === symbol &&
        normalizeIdentityName(x.name) === normalizeIdentityName(companyName),
    );
  if (matches.length !== 1)
    throw Error(
      matches.length
        ? "Selected symbol and company name are ambiguous in the current listing."
        : "Selected company name does not match the current listing identity.",
    );
  const row = matches[0];
  if (!row?.company) throw Error("Current listing identity is unavailable.");
  if (
    (typeof row.cik !== "string" && !Number.isInteger(row.cik)) ||
    !/^(?=.*[1-9])\d{1,10}$/.test(String(row.cik || ""))
  )
    throw Error("Current listing has no valid SEC CIK.");
  if (
    candidateCik !== null &&
    (typeof candidateCik !== "string" ||
      !/^(?=.*[1-9])\d{1,10}$/.test(candidateCik) ||
      cikKey(row.cik) !== cikKey(candidateCik))
  )
    throw Error("Candidate CIK does not match the current listing identity.");
  const cik = String(row.cik).padStart(10, "0"),
    url = "https://data.sec.gov/submissions/CIK" + cik + ".json",
    sub = JSON.parse(await terminalFetch(url, options));
  const quoteSymbol = String(row.company.quoteSymbol || row.symbol).replaceAll(
    ".",
    "-",
  );
  if (
    cikKey(sub.cik) !== cikKey(cik) ||
    !Array.isArray(sub.tickers) ||
    !sub.tickers.some(
      (t) =>
        String(t).toUpperCase().replaceAll(".", "-") ===
        quoteSymbol.toUpperCase(),
    )
  )
    throw Error(
      "SEC submissions identity mismatch for selected symbol and CIK.",
    );
  return {
    symbol,
    cik,
    issuer: String(sub.name || row.name),
    listingSource: row.cikSource || null,
    secUrl: url,
    checkedAt: new Date((options.now || Date.now)()).toISOString(),
    identity:
      "Selected symbol and company name matched the current listing; listing CIK matched SEC submissions CIK/ticker fields.",
  };
}
const FUNDAMENTAL_TAGS = {
  revenue: "RevenueFromContractWithCustomerExcludingAssessedTax",
  revenueFallback: ["Revenues", "SalesRevenueNet"],
  netIncome: "NetIncomeLoss",
  operatingIncome: "OperatingIncomeLoss",
  operatingCash: "NetCashProvidedByUsedInOperatingActivities",
  capex: "PaymentsToAcquirePropertyPlantAndEquipment",
  cash: "CashAndCashEquivalentsAtCarryingValue",
  cashFallback: [
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
  ],
  assets: "Assets",
  currentDebt: "LongTermDebtCurrent",
  noncurrentDebt: "LongTermDebtNoncurrent",
  totalDebt: "LongTermDebt",
};
const cikKey = (value) => String(value ?? "").replace(/^0+/, "") || "0";
const secPrimaryDocumentURL = (cik, accession, document) => {
  const c = String(cik ?? ""),
    a = String(accession ?? ""),
    d = String(document ?? "");
  if (
    !/^\d{1,10}$/.test(c) ||
    !/^\d{10}-\d{2}-\d{6}$/.test(a) ||
    !/^[A-Za-z0-9._-]{1,180}$/.test(d) ||
    d === "." ||
    d === ".."
  )
    return null;
  return (
    "https://www.sec.gov/Archives/edgar/data/" +
    cikKey(c) +
    "/" +
    a.replaceAll("-", "") +
    "/" +
    d
  );
};
async function terminalConcept(cik, tag, options, budget, reads) {
  const url =
      "https://data.sec.gov/api/xbrl/companyconcept/CIK" +
      cik +
      "/us-gaap/" +
      encodeURIComponent(tag) +
      ".json",
    pace = Number.isFinite(options.conceptPaceMs)
      ? Math.max(0, options.conceptPaceMs)
      : 125,
    now = Date.now();
  if (budget.lastConceptAt && pace)
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, pace - (now - budget.lastConceptAt))),
    );
  budget.lastConceptAt = Date.now();
  if (budget.remaining <= 0)
    throw Error("SEC concept response budget exhausted");
  const remainingMs = Math.floor(budget.deadlineAt - budget.clock());
  if (remainingMs <= 0)
    throw Error("SEC aggregate concept time budget exhausted");
  const maxBytes = Math.min(4000000, budget.remaining),
    retrievedAt = () => new Date((options.now || Date.now)()).toISOString();
  let text;
  try {
    text = await terminalFetch(url, {
      ...options,
      maxBytes,
      allow404: true,
      timeoutMs: Math.min(12000, remainingMs),
    });
  } catch (error) {
    if (error.code !== "RESPONSE_TOO_LARGE") throw error;
    budget.remaining = Math.max(0, budget.remaining - maxBytes);
    reads.push({
      tag,
      url,
      status:
        "not read · response exceeds " +
        maxBytes.toLocaleString("en-US") +
        " byte limit",
      attempted: true,
      limitBytes: maxBytes,
      bytesRead: error.bytesRead,
      retrievedAt: retrievedAt(),
    });
    return null;
  }
  if (text === null) {
    reads.push({
      tag,
      url,
      status: "tag unavailable (HTTP 404)",
      attempted: true,
      retrievedAt: retrievedAt(),
    });
    return null;
  }
  const bytes = new TextEncoder().encode(text).byteLength;
  budget.remaining -= bytes;
  let concept;
  try {
    concept = JSON.parse(text);
  } catch {
    throw Error("SEC concept response is not valid JSON for " + tag);
  }
  if (
    cikKey(concept.cik) !== cikKey(cik) ||
    concept.taxonomy !== "us-gaap" ||
    concept.tag !== tag
  )
    throw Error("SEC concept issuer or tag mismatch for " + tag);
  const hasUSD = Array.isArray(concept.units?.USD);
  reads.push({
    tag,
    url,
    status: hasUSD ? "read" : "read; USD unit unavailable",
    attempted: true,
    retrievedAt: retrievedAt(),
    bytes,
  });
  return concept;
}
function addConcept(facts, tag, concept) {
  if (concept) facts.facts["us-gaap"][tag] = concept;
}
export async function terminalFundamentals(symbol, options = {}) {
  if (typeof symbol !== "string" || !/^[A-Z0-9.\-]{1,12}$/.test(symbol))
    throw Error("Invalid index symbol");
  const now = (options.now || Date.now)(),
    cached = terminalCache.get("fund:" + symbol);
  if (options.cache !== false && cached && now - cached.time < 900000)
    return { ...cached.report, cacheHit: true };
  const loadUniverse = options.universeLoader || indexUniverse,
    m = await loadUniverse(options),
    r = m.rows.find((r) => r.symbol === symbol);
  if (!r?.company || !/^[0-9]{1,10}$/.test(String(r.cik || "")))
    throw Error("Current listing or SEC CIK unavailable.");
  const cik = String(r.cik).padStart(10, "0"),
    subURL = "https://data.sec.gov/submissions/CIK" + cik + ".json",
    sub = JSON.parse(await terminalFetch(subURL, options));
  if (
    !Array.isArray(sub.tickers) ||
    !sub.tickers.some(
      (t) => String(t).replaceAll(".", "-") === r.company.quoteSymbol,
    ) ||
    cikKey(sub.cik) !== cikKey(cik)
  )
    throw Error("SEC issuer-to-ticker identity mismatch.");
  const recent = sub.filings?.recent,
    filings = [];
  for (let i = 0; i < Math.min(6, recent?.form?.length || 0); i++)
    filings.push({
      form: recent.form[i],
      filed: recent.filingDate?.[i] || null,
      reportDate: recent.reportDate?.[i] || null,
      accession: recent.accessionNumber?.[i] || null,
      document: recent.primaryDocument?.[i] || null,
    });
  const facts = {
      cik: Number(cik),
      entityName: sub.name,
      facts: { "us-gaap": {} },
    },
    clock =
      options.monotonicNow ||
      (() => globalThis.performance?.now?.() ?? Date.now()),
    budget = { remaining: 20000000, clock, deadlineAt: clock() + 30000 },
    reads = [];
  let stoppedReason = null;
  const readConcept = async (tag) => {
    const url =
        "https://data.sec.gov/api/xbrl/companyconcept/CIK" +
        cik +
        "/us-gaap/" +
        encodeURIComponent(tag) +
        ".json",
      retrievedAt = new Date((options.now || Date.now)()).toISOString();
    if (budget.remaining <= 0) {
      reads.push({
        tag,
        url,
        status: "not requested · 20 MB response budget exhausted",
        attempted: false,
        retrievedAt,
      });
      stoppedReason =
        stoppedReason ||
        "20 MB SEC response-text budget exhausted; remaining concepts were not requested.";
      return null;
    }
    try {
      return await terminalConcept(cik, tag, options, budget, reads);
    } catch (error) {
      if (/issuer or tag mismatch/.test(error.message || "")) throw error;
      const beforeRequest =
          error.message === "SEC aggregate concept time budget exhausted",
        timeoutError =
          error.name === "TimeoutError" || error.name === "AbortError",
        timeBudget =
          beforeRequest ||
          (timeoutError && budget.clock() >= budget.deadlineAt),
        status = timeBudget
          ? beforeRequest
            ? "not requested · aggregate SEC concept time budget exhausted"
            : "request failed · aggregate SEC concept time budget reached"
          : error.message === "SEC concept response budget exhausted"
            ? "not requested · response budget exhausted"
            : "request failed · " +
              String(error.message || "SEC endpoint unavailable").slice(0, 180);
      reads.push({
        tag,
        url,
        status,
        attempted: status.startsWith("request failed"),
        retrievedAt: new Date((options.now || Date.now)()).toISOString(),
      });
      stoppedReason =
        stoppedReason ||
        (timeBudget
          ? "SEC concept retrieval stopped safely at the 30 second aggregate time budget; remaining fields were not requested."
          : "SEC concept retrieval stopped safely: " +
            String(error.message || "endpoint unavailable").slice(0, 180) +
            ". No retry was made.");
      return null;
    }
  };
  const readTags = async (tags) => {
    for (let i = 0; i < tags.length; i++) {
      const tag = tags[i];
      if (stoppedReason) {
        for (const skipped of tags.slice(i))
          reads.push({
            tag: skipped,
            url:
              "https://data.sec.gov/api/xbrl/companyconcept/CIK" +
              cik +
              "/us-gaap/" +
              encodeURIComponent(skipped) +
              ".json",
            status: "not requested · prior SEC request stopped",
            attempted: false,
            retrievedAt: new Date((options.now || Date.now)()).toISOString(),
          });
        break;
      }
      addConcept(facts, tag, await readConcept(tag));
    }
  };
  const tags = [
    FUNDAMENTAL_TAGS.revenue,
    FUNDAMENTAL_TAGS.netIncome,
    FUNDAMENTAL_TAGS.operatingIncome,
    FUNDAMENTAL_TAGS.operatingCash,
    FUNDAMENTAL_TAGS.capex,
    FUNDAMENTAL_TAGS.cash,
    FUNDAMENTAL_TAGS.assets,
    FUNDAMENTAL_TAGS.currentDebt,
    FUNDAMENTAL_TAGS.noncurrentDebt,
  ];
  await readTags(tags);
  await readTags(FUNDAMENTAL_TAGS.revenueFallback);
  await readTags(FUNDAMENTAL_TAGS.cashFallback);
  let financials = buildCompanyFinancials(facts, now),
    metrics = terminalAnnualFacts(facts, now);
  if (!metrics[4]?.periods && !stoppedReason)
    addConcept(
      facts,
      FUNDAMENTAL_TAGS.totalDebt,
      await readConcept(FUNDAMENTAL_TAGS.totalDebt),
    );
  financials = buildCompanyFinancials(facts, now);
  metrics = terminalAnnualFacts(facts, now);
  const needed = new Set();
  for (const frequency of ["annual", "quarterly"])
    for (const metric of financials.frequencies[frequency].metrics)
      for (const period of metric.periods || [])
        if (period.accession) needed.add(period.accession);
  for (let i = 6; i < (recent?.form?.length || 0); i++) {
    const accession = recent.accessionNumber?.[i];
    if (!needed.has(accession)) continue;
    const entry = {
      form: recent.form[i],
      filed: recent.filingDate?.[i] || null,
      reportDate: recent.reportDate?.[i] || null,
      accession,
      document: recent.primaryDocument?.[i] || null,
    };
    entry.documentUrl = secPrimaryDocumentURL(
      cik,
      entry.accession,
      entry.document,
    );
    filings.push(entry);
  }
  for (const entry of filings)
    if (needed.has(entry.accession))
      entry.documentUrl = secPrimaryDocumentURL(
        cik,
        entry.accession,
        entry.document,
      );
  const annual = financials.frequencies.annual.coverage,
    hardIncomplete =
      reads.some(
        (x) =>
          x.status.startsWith("not read") ||
          x.status.startsWith("not requested") ||
          x.status.startsWith("request failed"),
      ) || annual.available < annual.total;
  const report = {
    symbol,
    name: r.name,
    issuer: sub.name,
    cik,
    identity:
      "Ticker and CIK matched against current listing and SEC submissions; each selected US-GAAP concept response matched to this CIK and tag.",
    metrics,
    financials,
    filings,
    sources: [
      subURL,
      ...reads.filter((x) => x.status.startsWith("read")).map((x) => x.url),
    ],
    conceptReads: reads,
    partial: hardIncomplete,
    partialReason: stoppedReason || null,
    coverage: {
      available: annual.available,
      total: annual.total,
      annual: true,
    },
    completedAt: new Date((options.now || Date.now)()).toISOString(),
    cacheHit: false,
    limitations: [
      "Selected SEC US-GAAP concept endpoints only; at most 4 MB per response and 20 MB total response text. Requests are sequential and paced; oversized concepts are cancelled and remaining fields are reported unavailable rather than discarding earlier results. Rate limits stop the request without retry.",
      "An HTTP 404 means that concept endpoint was unavailable; a read concept without a comparable eligible period remains unavailable, not zero. Revenue aliases and the restricted-cash-inclusive concept are checked; the freshest eligible complete tag series is selected and its label preserves the concept scope.",
      "Annual consolidated USD facts only where reported; fiscal periods differ. Recent filings can revise prior years. No EPS or valuation multiple is invented.",
      "A restricted-cash-inclusive cash fact is not used as freely available funds in the cash-versus-debt comparison.",
      "SEC concept data were read; matched filing primary documents are linked only when the SEC submissions response identifies their accession and document name. The SEC does not publish a cache TTL guarantee; the app cache is in-memory and at most 15 minutes.",
    ],
  };
  if (options.cache !== false) {
    if (terminalCache.size > 24)
      terminalCache.delete(
        [...terminalCache.keys()].find((k) => k !== "market"),
      );
    terminalCache.set("fund:" + symbol, { time: now, report });
  }
  return report;
}
const secPlainText = (value) =>
  String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return n >= 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff)
        ? String.fromCodePoint(n)
        : "�";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const n = Number(dec);
      return n >= 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff)
        ? String.fromCodePoint(n)
        : "�";
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const secXML = (text, tag) => {
  const m = String(text).match(
    new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i"),
  );
  return m
    ? m[1]
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\s+/g, " ")
        .trim()
    : null;
};
export function terminalOwnershipXML(text) {
  if (
    !/<ownershipDocument\b/i.test(text) ||
    !/<\/ownershipDocument>/i.test(text)
  )
    throw Error("Not a complete ownership XML document.");
  const issuer = secXML(text, "issuerName"),
    issuerCik = secXML(text, "issuerCik"),
    symbol = secXML(text, "issuerTradingSymbol"),
    formType = secXML(text, "documentType"),
    transactions = [],
    derivativeRows = [],
    reportingOwners = [];
  const footnotesBlock =
      text.match(/<footnotes\b[^>]*>([\s\S]*?)<\/footnotes>/i)?.[1] || "",
    definitions = new Map();
  for (const m of footnotesBlock.matchAll(
    /<footnote\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/footnote>/gi,
  )) {
    const id = m[1],
      value = secPlainText(m[2]);
    definitions.set(id, [...(definitions.get(id) || []), value]);
  }
  const footnoteDefinitions = Object.fromEntries(
      [...definitions]
        .filter(([, values]) => values.length === 1)
        .map(([id, values]) => [id, values[0]]),
    ),
    duplicateFootnoteIds = [...definitions]
      .filter(([, values]) => values.length > 1)
      .map(([id]) => id);
  const reportingOwnerCount = [...text.matchAll(/<reportingOwner\b/g)].length;
  for (const m of text.matchAll(
    /<reportingOwner\b[^>]*>([\s\S]*?)<\/reportingOwner>/gi,
  )) {
    if (reportingOwners.length >= 50) break;
    const b = m[1],
      relationship =
        b.match(
          /<reportingOwnerRelationship\b[^>]*>([\s\S]*?)<\/reportingOwnerRelationship>/i,
        )?.[1] || "",
      footnoteIds = [
        ...new Set(
          [
            ...b.matchAll(/<footnoteId\b[^>]*\bid\s*=\s*[\"']([^\"']+)[\"']/gi),
          ].map((ref) => ref[1]),
        ),
      ];
    reportingOwners.push({
      name: secXML(b, "rptOwnerName"),
      cik: secXML(b, "rptOwnerCik"),
      isDirector: secXML(relationship, "isDirector"),
      isOfficer: secXML(relationship, "isOfficer"),
      isTenPercentOwner: secXML(relationship, "isTenPercentOwner"),
      isOther: secXML(relationship, "isOther"),
      officerTitle: secXML(relationship, "officerTitle"),
      otherText: secXML(relationship, "otherText"),
      footnoteIds,
    });
  }
  const ownerIdentityCounts = new Map();
  for (const person of reportingOwners) {
    const key = person.cik
      ? "cik:" + person.cik.replace(/\D/g, "").replace(/^0+(?=\d)/, "")
      : person.name
        ? "name:" + person.name.trim().toLocaleLowerCase("en-US")
        : null;
    if (key)
      ownerIdentityCounts.set(key, (ownerIdentityCounts.get(key) || 0) + 1);
  }
  for (const person of reportingOwners) {
    const key = person.cik
      ? "cik:" + person.cik.replace(/\D/g, "").replace(/^0+(?=\d)/, "")
      : person.name
        ? "name:" + person.name.trim().toLocaleLowerCase("en-US")
        : null;
    person.identityDuplicate = !!key && ownerIdentityCounts.get(key) > 1;
  }
  for (const m of text.matchAll(
    /<nonDerivativeTransaction\b[^>]*>([\s\S]*?)<\/nonDerivativeTransaction>/gi,
  )) {
    const b = m[1],
      code = secXML(b, "transactionCode"),
      number = (tag) => {
        const v = secXML(b, tag);
        return v && /^-?\d+(?:\.\d+)?$/.test(v) && Number.isFinite(Number(v))
          ? Number(v)
          : null;
      },
      rawPostShares = number("sharesOwnedFollowingTransaction"),
      footnoteIds = [
        ...new Set(
          [
            ...b.matchAll(/<footnoteId\b[^>]*\bid\s*=\s*["']([^"']+)["']/gi),
          ].map((ref) => ref[1]),
        ),
      ];
    transactions.push({
      security: secXML(b, "securityTitle"),
      date: secXML(b, "transactionDate"),
      code,
      classification:
        code === "P"
          ? "Purchase code P — inspect footnotes and venue"
          : code === "S"
            ? "Sale code S — inspect footnotes and plan"
            : code === "A"
              ? "Grant / award code A"
              : "Other transaction code; read filing",
      shares: number("transactionShares"),
      price: number("transactionPricePerShare"),
      postTransactionShares:
        rawPostShares !== null && rawPostShares >= 0 ? rawPostShares : null,
      acquiredDisposed: secXML(b, "transactionAcquiredDisposedCode"),
      ownership: secXML(b, "directOrIndirectOwnership"),
      ownershipNature: secXML(b, "natureOfOwnership"),
      footnoteIds,
    });
    if (transactions.length >= 60) break;
  }
  const derivativeTransactionCount = [
    ...text.matchAll(/<derivativeTransaction\b/g),
  ].length;
  for (const m of text.matchAll(
    /<derivativeTransaction\b[^>]*>([\s\S]*?)<\/derivativeTransaction>/gi,
  )) {
    if (derivativeRows.length >= 60) break;
    const b = m[1],
      number = (tag) => {
        const v = secXML(b, tag);
        return v && /^-?\d+(?:\.\d+)?$/.test(v) && Number.isFinite(Number(v))
          ? Number(v)
          : null;
      },
      footnoteIds = [
        ...new Set(
          [
            ...b.matchAll(/<footnoteId\b[^>]*\bid\s*=\s*[\"']([^\"']+)[\"']/gi),
          ].map((ref) => ref[1]),
        ),
      ];
    derivativeRows.push({
      security: secXML(b, "securityTitle"),
      date: secXML(b, "transactionDate"),
      deemedExecutionDate: secXML(b, "deemedExecutionDate"),
      code: secXML(b, "transactionCode"),
      shares: number("transactionShares"),
      acquiredDisposed: secXML(b, "transactionAcquiredDisposedCode"),
      conversionOrExercisePrice: number("conversionOrExercisePrice"),
      exerciseDate: secXML(b, "exerciseDate"),
      expirationDate: secXML(b, "expirationDate"),
      underlyingSecurityTitle: secXML(b, "underlyingSecurityTitle"),
      underlyingShares: number("underlyingSecurityShares"),
      price: number("transactionPricePerShare"),
      postTransactionShares: number("sharesOwnedFollowingTransaction"),
      ownership: secXML(b, "directOrIndirectOwnership"),
      ownershipNature: secXML(b, "natureOfOwnership"),
      footnoteIds,
    });
  }
  return {
    issuer,
    issuerCik,
    symbol,
    formType,
    owner: reportingOwnerCount === 1 ? reportingOwners[0]?.name || null : null,
    reportingOwners,
    reportingOwnerCount,
    transactions,
    derivativeRows,
    footnotes: {
      definitions: footnoteDefinitions,
      duplicateIds: duplicateFootnoteIds,
    },
    derivativeTransactions: derivativeTransactionCount,
    planStatus: secXML(text, "aff10b5One") || "UNKNOWN — inspect filing",
    interpretation:
      "Transaction codes, not a sentiment or return forecast. Ownership can be indirect; prices and footnotes may need interpretation. Proposed sales are not completed trades.",
  };
}
export async function terminalInsider(url, options = {}) {
  const u = new URL(url),
    match = u.pathname.match(
      /^\/Archives\/edgar\/data\/(\d+)\/(\d+)\/([\w.-]+)-index\.html?$/i,
    );
  if (
    u.protocol !== "https:" ||
    u.hostname !== "www.sec.gov" ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !match ||
    match[3].replace(/-/g, "") !== match[2]
  )
    throw Error("Invalid SEC filing destination");
  const [, directoryCik, accessionDirectory, accession] = match,
    compactAccession = accession.replace(/-/g, ""),
    page = await terminalFetch(url, { ...options, maxBytes: 2000000 });
  if (
    /undeclared automated tool|access denied|request rate threshold|request rejected/i.test(
      page.replace(/<[^>]*>/g, " "),
    )
  )
    throw Error(
      "SEC blocked automated access to this exact filing index. Patel did not substitute another filing or summarize the challenge page. Configure a truthful SEC contact identity or open the exact SEC source.",
    );
  let doc = null;
  const accessionDirs = new Set([accessionDirectory, compactAccession]);
  for (const m of page.matchAll(/href=["']([^"']+\.xml(?:\?[^"']*)?)["']/gi)) {
    const v = new URL(m[1], url),
      parts = v.pathname.split("/").filter(Boolean),
      ownerCik = parts[3],
      docAccession = parts[4],
      relative = parts.slice(5).join("/");
    if (
      v.origin === u.origin &&
      parts[0] === "Archives" &&
      parts[1] === "edgar" &&
      parts[2] === "data" &&
      /^\d+$/.test(ownerCik || "") &&
      accessionDirs.has(docAccession) &&
      relative &&
      !relative.includes("/") &&
      !/\/xsl/i.test(v.pathname) &&
      !v.username &&
      !v.password
    ) {
      doc = v.href;
      break;
    }
  }
  if (!doc)
    throw Error(
      "SEC returned this filing index but no same-filing raw XML link was found for this accession. The filing was not summarized; no other accession was used.",
    );
  const parsed = terminalOwnershipXML(
    await terminalFetch(doc, { ...options, maxBytes: 2000000 }),
  );
  if (cikKey(parsed.issuerCik) !== cikKey(directoryCik))
    throw Error(
      "Filing issuer CIK does not match the selected SEC accession; no summary was produced.",
    );
  if (!["4", "4/A"].includes(String(parsed.formType || "").trim()))
    throw Error(
      "The selected SEC document does not identify itself as Form 4 or 4/A.",
    );
  const filedMatch = page.match(
      /<div[^>]*class=["'][^"']*infoHead[^"']*["'][^>]*>\s*Filing Date\s*<\/div>\s*<div[^>]*class=["'][^"']*info[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    ),
    filingPublishedAt =
      filedMatch?.[1]
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .trim() || "UNKNOWN";
  return {
    ...parsed,
    accession,
    source: doc,
    index: url,
    filingPublishedAt,
    retrievedAt: new Date((options.now || Date.now)()).toISOString(),
    scope:
      "Exact SEC accession selected by the user; issuer CIK and Form 4 type checked against the fetched document. Non-derivative and derivative rows are summarized separately (maximum 60 each); unparsed overflow rows are counted.",
  };
}

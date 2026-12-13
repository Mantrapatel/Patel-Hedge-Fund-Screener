import { indexUniverse } from "./index-scan.mjs";

// This is a bounded retrieval aid, not a model of deception or contradiction.
const TOPICS = [
  [
    "Outlook",
    /\b(outlook|guidance|forecast|expect(?:s|ed)?|anticipat(?:e|es|ed))\b/i,
  ],
  ["Margins", /\b(margin|profitability|gross profit)\b/i],
  ["Revenue", /\b(revenue|net sales|sales growth)\b/i],
  ["Liquidity", /\b(liquidity|cash flow|financing|debt)\b/i],
  ["Supply", /\b(supply chain|shortage|supplier|production capacity)\b/i],
];
const key = (x) => String(x ?? "").replace(/^0+/, "") || "0";
const dateOK = (x) =>
  typeof x === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(x) &&
  Number.isFinite(Date.parse(x)) &&
  new Date(Date.parse(x)).toISOString().slice(0, 10) === x;
const docURL = (cik, accession, doc) =>
  /^\d{1,10}$/.test(cik) &&
  /^\d{10}-\d{2}-\d{6}$/.test(accession) &&
  /^[A-Za-z0-9._-]{1,180}$/.test(doc) &&
  doc !== "." &&
  doc !== ".."
    ? "https://www.sec.gov/Archives/edgar/data/" +
      key(cik) +
      "/" +
      accession.replaceAll("-", "") +
      "/" +
      doc
    : null;
async function read(url, fetcher, maxBytes) {
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    !["data.sec.gov", "www.sec.gov"].includes(u.hostname) ||
    u.username ||
    u.password
  )
    throw Error("Destination rejected");
  const r = await fetcher(url, {
    redirect: "manual",
    headers: {
      "User-Agent":
        "PatelHedgeFundResearch/1.0 https://hedge-catalyst-discovery.mpatel398.chatgpt.site",
      Accept: "application/json,text/html",
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok)
    throw Error(
      r.status === 403
        ? "SEC access restricted"
        : r.status === 429
          ? "SEC rate limit; no retry"
          : "SEC HTTP " + r.status,
    );
  const reader = r.body?.getReader();
  if (!reader) throw Error("Empty SEC response");
  let bytes = 0,
    parts = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw Error("SEC response exceeds byte limit");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(bytes);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return new TextDecoder().decode(out);
}
function clean(text) {
  return text
    .replace(
      /<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<!--([\s\S]*?)-->/gi,
      " ",
    )
    .replace(/<\/(?:p|div|tr|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, raw) => {
      const n =
        raw[0].toLowerCase() === "x"
          ? parseInt(raw.slice(1), 16)
          : parseInt(raw, 10);
      return Number.isInteger(n) &&
        n > 0 &&
        n <= 0x10ffff &&
        !(n >= 0xd800 && n <= 0xdfff)
        ? String.fromCodePoint(n)
        : " ";
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/[ \t\r\f\v]+/g, " ");
}
const boilerplate =
  /\b(forward.looking statements?|safe harbor|securities exchange act|private securities litigation reform act|risk factors|actual results (?:may|could|might) differ|no assurance|undertakes no obligation|factors (?:that )?(?:could|may) cause|table of contents)\b/i;
function topicCandidates(html) {
  const paragraphs = clean(String(html))
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length >= 70 &&
        s.length <= 2000 &&
        !boilerplate.test(s) &&
        /[a-z]{3}/i.test(s),
    );
  const out = [];
  for (const [topic, pattern] of TOPICS) {
    let candidates = paragraphs
      .filter((p) => pattern.test(p))
      .map((text, index) => ({
        text,
        index,
        score:
          (/\d/.test(text) ? 2 : 0) +
          (/\b(increased|decreased|grew|declined|expects?|anticipates?|compared|primarily|higher|lower)\b/i.test(
            text,
          )
            ? 2
            : 0),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index);
    out.push({
      topic,
      items: candidates
        .slice(0, 8)
        .map(({ text }) => ({
          text: text.slice(0, 550) + (text.length > 550 ? "…" : ""),
          truncated: text.length > 550,
        })),
    });
  }
  return out;
}
export function filingTopicExcerpts(html) {
  return topicCandidates(html)
    .filter((x) => x.items.length)
    .map((x) => ({ topic: x.topic, ...x.items[0] }));
}
const words = (s) => new Set(s.toLowerCase().match(/[a-z]{4,}/g) || []);
function similarity(a, b) {
  const x = words(a),
    y = words(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}
function compareTopics(a, b) {
  const result = [],
    seen = new Set();
  for (const group of a) {
    const other = b.find((x) => x.topic === group.topic);
    if (!other) continue;
    let chosen = null;
    for (const latest of group.items)
      for (const prior of other.items) {
        const l = latest.text.toLowerCase().replace(/\s+/g, " ").trim(),
          p = prior.text.toLowerCase().replace(/\s+/g, " ").trim();
        if (l === p) continue;
        const sim = similarity(l, p);
        if (sim < 0.15) continue;
        if (!chosen || sim > chosen.sim) chosen = { latest, prior, sim };
      }
    if (!chosen) continue;
    const pair = chosen.latest.text + "|" + chosen.prior.text;
    if (seen.has(pair)) continue;
    seen.add(pair);
    result.push({
      topic: group.topic,
      latest: chosen.latest.text,
      prior: chosen.prior.text,
      latestTruncated: chosen.latest.truncated,
      priorTruncated: chosen.prior.truncated,
    });
  }
  return result;
}
export async function compareIssuerFilings(symbol, options = {}) {
  if (typeof symbol !== "string" || !/^[A-Z0-9.\-]{1,12}$/.test(symbol))
    throw Error("Invalid index symbol");
  const fetcher = options.fetcher || fetch,
    now = (options.now || Date.now)(),
    directory = await (options.universeLoader || indexUniverse)(options),
    row = directory.rows?.find((r) => r.symbol === symbol);
  if (!row?.company || !/^\d{1,10}$/.test(String(row.cik || "")))
    throw Error("Current listing or SEC CIK unavailable");
  const cik = String(row.cik).padStart(10, "0"),
    subURL = "https://data.sec.gov/submissions/CIK" + cik + ".json",
    sub = JSON.parse(await read(subURL, fetcher, 4000000));
  if (
    key(sub.cik) !== key(cik) ||
    !Array.isArray(sub.tickers) ||
    !sub.tickers.some(
      (t) => String(t).replaceAll(".", "-") === row.company.quoteSymbol,
    )
  )
    throw Error("SEC issuer-to-ticker identity mismatch");
  const recent = sub.filings?.recent || {},
    candidates = [],
    periods = new Set(),
    indices = Array.from(
      { length: Math.min(recent.form?.length || 0, 1000) },
      (_, i) => i,
    ).sort((a, b) =>
      String(recent.filingDate?.[b] || "").localeCompare(
        String(recent.filingDate?.[a] || ""),
      ),
    );
  for (const i of indices) {
    const form = recent.form[i],
      filed = recent.filingDate?.[i],
      end = recent.reportDate?.[i],
      accession = recent.accessionNumber?.[i],
      doc = recent.primaryDocument?.[i];
    if (
      !["10-Q", "10-K"].includes(form) ||
      !dateOK(filed) ||
      !dateOK(end) ||
      Date.parse(filed) > now ||
      end > filed ||
      periods.has(end)
    )
      continue;
    const url = docURL(cik, accession || "", doc || "");
    if (!url) continue;
    periods.add(end);
    candidates.push({ form, filed, periodEnd: end, accession, url });
    if (candidates.length === 2) break;
  }
  const filings = [];
  for (const f of candidates) {
    try {
      const text = await read(f.url, fetcher, 8000000);
      filings.push({
        ...f,
        status: "read",
        retrievedAt: new Date((options.now || Date.now)()).toISOString(),
        excerpts: filingTopicExcerpts(text),
        candidates: topicCandidates(text),
      });
    } catch (e) {
      filings.push({
        ...f,
        status: "unavailable",
        reason: String(e.message).slice(0, 200),
        retrievedAt: new Date((options.now || Date.now)()).toISOString(),
        excerpts: [],
      });
      if (/rate limit|access restricted/.test(e.message)) break;
    }
  }
  const comparisons =
    filings.length === 2 && filings.every((f) => f.status === "read")
      ? compareTopics(filings[0].candidates, filings[1].candidates)
      : [];
  for (const f of filings) delete f.candidates;
  return {
    symbol,
    issuer: sub.name,
    cik,
    submissionsURL: subURL,
    completedAt: new Date((options.now || Date.now)()).toISOString(),
    status:
      filings.length === 2 && filings.every((f) => f.status === "read")
        ? "COMPLETE"
        : filings.some((f) => f.status === "read")
          ? "PARTIAL"
          : "UNAVAILABLE",
    filings,
    comparisons,
    method:
      "Keyword-matched, differing paragraphs with shared terms from two SEC filings; common boilerplate is filtered and matching is heuristic. Whitespace and HTML entities are normalized, long passages are truncated. Keyword matches are context for review, not detected contradictions or semantic similarity.",
    limitations: [
      "At most two recent distinct reporting periods, two primary filing documents, 8 MB per document, 12-second timeout; no retry on access restrictions or rate limits.",
      "The selected passages may discuss different matters or periods. Compare surrounding context in the source filing before drawing conclusions.",
      "SEC filing text is not earnings-call audio or a transcript. No voice stress, evasion, contradiction probability or trading signal is inferred.",
    ],
  };
}

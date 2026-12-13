/* Prospective research observations. No forecasts, trade signals, tuning, or edge validation. */
export const LEARNING_VERSION = "prospective-observation-1.0.0";
export const LEARNING_KEY = "hedge-prospective-observations-v1";
export const LEARNING_LIMIT = 2000;
const DAY = 86400000;
const number = (n) => typeof n === "number" && Number.isFinite(n);
const positive = (n) => number(n) && n > 0;
const text = (v, max = 240) => (typeof v === "string" ? v.slice(0, max) : "");
const at = (v) =>
  typeof v === "string" &&
  /(?:Z|[+-]\d{2}:?\d{2})$/i.test(v) &&
  Number.isFinite(Date.parse(v))
    ? Date.parse(v)
    : null;
const clone = (v) => JSON.parse(JSON.stringify(v));
const safeLink = (v) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password
      ? u.href
      : null;
  } catch {
    return null;
  }
};
const frozen = (v) => {
  if (v && typeof v === "object") {
    Object.values(v).forEach(frozen);
    Object.freeze(v);
  }
  return v;
};
export const learningDisclaimer =
  "Server-recorded research observations. Observations are not model forecasts. Outcome counts do not establish forecast accuracy, causality, a probability of profit, or a validated predictive edge. Rules and verdicts are not automatically changed.";
export function emptyLedger() {
  return { schema: 1, records: [], pruned: 0, duplicateCaptures: 0 };
}
function identity(row) {
  return {
    symbol: text(row.symbol || row.company?.symbol, 32),
    venue: text(row.company?.venue || row.venue, 80),
    currency: text(row.company?.currency || row.currency, 12),
  };
}
function snapshot(row, capturedAt, rulesVersion) {
  const i = identity(row),
    p = row.price || {},
    t = at(capturedAt),
    qt = at(p.quoteAt),
    reasons = [];
  if (t === null) throw Error("Capture requires a timezone-aware timestamp.");
  if (!text(rulesVersion, 100))
    throw Error("A frozen rules version is required.");
  if (
    !i.symbol ||
    !i.venue ||
    !i.currency ||
    [i.symbol, i.venue, i.currency].some((x) => x === "UNKNOWN")
  )
    reasons.push("Listing symbol, venue or currency unresolved.");
  if (!p.historyIdentityVerified)
    reasons.push("Daily-history symbol and currency not verified.");
  if (!p.corporateActionsRequested)
    reasons.push("Corporate-action history not requested.");
  if (!positive(p.last))
    reasons.push("Positive timestamped reference price unavailable.");
  if (qt === null || qt > t)
    reasons.push(
      "Reference quote timestamp missing, invalid or after capture.",
    );
  else if (t - qt > 4 * DAY)
    reasons.push(
      "Reference quote older than 96 hours; observation eligibility withheld.",
    );
  const findings = (
    row.agentFindings ||
    row.research?.workers ||
    row.researchAgents ||
    []
  )
    .slice(0, 12)
    .map((f) => ({
      agent: text(f.agent || f.worker || f.name, 80),
      status: text(f.status, 80),
      detail: text(f.detail || f.reason, 500),
    }));
  const sourceURLs = [
    ...new Set((row.sources || []).map((s) => safeLink(s.url)).filter(Boolean)),
  ].slice(0, 12);
  const record = {
    id: [
      LEARNING_VERSION,
      i.symbol,
      i.venue,
      i.currency,
      p.quoteAt || "UNKNOWN",
      rulesVersion,
    ].join("|"),
    ...i,
    capturedAt,
    rulesVersion: text(rulesVersion, 100),
    ledgerVersion: LEARNING_VERSION,
    kind: "Research observation — not a forecast",
    referencePrice: positive(p.last) ? p.last : null,
    referenceAt: qt === null ? null : p.quoteAt,
    quoteDelayMinutes: qt === null ? null : (t - qt) / 60000,
    referenceIsExecutionQuote: false,
    screenHurdlePct: 15,
    horizonObservedSessions: [3, 4],
    costBpsEachSide: 25,
    verdict: text(row.verdict, 80),
    researchStatus: text(
      row.researchStatus || row.research?.stage || row.qualification?.status,
      120,
    ),
    reason: text(row.reason, 700),
    technicalState: text(row.technical?.state, 80),
    findings,
    sourceURLs,
    frozenSources: (row.sources || [])
      .slice(0, 12)
      .map((s) => ({
        url: safeLink(s.url),
        kind: text(s.kind, 80),
        publicationAt: at(s.publishedAt) === null ? null : s.publishedAt,
        retrievedAt: at(s.retrievedAt) === null ? null : s.retrievedAt,
        contentRead: s.contentRead === true,
        subjectConfirmed: s.subjectConfirmed === true,
        eventMatch: s.eventMatch === true,
        observedTitle: text(s.observedTitle, 300),
        evidenceQuote: text(s.evidenceQuote, 500),
      })),
    frozenGates: (row.gates || [])
      .slice(0, 12)
      .map((g) => ({
        name: text(g.name, 120),
        status: text(g.status, 20),
        detail: text(g.detail, 700),
      })),
    status: reasons.length ? "rejected" : "pending",
    reasonForStatus: reasons.join(" "),
    outcome: null,
  };
  return frozen(record);
}
export function captureObservations(
  ledger,
  rows,
  capturedAt,
  { rulesVersion } = {},
) {
  if (!Array.isArray(rows)) throw Error("Rows must be an array.");
  const base = validLedger(ledger) ? clone(ledger) : emptyLedger(),
    ids = new Set(base.records.map((r) => r.id));
  let added = 0,
    duplicates = 0;
  for (const row of rows) {
    const record = snapshot(row, capturedAt, rulesVersion);
    if (ids.has(record.id)) {
      duplicates++;
      continue;
    }
    ids.add(record.id);
    base.records.push(record);
    added++;
  }
  const pruned = Math.max(0, base.records.length - LEARNING_LIMIT);
  base.records = base.records.slice(-LEARNING_LIMIT);
  base.pruned += pruned;
  base.duplicateCaptures += duplicates;
  return { ledger: frozen(base), added, duplicates, pruned };
}
export function observationReturn(entry, exit, bps = 25) {
  if (
    !positive(entry) ||
    !positive(exit) ||
    !number(bps) ||
    bps < 0 ||
    bps >= 10000
  )
    throw Error("Invalid observed prices or cost assumption.");
  const cost = bps / 10000;
  return 100 * ((exit * (1 - cost)) / (entry * (1 + cost)) - 1);
}
function validBars(raw) {
  if (!Array.isArray(raw)) return false;
  const seen = new Set();
  return raw.every((b) => {
    if (
      !number(b.t) ||
      at(b.at) !== b.t ||
      seen.has(b.t) ||
      !["open", "high", "low", "close"].every((k) => positive(b[k])) ||
      b.high < Math.max(b.open, b.close) ||
      b.low > Math.min(b.open, b.close) ||
      b.high < b.low
    )
      return false;
    seen.add(b.t);
    return true;
  });
}
function evaluate(record, row, evaluatedAt) {
  const captured = at(record.capturedAt),
    now = at(evaluatedAt),
    p = row.price || {},
    i = identity(row);
  if (p.available === false)
    return {
      ...record,
      status: "pending",
      reasonForStatus:
        "Follow-up price fetch unavailable; no outcome inferred.",
      evaluatedAt,
    };
  const reject = (reason) => ({
    ...record,
    status: "rejected",
    reasonForStatus: reason,
    outcome: null,
    evaluatedAt,
  });
  if (now === null || now < captured)
    return reject("Evaluation time is invalid or earlier than capture.");
  if (
    i.symbol !== record.symbol ||
    i.venue !== record.venue ||
    i.currency !== record.currency ||
    !p.historyIdentityVerified
  )
    return reject(
      "Outcome listing identity or currency differs from the frozen observation.",
    );
  if (!p.corporateActionsRequested)
    return reject("Outcome corporate-action history not requested.");
  if (!validBars(p.history))
    return reject(
      "Invalid, duplicate, untimed or inconsistent daily OHLC bars.",
    );
  const all = [...p.history].sort((a, b) => a.t - b.t);
  if (!all.some((b) => b.t <= captured))
    return reject(
      "History starts after capture; the first following session cannot be established.",
    );
  // Capture must precede the entry open. No current/past bar can become a prospective entry.
  const after = all.filter((b) => b.t > captured),
    completed = after.filter((b) => b.t + DAY <= now);
  const window = completed.slice(0, 4);
  if (after[0] && after[0].t - captured > 7 * DAY)
    return reject(
      "Gap from capture to first available session exceeds seven calendar days.",
    );
  if (window.some((b, k) => k && b.t - window[k - 1].t > 5 * DAY))
    return reject(
      "Possible missing session or suspension; the observed-session horizon is unresolved.",
    );
  const actionGroups = p.corporateActions || {};
  if (typeof actionGroups !== "object" || Array.isArray(actionGroups))
    return reject("Corporate-action history has an invalid format.");
  for (const group of Object.values(actionGroups))
    for (const action of Object.values(group || {})) {
      const actionAt = number(action?.date) ? action.date * 1000 : null;
      if (
        actionAt === null ||
        (actionAt >= captured &&
          actionAt <= Math.min(now, window.at(-1)?.t + DAY || now))
      )
        return reject(
          "Corporate action after capture or undated action; unadjusted return math withheld.",
        );
    }
  if (window.length < 3)
    return {
      ...record,
      status: "pending",
      reasonForStatus:
        "Waiting for three/four daily bars that open after capture and are at least 24 hours old.",
      evaluatedAt,
      outcome: null,
    };
  const entry = window[0],
    horizons = [3, 4]
      .filter((h) => window.length >= h)
      .map((h) => {
        const exit = window[h - 1];
        return {
          observedSessions: h,
          exitSessionStart: exit.at,
          exitClose: exit.close,
          grossReturnPct: 100 * (exit.close / entry.open - 1),
          netReturnPct: observationReturn(
            entry.open,
            exit.close,
            record.costBpsEachSide,
          ),
          netClosedAt15:
            observationReturn(entry.open, exit.close, record.costBpsEachSide) >=
            15,
        };
      });
  const out = {
    entrySessionStart: entry.at,
    entryPrice: entry.open,
    horizons,
    referenceToLatestClosePct:
      100 * (window.at(-1).close / record.referencePrice - 1),
    priceSource: safeLink(p.historySource),
    observedThrough: window.at(-1).at,
    bars: window.map(({ at, open, high, low, close }) => ({
      at,
      open,
      high,
      low,
      close,
    })),
    interpretation:
      "Hypothetical long-stock observation from next observed daily open after capture. Bars are proxies, not verified fills. Costs assume 25 bps each side, not observed spread/slippage/fees. Three/four observed sessions may omit a missing exchange session; exchange holidays are not independently verified. No option payoff is measured.",
  };
  return {
    ...record,
    status: window.length >= 4 ? "matured" : "pending",
    reasonForStatus:
      window.length >= 4
        ? "Four conservatively completed prospective session observations available."
        : "Three-session outcome available; fourth session pending.",
    evaluatedAt,
    outcome: out,
  };
}
export function updateObservations(ledger, rows, evaluatedAt) {
  if (!validLedger(ledger) || !Array.isArray(rows))
    throw Error("Invalid ledger or rows.");
  if (at(evaluatedAt) === null)
    throw Error("Evaluation requires a timezone-aware timestamp.");
  const byIdentity = new Map(
    rows.map((row) => {
      const i = identity(row);
      return [[i.symbol, i.venue, i.currency].join("|"), row];
    }),
  );
  const base = clone(ledger);
  base.records = base.records.map((record) => {
    // Freeze matured/rejected outcomes. Later revisions or user rescans cannot silently rewrite results.
    if (record.status !== "pending") return record;
    const row = byIdentity.get(
      [record.symbol, record.venue, record.currency].join("|"),
    );
    return row ? evaluate(record, row, evaluatedAt) : record;
  });
  return frozen(base);
}
export function learningSummary(ledger) {
  const records = validLedger(ledger) ? ledger.records : [];
  return {
    records: records.length,
    pending: records.filter((r) => r.status === "pending").length,
    matured: records.filter((r) => r.status === "matured").length,
    rejected: records.filter((r) => r.status === "rejected").length,
    threeSessionObserved: records.filter((r) =>
      r.outcome?.horizons?.some((h) => h.observedSessions === 3),
    ).length,
    fourSessionObserved: records.filter((r) =>
      r.outcome?.horizons?.some((h) => h.observedSessions === 4),
    ).length,
    pruned: ledger?.pruned || 0,
    duplicateCaptures: ledger?.duplicateCaptures || 0,
    validatedEdge: false,
    modelUpdated: false,
    accuracyPct: null,
    guarantee: false,
    status: "Predictive edge not validated; no model trained or changed.",
    privacy:
      "Public research observations stored on this Site. No account or private trading data is collected.",
    disclaimer: learningDisclaimer,
  };
}
function validLedger(value) {
  return (
    value?.schema === 1 &&
    Array.isArray(value.records) &&
    value.records.length <= LEARNING_LIMIT &&
    Number.isInteger(value.pruned) &&
    value.pruned >= 0 &&
    Number.isInteger(value.duplicateCaptures) &&
    value.duplicateCaptures >= 0 &&
    value.records.every(
      (r) =>
        r &&
        typeof r.id === "string" &&
        at(r.capturedAt) !== null &&
        typeof r.rulesVersion === "string" &&
        ["pending", "matured", "rejected"].includes(r.status) &&
        r.kind === "Research observation — not a forecast" &&
        r.costBpsEachSide === 25 &&
        (r.status === "rejected" || positive(r.referencePrice)),
    )
  );
}
export function loadLedger(storage) {
  try {
    const raw = storage.getItem(LEARNING_KEY);
    if (!raw) return { ledger: emptyLedger(), error: null };
    if (raw.length > 12000000) throw Error("Stored ledger exceeds size limit.");
    const parsed = JSON.parse(raw);
    if (!validLedger(parsed))
      throw Error("Stored ledger invalid; it was not used.");
    return { ledger: frozen(parsed), error: null };
  } catch (e) {
    return { ledger: emptyLedger(), error: text(e.message, 240) };
  }
}
export function saveLedger(storage, ledger) {
  if (!validLedger(ledger))
    return { saved: false, error: "Invalid ledger; not saved." };
  try {
    storage.setItem(LEARNING_KEY, JSON.stringify(ledger));
    return { saved: true, error: null };
  } catch (e) {
    return { saved: false, error: text(e.message, 240) };
  }
}
export function clearLedger(storage) {
  try {
    storage.removeItem(LEARNING_KEY);
    return { cleared: true, error: null };
  } catch (e) {
    return { cleared: false, error: text(e.message, 240) };
  }
}

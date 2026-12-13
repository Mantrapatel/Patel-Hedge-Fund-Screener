import { emptyLedger, captureObservations, updateObservations, learningSummary } from "./learning.mjs";
import { RESEARCH_VERSION } from "./research-workers.mjs";
const unavailable = (detail) => ({
  available: false,
  status: "Outcome storage unavailable",
  detail,
  modelUpdated: false,
  validatedEdge: false,
});
const parseRecords = (results) =>
  (results || []).map((x) => JSON.parse(x.payload));
// Observations originate only from server-collected rows. There is no client write route.
export async function recordResearch(env, rows, phase, at) {
  if (!env.DB)
    return unavailable(
      "Persistent database binding is absent; no observation was saved.",
    );
  try {
    const pending = [];
    for (const row of rows) {
      const r = await env.DB.prepare(
        "SELECT payload FROM research_observations WHERE symbol = ? AND status = ? ORDER BY captured_at DESC LIMIT 100",
      )
        .bind(row.symbol, "pending")
        .all();
      pending.push(...parseRecords(r.results));
    }
    const evaluated = updateObservations(
        { ...emptyLedger(), records: pending },
        rows,
        at,
      ),
      writes = [];
    for (const r of evaluated.records)
      writes.push(
        env.DB.prepare(
          "UPDATE research_observations SET status = ?, payload = ?, updated_at = ? WHERE id = ? AND status = ?",
        ).bind(r.status, JSON.stringify(r), at, r.id, "pending"),
      );
    // Freeze investigated leads only. Do not save the embedded historical report or unevidenced 504-row universe.
    const cohort =
      phase === "read"
        ? rows.filter((r) =>
            r.sources?.some(
              (s) => s.contentRead && s.subjectConfirmed === true,
            ),
          )
        : [];
    const captured = captureObservations(emptyLedger(), cohort, at, {
      rulesVersion: RESEARCH_VERSION,
    });
    for (const r of captured.ledger.records)
      writes.push(
        env.DB.prepare(
          "INSERT OR IGNORE INTO research_observations (id, symbol, captured_at, rules_version, status, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).bind(
          r.id,
          r.symbol,
          r.capturedAt,
          r.rulesVersion,
          r.status,
          JSON.stringify(r),
          at,
        ),
      );
    if (writes.length) await env.DB.batch(writes);
    return {
      available: true,
      at,
      attemptedCaptures: captured.added,
      evaluated: pending.length,
      status: "Prospective observations persisted; no model retraining.",
      modelUpdated: false,
      validatedEdge: false,
    };
  } catch (e) {
    return unavailable(
      "Database operation failed; outcome audit is partial. " +
        String(e.message).slice(0, 140),
    );
  }
}
export async function auditOverview(env) {
  if (!env.DB) return unavailable("Persistent database binding is absent.");
  try {
    const grouped = await env.DB.prepare(
        "SELECT status, COUNT(*) AS count FROM research_observations GROUP BY status",
      ).all(),
      counts = Object.fromEntries(
        grouped.results.map((r) => [r.status, r.count]),
      );
    const recent = await env.DB.prepare(
      "SELECT payload FROM research_observations ORDER BY captured_at DESC LIMIT 40",
    ).all();
    return {
      available: true,
      records: Object.values(counts).reduce((a, b) => a + b, 0),
      pending: counts.pending || 0,
      matured: counts.matured || 0,
      rejected: counts.rejected || 0,
      recent: parseRecords(recent.results),
      asOf: new Date().toISOString(),
      validatedEdge: false,
      modelUpdated: false,
      accuracyPct: null,
      guarantee: false,
      status: "Predictive edge not validated; model unchanged.",
      method:
        "Freeze investigated public-source leads before outcomes. Measure next observed open to third/fourth completed daily closes, assuming 25 bps costs each side. Daily bars are proxies, not fills. Corporate actions suppress incompatible returns. These observations are not model forecasts or an audited strategy backtest.",
      privacy:
        "Stored on this Site: public stock research only. No accounts, credentials or private trading data.",
      retention:
        "Pending updates are bounded to 100 per symbol/request; results beyond that bound require a separate audit. No automatic deletion or model promotion.",
    };
  } catch (e) {
    return unavailable(
      "Cannot read outcome audit. " + String(e.message).slice(0, 140),
    );
  }
}

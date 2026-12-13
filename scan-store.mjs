// Durable public-research sessions. Tokens are random, short-lived capability identifiers.
import { ScanBatchError } from "./scan-errors.mjs";
const first = async (statement) => (await statement.all()).results[0];
export async function createScan(db, id, rows, used, expires) {
  await db
    .prepare(
      "DELETE FROM scan_sessions WHERE id IN (SELECT id FROM scan_sessions WHERE expires < ? ORDER BY expires LIMIT 5)",
    )
    .bind(Date.now())
    .run();
  const statements = [
    db
      .prepare(
        "INSERT INTO scan_sessions (id,expires,used,read_count,total,lease,locked_until) VALUES (?,?,?,0,?,NULL,0)",
      )
      .bind(id, expires, used, rows.length),
  ];
  for (let i = 0; i < rows.length; i += 20) {
    const slice = rows.slice(i, i + 20);
    statements.push(
      db
        .prepare(
          "INSERT INTO scan_rows (id,session,position,payload) VALUES " +
            slice.map(() => "(?,?,?,?)").join(","),
        )
        .bind(
          ...slice.flatMap((row, j) => [
            id + ":" + (i + j),
            id,
            i + j,
            JSON.stringify(row),
          ]),
        ),
    );
  }
  await db.batch(statements);
}
export async function claimScan(
  db,
  session,
  offset,
  phase,
  limits,
  now = Date.now(),
) {
  if (
    typeof session !== "string" ||
    session.length > 100 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    !["discover", "read"].includes(phase)
  )
    throw new ScanBatchError("invalid_batch");
  const state = await first(
    db.prepare("SELECT * FROM scan_sessions WHERE id = ?").bind(session),
  );
  if (!state || state.expires < now)
    throw new ScanBatchError("session_expired");
  if (offset >= state.total) throw new ScanBatchError("invalid_batch");
  const key = session + ":" + phase + ":" + offset,
    cached = await first(
      db.prepare("SELECT payload FROM scan_batches WHERE id = ?").bind(key),
    );
  if (cached)
    return {
      cached: {
        ...JSON.parse(cached.payload),
        requests: 0,
        sourceHealth: [],
        requestsUsed: state.used,
        replayed: true,
      },
    };
  const lease = crypto.randomUUID(),
    reserve = Math.min(32, limits.requests - state.used);
  if (reserve <= 0) throw new ScanBatchError("request_budget_exhausted");
  if (phase === "read" && state.read_count >= limits.articleCompanies)
    throw new ScanBatchError("article_budget_exhausted");
  // Reserve before fetching. An interrupted worker keeps its reservation; it cannot reset the budget.
  const claimed = await first(
    db
      .prepare(
        "UPDATE scan_sessions SET used = used + ?, read_count = read_count + ?, lease = ?, locked_until = ? WHERE id = ? AND expires >= ? AND locked_until <= ? AND used = ? AND (? = 0 OR read_count < ?) RETURNING *",
      )
      .bind(
        reserve,
        phase === "read" ? 1 : 0,
        lease,
        now + 90000,
        session,
        now,
        now,
        state.used,
        phase === "read" ? 1 : 0,
        limits.articleCompanies,
      ),
  );
  if (!claimed) throw new ScanBatchError("batch_conflict");
  const selected = await db
    .prepare(
      "SELECT position,payload FROM scan_rows WHERE session = ? AND position >= ? AND position < ? ORDER BY position",
    )
    .bind(session, offset, offset + (phase === "read" ? 1 : limits.batchSize))
    .all();
  return {
    session,
    key,
    lease,
    reserve,
    used: claimed.used - reserve,
    total: state.total,
    selected: selected.results.map((r) => ({
      position: r.position,
      row: JSON.parse(r.payload),
    })),
  };
}
export async function finishScan(db, claim, result) {
  const guard =
    "EXISTS (SELECT 1 FROM scan_sessions WHERE id = ? AND lease = ?)";
  const writes = result.rows.map((row, i) =>
    db
      .prepare(
        "UPDATE scan_rows SET payload = ? WHERE session = ? AND position = ? AND " +
          guard,
      )
      .bind(
        JSON.stringify(row),
        claim.session,
        claim.selected[i].position,
        claim.session,
        claim.lease,
      ),
  );
  writes.push(
    db
      .prepare(
        "INSERT INTO scan_batches (id,session,payload) SELECT ?,?,? WHERE " +
          guard +
          " ON CONFLICT(id) DO NOTHING",
      )
      .bind(
        claim.key,
        claim.session,
        JSON.stringify(result),
        claim.session,
        claim.lease,
      ),
  );
  writes.push(
    db
      .prepare(
        "UPDATE scan_sessions SET used = used - ?, lease = NULL, locked_until = 0 WHERE id = ? AND lease = ?",
      )
      .bind(claim.reserve - result.requests, claim.session, claim.lease),
  );
  const changes = await db.batch(writes),
    last = changes.at(-1);
  if (!(last.meta?.changes ?? last.changes))
    throw Error(
      "Batch lease was superseded; no stale result was committed. Retry the batch.",
    );
}
export async function releaseScan(db, claim, requests) {
  await db
    .prepare(
      "UPDATE scan_sessions SET used = used - ?, lease = NULL, locked_until = 0 WHERE id = ? AND lease = ?",
    )
    .bind(Math.max(0, claim.reserve - requests), claim.session, claim.lease)
    .run();
}

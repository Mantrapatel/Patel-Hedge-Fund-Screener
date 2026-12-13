// Chronology checks only. No network, wall clock, freshness or disclosure inference.
const LIMITATION =
  "Chronology consistency is not verified freshness. It does not establish first disclosure or an informational edge.";
const missing = (value) =>
  value === undefined || value === null || value === "";

// Strict timezone-aware calendar timestamps, with seconds and optional fractions.
// Reject Date.parse's calendar rollover, local-time guesses and non-ISO formats.
function timestamp(value) {
  if (typeof value !== "string") return null;
  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!m) return null;
  const [, y, mo, d, h, mi, s, , zone] = m,
    year = Number(y),
    month = Number(mo),
    day = Number(d);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > days[month - 1] ||
    Number(h) > 23 ||
    Number(mi) > 59 ||
    Number(s) > 59
  )
    return null;
  if (
    zone !== "Z" &&
    (Number(zone.slice(1, 3)) > 23 ||
      Number(zone.slice(4)) > 59 ||
      zone === "-00:00")
  )
    return null;
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : null;
}

/**
 * Pure auditSourceChronology(sources, {asOf} = {}).
 * sources must be an array. Explicit invalid asOf fails closed for every row.
 * issues: {code, explanation, severity: 'missing'|'invalid'|'conflict'}[].
 * Missing evidence yields INCOMPLETE, invalid/conflicting evidence ISSUES FOUND.
 * Eligibility is scoped to chronology-supported event evidence, not verification.
 */
export function auditSourceChronology(sources, { asOf } = {}) {
  if (!Array.isArray(sources)) throw new TypeError("sources must be an array");
  const explicitAsOf = Object.prototype.hasOwnProperty.call(
    arguments[1] || {},
    "asOf",
  );
  const asOfTime = explicitAsOf ? timestamp(asOf) : null;
  const auditIssues =
    explicitAsOf && asOfTime === null
      ? [
          {
            code: "INVALID_AS_OF",
            explanation:
              "Explicit asOf is not a valid timezone-aware timestamp. Future-date checks cannot run and evidence eligibility is blocked.",
            severity: "invalid",
          },
        ]
      : [];
  const rows = Array.from(sources, (input, index) => {
    const source = input && typeof input === "object" ? input : {};
    const issues = auditIssues.map((issue) => ({ ...issue }));
    const add = (code, explanation, severity = "conflict") =>
      issues.push({ code, explanation, severity });
    const times = {};
    for (const [field, label] of [
      ["publishedAt", "publication"],
      ["retrievedAt", "retrieval"],
      ["checkedAt", "cache check"],
    ]) {
      const required =
        field !== "checkedAt" || source.retrievedFromCache === true;
      if (missing(source[field])) {
        times[field] = null;
        if (required)
          add(
            "MISSING_" + field.replace("At", "").toUpperCase() + "_AT",
            "Missing " + label + " timestamp.",
            "missing",
          );
      } else {
        times[field] = timestamp(source[field]);
        if (times[field] === null)
          add(
            "INVALID_" + field.replace("At", "").toUpperCase() + "_AT",
            "The " +
              label +
              " timestamp must be a valid timezone-aware calendar timestamp.",
            "invalid",
          );
        else if (asOfTime !== null && times[field] > asOfTime)
          add(
            field.replace("At", "").toUpperCase() + "_AFTER_AS_OF",
            "The " +
              label +
              " timestamp is later than the explicit asOf timestamp.",
          );
      }
    }
    if (
      times.publishedAt !== null &&
      times.retrievedAt !== null &&
      times.publishedAt > times.retrievedAt
    )
      add(
        "PUBLICATION_AFTER_RETRIEVAL",
        "Publication is later than the original retrieval timestamp.",
      );
    if (
      source.retrievedFromCache === true &&
      times.checkedAt !== null &&
      times.retrievedAt !== null &&
      times.checkedAt < times.retrievedAt
    )
      add(
        "CACHE_CHECK_BEFORE_RETRIEVAL",
        "The cache check precedes the original retrieval timestamp. A cache check does not replace original retrieval.",
      );
    const eligibilityReasons = [];
    if (source.contentRead !== true)
      eligibilityReasons.push("Source content has not been read.");
    if (source.subjectConfirmed !== true)
      eligibilityReasons.push("The source subject is not confirmed.");
    if (source.eventMatch !== true)
      eligibilityReasons.push(
        "An explicit event match is not established; URL equality alone is insufficient.",
      );
    if (issues.length)
      eligibilityReasons.push(
        "Chronology has missing, invalid or conflicting evidence.",
      );
    return {
      index,
      url: source.url ?? null,
      publishedAt: source.publishedAt ?? null,
      retrievedAt: source.retrievedAt ?? null,
      checkedAt: source.checkedAt ?? null,
      retrievedFromCache: source.retrievedFromCache === true,
      issues,
      status: status(issues),
      eligibleForChronologySupportedEventEvidence:
        eligibilityReasons.length === 0,
      eligibilityReasons,
    };
  });
  const allIssues = [
    ...auditIssues,
    ...rows.flatMap((row) =>
      row.issues.filter((issue) => issue.code !== "INVALID_AS_OF"),
    ),
  ];
  const counts = {
    sources: rows.length,
    consistent: rows.filter((row) => row.status === "CONSISTENT").length,
    incomplete: rows.filter((row) => row.status === "INCOMPLETE").length,
    issuesFound: rows.filter((row) => row.status === "ISSUES FOUND").length,
    issues: allIssues.length,
    eligibleForChronologySupportedEventEvidence: rows.filter(
      (row) => row.eligibleForChronologySupportedEventEvidence,
    ).length,
  };
  return {
    status: status(allIssues, rows.length === 0),
    rows,
    counts,
    issues: auditIssues,
    asOf: explicitAsOf ? (asOf ?? null) : null,
    futureCheckPerformed: explicitAsOf && asOfTime !== null,
    statement: LIMITATION,
  };
}
function status(issues, empty = false) {
  return issues.some((issue) => issue.severity !== "missing")
    ? "ISSUES FOUND"
    : empty || issues.length
      ? "INCOMPLETE"
      : "CONSISTENT";
}

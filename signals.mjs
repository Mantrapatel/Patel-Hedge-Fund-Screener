/* Descriptive technical context only. No prediction or verdict override. */
const DAY = 86400000,
  valid = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
const sign = (n) => (Math.abs(n) < 1e-9 ? 0 : Math.sign(n));
export function crossover(previous, current) {
  return current === 0
    ? "TOUCH"
    : previous < 0 && current > 0
      ? "CROSS ABOVE"
      : previous > 0 && current < 0
        ? "CROSS BELOW"
        : current > 0
          ? "ABOVE"
          : "BELOW";
}
export function analyzeSMA(price, asOf) {
  const now = Date.parse(asOf),
    unknown = (reason) => ({
      available: false,
      reason,
      guarantee: false,
      validatedEdge: false,
    });
  if (!Number.isFinite(now)) return unknown("Assessment timestamp is missing.");
  if (!price?.historyIdentityVerified)
    return unknown(
      "Daily history symbol/currency has not been matched to the listing.",
    );
  if (!price.corporateActionsRequested)
    return unknown("Corporate-action history was not retrieved.");
  const raw = [...(price.history || [])].sort((a, b) => a.t - b.t);
  if (
    raw.some(
      (b, i) =>
        !Number.isFinite(b.t) ||
        Date.parse(b.at) !== b.t ||
        !valid(b.close) ||
        !valid(b.open) ||
        !valid(b.high) ||
        !valid(b.low) ||
        b.high < Math.max(b.open, b.close) ||
        b.low > Math.min(b.open, b.close) ||
        b.high < b.low ||
        (i && raw[i - 1].t === b.t),
    )
  )
    return unknown(
      "Invalid, duplicate or inconsistent daily bars; averages are withheld.",
    );
  let bars = raw.filter((b) => b.t + DAY <= now); // Conservative completion: never uses a partial daily bar.
  if (bars.length < 6)
    return unknown(
      "Six completed daily observations are needed for a five-session SMA and a comparison. Current-day bars are excluded.",
    );
  const actions = Object.values(price.corporateActions || {}).flatMap((v) =>
    Object.values(v || {}),
  );
  if (actions.some((a) => !Number.isFinite(a.date)))
    return unknown(
      "Corporate action with unknown date; comparable price basis is unresolved.",
    );
  const actionTimes = actions
      .filter((a) => a.date * 1000 >= bars[0].t && a.date * 1000 <= now)
      .map((a) => a.date * 1000),
    lastAction = actionTimes.length ? Math.max(...actionTimes) : null;
  const beforeActionCount = bars.length;
  if (lastAction !== null) bars = bars.filter((b) => b.t > lastAction);
  const excludedForActions = beforeActionCount - bars.length;
  if (bars.length < 6)
    return unknown(
      "Fewer than six completed observations after the last corporate action; comparable-price SMA withheld.",
    );
  if (bars.some((b, i) => i && b.t - bars[i - 1].t > 5 * DAY))
    return unknown(
      "A gap longer than five calendar days may indicate missing trading sessions.",
    );
  let priorSide = 0;
  const points = bars.map((b, i) => {
    const sma =
      i >= 4
        ? bars.slice(i - 4, i + 1).reduce((n, x) => n + x.close, 0) / 5
        : null;
    const side = sma === null ? null : sign(b.close - sma);
    const state = side === null ? "WARMUP" : crossover(priorSide, side);
    if (side) priorSide = side;
    return { ...b, sma, state };
  });
  const last = points.at(-1),
    previous = points.at(-2),
    latestCross =
      points.filter((b) => b.state.startsWith("CROSS")).at(-1) || null;
  const samples = [],
    excluded = { immature: 0, overlap: 0 },
    nextEligible = { "CROSS ABOVE": 0, "CROSS BELOW": 0 };
  for (let i = 5; i < points.length; i++) {
    const b = points[i];
    if (!b.state.startsWith("CROSS")) continue;
    if (i + 4 >= points.length) {
      excluded.immature++;
      continue;
    }
    if (i < nextEligible[b.state]) {
      excluded.overlap++;
      continue;
    }
    const entry = points[i + 1],
      end = points[i + 4];
    nextEligible[b.state] = i + 5;
    const horizons = [3, 4].map((h) => {
      const exit = points[i + h];
      return {
        sessions: h,
        sessionAt: exit.at,
        close: exit.close,
        grossPct: 100 * (exit.close / entry.open - 1),
        net25bpsPct: 100 * ((exit.close * 0.9975) / (entry.open * 1.0025) - 1),
      };
    });
    const window = points.slice(i + 1, i + 5);
    samples.push({
      direction: b.state,
      signalAt: b.at,
      entryAt: entry.at,
      entry: entry.open,
      exitAt: end.at,
      horizons,
      maxHighPct:
        100 * (Math.max(...window.map((x) => x.high)) / entry.open - 1),
      worstLowPct:
        100 * (Math.min(...window.map((x) => x.low)) / entry.open - 1),
    });
  }
  const groups = ["CROSS ABOVE", "CROSS BELOW"].map((direction) => {
    const rows = samples.filter((s) => s.direction === direction);
    return {
      direction,
      count: rows.length,
      positive: rows.filter((s) => s.horizons[1].net25bpsPct > 0).length,
      nonPositive: rows.filter((s) => s.horizons[1].net25bpsPct <= 0).length,
      closedAt15: rows.filter((s) => s.horizons[1].net25bpsPct >= 15).length,
    };
  });
  const qt = Date.parse(price.quoteAt),
    liveComparable =
      price.available &&
      valid(price.last) &&
      Number.isFinite(qt) &&
      qt <= now &&
      qt >= last.t;
  return {
    available: true,
    excludedForActions,
    guarantee: false,
    validatedEdge: false,
    sma: last.sma,
    close: last.close,
    sessionAt: last.at,
    state: last.state,
    slope: last.sma - previous.sma,
    distancePct: 100 * (last.close / last.sma - 1),
    inputs: bars.slice(-5).map((b) => ({ at: b.at, close: b.close })),
    latestCross: latestCross
      ? { state: latestCross.state, at: latestCross.at }
      : null,
    quoteComparison: liveComparable
      ? {
          price: price.last,
          at: price.quoteAt,
          distancePct: 100 * (price.last / last.sma - 1),
          stale: now - qt > 15 * 60000,
        }
      : null,
    stale: now - last.t > 4 * DAY,
    points: points.slice(-30),
    source: price.historySource,
    samples,
    groups,
    excluded,
    method:
      "SMA5 = sum of five completed daily closes ÷ 5. Completed conservatively only after bar start + 24 hours. Daily timestamps are session starts, not executable closing times. Equality is a touch; a confirmed close on the opposite side of the last non-equal close is a crossing. Intraday price versus yesterday’s SMA is provisional, not a confirmed crossing.",
    auditMethod:
      "Retrospective descriptive rule study on the currently discovered company and available history, not an out-of-sample prediction test. Signal is known after the close; assumed entry is the next observed session open. Exit after 3 or 4 observed sessions. Both directions are hypothetical LONG stock observations. Assumed costs: 25 bps each side. Same-direction holding windows do not overlap; opposite-direction samples can. No probabilities, success-rate estimate or verified fills. Missing sessions/holidays, selection bias and provider corrections remain limitations.",
  };
}
const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const monthIndex = (s) =>
  MONTHS.findIndex((m) =>
    m.toLowerCase().startsWith(s.toLowerCase().replace(".", "")),
  );
export function upcomingHint(text) {
  return /(?:will|to|scheduled to)\s+(?:report|release|announce|hold|host)|PDUFA|target action date|decision (?:date|expected)|shareholder vote/i.test(
    text,
  );
}
export function upcomingEvents(sources, now) {
  const today = new Date(now).toISOString().slice(0, 10),
    rows = [];
  for (const s of sources) {
    if (
      !s.contentRead ||
      !s.subjectConfirmed ||
      s.eventMatch !== true ||
      !["wire-distributed release", "syndicated wire release"].includes(
        s.kind,
      ) ||
      !s.publishedAt ||
      Date.parse(s.publishedAt) > now
    )
      continue;
    for (const sentence of (s.text || "").split(/(?<=[.!?])\s+(?=[A-Z])|\n/)) {
      if (
        !upcomingHint(sentence) ||
        /cancelled|canceled|postponed|no longer|previously scheduled|was scheduled/i.test(
          sentence,
        )
      )
        continue;
      const kind = /PDUFA|target action date|regulator|FDA/.test(sentence)
        ? "Regulatory decision"
        : /earnings|financial results|quarter|guidance/i.test(sentence)
          ? "Earnings / guidance"
          : /shareholder|vote/i.test(sentence)
            ? "Shareholder vote"
            : null;
      if (!kind) continue;
      const dates = [
        ...sentence.matchAll(
          /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+(\d{1,2}),?\s+(20\d{2})\b/g,
        ),
      ];
      const bound = dates.filter((m) =>
        /\b(?:on|for)\s+(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+)?$/i.test(
          sentence.slice(Math.max(0, m.index - 35), m.index),
        ),
      );
      if (
        dates.length > 1 &&
        /\bor\s+(?:on\s+)?(?:January|February|March|April|May|June|July|August|September|October|November|December)/.test(
          sentence,
        )
      )
        continue;
      const selected = bound.length === 1 ? bound : dates;
      if (selected.length !== 1) continue; // Prefer an explicitly bound event date over quarter-end dates.
      const [, month, day, year] = selected[0],
        date =
          year +
          "-" +
          String(monthIndex(month) + 1).padStart(2, "0") +
          "-" +
          day.padStart(2, "0"),
        t = Date.parse(date + "T12:00:00Z");
      if (
        !Number.isFinite(t) ||
        new Date(t).toISOString().slice(0, 10) !== date ||
        date <= today ||
        t - now > 45 * DAY
      )
        continue;
      let weekdays = 0;
      for (let d = Date.parse(today + "T12:00:00Z") + DAY; d <= t; d += DAY)
        if (![0, 6].includes(new Date(d).getUTCDay())) weekdays++;
      const isBusinessDay = ![0, 6].includes(new Date(t).getUTCDay());
      rows.push({
        kind,
        date,
        url: s.url,
        publicationAt: s.publishedAt,
        weekdaysAway: weekdays,
        nearWindow: isBusinessDay && weekdays >= 1 && weekdays <= 4,
        status:
          s.kind === "syndicated wire release"
            ? "SCHEDULE IN SYNDICATED RELEASE"
            : "SOURCE-STATED SCHEDULE",
        timing:
          "Date only; event time/timezone UNKNOWN. Weekday count is an approximation; exchange holidays are unverified.",
        interpretation:
          "This is an announced future milestone, not an unpublished outcome or a forecast of a positive surprise.",
      });
    }
  }
  return [...new Map(rows.map((r) => [r.kind + ":" + r.date, r])).values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 4);
}

// Headline date is a discovery priority hint only; it never becomes read evidence.
export function discoveryPriority(lead, now) {
  if (!upcomingHint(lead.title)) return 1;
  const matches = [
    ...lead.title.matchAll(
      /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+(\d{1,2}),?\s+(20\d{2})\b/g,
    ),
  ];
  const today = new Date(now).toISOString().slice(0, 10),
    end = new Date(now);
  let n = 0;
  while (n < 4) {
    end.setUTCDate(end.getUTCDate() + 1);
    if (![0, 6].includes(end.getUTCDay())) n++;
  }
  const dates = matches
    .map(
      ([, m, d, y]) =>
        y +
        "-" +
        String(monthIndex(m) + 1).padStart(2, "0") +
        "-" +
        d.padStart(2, "0"),
    )
    .filter((d) => d > today);
  if (!dates.length) return 0;
  return dates.some((d) => d <= end.toISOString().slice(0, 10)) ? 2 : -1;
}

// Public records are leads, never proof of a positive surprise or economic exposure.
const DAY = 86400000;
const nameKey = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(
      /\b(incorporated|inc|corporation|corp|limited|ltd|plc|company|co)\b/g,
      " ",
    )
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
const dateOnly = (s) =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s + "T12:00:00Z")) &&
  new Date(s + "T12:00:00Z").toISOString().slice(0, 10) === s;
function windowInfo(date, now) {
  if (!dateOnly(date))
    return {
      date: date || null,
      daysAway: null,
      nearWindow: false,
      timing: "Date incomplete; timing unresolved",
    };
  const days = Math.round(
    (Date.parse(date + "T12:00:00Z") -
      Date.parse(new Date(now).toISOString().slice(0, 10) + "T12:00:00Z")) /
      DAY,
  );
  return {
    date,
    daysAway: days,
    nearWindow: false,
    timing:
      "Calendar date only; timezone and market session unknown. Not a verified 3–4 trading-day trigger.",
  };
}
function officialURL(value, host) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      u.hostname === host &&
      !u.username &&
      !u.password &&
      !u.port
      ? u.href
      : null;
  } catch {
    return null;
  }
}
export function trialLeads(data, company, now) {
  const expected = nameKey(company?.name),
    rows = [];
  if (expected.length < 4) return rows;
  for (const study of (Array.isArray(data?.studies) ? data.studies : []).slice(
    0,
    20,
  )) {
    const p = study.protocolSection || {},
      id = p.identificationModule || {},
      s = p.statusModule || {},
      sponsor = p.sponsorCollaboratorsModule?.leadSponsor?.name;
    if (nameKey(sponsor) !== expected || !/^NCT\d{8}$/.test(id.nctId || ""))
      continue;
    const update = s.lastUpdatePostDateStruct?.date,
      when = s.primaryCompletionDateStruct;
    if (
      !dateOnly(update) ||
      Date.parse(update + "T00:00:00Z") > now ||
      now - Date.parse(update + "T00:00:00Z") > 180 * DAY
    )
      continue;
    if (
      ![
        "RECRUITING",
        "ACTIVE_NOT_RECRUITING",
        "NOT_YET_RECRUITING",
        "ENROLLING_BY_INVITATION",
      ].includes(s.overallStatus) ||
      when?.type !== "ESTIMATED"
    )
      continue;
    const w = windowInfo(when.date, now);
    if (w.daysAway === null || w.daysAway < 0 || w.daysAway > 45) continue;
    rows.push({
      provider: "ClinicalTrials.gov",
      kind: "Estimated primary completion",
      title: String(id.briefTitle || id.nctId).slice(0, 400),
      url: "https://clinicaltrials.gov/study/" + id.nctId,
      ...w,
      sourceUpdated: update,
      identity:
        "Exact normalized lead-sponsor name match; subsidiary and collaborator matches excluded",
      evidenceLevel: "Structured registry record read",
      mechanism:
        "Completion can precede analysis and disclosure; no results publication date or commercial benefit established.",
      nextEvidence:
        "Issuer-confirmed results presentation/date, endpoint outcome, rights ownership and financial exposure.",
      invalidation:
        "Completion estimate changes, trial stops, endpoints fail, or economic rights are not held by this listing.",
      supportsRemaining15: false,
    });
  }
  return rows.slice(0, 5);
}
export function regulatoryLeads(data, company, now) {
  const expected = nameKey(company?.name),
    rows = [];
  if (expected.length < 8) return rows;
  for (const d of (Array.isArray(data?.results) ? data.results : []).slice(
    0,
    5,
  )) {
    const title = String(d.title || ""),
      abstract = String(d.abstract || ""),
      text = " " + nameKey(title + " " + abstract) + " ",
      url = officialURL(d.html_url, "www.federalregister.gov");
    if (
      !url ||
      !text.includes(" " + expected + " ") ||
      !dateOnly(d.publication_date) ||
      Date.parse(d.publication_date + "T00:00:00Z") > now ||
      now - Date.parse(d.publication_date + "T00:00:00Z") > 30 * DAY
    )
      continue;
    const date = d.effective_on || d.comments_close_on || null,
      w = windowInfo(date, now);
    rows.push({
      provider: "Federal Register",
      kind: d.effective_on
        ? "Rule effective date"
        : d.comments_close_on
          ? "Comment deadline"
          : "Regulatory notice — timing unresolved",
      title: title.slice(0, 400),
      url,
      ...w,
      sourceUpdated: d.publication_date,
      identity:
        "Company name occurs in title/abstract; economic exposure remains unverified",
      evidenceLevel: "Official metadata/abstract read; full document not read",
      mechanism:
        "A rule may change costs, access or competition. A comment deadline is not an approval or award decision.",
      nextEvidence:
        "Read operative provisions; establish affected entity, effective timing, material exposure and potential adverse effects.",
      invalidation:
        "Incidental mention, exemption, delayed implementation or costs outweighing any benefit.",
      supportsRemaining15: false,
    });
  }
  return rows;
}
export async function discoverTriggers(item, c) {
  const now = c.clock(),
    company = item.company;
  if (!company)
    return { status: "Identity unresolved", records: [], sources: [] };
  const queryName = String(item.name || company.name || "").slice(0, 160),
    requests = [];
  const fr = new URL("https://www.federalregister.gov/api/v1/documents.json");
  fr.searchParams.set("conditions[term]", '"' + queryName + '"');
  fr.searchParams.set("per_page", "5");
  fr.searchParams.set("order", "newest");
  for (const field of [
    "title",
    "abstract",
    "html_url",
    "publication_date",
    "effective_on",
    "comments_close_on",
  ])
    fr.searchParams.append("fields[]", field);
  requests.push({
    provider: "Federal Register",
    url: fr.href,
    parse: regulatoryLeads,
  });
  if (/health|pharma|biotech/i.test(item.sector || "")) {
    const ct = new URL("https://clinicaltrials.gov/api/v2/studies");
    ct.searchParams.set("query.spons", queryName);
    ct.searchParams.set("pageSize", "20");
    ct.searchParams.set("sort", "LastUpdatePostDate:desc");
    ct.searchParams.set("format", "json");
    requests.push({
      provider: "ClinicalTrials.gov",
      url: ct.href,
      parse: trialLeads,
    });
  }
  const sources = [],
    records = [];
  for (const source of requests) {
    const body = await c.get(
      source.url,
      "Forward trigger records: " + item.symbol,
    );
    let data;
    try {
      data = JSON.parse(body);
    } catch {}
    const valid =
      source.provider === "Federal Register"
        ? Array.isArray(data?.results)
        : Array.isArray(data?.studies);
    const found = valid
      ? source.parse(data, { ...company, name: queryName }, now)
      : [];
    sources.push({
      provider: source.provider,
      url: source.url,
      status: valid
        ? "Structured records retrieved"
        : "Unavailable or invalid response",
      matched: found.length,
      retrievedAt: new Date(c.clock()).toISOString(),
    });
    records.push(...found);
  }
  return {
    status: sources.every((s) => s.status.startsWith("Unavailable"))
      ? "INCOMPLETE — public records unavailable"
      : "Bounded public-record search completed",
    records,
    sources,
    scope:
      "Up to 5 regulatory records; healthcare up to 20 trial records. No pagination. Subsidiaries are not inferred. Date-only records never pass the 3–4 trading-day timing gate.",
    predictiveEdgeValidated: false,
  };
}

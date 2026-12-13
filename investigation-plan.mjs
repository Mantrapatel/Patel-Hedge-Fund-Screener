// Pure research backlog. No fetching, clock, forecasts or trade qualification.
const text = value => typeof value === 'string' && value.trim().length > 0;
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const time = value => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const array = value => Array.isArray(value) ? value : [];
function attributed(source) {
 if (!source || source.contentRead !== true || source.subjectConfirmed !== true || source.eventMatch !== true) return false;
 try { const url = new URL(source.url); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; }
}
const eventChecks = {
 earnings: [
  ['earnings-comparison', 'Reconcile actual results with prior guidance and expectations', 'Reported growth alone is not a surprise.', 'Read actual results, dated prior guidance and pre-event expectations for the same period, metric, currency and GAAP/adjusted basis. Reconcile one-offs and document unavailable expectations rather than inventing them.'],
  ['earnings-quality', 'Check recurring earnings and cash conversion', 'Accounting results may not translate into recurring cash generation.', 'Read margin, recurring EPS, cash flow, working capital and revised guidance reconciliations.']
 ],
 contract: [
  ['contract-value', 'Verify funded incremental contract value', 'A headline ceiling or backlog is not funded incremental revenue.', 'Read signed award terms, funded commitments versus options or ceilings, incremental value versus existing business, issuer share and revenue recognition schedule.'],
  ['contract-terms', 'Check cancellation terms and delivery economics', 'Cancellation rights and delivery costs can offset an award.', 'Read minimum purchase obligations, termination/cancellation clauses, delivery dates, costs, margins and payment conditions.']
 ],
 regulatory: [
  ['regulatory-decision', 'Distinguish a decision from a procedural milestone', 'An application, hearing or review acceptance is not a final authorization.', 'Read the authority’s decision text, affected entity and product, scope, conditions and whether the action is final or procedural.'],
  ['regulatory-effect', 'Verify effective dates and commercial exposure', 'A decision alone does not establish commercial adoption or cash flow.', 'Read effective dates, appeals, remaining approvals, launch requirements and documented revenue or cost exposure.']
 ],
 acquisition: [
  ['acquisition-terms', 'Verify buyer/target roles and transaction terms', 'Buyer and target economics differ.', 'Read signed consideration, cash/stock mix, ownership, issuer role, termination rights and closing conditions.'],
  ['acquisition-closing', 'Check approvals and committed financing', 'An announcement is not a completed, funded transaction.', 'Read outstanding shareholder and regulatory approvals, financing commitments, dilution, financing costs and closing timetable.']
 ],
 financing: [
  ['financing-dilution', 'Reconcile financing terms and dilution', 'Gross funding does not measure the effect on existing common shares.', 'Read issue and conversion prices, share count, warrants, seniority, fees and fully diluted ownership before and after funding.'],
  ['financing-runway', 'Reconcile net proceeds and cash runway', 'Cash raised can be consumed by fees, debt repayment and operating burn.', 'Read binding funding, net proceeds, use of proceeds, debt maturities, unrestricted cash, burn rate and the comparable runway calculation.']
 ],
 distress: [
  ['distress-claims', 'Establish creditor waterfall and common-equity claims', 'Preserving operations need not preserve common equity.', 'Read senior claims, collateral, restructuring terms, recovery waterfall and dilution.'],
  ['distress-liquidity', 'Verify liquidity deadlines and binding rescue funding', 'Proposed support may not cover imminent obligations.', 'Read unrestricted liquidity, maturities, funding conditions and dated cash obligations.']
 ],
 'supply-demand': [
  ['supply-demand-exposure', 'Measure direct price and volume exposure', 'Sector membership alone does not establish issuer exposure.', 'Read affected products, measured price/volume changes, issuer production or consumption and segment materiality.'],
  ['supply-demand-offsets', 'Check hedges, pass-through and operating timing', 'Contracts and input costs can offset a market change.', 'Read hedge maturities, pricing clauses, inventory, capacity, costs and shipment or recognition dates.']
 ]
};
const genericChecks = [
 ['event-change', 'Establish what changed in the selected event', 'A discovery headline is not an established business change.', 'Read the original announcement, affected entity, event category and incremental change versus prior disclosure.'],
 ['event-economics', 'Establish direct incremental business economics', 'An announcement alone does not establish material earnings or cash effects.', 'Read quantified issuer exposure, obligations, costs, recognition timing and a comparable prior basis.']
];
/**
 * investigationPlan(row) -> at most six {id, priority, title, why,
 * evidenceNeeded, status: 'UNRESOLVED'} tasks, in deterministic priority order.
 * Strict source eligibility requires contentRead, subjectConfirmed and eventMatch
 * all explicitly true, plus an attributed HTTPS URL.
 * Optional source.investigationChecks: [{id, status:'RESOLVED', quote}]. Each
 * entry is an explicit retained evidence assessment covering the entire named
 * check, not an inferred resolution from keywords, gates or confidence scores.
 * first-public additionally requires disclosure.firstPublicAt and
 * disclosure.firstPublicStatus === 'VERIFIED'. A located/feed time is not proof.
 * Existing valid adverse excerpts and identity-verified, dated price baselines
 * can resolve their respective checks without the optional assessment entries.
 */
export function investigationPlan(row = {}) {
 row = row && typeof row === 'object' ? row : {};
 const sources = array(row.sources).filter(attributed);
 const resolved = id => sources.some(s => array(s.investigationChecks).some(c => c && c.id === id && c.status === 'RESOLVED' && text(c.quote)));
 const tasks = [];
 const add = (id, priority, title, why, evidenceNeeded, done = resolved(id)) => {
  if (!done) tasks.push({id, priority, title, why, evidenceNeeded, status:'UNRESOLVED'});
 };
 const disclosure = row.disclosure || {}, price = row.price || {};
 add('first-public', 'HIGH', 'Establish first-public disclosure timing', 'Publication or retrieval time alone does not establish first disclosure.', 'Read original disclosure and earlier-publication checks, retain timezone-aware timestamps and distinguish event, publication and retrieval times.', resolved('first-public') && disclosure.firstPublicStatus === 'VERIFIED' && time(disclosure.firstPublicAt) !== null);
 const catalyst = row.catalyst || array(row.leads)[0] || {};
 const checks = Object.hasOwn(eventChecks, catalyst.type) ? eventChecks[catalyst.type] : genericChecks;
 for (const [id, title, why, needed] of checks) add(id, 'HIGH', title, why, needed);
 const contrary = sources.some(s => text(s.contraryQuote) && /\b(?:declin\w*|decreas\w*|loss\w*|delay\w*|subject to|contingent|terminat\w*|uncertain\w*|dilut\w*|competition|margin pressure|risks? (?:of|that|to))\b/i.test(s.contraryQuote.replace(/risk management/gi, '')));
 add('contrary-evidence', 'HIGH', 'Find event-matched contrary evidence', 'Absence of a caveat is not evidence of an unopposed case.', 'Read adverse facts, limitations, competing explanations and invalidating conditions for this event, including their economic importance.', contrary || resolved('contrary-evidence'));
 const relationText = [catalyst.title, ...sources.map(s => s.evidenceQuote)].filter(text).join('\n');
 const related = row.identityAmbiguous === true || row.company?.ambiguous === true || text(row.relationship) || (row.relationship && typeof row.relationship === 'object') || array(row.relationships).length || array(row.influence?.edges).length || sources.some(s => array(s.influenceRelations).length) || /\b(?:subsidiary|parent|joint venture|partner|supplier|customer|licensee|licensor|buyer|target)\b/i.test(relationText);
 if (related) add('relationship-exposure', 'HIGH', 'Resolve entity relationship and economic exposure', 'A named relationship does not establish who captures the economics.', 'Read current ownership, buyer/target or contractual roles, issuer share, obligations and materiality to the selected listing.');
 const baseline = disclosure.baseline;
 const eventAt = time(disclosure.firstPublicAt) ?? time(disclosure.earliestLocated);
 const baselineAt = time(baseline?.at), quoteAt = time(price.quoteAt);
 const priceResolved = price.historyIdentityVerified === true && positive(price.last) && quoteAt !== null && positive(baseline?.open) && baselineAt !== null && eventAt !== null && eventAt <= baselineAt && baselineAt <= quoteAt;
 add('price-baseline', 'MEDIUM', 'Establish a dated event price baseline', 'A current quote or multi-session move is not an event baseline or causal return.', 'Verify listing-matched price history, baseline type, positive baseline and reference prices, timezone-aware times and alignment with the located disclosure. Treat daily bars as proxies, not causal attribution.', priceResolved);
 return tasks;
}

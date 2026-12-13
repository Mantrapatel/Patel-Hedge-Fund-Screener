// Research diligence, not a forecasting model. All counts expose their denominators.
export const DILIGENCE_VERSION='diligence-1.0.0';
const time=v=>typeof v==='string'&&/(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
const quantifiedEvent=s=>s.hasQuantifiedBusinessFact===true&&typeof s.evidenceQuote==='string'&&!/^(?:about\b|.*is (?:a|one of|among)\b)/i.test(s.evidenceQuote)&&/(?:[$₹]\s*\d|\d(?:[\d,.]*)(?:\s*%|\s+(?:million|billion|crore)\b))/i.test(s.evidenceQuote)&&/\b(?:reports?|reported|rose|risen|grew|grown|increas\w*|decreas\w*|declin\w*|rais\w*|reduc\w*|guidance|awarded|wins?|won|signed|announc\w*|acquir\w*|agreed|issued|issuance|proceeds|earned|earnings)\b/i.test(s.evidenceQuote);
const positive=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const text=v=>typeof v==='string'?v:'';
export function evidenceURL(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}}
export function listingKey(row){return [row.symbol,row.company?.venue||row.venue,row.company?.currency||row.currency].map(x=>text(x)||'UNKNOWN').join('|');}
const identity=row=>[row.symbol,row.company?.venue||row.venue,row.company?.currency||row.currency].every(x=>text(x)&&x!=='UNKNOWN')&&!!row.company;
export function diligenceCase(row,assessmentAt){
 const now=time(assessmentAt),raw=row.sources||[],seen=new Set(),read=[];
 for(const s of raw){const url=evidenceURL(s.url);if(!url||seen.has(url)||s.contentRead!==true||s.subjectConfirmed!==true||s.eventMatch!==true)continue;seen.add(url);read.push({...s,url});}
 const primary=read.filter(s=>s.kind==='wire-distributed release'&&time(s.publishedAt)!==null&&!s.priorDisclosureMention&&(now===null||time(s.publishedAt)<=now));
 const independent=read.filter(s=>s.kind==='publisher article'&&s.independentOfPrimary===true);
 const adverse=read.filter(s=>s.contraryQuote&&/declin|decreas|loss|delay|subject to|contingent|terminat|uncertain|dilut|competition|margin pressure|risks? (?:of|that|to)/i.test(s.contraryQuote));
 const datedQuote=positive(row.price?.last)&&time(row.price?.quoteAt)!==null&&now!==null&&time(row.price.quoteAt)<=now;
 const gates=Array.isArray(row.gates)?row.gates:[],failed=gates.filter(g=>g.status==='FAIL');
 const needs=[
  ['Listing identity',identity(row),'Resolve the listed parent, venue, currency and economic exposure.'],
  ['Original disclosure',primary.length>0,'Read an attributed original announcement and search for earlier disclosure.'],
  ['Independent corroboration',independent.length>0,'Read a separate editorial source; syndication is not independence.'],
  ['Quantified event excerpt',primary.some(quantifiedEvent),'Reconcile incremental economics against the issuer’s financial statements.'],
  ['Opposing evidence',adverse.length>0,'Find event-matched adverse evidence and test its economic importance.'],
  ['Timestamped price',datedQuote,'Obtain a positive, timezone-aware reference price and inspect delay.']
 ].map(([name,observed,next])=>({name,observed,next}));
 const ageMinutes=datedQuote?(now-time(row.price.quoteAt))/60000:null;
 const next=failed.length?failed.map(g=>g.name+': '+g.detail).join(' '):needs.find(g=>!g.observed)?.next||'Establish earliest disclosure, a supported remaining move, executable market quality and audited validation.';
 // A transparent lexicographic evidence ordering, never a weighted confidence score.
 const order=[failed.length?-1:0,primary.length?1:0,independent.length?1:0,adverse.length?1:0,needs.filter(x=>x.observed).length];
 return {key:listingKey(row),symbol:row.symbol,needs,observed:needs.filter(x=>x.observed).length,total:needs.length,primaryCount:primary.length,independentCount:independent.length,adverseCount:adverse.length,readCount:read.length,readSources:read,failed,order,next,quoteAgeMinutes:ageMinutes,quoteStatus:!datedQuote?'UNKNOWN':ageMinutes>96*60?'OLDER THAN 96 HOURS':'DATED DISPLAY OBSERVATION',firstPublic:row.disclosure?.firstPublicStatus||'UNKNOWN',tradeQualified:false,validatedEdge:false};
}
export function compareEvidence(a,b){for(let i=0;i<a.order.length;i++){const d=b.order[i]-a.order[i];if(d)return d;}return String(a.symbol).localeCompare(String(b.symbol));}
export function diligenceSummary(report,assessmentAt){
 const rows=Array.isArray(report.rows)?report.rows:[],cases=rows.map(r=>diligenceCase(r,assessmentAt)),n=rows.length;
 const metric=(name,count,denominator=n)=>({name,count,denominator,percent:denominator>0?count/denominator*100:null});
 const quote=cases.filter(c=>c.quoteAgeMinutes!==null).length;
 const health=report.sourceHealth||[],failedHealth=health.filter(h=>h.status!=='ok');
 return {version:DILIGENCE_VERSION,assessmentAt,scanStartedAt:report.startedAt||null,scanCompletedAt:report.completedAt||null,scanAgeHours:time(assessmentAt)!==null&&time(report.completedAt)!==null?(time(assessmentAt)-time(report.completedAt))/3600000:null,
  metrics:[metric('Listing identities resolved',rows.filter(identity).length),metric('Timestamped positive prices',quote),metric('Attributed event content read',cases.filter(c=>c.readCount).length),metric('Dated original release located',cases.filter(c=>c.primaryCount).length),metric('Independent corroboration located',cases.filter(c=>c.independentCount).length),metric('Event-matched adverse excerpt located',cases.filter(c=>c.adverseCount).length)],
  gaps:['Listing identity','Original disclosure','Independent corroboration','Quantified event excerpt','Opposing evidence','Timestamped price'].map(name=>({name,missing:cases.filter(c=>!c.needs.find(g=>g.name===name).observed).length,denominator:n})),
  requestFailures:failedHealth.length,requestsRecorded:health.length,failures:failedHealth.reduce((o,h)=>{o[h.status]=(o[h.status]||0)+1;return o;},{}),
  scope:report.scope||{},failedAttemptAt:report.failedAttemptAt||null,edgeValidated:false,qualifyingCases:0,interpretation:'Observed research coverage, not proof of source truth, forecast accuracy or a verified track record.'};
}
export function canonicalJSON(value){if(value===null||typeof value!=='object')return JSON.stringify(value);if(Array.isArray(value))return '['+value.map(x=>canonicalJSON(x)??'null').join(',')+']';return '{'+Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonicalJSON(value[k])).join(',')+'}';}
export function evidencePacket(report,rows,assessmentAt){return {schema:1,product:'Patel Research Universe',methodVersion:DILIGENCE_VERSION,preparedAt:assessmentAt,scan:{startedAt:report.startedAt||null,completedAt:report.completedAt||null,status:report.status||'Dated snapshot',scope:report.scope,budget:report.budget,universeSources:(report.universeSources||[]).map(evidenceURL).filter(Boolean)},scorecard:diligenceSummary(report,assessmentAt),cases:rows.map(row=>({listing:{symbol:row.symbol,name:row.name,venue:row.company?.venue||row.venue,currency:row.company?.currency||row.currency},verdict:row.verdict,reason:row.reason,assessment:diligenceCase(row,assessmentAt),brief:row.brief||null,price:row.price,technical:row.technical,gates:row.gates,disclosure:row.disclosure,upcoming:row.upcoming})),limitations:['Public-source research prototype; not an institutional data service or investment recommendation.','Integrity hash detects changes to this export; it does not authenticate a publisher, timestamp, or independent audit.','Prospective observations and SMA outcomes are not a point-in-time catalyst backtest.','No licensed redistribution rights, independent edge audit, multi-user permissions or service-level agreement have been established.']};}
export function committeeMemo(report,rows,assessmentAt){
 const lines=['PATEL RESEARCH UNIVERSE — RESEARCH REVIEW MEMO','Prepared: '+assessmentAt,'Scan completed: '+(report.completedAt||'UNKNOWN'),'Scope: '+(report.scope?.rows||0)+' / '+(report.scope?.securities||'UNKNOWN')+' securities','RESEARCH ONLY — predictive edge not validated; no guaranteed return.','Selection: analyst shortlist; not all scanned candidates.',''];
 for(const r of rows){const d=diligenceCase(r,assessmentAt),b=r.brief||{};lines.push('==================================================',r.symbol+' | '+r.name+' | '+(r.company?.venue||r.venue||'UNKNOWN')+' | '+(r.company?.currency||r.currency||'UNKNOWN'),'Trade screen: '+r.verdict,'Catalyst: '+(b.headline||r.catalyst?.title||'No established catalyst'),'Reference: '+(r.price?.last??'UNKNOWN')+' at '+(r.price?.quoteAt||'UNKNOWN'),'Observed at export: '+d.observed+'/'+d.total+' evidence checks. These are not probabilities.','First-public status: '+d.firstPublic,'','FACTS AND SOURCE PROVENANCE');
 for(const s of d.readSources)lines.push('Source: '+s.url,'Type: '+s.kind+' | publication: '+(s.publishedAt||'UNKNOWN')+' | retrieved: '+(s.retrievedAt||'UNKNOWN'),'Excerpt: '+(s.evidenceQuote||'No retained business excerpt'),'Contrary excerpt: '+(s.contraryQuote||'Not established'));
 if(!d.readSources.length)lines.push('No attributed event content read. Headline discovery is not evidence verification.');
 lines.push('','PRICE CONTEXT',b.whatAlreadyMoved||'Unresolved',b.reaction?.available?'Event baseline move: '+b.reaction.movePct+'%; daily bar proxy, not executable fill or causal attribution.':'Event-specific reaction unresolved.','Remaining +15% screen level: '+(b.hurdle?.price??'UNKNOWN')+'; arithmetic only, not a forecast.','','CONDITIONAL 3–4-SESSION SCENARIOS');
 for(const s of b.scenarios||[])lines.push(s.name+': '+s.condition,'Observable evidence: '+s.observableCheck,'Timing: '+s.timing,'Range: '+s.rangeReason,'Invalidation: '+s.invalidation);
 lines.push('','GATES');for(const g of r.gates||[])lines.push(g.status+' | '+g.name+' | '+g.detail);for(const g of d.needs)if(!g.observed)lines.push('MISSING | '+g.name+' | '+g.next);
 lines.push('','NEXT DECISIVE EVIDENCE',d.next,b.nextDecisiveEvidence||'Economic valuation unresolved.','No verified predictive edge; no PLAYABLE qualification.','');
 }return lines.join('\n');
}

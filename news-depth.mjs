import {auditSourceChronology} from './source-chronology.mjs';
// Conservative structured evidence, not valuation or a calibrated prediction.
const zoned=v=>typeof v==='string'&&/(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)&&Number.isFinite(Date.parse(v));
const url=v=>{try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
export function economicObservations(sentences){
 const out=[];
 for(const sentence of sentences){
  if(/^(?:about\b)|is (?:a|one of|among)\b|forward.looking|conference call|webcast|will (?:report|release)|investor relations|assets under management|headquartered/i.test(sentence))continue;
  if(!/\b(?:reports?|reported|rose|grew|increas\w*|decreas\w*|declin\w*|rais\w*|reduc\w*|guidance|award\w*|wins?|won|signed|announc\w*|acquir\w*|agreed|issued|issuance|proceeds|earned|earnings|worth)\b/i.test(sentence))continue;
  const metrics=[...sentence.matchAll(/\b(?:revenue|sales|net income|operating income|earnings per share|EPS|backlog|contract|order|guidance|margin|proceeds|consideration|purchase price|debt|cash flow)\b/gi)];
  const amounts=[...sentence.matchAll(/(?:US\$|\$|₹)\s*\d[\d,.]*(?:\s*(?:million|billion|crore))?|\b\d[\d,.]*\s*(?:%|(?:million|billion|crore)\b)/gi)];
  for(const amount of amounts){const near=metrics.map(m=>({m,d:Math.min(Math.abs(m.index-amount.index),Math.abs(m.index+m[0].length-amount.index))})).sort((a,b)=>a.d-b.d)[0];if(!near||near.d>90)continue;
   const item={metric:near.m[0].toLowerCase(),reportedAmount:amount[0],basis:/\badjusted\b|non-GAAP/i.test(sentence)?'Adjusted/non-GAAP mentioned; reconciliation required':/\bGAAP\b/i.test(sentence)?'GAAP mentioned':'Accounting basis not established',status:/guidance|expects?|forecast|project/i.test(sentence)?'Outlook / conditional statement':'Reported source claim',interpretation:'Nearby number and metric extracted from the same sentence. Period, currency, change basis and issuer materiality require confirmation.'};
   item.excerpt=sentence.split(/\s+/).slice(0,45).join(' ');
   const comparison=sentence.match(/\b(revenue|sales|net income|operating income|earnings per share|EPS)\s+(?:increased|rose|grew|decreased|declined|fell)\s+to\s+(\$|US\$)\s*([\d,.]+)\s*(million|billion)?\s+from\s+(\$|US\$)\s*([\d,.]+)\s*(million|billion)?(?=[\s.,;]|$)/i);
   if(comparison&&!/expects?|guidance|forecast|projects?/i.test(sentence)&&comparison[1].toLowerCase()===item.metric&&comparison[2]===comparison[5]&&(comparison[4]||'').toLowerCase()===(comparison[7]||'').toLowerCase()){const current=Number(comparison[3].replaceAll(',','')),prior=Number(comparison[6].replaceAll(',',''));if(current>0&&prior>0)item.comparison={current,prior,unit:comparison[2]+' '+(comparison[4]||'per reported unit'),changePct:100*(current/prior-1),formula:'(reported current / reported prior − 1) × 100',basis:'Explicit to/from comparison in one source sentence. Period comparability and expectations surprise still require verification.'};}
   if(!out.some(x=>x.metric===item.metric&&x.reportedAmount===item.reportedAmount))out.push(item);if(out.length===6)return out;
  }
 }return out;
}
export function newsDossier(row,options={}){
 const all=row.sources||[],seen=new Set(),sources=[];
 for(const s of all){const link=url(s.url);if(!link||seen.has(link))continue;seen.add(link);const read=s.contentRead===true&&s.subjectConfirmed===true;const matched=read&&s.eventMatch===true;sources.push({url:link,publisher:new URL(link).hostname.replace(/^www\./,''),title:s.observedTitle||'Source title not established',kind:s.kind||'UNKNOWN',read,matched,publishedAt:zoned(s.publishedAt)?s.publishedAt:null,retrievedAt:zoned(s.retrievedAt)?s.retrievedAt:null,checkedAt:zoned(s.checkedAt)?s.checkedAt:null,retrievedFromCache:s.retrievedFromCache===true,priorDisclosure:s.priorDisclosureMention===true,independent:matched&&s.kind==='publisher article'&&s.independentOfPrimary===true,access:s.access||'Not read',facts:matched?(s.economicObservations||[]):[],excerpt:matched?s.evidenceQuote||null:null,adverse:read?s.contraryQuote||null:null});}
 const chronology=auditSourceChronology(sources.map(s=>({...s,contentRead:s.read,subjectConfirmed:s.read,eventMatch:s.matched})),options);
 const originals=sources.filter((s,i)=>s.matched&&s.kind==='wire-distributed release'&&s.publishedAt&&chronology.rows[i]?.eligibleForChronologySupportedEventEvidence).sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt));
 const metrics=sources.flatMap(s=>s.facts.map(f=>({...f,url:s.url,publishedAt:s.publishedAt}))),groups=new Map();
 for(const f of metrics){const key=f.metric;groups.set(key,[...(groups.get(key)||[]),f]);}
 const discrepancies=[...groups].filter(([,v])=>new Set(v.map(x=>x.reportedAmount)).size>1).map(([metric,v])=>({metric,values:[...new Set(v.map(x=>x.reportedAmount))],sources:[...new Set(v.map(x=>x.url))],meaning:'Different reported amounts need reconciliation; they may concern different periods, bases or terms. This is not a proven contradiction.'}));
 const unread=(row.headlines||[]).filter(h=>url(h.url)&&!sources.some(s=>s.url===url(h.url)&&s.read)).map(h=>({title:h.title,url:url(h.url),publishedAt:h.publishedAt||null}));
 const issues=[];if(!originals.length)issues.push('No dated, attributed original release read.');if(!sources.some(s=>s.independent))issues.push('No independently classified editorial corroboration read; wire copies are one source family.');if(!metrics.length)issues.push('No supported event-specific numerical observation extracted. Company boilerplate and scheduled call notices do not establish new economics.');if(!sources.some(s=>s.matched&&s.adverse))issues.push('No event-matched adverse excerpt read.');if(sources.some(s=>s.priorDisclosure))issues.push('An earlier-disclosure reference was found; the located article cannot establish freshness.');
 return {version:'news-depth-2',chronology,sources,metrics,discrepancies,unread,earliestLocated:originals[0]?.publishedAt||null,firstPublic:'UNKNOWN — bounded search, not complete public-disclosure history',issues,nextQuestion:issues[0]||'Reconcile incremental economics, market expectations and timing against the 15% hurdle.',sourceCount:sources.filter(s=>s.read).length,uniqueReadURLs:sources.filter(s=>s.read).length,independentSources:sources.filter(s=>s.independent).length,edgeValidated:false};
}

import {discoverTriggers} from './trigger-radar.mjs';
import {createScan,claimScan,finishScan,releaseScan} from './scan-store.mjs';
import {ScanBatchError} from './scan-errors.mjs';
import {Collector,parseChart,parseFeed,parseUniverse,normalizeName,eventType,dedupe,articleData,assessCase,priceMath,allowedURL,scenarioSet,safeURL,sameEvent} from './core.mjs';
import {analyzeSMA,discoveryPriority} from './signals.mjs';
import {buildCaseBrief} from './case-brief.mjs';
import {attachResearchReview} from './research-workers.mjs';
import {INDEX_BASELINE} from './index-universe.mjs';
import {deskHeadlineMatches} from './desk-rules.mjs';
export const INDEX_LIMITS={requests:1600,milliseconds:1200000,batchSize:8,readBatchSize:4,articleCompanies:600};
const COMMUNITY='https://raw.githubusercontent.com/datasets/s-and-p-500-companies/refs/heads/main/data/constituents.csv',OTHER='https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt',NASDAQ='https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt';
const WIRE_FEEDS=['https://www.prnewswire.com/rss/news-releases-list.rss','https://www.prnewswire.com/rss/financial-services-latest-news/financial-services-latest-news-list.rss','https://www.globenewswire.com/RssFeed/orgclass/1/feedTitle/GlobeNewswire%20-%20News%20Releases'];
const CHANGE_SOURCE='https://press.spglobal.com/2026-10-01-Vylor-Added-to-the-S-P-500-Twilio-Set-to-Join-S-P-500-Others-to-Join-S-P-MidCap-400-and-S-P-SmallCap-600';
const paused=new Map(),serverPaused=new Map(),sessions=new Map(),DAY=86400000;
function collector(options={}){const c=new Collector({...options,limit:32,maxTime:45000});for(const [h,t] of paused)if(t>Date.now())c.blocked.add(h);else paused.delete(h);for(const [h,t] of serverPaused)if(t>Date.now())c.serverPaused.add(h);else serverPaused.delete(h);return c;}
function finish(c){for(const h of c.blocked)paused.set(h,Date.now()+5*60000);for(const h of c.serverPaused)serverPaused.set(h,Date.now()+5*60000);return {sourceHealth:c.logs,requests:c.count};}
function sourceTiming(c,url){const log=c.logs.findLast(x=>x.url===url);const retrievedAt=log?.retrievedAt||new Date(c.clock()).toISOString();return {retrievedAt,checkedAt:log?.checkedAt||retrievedAt,retrievedFromCache:!!log?.cache};}
function readFeed(c,xml,url){const timing=sourceTiming(c,url);return parseFeed(xml,url,timing.retrievedAt).map(item=>({...item,...timing}));}
function readArticle(c,body,url,lead){const timing=sourceTiming(c,url),observed=articleData(body,url,timing.retrievedAt,lead);Object.assign(observed,{checkedAt:timing.checkedAt,retrievedFromCache:timing.retrievedFromCache});return observed;}
export function csvRows(text){const rows=[];let row=[],v='',quoted=false;for(let i=0;i<String(text).length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){v+='"';i++;}else quoted=!quoted;}else if(ch===','&&!quoted){row.push(v);v='';}else if(ch==='\n'&&!quoted){row.push(v.replace(/\r$/,''));rows.push(row);row=[];v='';}else v+=ch;}if(v||row.length){row.push(v);rows.push(row);}const [head,...data]=rows;return data.filter(x=>x.length===head.length).map(x=>Object.fromEntries(head.map((h,i)=>[h.trim(),x[i].trim()])));}
export async function indexUniverse(options={}){
 const c=collector(options),[csv,o,n]=await Promise.all([c.get(COMMUNITY,'S&P constituent table'),c.get(OTHER,'Official US listing directory'),c.get(NASDAQ,'Official Nasdaq listing directory')]);
 const directory=[...(o?parseUniverse(o,'other',OTHER).rows:[]),...(n?parseUniverse(n,'nasdaq',NASDAQ).rows:[])];
 let members=csv?csvRows(csv).filter(x=>x.Symbol&&x.Security).map(x=>({symbol:x.Symbol,name:x.Security,sector:x['GICS Sector']||'UNKNOWN',cik:x.CIK||null})):INDEX_BASELINE.map(({company,...x})=>x);
 members=members.map(x=>({...x,cikSource:x.cik?(x.cikSource||x.membershipSource||COMMUNITY):null}));
 // Announced addition precedes its paired deletion; keep the October 1–5 temporary overlap.
 const now=(options.now||Date.now)();if(now>=Date.parse('2026-10-01T00:00:00Z')&&now<Date.parse('2026-10-06T00:00:00Z')&&members.some(x=>x.symbol==='CTVA')&&!members.some(x=>x.symbol==='VYLR'))members.push(INDEX_BASELINE.find(x=>x.symbol==='VYLR'));
 let changesVerified=false;const changeText=now>=Date.parse('2026-10-06T13:30:00Z')?await c.get(CHANGE_SOURCE,'Verify effective index changes'):null;
 if(changeText&&/October 6|Oct\.? 6/.test(changeText)&&/TWLO/.test(changeText)&&/VYLR/.test(changeText)&&/CTVA/.test(changeText)&&/WBD/.test(changeText)){
  changesVerified=true;members=members.filter(x=>!['CTVA','WBD'].includes(x.symbol));if(!members.some(x=>x.symbol==='VYLR'))members.push({...INDEX_BASELINE.find(x=>x.symbol==='VYLR')});if(!members.some(x=>x.symbol==='TWLO'))members.push({symbol:'TWLO',name:'Twilio Inc.',sector:'Information Technology',membershipSource:CHANGE_SOURCE});
 }
 if(members.length<450||members.length>600||new Set(members.map(x=>x.symbol)).size!==members.length)throw Error('Constituent table is invalid; no complete index scan can be claimed.');
 const rows=members.map(x=>({...x,company:directory.find(d=>d.quoteSymbol===x.symbol.replaceAll('.','-'))||null}));
 const wireLists=await Promise.all(WIRE_FEEDS.map(async url=>{const text=await c.get(url,'Broad original-release discovery');return text?readFeed(c,text,url):[]}));const wireLeads=wireLists.flat().filter(l=>l.publishedAt&&Date.parse(l.publishedAt)<=now&&now-Date.parse(l.publishedAt)<=7*DAY&&eventType(l.title));for(const row of rows)row.seedLeads=row.company?wireLeads.filter(l=>matches(l,row)).map(l=>({...l,company:row.company,type:eventType(l.title)})):[];
 const membershipVerified=!!csv&&rows.length===INDEX_BASELINE.length&&rows.every(x=>INDEX_BASELINE.some(b=>b.symbol===x.symbol))&&now<Date.parse('2026-10-06T00:00:00Z');
 const id=globalThis.crypto.randomUUID();for(const [k,v]of sessions)if(v.expires<Date.now())sessions.delete(k);if(sessions.size>20)sessions.delete(sessions.keys().next().value);
 if(options.db)await createScan(options.db,id,rows,c.count,Date.now()+INDEX_LIMITS.milliseconds);
 else sessions.set(id,{rows,used:c.count,expires:Date.now()+INDEX_LIMITS.milliseconds,readCount:0,completed:new Map(),busy:false});
 return {session:id,sessionStorage:options.db?'durable':'process-local',rows,membershipVerified,wireDiscovery:{headlines:wireLists.flat().length,matchedCompanies:rows.filter(x=>x.seedLeads.length).length,itemsPerFeedLimit:120},universeSources:[COMMUNITY,OTHER,NASDAQ,...WIRE_FEEDS,'https://press.spglobal.com/2026-10-01-Vylor-Added-to-the-S-P-500-Twilio-Set-to-Join-S-P-500-Others-to-Join-S-P-MidCap-400-and-S-P-SmallCap-600'],universeNote:changesVerified?'Retrieved constituent table reconciled with the read October 6 effective-change announcement. Full current membership is not independently audited.':membershipVerified?'Membership matches the independently cross-checked October 1 holdings baseline; announced October 6 changes are not applied early. Multiple share classes and a temporary addition yield 504 securities.':'Membership from the retrieved community table; current membership has not been independently audited against a licensed index source.'+(csv?'':' Table fetch failed; October 1 baseline used, so coverage is partial.'),limits:INDEX_LIMITS,...finish(c)};
}
function matches(lead,item){return deskHeadlineMatches(lead,item);}
export async function indexRow(item,c){
 if(!item.company)return {...item,price:null,technical:{available:false,reason:'Current exchange-directory identity unresolved.'},verdict:'WATCH',reason:'Listing identity unresolved; market calculations withheld.',sources:[],headlines:[],leads:[],upcoming:[]};
 const symbol=item.company.quoteSymbol,quote='https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol)+'?interval=1d&range=3mo&events=div%2Csplits',news='https://feeds.finance.yahoo.com/rss/2.0/headline?s='+encodeURIComponent(symbol)+'&region=US&lang=en-US';
 const [q,n]=await Promise.all([c.get(quote,'Daily price: '+item.symbol),c.get(news,'Company news discovery: '+item.symbol)]);let daily;try{daily=parseChart(JSON.parse(q));}catch{}
 const now=c.clock(),at=new Date(now).toISOString(),p=priceMath(null,daily,null,now,item.company);Object.assign(p,{historyIdentityVerified:!!daily&&daily.symbol?.toUpperCase()===symbol.toUpperCase()&&daily.currency===item.company.currency,corporateActionsRequested:!!daily,corporateActions:daily?.events||{},historySource:quote,assessedAt:at});
 const technical=analyzeSMA(p,at),feedValid=typeof n==='string'&&/<rss\b|<feed\b/i.test(n)&&/<\/rss>|<\/feed>/i.test(n),all=[...(feedValid?readFeed(c,n,news):[]),...(item.seedLeads||[])],headlines=all.filter(l=>matches(l,item)&&l.publishedAt&&Date.parse(l.publishedAt)<=now&&now-Date.parse(l.publishedAt)<=7*DAY),leads=dedupe(headlines.map(l=>({...l,type:eventType(l.title),company:item.company})).filter(l=>l.type)).sort((a,b)=>discoveryPriority(b,now)-discoveryPriority(a,now)||Date.parse(b.publishedAt)-Date.parse(a.publishedAt));
 const a=technical.available?technical.points.at(-5):null,b=technical.available?technical.points.at(-1):null;
 const thin=p.available&&p.completeSession&&p.volume!==null&&p.volume<100000;
 return {...item,price:p,technical,move4CompletedPct:a?100*(b.close/a.close-1):null,move4Basis:a?{from:a.at,to:b.at,fromClose:a.close,toClose:b.close}:null,newsRetrieved:feedValid,headlineCount:all.length,matchedHeadlineCount:headlines.length,headlines:headlines.slice(0,6),leads,sources:[],upcoming:[],verdict:thin?'NO TRADE':'WATCH',reason:thin?'Latest completed-session volume fails the disclosed 100,000-share liquidity gate.':leads.length?'Catalyst leads found; source content, economics and remaining upside require investigation.':'No material event established in this feed; this is not proof of no catalyst.',checkedAt:at};
}
export async function readRow(row,c){
 const item=row.checkedAt?row:await indexRow(row,c);item.triggerRadar=await discoverTriggers(item,c);let lead,html,s;const attempted=[];
 for(const candidate of (item.leads||[]).filter(l=>allowedURL(l.url)&&!new URL(l.url).hostname.includes('news.google.com')).slice(0,2)){
  const body=await c.get(candidate.url,'Read catalyst: '+row.symbol);if(!body){attempted.push({url:candidate.url,contentRead:false,subjectConfirmed:false,access:'unavailable'});continue;}
  const observed=readArticle(c,body,candidate.url,candidate);
  if(/subsidiary|joint venture|parent company/i.test(candidate.title)&&!normalizeName(candidate.title).startsWith(row.company.nameKey+' ')){observed.subjectConfirmed=false;observed.attributionWarning='Related entity economics unresolved.';}
  if(!observed.contentRead||!observed.subjectConfirmed){attempted.push(observed);continue;}
  lead=candidate;html=body;s=observed;break;
 }
 if(!html)return {...item,sources:attempted.map(({text,...x})=>x),investigationStatus:'No attributable readable source within the bounded attempts.'};
 const p=item.price,sources=[...attempted,s];
 // Follow only primary links actually present in the observed page; never invent a release URL.
 const original=[...html.matchAll(/href=["'](https:\/\/[^"'<>]+)["']/gi)].map(m=>safeURL(m[1].replaceAll('&amp;','&'))).find(u=>u&&allowedURL(u)&&/\.(?:prnewswire|businesswire|globenewswire)\.com\//.test(u)&&/news-releases|news\/home|news-release/.test(u));
 if(s.contentRead&&s.kind==='syndicated wire release'&&s.subjectConfirmed&&original){const primary=await c.get(original,'Read original release: '+row.symbol);if(primary){const observed=readArticle(c,primary,original,lead);if(observed.contentRead&&observed.observedTitle&&sameEvent({title:lead.title,publishedAt:lead.publishedAt},{title:observed.observedTitle,publishedAt:observed.publishedAt}))sources.push(observed);}}
 // Read a second observed lead for earlier or opposing context; syndicated copies are not independent evidence.
 const inquiry='"'+row.company.nameKey+'" '+lead.type+' (risk OR delay OR dilution OR previously OR margin) when:30d';
 const inquiryURL='https://news.google.com/rss/search?q='+encodeURIComponent(inquiry)+'&hl=en-US&gl=US&ceid=US:en';
 const inquiryXML=await c.get(inquiryURL,'Earlier disclosure / contrary search: '+row.symbol);
 const inquiryValid=typeof inquiryXML==='string'&&/<rss\b|<feed\b/i.test(inquiryXML)&&/<\/rss>|<\/feed>/i.test(inquiryXML);
 const discovered=inquiryValid?readFeed(c,inquiryXML,inquiryURL).filter(h=>matches(h,item)&&h.publishedAt&&Date.parse(h.publishedAt)<=c.clock()).map(h=>({...h,company:item.company})):[];
 item.researchSearch={query:inquiry,url:inquiryURL,...sourceTiming(c,inquiryURL),headlines:discovered.map(({company,...h})=>h),status:inquiryValid?'Retrieved discovery feed; headlines are not read evidence':'Search unavailable'};
 const contexts=[...discovered,...(item.leads||[]),...(item.headlines||[])].filter((l,i,a)=>l.url!==lead.url&&allowedURL(l.url)&&!new URL(l.url).hostname.includes('news.google.com')&&a.findIndex(x=>x.url===l.url)===i).sort((a,b)=>Number(/declin|loss|cut|risk|delay|lawsuit|dilut|weak|miss|down|lower/i.test(b.title))-Number(/declin|loss|cut|risk|delay|lawsuit|dilut|weak|miss|down|lower/i.test(a.title))||Number(sameEvent(b,lead))-Number(sameEvent(a,lead))||Date.parse(a.publishedAt)-Date.parse(b.publishedAt)).slice(0,2).map(l=>({...l,company:item.company}));
 for(const context of contexts){const body=await c.get(context.url,'Read earlier / opposing context: '+row.symbol);if(body){const observed=readArticle(c,body,context.url,context);observed.eventMatch=observed.eventMatch===true&&sameEvent(context,lead);if(/subsidiary|joint venture|parent company/i.test(context.title)&&!normalizeName(context.title).startsWith(row.company.nameKey+' ')){observed.subjectConfirmed=false;observed.attributionWarning='Related entity economics unresolved.';}sources.push(observed);}else sources.push({url:context.url,contentRead:false,subjectConfirmed:false,access:'unavailable',observedTitle:context.title});}

 const primary=sources.filter(x=>x.contentRead&&x.subjectConfirmed===true&&x.eventMatch===true&&x.kind==='wire-distributed release'&&!x.priorDisclosureMention&&x.publishedAt&&Number.isFinite(Date.parse(x.publishedAt))&&Date.parse(x.publishedAt)<=c.clock()).sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt))[0],eventAt=primary?.publishedAt||null;
 if(eventAt){const et=Date.parse(eventAt),qt=Date.parse(p.quoteAt),baseline=p.history?.find(b=>b.t>=et&&b.t<=c.clock()&&typeof b.open==='number'&&b.open>0);if(baseline&&p.last&&qt>=baseline.t){p.after={...baseline};p.baselineKind='First daily open after matching located release; observation proxy, not a fill';p.moveFromPost=100*(p.last/baseline.open-1);}p.before=p.history?.filter(b=>b.t+DAY<=et).at(-1)||null;}
 const result=assessCase({lead:{...lead,identityMethod:'Source subject matched current exchange-directory identity'},sources,price:p,earlier:item.headlines.filter(h=>sameEvent(h,lead)),now:c.clock()});
 return {...item,catalyst:{title:lead.title,type:lead.type,url:lead.url,publishedAt:lead.publishedAt,retrievedAt:lead.retrievedAt},sources:result.sources,upcoming:result.upcoming,gates:result.gates,contrary:result.contrary,scenarios:result.scenarios.length?result.scenarios:scenarioSet(lead.type,p,[]),disclosure:{earliestLocated:eventAt,firstPublicStatus:'UNKNOWN — bounded source reading does not establish earliest-public completeness',baseline:p.after,moveSinceBaselinePct:p.moveFromPost},verdict:result.verdict,reason:result.verdict==='NO TRADE'?result.gates.filter(g=>g.status==='FAIL').map(g=>g.detail).join(' '):'Predictive edge not validated; remaining ≥15% in 3–4 days unproven.'};
}
export async function indexBatch({session,offset,phase='discover',blocked=[]},options={}){
 if(options.db)return durableIndexBatch({session,offset,phase,blocked},options);
 if(typeof session!=='string'||session.length>100||!Number.isInteger(offset)||offset<0||!['discover','read'].includes(phase))throw new ScanBatchError('invalid_batch');
 const state=sessions.get(session);if(!state||state.expires<Date.now())throw new ScanBatchError('session_expired');
 if(offset>=state.rows.length)throw new ScanBatchError('invalid_batch');
 const key=phase+':'+offset,cached=state.completed.get(key);if(cached)return {...cached,requests:0,sourceHealth:[],requestsUsed:state.used,replayed:true};
 if(state.busy)throw new ScanBatchError('batch_conflict');
 const c=collector(options);for(const h of (Array.isArray(blocked)?blocked:[]).slice(0,20))if(typeof h==='string')c.blocked.add(h);c.limit=Math.min(32,INDEX_LIMITS.requests-state.used);if(c.limit<=0)throw new ScanBatchError('request_budget_exhausted');
 const selected=state.rows.slice(offset,offset+(phase==='read'?1:INDEX_LIMITS.batchSize));
 if(phase==='read'){if(state.readCount>=INDEX_LIMITS.articleCompanies)throw new ScanBatchError('article_budget_exhausted');state.readCount++;}
 state.busy=true;try{const rows=[];for(const x of selected){const saved=state.rows.find(r=>r.symbol===x.symbol);const row=phase==='read'?await readRow(saved,c):await indexRow(x,c);const reviewed=attachResearchReview(row);reviewed.brief=buildCaseBrief(reviewed);rows.push(reviewed);Object.assign(saved,reviewed);}
 const result={rows,phase,offset,total:state.rows.length,...finish(c),requestsUsed:state.used+c.count};state.completed.set(key,result);return result;
 }finally{state.used+=c.count;state.busy=false;}
}

async function durableIndexBatch(input,options){
 const claim=await claimScan(options.db,input.session,input.offset,input.phase,INDEX_LIMITS);if(claim.cached)return claim.cached;
 const c=collector(options);c.limit=claim.reserve;for(const h of (Array.isArray(input.blocked)?input.blocked:[]).slice(0,20))if(typeof h==='string')c.blocked.add(h);
 try{const rows=[];for(const {row}of claim.selected){const data=input.phase==='read'?await readRow(row,c):await indexRow(row,c),reviewed=attachResearchReview(data);reviewed.brief=buildCaseBrief(reviewed);rows.push(reviewed);}
 const result={rows,phase:input.phase,offset:input.offset,total:claim.total,...finish(c),requestsUsed:claim.used+c.count,sessionStorage:'durable'};
 await finishScan(options.db,claim,result);return result;
 }catch(e){await releaseScan(options.db,claim,c.count);throw e;}
}

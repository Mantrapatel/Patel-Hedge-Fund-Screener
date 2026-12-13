// Company/event identity and saved snapshots. These functions never qualify a trade.
export function workflowVenue(row){
 const normalize=value=>typeof value==='string'?value.trim().toUpperCase().replaceAll('.','-'):'';
 const symbol=normalize(row?.symbol),company=row?.company;
 if(!symbol)return 'VENUE UNKNOWN';
 const ids=[company?.symbol,company?.quoteSymbol].filter(Boolean);
 const listing=ids.length&&ids.every(id=>normalize(id)===symbol)?company.venue:null;
 const values=[row.venue,row.exchange,listing].filter(v=>typeof v==='string'&&v.trim()&&!/^(unknown|n\/a)$/i.test(v.trim())).map(v=>v.trim().toUpperCase());
 return new Set(values).size===1?values[0]:'VENUE UNKNOWN';
}
export function workflowURL(value){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return null;u.hash='';for(const key of [...u.searchParams.keys()])if(/^utm_|^\.tsrc$/.test(key))u.searchParams.delete(key);return u.href;}catch{return null;}}
export function workflowSources(input){
 const merged=new Map();
 for(const source of Array.isArray(input)?input:[]){
  if(!source||typeof source!=='object')continue;
  const url=workflowURL(source.url);if(!url)continue;
  const prior=merged.get(url);if(!prior){merged.set(url,{...source,url});continue;}
  const priorRead=prior.contentRead===true,sourceRead=source.contentRead===true;
  const preferSource=(sourceRead&&!priorRead)||(sourceRead===priorRead&&Date.parse(source.retrievedAt||'')>=Date.parse(prior.retrievedAt||''));
  const preferred=preferSource?source:prior;
  const conservative=(a,b)=>a===false||b===false?false:a===true||b===true?true:undefined;
  const variant=s=>({evidenceQuote:s.evidenceQuote||null,observedTitle:s.observedTitle||null,publishedAt:s.publishedAt||null,retrievedAt:s.retrievedAt||null,kind:s.kind||null,hasQuantifiedBusinessFact:s.hasQuantifiedBusinessFact===true,contraryQuote:s.contraryQuote||null,contraryTopic:s.contraryTopic||null});
  const variants=[...(prior.evidenceVariants||[variant(prior)]),variant(source)].filter((v,i,a)=>v.evidenceQuote&&a.findIndex(x=>String(x.evidenceQuote).replace(/\s+/g,' ').trim().toLocaleLowerCase()===String(v.evidenceQuote).replace(/\s+/g,' ').trim().toLocaleLowerCase())===i);
  merged.set(url,{...prior,...preferred,url,contentRead:priorRead||sourceRead,subjectConfirmed:conservative(prior.subjectConfirmed,source.subjectConfirmed),eventMatch:conservative(prior.eventMatch,source.eventMatch),priorDisclosureMention:prior.priorDisclosureMention===true||source.priorDisclosureMention===true,independentOfPrimary:conservative(prior.independentOfPrimary,source.independentOfPrimary),evidenceVariants:variants});
 }
 return [...merged.values()];
}
const workflowTitle=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().slice(0,400);
export function workflowKey(row){const event=row.catalyst||row.leads?.[0]||{};return String(row.symbol||'UNKNOWN')+'|'+(workflowURL(event.url)||'unresolved')+'|'+workflowTitle(event.title);}
export function workflowMayAdoptReport(context,row,reportAt){if(!context?.followReport||!context.key||!row||workflowKey(row)!==context.key)return false;const next=Date.parse(reportAt),prior=Date.parse(context.reportAt);return Number.isFinite(next)&&Number.isFinite(prior)&&next>=prior;}
function workflowNormalizeNewsDiscovery(value,symbol){if(!value||typeof value!=='object'||value.symbol!==symbol||!Array.isArray(value.observations))return null;const articleUrl=workflowURL(value.articleUrl);if(!articleUrl)return null;const observations=[];for(const item of value.observations.slice(0,8)){if(!item||typeof item!=='object')continue;const text=x=>typeof x==='string'?x.slice(0,400):null;observations.push({feedUrl:workflowURL(item.feedUrl)||null,title:text(item.title),headlineMatch:item.headlineMatch===true?true:item.headlineMatch===false?false:null,publishedAt:text(item.publishedAt),retrievedAt:text(item.retrievedAt)});}return observations.length?{symbol:String(symbol),articleUrl,observations}:null;}
export function workflowPreserveNewsDiscovery(row,trace){if(!row||typeof row.symbol!=='string'||!trace||trace.symbol!==row.symbol)return row;const event=row.catalyst||row.leads?.[0]||{},eventUrl=workflowURL(event.url),safe=workflowNormalizeNewsDiscovery(trace,row.symbol);return safe&&eventUrl===safe.articleUrl?{...row,newsDiscovery:safe}:row;}
function workflowNewsDiscovery(row,story,articleUrl){const observations=new Map(),scanned=(Array.isArray(story.scanRows)?story.scanRows:[]).filter(item=>item?.symbol===row.symbol),fallback=scanned.length?[]:(Array.isArray(row.headlines)?row.headlines:[]).filter(item=>workflowURL(item?.url)===articleUrl),add=(item,feedField='feedUrl')=>{if(!item||typeof item!=='object')return;const observation={feedUrl:workflowURL(item[feedField]||item.feedUrl||item.feed)||null,title:typeof item.title==='string'?item.title.slice(0,400):null,headlineMatch:item.headlineMatch===true?true:item.headlineMatch===false?false:null,publishedAt:typeof item.publishedAt==='string'?item.publishedAt.slice(0,100):null,retrievedAt:typeof item.retrievedAt==='string'?item.retrievedAt.slice(0,100):null};observations.set(JSON.stringify(observation),observation);};for(const item of scanned)add(item);for(const item of fallback)add(item,'feed');return workflowNormalizeNewsDiscovery({symbol:row.symbol,articleUrl,observations:[...observations.values()]},row.symbol);}
export function workflowContext(row,story){
 if(!story)return row;const url=workflowURL(story.url);if(!url)throw Error('A safe HTTPS source is required.');
 const existing=row.catalyst||row.leads?.[0],newsDiscovery=workflowNewsDiscovery(row,story,url);if(url===workflowURL(existing?.url)&&workflowTitle(story.title)===workflowTitle(existing?.title))return newsDiscovery?{...row,newsDiscovery}:row;
 // Price/SMA are company observations; event evidence and event-price baselines cannot transfer.
 return {...row,newsDiscovery,catalyst:{title:String(story.title||'Selected headline').slice(0,400),url:story.url,type:story.type||'unclassified',publishedAt:story.publishedAt||null,retrievedAt:story.retrievedAt||null},leads:[],sources:[],upcoming:[],disclosure:{firstPublicStatus:'UNKNOWN — selected headline has not been investigated',earliestLocated:null,baseline:null,moveSinceBaselinePct:null},price:row.price?{...row.price,after:null,before:null,moveFromPost:null,baselineKind:'Unavailable for this event'}:null,brief:null,research:null,gates:[],contrary:[],scenarios:[],triggerRadar:null,paymentTerms:[],investigationStatus:'Headline only',verdict:'WATCH',reason:'Selected event requires source reading, original timing, economic impact and contrary evidence.',selectedHeadline:true};
}
export function workflowState(row){const failed=(row.gates||[]).filter(g=>g.status==='FAIL'),read=workflowSources(row.sources).filter(s=>s.contentRead&&s.subjectConfirmed&&s.eventMatch===true);return row.verdict==='NO TRADE'?{label:'Screen failed',tone:'failed',detail:failed[0]?.detail||row.reason||'A substantive screen gate failed.'}:read.length?{label:'Evidence available',tone:'evidence',detail:'Read-source evidence available; event matching is heuristic. Remaining payoff and predictive qualification still require validation.'}:{label:'Source review pending',tone:'missing',detail:row.reason||'No source text has been matched to this event.'};}
export function workflowSnapshot(row,reportAt,now=new Date().toISOString()){
 const keep=['symbol','name','venue','exchange','currency','sector','cik','cikSource','company','catalyst','leads','sources','upcoming','disclosure','gates','verdict','reason','checkedAt','selectedHeadline','investigationStatus'];const snapshot=Object.fromEntries(keep.filter(k=>row[k]!==undefined).map(k=>[k,structuredClone(row[k])]));const newsDiscovery=workflowNormalizeNewsDiscovery(row.newsDiscovery,row.symbol);if(newsDiscovery)snapshot.newsDiscovery=newsDiscovery;
 snapshot.leads=(snapshot.leads||[]).slice(0,3);snapshot.sources=(snapshot.sources||[]).map(({text,...s})=>s).slice(0,8);
 snapshot.price=row.price?{...structuredClone(row.price),history:(row.price.history||[]).slice(-25)}:null;snapshot.technical=row.technical?{...structuredClone(row.technical),samples:[],points:(row.technical.points||[]).slice(-20)}:null;
 return {key:workflowKey(row),savedAt:now,reportAt:reportAt||null,row:snapshot};
}
export function workflowSaved(input){if(!Array.isArray(input))return [];const out=[],keys=new Set();for(const x of input.slice(0,30)){if(!x||typeof x.key!=='string'||!x.row||typeof x.row.symbol!=='string'||typeof x.row.name!=='string'||!Number.isFinite(Date.parse(x.savedAt))||workflowKey(x.row)!==x.key||keys.has(x.key))continue;if(['sources','gates','leads','upcoming'].some(k=>x.row[k]!=null&&(!Array.isArray(x.row[k])||x.row[k].some(v=>!v||typeof v!=='object')))||x.row.technical?.points!=null&&!Array.isArray(x.row.technical.points))continue;const row=structuredClone(x.row);if(row.newsDiscovery!==undefined){row.newsDiscovery=workflowNormalizeNewsDiscovery(row.newsDiscovery,row.symbol);if(!row.newsDiscovery)continue;}keys.add(x.key);out.push({...x,row});}return out;}
export function workflowQueue(rows){return [...rows].sort((a,b)=>(b.research?.priority||0)-(a.research?.priority||0)||(workflowSources(b.sources).filter(s=>s.contentRead&&s.subjectConfirmed&&s.eventMatch===true).length-workflowSources(a.sources).filter(s=>s.contentRead&&s.subjectConfirmed&&s.eventMatch===true).length)).slice(0,8);}

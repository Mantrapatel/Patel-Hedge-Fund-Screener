import {compareIssuerFilings} from './sec-filing-compare.mjs';
import {terminalMarket,terminalFundamentals,terminalInsider,terminalIssuerIdentity} from './terminal-data.mjs';
import {researchExactStory} from './story-research.mjs';
import {collectDesk} from './desk.mjs';
import {runScan,LIMITS,ENGINE_VERSION} from './core.mjs';
import {PAGE} from './page.mjs';
import {SP500_PAGE} from './sp500.mjs';
import {indexUniverse,indexBatch,INDEX_LIMITS} from './index-scan.mjs';
import {recordResearch,auditOverview} from './audit-store.mjs';
import {scanBatchErrorResponse} from './scan-errors.mjs';
let latest=null,active=false,lastStarted=0;
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers});
export async function handle(request,env={},ctx={}){
 const url=new URL(request.url);
 if(url.pathname==='/'||url.pathname==='/sp500')return new Response(env.temporaryStorage?SP500_PAGE.replace(/<body[^>]*>/i,'$&<aside style="padding:6px;text-align:center;font-size:13px;background:#172833;color:#fff">Temporary storage · Scan history clears when the server sleeps or restarts.</aside>'):SP500_PAGE,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"}});
 if(url.pathname==='/broad')return new Response(PAGE,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}});
 if(url.pathname==='/api/index/universe'){try{return json(await indexUniverse({db:env.DB}));}catch(e){return json({error:String(e.message).slice(0,200)},503);}}
 if(url.pathname==='/api/research/audit')return json(await auditOverview(env));
 if(url.pathname==='/api/index/batch'){
  if(request.method!=='POST')return json({error:'Use Analyze (POST).'},405);
  const origin=request.headers.get('origin');if(origin&&origin!==url.origin)return json({error:'Cross-origin scan rejected.'},403);
  let input;try{const body=await request.text();if(body.length>1024)throw Error();input=JSON.parse(body);if(Object.keys(input).some(k=>!['session','offset','phase','blocked'].includes(k)))throw Error();}catch{return json({error:'Invalid batch request.'},400);}
  try{const result=await indexBatch(input,{db:env.DB});result.learning=await recordResearch(env,result.rows,result.phase,new Date().toISOString());return json(result);}catch(e){const classified=scanBatchErrorResponse(e);return json(classified.body,classified.status);}
 }
 if(url.pathname==='/api/desk'){if(request.method!=='GET')return json({error:'Use GET'},405);return json(await collectDesk());}
 if(url.pathname==='/api/case'){
  if(request.method!=='POST')return json({error:'Use POST'},405);
  const origin=request.headers.get('origin');if(origin&&origin!==url.origin)return json({error:'Cross-origin request rejected'},403);
  let input;try{const body=await request.text();if(body.length>4096)throw Error();input=JSON.parse(body);if(!input||Object.keys(input).some(k=>!['symbol','url'].includes(k)))throw Error();}catch{return json({error:'Invalid case request'},400);}
  try{return json(await researchExactStory(input));}catch(e){return json({error:String(e.message).slice(0,300)},422);}
 }
 if(url.pathname==='/api/market'){if(request.method!=='GET')return json({error:'Use GET'},405);return json(await terminalMarket());}
 if(['/api/fundamentals','/api/ownership','/api/filing-compare','/api/issuer-identity'].includes(url.pathname)){
  if(request.method!=='POST')return json({error:'Use POST'},405);
  const origin=request.headers.get('origin');if(origin&&origin!==url.origin)return json({error:'Cross-origin request rejected'},403);
  let input;try{const body=await request.text();if(body.length>4096)throw Error();input=JSON.parse(body);const key=url.pathname==='/api/ownership'?'url':'symbol',allowed=url.pathname==='/api/issuer-identity'?['symbol','name','cik']:[key];if(!input||Object.keys(input).some(k=>!allowed.includes(k))||typeof input[key]!=='string'||(url.pathname==='/api/issuer-identity'&&(typeof input.name!=='string'||(input.cik!==undefined&&typeof input.cik!=='string'))))throw Error();}catch{return json({error:'Invalid request'},400);}
  try{return json(url.pathname==='/api/fundamentals'?await terminalFundamentals(input.symbol):url.pathname==='/api/filing-compare'?await compareIssuerFilings(input.symbol):url.pathname==='/api/issuer-identity'?await terminalIssuerIdentity(input.symbol,input.name,input.cik??null):await terminalInsider(input.url));}catch(e){return json({error:String(e.message).slice(0,300)},422);}
 }
 if(url.pathname==='/api/health')return json({connected:true,engineVersion:'1.10.0',scanStorage:env.DB?(env.temporaryStorage?'temporary':'durable'):'unavailable',engine:'public-source research',active,limits:INDEX_LIMITS,broadLimits:LIMITS,backgroundMonitoring:false,modelConnected:false,researchWorkers:5,workerMode:'deterministic',outcomeStorageConnected:!!env.DB,automaticModelUpdates:false});
 if(url.pathname==='/api/latest')return json({report:latest});
 if(url.pathname==='/api/scan'){
  if(request.method!=='POST')return json({error:'Use Analyze (POST).'},405);
  const origin=request.headers.get('origin');if(origin&&origin!==url.origin)return json({error:'Cross-origin scan rejected.'},403);
  if(active)return json({error:'A scan is already running in this process. Wait for it to finish.'},409);
  if(Date.now()-lastStarted<15000)return json({error:'Please wait 15 seconds between scans. Cached source responses are reused for up to five minutes.'},429);
  if(Number(request.headers.get('content-length')||0)>1024)return json({error:'No research inputs are required.'},413);
  let body;try{body=await request.text();if(body.length>1024)throw Error();if(body.trim()&&Object.keys(JSON.parse(body)).length)throw Error();}catch{return json({error:'The default scan accepts only an empty JSON object. No ticker is needed.'},400);}
  active=true;lastStarted=Date.now();let closed=false;
  const encoder=new TextEncoder();const stream=new ReadableStream({start(controller){const emit=event=>{if(!closed)try{controller.enqueue(encoder.encode(JSON.stringify(event)+'\n'));}catch{closed=true;}};const work=runScan({emit}).then(report=>{latest=report;}).catch(e=>emit({type:'error',message:'Scan failed: '+String(e.message).slice(0,240)})).finally(()=>{active=false;if(!closed){controller.close();closed=true;}});if(ctx.waitUntil)ctx.waitUntil(work);},cancel(){closed=true;}});
  return new Response(stream,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }
 return json({error:'Not found.'},404);
}
export default {fetch:handle};

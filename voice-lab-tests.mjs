import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

class Element {
  constructor(id = '') { this.id=id;this.value='';this.textContent='';this.disabled=false;this.files=[];this.width=800;this.height=80;this.children=[];this.handlers={};this.attributes={}; }
  addEventListener(name,fn){this.handlers[name]=fn;}
  removeAttribute(name){delete this.attributes[name];}
  setAttribute(name,value){this.attributes[name]=value;}
  load(){}
  replaceChildren(...children){this.children=[...children];}
  append(...children){this.children.push(...children);}
  getContext(){return {clearRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}};}
}
function harness(fetch,timers={setTimeout,clearTimeout}){
  const ids=['voice-file','voice-player','voice-wave','voice-audio-status','voice-compare','voice-review','voice-filings','pt-selection','voice-filing-results','voice-filings-status','voice-question','voice-answer','voice-current','voice-prior','voice-overlap','voice-review-result','voice-company'];
  const elements=Object.fromEntries(ids.map(id=>[id,new Element(id)])),listeners={};
  const document={getElementById:id=>elements[id],createElement:tag=>new Element(tag),createTextNode:text=>Object.assign(new Element('#text'),{textContent:text})};
  const window={addEventListener:(name,fn)=>{listeners[name]=fn;}};
  vm.runInNewContext(fs.readFileSync(new URL('./voice-lab.js',import.meta.url),'utf8'),{document,window,fetch,AbortController,AbortSignal,setTimeout:timers.setTimeout,clearTimeout:timers.clearTimeout,URL:{createObjectURL:()=>'',revokeObjectURL(){} }});
  return {elements,listeners};
}
function result(symbol,issuer){return {ok:true,json:async()=>({symbol,issuer,cik:'123',status:'COMPLETE',completedAt:'2026-11-06T20:00:00Z',filings:[{form:'10-Q',filed:'2026-10-30',periodEnd:'2026-09-30',status:'READ',url:'https://www.sec.gov/Archives/edgar/data/123/a.htm'}],comparisons:[{topic:'Revenue',latest:'Revenue increased in the fictional latest period.',prior:'Revenue declined in the fictional prior period.'}]})};}
function deferredFetch(){const calls=[];const fetch=(url,options)=>new Promise((resolve,reject)=>{const call={url,options,resolve:()=>resolve(result(JSON.parse(options.body).symbol,JSON.parse(options.body).symbol+' Corporation')),reject};calls.push(call);if(options.signal.aborted)reject(new DOMException('Aborted','AbortError'));else options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});});return {fetch,calls};}

test('News feed is the primary path and the evidence lab is a collapsed progressive disclosure',()=>{
  const page=fs.readFileSync(new URL('./newsdesk.html',import.meta.url),'utf8');
  const status=page.indexOf('id="newsdesk-status"'),filters=page.indexOf('class="newsdesk-controls"'),tape=page.indexOf('id="newsdesk-tape"'),disclosure=page.indexOf('class="newsdesk-evidence-disclosure"'),health=page.indexOf('data-newsdesk-module="health"');
  assert.ok(status>=0&&filters>status&&tape>filters&&disclosure>tape&&health>disclosure);
  assert.match(page,/<details class="newsdesk-evidence-disclosure"><summary>/);
  assert.doesNotMatch(page,/<details class="newsdesk-evidence-disclosure" open/);
  assert.match(page,/Manual recording and filing review · amplitude waveform only; no automated stress or contradiction score/);
  const bands=page.match(/class="voice-bands">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(bands);assert.equal((bands.match(/<article>/g)||[]).length,2);assert.doesNotMatch(bands,/OFF-EXCHANGE|NOT CONNECTED|institutional prints/);
  for(const id of ['voice-file','voice-wave','voice-player','voice-compare','voice-filings','voice-review'])assert.ok(page.includes(`id="${id}"`),id);
});

test('changing audio selection does not discard a pending SEC filing result',async()=>{
  const deferred=deferredFetch(),{elements:e}=harness(deferred.fetch);e['pt-selection'].textContent='FICT / Fictional Corporation';
  const pending=e['voice-filings'].onclick();assert.equal(e['voice-filings-status'].textContent,'Reading up to two SEC filings for FICT…');
  e['voice-file'].files=[];await e['voice-file'].onchange();assert.equal(deferred.calls[0].options.signal.aborted,false);
  deferred.calls[0].resolve();await pending;
  assert.match(e['voice-filings-status'].textContent,/FICT · FICT Corporation · CIK 123 · COMPLETE/);
  assert.equal(e['voice-filing-results'].children.length,2);
  assert.equal(e['voice-filings'].disabled,false);
});

test('switching company cancels stale filing work without letting its cleanup affect the next request',async()=>{
  const deferred=deferredFetch(),{elements:e,listeners}=harness(deferred.fetch);e['pt-selection'].textContent='OLD / Old Corporation';
  const oldRequest=e['voice-filings'].onclick();assert.equal(e['voice-filings'].disabled,true);
  e['pt-selection'].textContent='NEW / New Corporation';listeners['workflow:selected']({detail:{symbol:'NEW'}});
  assert.equal(deferred.calls[0].options.signal.aborted,true);assert.equal(e['voice-filings'].disabled,false);
  const newRequest=e['voice-filings'].onclick();assert.equal(deferred.calls.length,2);await Promise.resolve();assert.equal(e['voice-filings'].disabled,true);deferred.calls[1].resolve();await newRequest;await oldRequest;
  assert.match(e['voice-filings-status'].textContent,/NEW · NEW Corporation · CIK 123 · COMPLETE/);
  assert.doesNotMatch(e['voice-filings-status'].textContent,/OLD/);
  assert.equal(e['voice-filings'].disabled,false);
  assert.equal(e['voice-filing-results'].children.length,2);
});

test('filing request timeout reports a visible failure and restores the control',async()=>{
  const deferred=deferredFetch(),timers=[];const clock={setTimeout(fn,ms){assert.equal(ms,40000);timers.push(fn);return 1;},clearTimeout(){}};
  const {elements:e}=harness(deferred.fetch,clock);e['pt-selection'].textContent='FICT / Fictional Corporation';
  const pending=e['voice-filings'].onclick();timers[0]();await pending;
  assert.match(e['voice-filings-status'].textContent,/Request timed out after 40 seconds/);
  assert.equal(e['voice-filings'].disabled,false);
});

test('provider failure shows the returned error and restores the control',async()=>{
  const {elements:e}=harness(async()=>{throw new Error('SEC temporarily unavailable');});e['pt-selection'].textContent='FICT / Fictional Corporation';
  await e['voice-filings'].onclick();
  assert.equal(e['voice-filings-status'].textContent,'Filing comparison unavailable · SEC temporarily unavailable');
  assert.equal(e['voice-filings'].disabled,false);
});

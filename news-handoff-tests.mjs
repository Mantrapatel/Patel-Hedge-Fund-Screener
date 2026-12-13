import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {workflowContext,workflowKey,workflowSnapshot,workflowSaved,workflowURL,workflowPreserveNewsDiscovery} from './workflow.mjs';

const article='https://publisher.example/story?utm_source=news#top';
const headline=(title,feed,retrievedAt)=>({title,url:'https://publisher.example/story?utm_source=scan#headline',feed,sourceDomain:'publisher.example',publishedAt:'2026-11-20T15:00:00Z',retrievedAt});
const selected={symbol:'FICT',name:'Fictional Industries',catalyst:{title:'Older event',url:'https://issuer.example/older'},headlines:[headline('Fictional Industries contract', 'https://wire.example/rss','2026-11-20T15:02:00Z'),headline('Fictional Industries contract', 'https://ticker.example/rss','2026-11-20T15:03:00Z')],sources:[{url:'https://issuer.example/older',contentRead:true,subjectConfirmed:true,evidenceQuote:'Prior source retained'}],price:{last:42,moveFromPost:12}};
const other={symbol:'SECO',name:'Secondary Works',headlines:[headline('Fictional Industries contract', 'https://second.example/rss','2026-11-20T15:04:00Z')]};
const story={title:'Fictional Industries contract',url:article,publishedAt:'2026-11-20T15:00:00Z',retrievedAt:'2026-11-20T15:05:00Z',sourceDomain:'publisher.example',scanRows:[{symbol:'FICT',title:'Fictional Industries contract',feedUrl:'https://wire.example/rss',headlineMatch:true,publishedAt:'2026-11-20T15:00:00Z',retrievedAt:'2026-11-20T15:02:00Z'},{symbol:'FICT',title:'Fictional Industries contract',feedUrl:'https://ticker.example/rss',headlineMatch:true,publishedAt:'2026-11-20T15:00:00Z',retrievedAt:'2026-11-20T15:03:00Z'},{symbol:'SECO',title:'Fictional Industries contract',feedUrl:'https://second.example/rss',headlineMatch:true,publishedAt:'2026-11-20T15:00:00Z',retrievedAt:'2026-11-20T15:04:00Z'}]};

test('News handoff retains only the selected company’s safe feed trace and keeps it in saved cases',()=>{
 const row=workflowContext(selected,story),trace=row.newsDiscovery;
 assert.equal(row.catalyst.url,story.url);assert.equal(row.selectedHeadline,true);assert.deepEqual(row.sources,[]);assert.equal(row.price.last,42);assert.equal(row.price.moveFromPost,null);
 assert.equal(trace.symbol,'FICT');assert.equal(trace.articleUrl,'https://publisher.example/story');assert.deepEqual(trace.observations.map(x=>x.feedUrl),['https://wire.example/rss','https://ticker.example/rss']);assert.ok(trace.observations.every(x=>x.title===story.title&&x.headlineMatch===true));assert.equal(trace.observations[0].retrievedAt,'2026-11-20T15:02:00Z');assert.ok(!JSON.stringify(trace).includes('second.example'));
 const snapshot=workflowSnapshot(row,'2026-11-20T15:05:00Z','2026-11-21T10:00:00Z'),loaded=workflowSaved([snapshot]);assert.equal(loaded.length,1);assert.deepEqual(loaded[0].row.newsDiscovery,trace);
 const mismatched=structuredClone(snapshot);mismatched.row.newsDiscovery.symbol='SECO';assert.equal(workflowSaved([mismatched]).length,0);
});

test('same-event News handoff adds discovery provenance without replacing prior event evidence',()=>{
 const same={...selected,catalyst:{title:story.title,url:'https://publisher.example/story'},sources:[{url:'https://issuer.example/current',contentRead:true,subjectConfirmed:true,evidenceQuote:'Verified event excerpt'}]},row=workflowContext(same,story);
 assert.equal(row.sources[0].evidenceQuote,'Verified event excerpt');assert.equal(row.catalyst.url,same.catalyst.url);assert.equal(row.newsDiscovery.symbol,'FICT');assert.equal(workflowKey(row),workflowKey(same));
});

test('successful exact-event refresh preserves only the matching selected-company trace',async()=>{
 const source=fs.readFileSync(new URL('./workflow-client.js',import.meta.url),'utf8'),start=source.indexOf('async function refreshExact(){'),end=source.indexOf('\nfunction renderCompanies(',start);assert.ok(start>=0&&end>start);
 const row=workflowContext(selected,story),trace=row.newsDiscovery,serverRow={...structuredClone(row)};delete serverRow.newsDiscovery;
 const original={row,key:workflowKey(row),reportAt:'2026-11-20T16:00:00Z'},sandbox={context:original,revision:1,requestBusy:false,activeRefresh:null,overrides:new Map(),workflowURL,workflowKey,workflowPreserveNewsDiscovery,AbortController,setTimeout,clearTimeout,renderCase(){},announceContext(){},render(){},fetch:async()=>({status:200,ok:true,json:async()=>({row:serverRow,completedAt:'2026-11-21T10:00:00Z',status:'COMPLETE',scope:'exact event'})}),$w:()=>({setAttribute(){},focus(){}})};
 const context=vm.createContext(sandbox);vm.runInContext(source.slice(start,end),context);await vm.runInContext('refreshExact()',context);
 assert.deepEqual(sandbox.context.row.newsDiscovery,trace);assert.deepEqual(sandbox.overrides.get(original.key).newsDiscovery,trace);assert.equal(sandbox.context.row.symbol,'FICT');assert.equal(sandbox.context.messageType,'success');
 const mismatched=workflowPreserveNewsDiscovery({...serverRow,symbol:'SECO'},trace);assert.equal(mismatched.newsDiscovery,undefined);
 const wrongEvent=workflowPreserveNewsDiscovery({...serverRow,catalyst:{...serverRow.catalyst,url:'https://issuer.example/not-the-news-story'}},trace);assert.equal(wrongEvent.newsDiscovery,undefined);
});

test('production News Research and selected-case listeners carry and switch the issuer-scoped trace',()=>{
 const news=fs.readFileSync(new URL('./workflow-client.js',import.meta.url),'utf8'),terminal=fs.readFileSync(new URL('./terminal-dashboard.js',import.meta.url),'utf8'),listeners=new Map(),terminalSelections=[],ownershipResets=[];let terminalCurrent=null;const bus={addEventListener(type,fn){listeners.set(type,[...(listeners.get(type)||[]),fn]);},dispatchEvent(event){for(const fn of listeners.get(event.type)||[])fn(event);}},sandbox={activeRefresh:null,context:null,revision:0,requestBusy:false,saved:[],overrides:new Map(),R:{completedAt:'2026-11-20T16:00:00Z',status:'COMPLETE'},workflowContext,workflowKey,workflowURL,render(){},renderCase(){},announceContext:null,location:{hash:''},window:bus,CustomEvent:function(type,init){this.type=type;this.detail=init.detail;},$w:()=>({setAttribute(){},focus(){}}),selected:null,selectedEventKey:null,selectedReportAt:null,selectedReportStatus:null,selectedSavedAt:null,selectedOrigin:null,selectedFollowReport:false,resetOwnershipOnIdentityChange(row){terminalCurrent=row;sandbox.selected=row;ownershipResets.push(row.symbol);},refreshContext(){terminalSelections.push({symbol:terminalCurrent.symbol,title:terminalCurrent.catalyst.title,trace:terminalCurrent.newsDiscovery});}},context=vm.createContext(sandbox);
 const announceStart=news.indexOf('function announceContext()'),announceEnd=news.indexOf('\ntry{saved=',announceStart),openStart=news.indexOf('function open('),openEnd=news.indexOf('\nfunction persist()',openStart),newsListener=news.indexOf("window.addEventListener('research:open-story'"),newsEnd=news.indexOf(';show=function(row)',newsListener),terminalListener=terminal.indexOf("window.addEventListener('workflow:selected'"),terminalEnd=terminal.indexOf("window.addEventListener('desk:updated'",terminalListener);
 assert.ok(announceStart>=0&&announceEnd>announceStart&&openStart>=0&&openEnd>openStart&&newsListener>=0&&newsEnd>newsListener&&terminalListener>=0&&terminalEnd>terminalListener);
 vm.runInContext(news.slice(announceStart,announceEnd)+'\n'+news.slice(openStart,openEnd)+'\n'+news.slice(newsListener,newsEnd),context);vm.runInContext(terminal.slice(terminalListener,terminalEnd),context);
 bus.dispatchEvent({type:'research:open-story',detail:{row:selected,story}});assert.equal(sandbox.context.row.symbol,'FICT');assert.deepEqual(sandbox.context.row.newsDiscovery.observations.map(x=>x.feedUrl),['https://wire.example/rss','https://ticker.example/rss']);assert.equal(sandbox.selected.symbol,'FICT');assert.equal(terminalSelections.at(-1).trace.symbol,'FICT');
 bus.dispatchEvent({type:'research:open-story',detail:{row:other,story}});assert.equal(sandbox.context.row.symbol,'SECO');assert.deepEqual(sandbox.context.row.newsDiscovery.observations.map(x=>x.feedUrl),['https://second.example/rss']);assert.equal(sandbox.selected.symbol,'SECO');assert.ok(!JSON.stringify(terminalSelections.at(-1)).includes('ticker.example'));assert.deepEqual(ownershipResets,['FICT','SECO']);
});

test('selected-case trace renderer keeps feed and article records distinct and text-safe',()=>{
 const source=fs.readFileSync(new URL('./workflow-client.js',import.meta.url),'utf8'),start=source.indexOf('function renderNewsDiscovery('),end=source.indexOf('\nfunction sourceStatus(',start);assert.ok(start>=0&&end>start);
 const n=(tag,text='',cls='')=>({tag,textContent:String(text||''),className:cls,children:[],append(...items){this.children.push(...items);}}),links=[],sandbox={n,stamp:value=>value||'UNKNOWN',workflowURL,anchor:(text,url)=>{const link=n('a',text);link.href=url;links.push(link);return link;}};vm.runInNewContext(source.slice(start,end)+';this.renderNewsDiscovery=renderNewsDiscovery;',sandbox);
 const block=sandbox.renderNewsDiscovery(workflowContext(selected,story).newsDiscovery),text=[block,...block.children,...block.children.flatMap(x=>x.children||[])].map(x=>x.textContent).join(' ');
 assert.match(text,/News discovery feed trace/);assert.match(text,/publisher\/original event record above/);assert.match(text,/Headline match only · issuer confirmation unverified/);assert.match(text,/retrieved 2026-11-20T15:02:00Z/);assert.deepEqual(links.map(x=>x.href),['https://wire.example/rss','https://ticker.example/rss']);assert.ok(!text.includes('second.example'));
});

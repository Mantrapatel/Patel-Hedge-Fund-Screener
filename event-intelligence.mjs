// Public-source research, not a trading model. Each claim retains its evidence level.
export function recordTone(row){
 const seen=new Set(),observations=[];
 for(const s of row.sources||[]){
  if(!s.contentRead||!s.subjectConfirmed||s.eventMatch!==true||!/^https:\/\//.test(s.url||''))continue;
  for(const raw of [s.evidenceQuote,s.contraryQuote]){
   const passage=String(raw||'').trim();const key=passage.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();if(key.length<12||seen.has(key))continue;seen.add(key);
   // Increased costs and higher sales have opposite meanings; only classify explicit pairs.
   const good='(?:revenue|sales|orders|profit|earnings|margin|guidance|cash flow)',bad='(?:costs|expenses|losses|debt)',up='(?:rose|grew|increased|expanded|raised)',down='(?:fell|declined|decreased|contracted|reduced|cut)';
   const pair=(metric,dir)=>new RegExp('\\b(?:'+metric+'(?:\\s+(?:were|was|has|have))?\\s+'+dir+'|'+dir+'\\s+(?:its\\s+|their\\s+)?'+metric+')\\b','i').test(passage);
   const pos=pair(good,up)||pair(bad,down),neg=pair(good,down)||pair(bad,up),uncertain=/\b(?:not|never|may|might|could|expects?|hypothetical|would|if|potential|forecast|anticipated)\b/i.test(passage);

   observations.push({passage,url:s.url,date:s.publishedAt||null,kind:s.kind,label:uncertain?'Conditional / unclear':pos&&neg?'Mixed wording':pos?'Favorable wording':neg?'Adverse wording':'No directional wording'});
  }
 }
 const p=observations.some(x=>['Favorable wording','Mixed wording'].includes(x.label)),n=observations.some(x=>['Adverse wording','Mixed wording'].includes(x.label));
 return {label:!observations.length?'No attributed passage':p&&n?'Mixed wording':p?'Favorable wording':n?'Adverse wording':'Direction unclear',observations};
}
export function lookupMatch(rows,value){const q=String(value||'').trim().toLowerCase();if(!q)return null;const exact=rows.filter(r=>r.symbol.toLowerCase()===q||r.name.toLowerCase()===q);if(exact.length)return exact.length===1?exact[0]:null;const partial=rows.filter(r=>r.name.toLowerCase().includes(q));return partial.length===1?partial[0]:null;}
export function eventBranches(rows,identities=rows){
 const events=[];
 for(const r of rows){
  for(const u of r.upcoming||[]){if(!u.date||!/^https:\/\//.test(u.url||''))continue;events.push({key:r.symbol+' '+u.kind+' '+u.date,title:r.name+' · '+u.kind,date:u.date,url:u.url,branches:[{condition:'Outcome changes published expectations',mechanism:'A scheduled disclosure can change earnings estimates; its direction is not yet established.',company:r.name,symbol:r.symbol,basis:u.status||'Source-stated schedule',url:u.url,adverse:'An in-line result, delay or disappointing disclosure may leave no upside.'}]});}
  for(const s of r.sources||[]){if(!s.contentRead||!s.subjectConfirmed||s.eventMatch!==true||s.kind!=='wire-distributed release'||!/^https:\/\//.test(s.url||''))continue;
   for(const t of s.paymentTerms||[]){events.push({key:s.url+JSON.stringify(t),title:(t.condition||'Contract payment')+' · '+t.amount,date:null,url:s.url,branches:[[t.recipient,'Recipient',t.amount+' could flow in; tax, costs and prior expectations determine net value.'],[t.payer,'Payer',t.amount+' could flow out, potentially in exchange for valuable rights.']].map(([name,role,mechanism])=>({company:name,symbol:identities.find(x=>x.company&&x.name.toLowerCase()===name.toLowerCase())?.symbol||null,condition:t.status==='reported paid'?'Payment reported; investigate remaining economics':t.condition||'Payment condition unresolved',mechanism,basis:role+' named in release',url:s.url,adverse:'No verified payment date or evidence of 15% remaining equity upside.'}))});}
  }
 }
 return [...new Map(events.map(e=>[e.key,e])).values()].sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999'));
}
export const electionCase={key:'midterm-2026',title:'US congressional midterms',date:'2026-11-03',url:'https://www.fec.gov/documents/5910/2026pdates.pdf',curated:true,branches:[
 {company:'Lockheed Martin',symbol:'LMT',condition:'Funded defense program expands',mechanism:'Higher appropriations could support orders only if the affected programs receive money and Lockheed wins or retains work.',basis:'72% of FY2025 sales came from the US government.',url:'https://www.sec.gov/Archives/edgar/data/936468/000162828026004195/lmt-20251231.htm',adverse:'A continuing resolution, cuts to its programs or fixed-price execution costs could offset demand.'},
 {company:'Leidos',symbol:'LDOS',condition:'Agencies fund or delay service contracts',mechanism:'An enacted budget could change renewal and task-order timing. A change in congressional control itself creates no contract.',basis:'About 87% of FY2025 revenue came from US government contracts.',url:'https://www.sec.gov/Archives/edgar/data/1336920/000133692026000030/ldos-20260102.htm',adverse:'Delayed procurement and unfunded options could push revenue out even if long-term spending rises.'},
 {company:'Mercury Systems',symbol:'MRCY',condition:'Prime contractor passes work to supplier',mechanism:'A funded Lockheed program must translate into a purchase order for Mercury products; customer concentration alone cannot identify the program.',basis:'Lockheed represented 10% of FY2025 revenue. Supplier context; membership must be checked independently.',url:'https://www.sec.gov/Archives/edgar/data/1049521/000104952125000024/mrcy-20250627.htm',adverse:'Inventory, competing suppliers or unrelated programs could prevent any near-term order.'}
 ]};

// Company-scoped event files: no macro scenario is silently attached to a stock.
export function companyEventFiles(row,identities=[row]){
 const safe=u=>typeof u==='string'&&/^https:\/\//.test(u),sources=(row.sources||[]).filter(s=>s.contentRead&&s.subjectConfirmed===true&&s.eventMatch===true&&safe(s.url)),lead=row.catalyst?.title?row.catalyst:row.leads?.[0],brief=row.brief||{},facts=sources.filter(s=>s.evidenceQuote&&/acquir|revenue|profit|sales|margin|order|contract|guidance|approval|decision|capacity|cash|payment|earnings|results|funding|debt|license|trial|production|supply/i.test(s.evidenceQuote.replace(/^.*?\s--\s/,''))),opposing=sources.find(s=>s.contraryQuote),gate=(row.gates||[]).find(g=>g.status!=='PASS');
 const branches=facts.slice(0,3).map((s,i)=>({company:row.name,symbol:row.symbol,condition:i===0?'Establish economic significance':'Corroborate the business impact',mechanism:s.evidenceQuote,basis:s.kind||'Attributed source passage',url:s.url,adverse:opposing?.contraryQuote||'No source-backed opposing case established. Investigate adverse evidence before drawing a conclusion.'}));
 const main={key:row.symbol+':case',symbol:row.symbol,title:lead?.title||'No material catalyst established',date:row.disclosure?.earliestLocated||null,dateLabel:'Earliest located disclosure',url:safe(lead?.url)?lead.url:sources[0]?.url||null,company:row.name,kind:lead?.type||'Unresolved',status:sources.length?'Attributed content read; economic impact unresolved':lead?'Discovery headline only — content not established':'Evidence missing',branches,missing:(lead?brief.nextDecisiveEvidence:null)||gate?.detail||'Locate an attributable original announcement, establish timing, quantify business impact and test the contrary case.'};
 const related=eventBranches([row],identities).map(e=>({...e,symbol:row.symbol,company:row.name,status:'Source-linked schedule or payment condition; verify economic significance',dateLabel:'Scheduled date'}));
 // Include distinct attributed events beyond the selected lead; never promote other-event content.
 const extra=[],seen=new Set([main.url]);for(const s of sources){if(seen.has(s.url)||!s.title||s.title===main.title)continue;seen.add(s.url);extra.push({key:row.symbol+':source:'+s.url,symbol:row.symbol,company:row.name,title:s.title,date:s.publishedAt||null,dateLabel:'Article publication — not first public disclosure',url:s.url,status:'Attributed source — original timing remains to establish',branches:[{company:row.name,symbol:row.symbol,condition:'Verify what changed for this business',mechanism:s.evidenceQuote||'Business-impact passage unavailable.',basis:s.kind||'Attributed source',url:s.url,adverse:s.contraryQuote||'Contrary evidence missing.'}]});}
 return [main,...related,...extra];
}
export function initialResearchSymbol(rows){
 return [...rows].sort((a,b)=>(b.research?.priority||0)-(a.research?.priority||0)||((b.sources||[]).filter(s=>s.contentRead&&s.subjectConfirmed&&s.eventMatch===true).length-(a.sources||[]).filter(s=>s.contentRead&&s.subjectConfirmed&&s.eventMatch===true).length))[0]?.symbol||null;
}

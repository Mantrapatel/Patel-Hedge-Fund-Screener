// Autonomous, deterministic research workers. These do not call a language model.
import {workflowSources,workflowURL} from './workflow.mjs';
export const RESEARCH_VERSION='evidence-workers-1.1';
const dated=s=>typeof s==='string'&&/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)&&Number.isFinite(Date.parse(s));
export function researchReview(row){
 const sources=workflowSources(row.sources).filter(s=>s.contentRead&&s.subjectConfirmed===true),matched=sources.filter(s=>s.eventMatch===true),original=matched.filter(s=>s.kind==='wire-distributed release'&&!s.priorDisclosureMention&&dated(s.publishedAt)),near=(row.upcoming||[]).filter(x=>x.nearWindow),price=row.price;
 const fail=(row.gates||[]).filter(g=>g.status==='FAIL'),unknown=(row.gates||[]).filter(g=>g.status==='UNKNOWN');
 const findings=[
  {worker:'Identity',status:row.company?'OBSERVED':'MISSING',detail:row.company?'Exchange-directory listing matched. Economic attribution still requires a subject-matched source.':'Listing identity unresolved.',sources:row.company?.listingSource?[row.company.listingSource]:[]},
  {worker:'Disclosure & horizon',status:near.length?'SCHEDULE LOCATED':original.length?'DISCLOSURE LOCATED':'UNRESOLVED',detail:near.length?'Public future schedule found; outcome, exact time and exchange holidays remain unverified.':original.length?'Original release located; completeness of earliest-public search remains unresolved.':'No original matching disclosure or near-term schedule established.',sources:[...original.map(s=>s.url),...near.map(x=>x.url)]},
  {worker:'Business impact',status:original.some(s=>s.hasQuantifiedBusinessFact)?'FACT EXTRACTED':'UNRESOLVED',detail:'Extracted numbers are source claims. Incremental economics, valuation and a remaining 15% move are not inferred from headline keywords.',sources:original.filter(s=>s.hasQuantifiedBusinessFact).map(s=>s.url)},
  {worker:'Opposing evidence',status:sources.some(s=>s.contraryTopic)?'CAVEAT LOCATED':'MISSING',detail:'A source caveat is not a complete contrary thesis. Its relevance and magnitude need review.',sources:sources.filter(s=>s.contraryTopic).map(s=>s.url)},
  {worker:'Market & validation',status:fail.length?'FAILED GATE':'UNVALIDATED',detail:fail.length?fail.map(g=>g.detail).join(' '):'Display prices and bar proxies cannot verify executable fills. Predictive edge not validated.',sources:price?.historySource?[price.historySource]:[]}
 ];
 let stage=!row.company||(!price?.available&&!row.newsRetrieved)?'DATA GAP':fail.length?'FAILED SCREEN':near.length?'NEAR-TERM EVENT':sources.length?'CONTENT READ':row.leads?.length||row.materialLeadCount?'HEADLINE ONLY':'NO ESTABLISHED CATALYST';
 if(!fail.length&&!near.length&&row.upcoming?.length&&sources.length)stage='OUTSIDE HORIZON';
 const factualReady=!!row.company&&price?.available&&typeof price.last==='number'&&Number.isFinite(price.last)&&price.last>0&&dated(price?.quoteAt)&&original.every(s=>Date.parse(s.publishedAt)<=Date.parse(price.quoteAt))&&original.length>0&&matched.some(s=>s.kind==='publisher article'&&s.independentOfPrimary===true&&!original.some(o=>workflowURL(o.url)===workflowURL(s.url)))&&original.some(s=>s.hasQuantifiedBusinessFact)&&matched.some(s=>s.contraryTopic)&&near.length>0;
 if(factualReady&&!fail.length)stage='EVIDENCE READY';
 const blockers=[...new Set([...(unknown.map(g=>g.name)),...(!sources.length?['Read and attribute original evidence']:[]),...(!near.length?['Dated trigger within requested horizon']:[]),'Audited predictive edge after costs'])];
 return {version:RESEARCH_VERSION,stage,factualReady,tradeQualified:false,guaranteed:false,workers:findings,blockers,verifiedGates:(row.gates||[]).filter(g=>g.status==='PASS').length,priority:fail.length?-1:(near.length?100:0)+(factualReady?50:0)+original.length*10+sources.length*2+(row.leads?.length?1:0),meaning:'Evidence readiness is research priority, not a validated stock pick or probability of profit.'};
}
export function attachResearchReview(row){return {...row,research:researchReview(row)};}
export function reviewSummary(rows){const stages={};for(const r of rows){const s=(r.research||researchReview(r)).stage;stages[s]=(stages[s]||0)+1;}return {stages,playable:0,edge:'Predictive edge not validated',workers:5,mode:'Deterministic public-source research; no connected language-model inference.'};}

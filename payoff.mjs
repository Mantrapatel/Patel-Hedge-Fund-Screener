// Deliberately narrow grammar: explicit named parties and cash, never an implied counterparty.
export function paymentTerms(text){
 const party="[A-Z][A-Za-z&'’-]*(?: [A-Z][A-Za-z&'’-]*){0,5}",amount="\\$[0-9][0-9,]*(?:\\.[0-9]+)?(?: (?:million|billion|thousand))?";
 const re=new RegExp("^("+party+") (will pay|paid|will receive|received) "+'(?:(?:a |an )?)'+"(?:("+party+") ("+amount+")|("+amount+")(?: milestone payment| payment)? (?:from|to) ("+party+"))(?: (?:upon|on|following|if|after) (.{3,140}))?$");
 const terms=[];
 for(const sentence of String(text||'').split(/(?<=[.!?])\s+|\n/).slice(0,1500)){
  const s=sentence.trim().replace(/[.!;]$/,'');const m=s.match(re);if(!m||/\b(?:not|unless|except|up to|or|may|could|previously|formerly|cancelled|canceled)\b/i.test(s))continue;
  const [,a,v,b,amt,amt2,b2,condition]=m,receives=/receive/.test(v);
  if(b&&receives||b2&&!(receives?s.includes(' from '):s.includes(' to ')))continue;
  const payer=receives?b2:a,recipient=receives?a:b||b2;
  if(payer===recipient||[payer,recipient].some(n=>!n||/^(The|It|Company|We|They|Under|If|Following|After|On)\b/.test(n)))continue;
  terms.push({payer,recipient,amount:amt||amt2,condition:condition||null,status:['paid','received'].includes(v)?'reported paid':'prospective'});if(terms.length===5)break;
 }
 return terms;
}
const key=x=>String(x||'').toLowerCase().replace(/\b(incorporated|corporation|inc|corp|plc|limited|ltd)\b/g,' ').replace(/[^a-z0-9]+/g,' ').trim();
export function payoffIndex(rows){
 const names=new Map(),out=new Map(),seen=new Set();
 for(const r of rows){if(!r.company||!r.symbol)continue;const k=key(r.name);if(k.length>=4)names.set(k,[...(names.get(k)||[]),r]);}
 for(const r of rows)for(const s of r.sources||[]){
  if(!s.contentRead||!s.subjectConfirmed||s.eventMatch!==true||s.kind!=='wire-distributed release'||!/^https:\/\//.test(s.url||''))continue;
  for(const t of s.paymentTerms||[])for(const [name,side] of [[t.payer,'out'],[t.recipient,'in']]){
   const matches=names.get(key(name));if(matches?.length!==1)continue;
   const sym=matches[0].symbol,id=JSON.stringify([sym,s.url,t]);if(seen.has(id))continue;seen.add(id);
   out.set(sym,[...(out.get(sym)||[]),{...t,side,url:s.url,publishedAt:s.publishedAt,sourceCompany:r.name}]);
  }
 }
 return out;
}
export function impactBrief(row,terms){
 const incoming=terms.some(x=>x.side==='in'),outgoing=terms.some(x=>x.side==='out');
 const label=incoming&&outgoing?'Cash in and cash out':incoming?'Potential cash benefit':outgoing?'Potential cash cost':'Impact unclear';
 const text=terms.slice(0,3).map(t=>t.payer+(t.status==='reported paid'?' reportedly paid ':' would pay ')+t.recipient+' '+t.amount+(t.condition?' after this condition: '+t.condition:'; the precise payment trigger was not identified')+'.');
 const next=(row.upcoming||[]).find(x=>x.nearWindow&&x.date);
 return {label,text:text.length?text:['No explicit payment to or from '+row.name+' was identified in the original releases read for this scan.'],timing:next?'Separately, '+next.kind+' is scheduled for '+next.date+'. Its link to the payment is unverified.':'No dated payment trigger was established for the next four trading sessions.',caveat:outgoing?'A payment costs cash, but the company may receive valuable rights in exchange.':incoming?'The market may already expect the payment. Its net value relative to the company is unverified.':'A headline, company mention or SMA crossing does not identify who receives money.',next:terms.length?'Check the agreement, whether the condition has been met, and how much of the net payment was already expected.':'Find a current agreement naming the payer, recipient, amount and trigger.',stock:'Stock direction unknown. These records do not establish 15% remaining upside.'};
}

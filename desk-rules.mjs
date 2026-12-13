// Transparent filters, not a language model or return predictor.
function emptyDeskRule(){return{tickers:[],sectors:[],terms:[],tickerGroups:[],sectorGroups:[],termGroups:[],recognized:false};}
export function parseDeskRule(input){
 const text=String(input||''),rule=emptyDeskRule();
 if(text.length>300)return rule;
 const clauses=[];let start=0,quoted=false;
 for(let i=0;i<text.length;i++){if(text[i]==='"')quoted=!quoted;else if(!quoted&&(text[i]===','||text[i]===';')){clauses.push(text.slice(start,i));start=i+1;}}
 if(quoted)return rule;clauses.push(text.slice(start));if(!text.trim())return rule;
 const addTerms=values=>{const group=values.map(x=>x.toLowerCase());rule.terms.push(...group);rule.termGroups.push(group);};
 for(const raw of clauses){
  const clause=raw.trim();if(!clause)return emptyDeskRule();
  const phrase=clause.match(/^"([^"\n]{1,80})"$/),fieldPhrase=clause.match(/^term\s*:\s*"([^"\n]{1,80})"$/i);
  if(phrase||fieldPhrase){addTerms([(phrase||fieldPhrase)[1]]);continue;}
  const field=clause.match(/^(sector|ticker|term)\s*:\s*(.+)$/i);if(!field)return emptyDeskRule();
  const key=field[1].toLowerCase(),values=field[2].split('|').map(x=>x.trim());
  if(values.some(x=>!x||x.length>80||/["\n]/.test(x)))return emptyDeskRule();
  if(key==='ticker'&&values.some(x=>!/^[A-Z0-9]+(?:[.-][A-Z0-9]+)*$/i.test(x)))return emptyDeskRule();
  if(key==='term'){addTerms(values);continue;}
  const group=values.map(x=>key==='ticker'?x.toUpperCase():x.toLowerCase());
  if(key==='ticker'){rule.tickers.push(...group);rule.tickerGroups.push(group);}else{rule.sectors.push(...group);rule.sectorGroups.push(group);}
 }
 rule.recognized=true;return rule;
}
// A ticker feed is a discovery source, not proof that every returned story concerns its issuer.
export function deskHeadlineMatches(item,row){
 const title=String(item?.title||''),normal=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' '),text=' '+normal(title)+' ';
 const names=[row?.name,row?.company?.name].map(normal).filter(x=>x.length>=5);
 if(names.some(name=>text.includes(' '+name+' ')))return true;
 const symbol=String(row?.symbol||'');if(!/^[A-Z][A-Z0-9.\-]{0,11}$/.test(symbol))return false;
 const escaped=symbol.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 return new RegExp('\\(\\s*(?:(?:NYSE|NASDAQ|NYSE AMERICAN)\\s*[:：]\\s*)?'+escaped+'\\s*\\)').test(title);
}
export function deskCompanyMentions(item,rows){return rows.filter(r=>deskHeadlineMatches(item,r)).slice(0,8);}
export function deskMatches(item,rule,rows){const mentions=item.companySymbol?rows.filter(r=>r.symbol===item.companySymbol):deskCompanyMentions(item,rows),text=item.title.toLowerCase(),tickerGroups=rule.tickerGroups?.length?rule.tickerGroups:(rule.tickers?.length?[rule.tickers]:[]),sectorGroups=rule.sectorGroups?.length?rule.sectorGroups:(rule.sectors?.length?[rule.sectors]:[]),termGroups=rule.termGroups?.length?rule.termGroups:(rule.terms?.length?[rule.terms]:[]);return tickerGroups.every(group=>mentions.some(r=>group.includes(r.symbol)))&&sectorGroups.every(group=>mentions.some(r=>group.some(s=>(r.sector||'').toLowerCase().includes(s))))&&termGroups.every(group=>group.some(t=>text.includes(t)));}
export function deskNewItems(items,seen){return items.filter(x=>!seen.has(x.id)&&x.publishedAt);}

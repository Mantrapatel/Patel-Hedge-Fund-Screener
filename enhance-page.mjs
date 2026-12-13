import fs from 'node:fs';
export function enhancePage(html){
 const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
 const style=`.desk-heading{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap}.eyebrow{font-size:.7rem;letter-spacing:.13em;font-weight:700;color:#216470}.research-desk h2{font-size:1.8rem;margin:5px 0}.desk-tag{border:1px solid #c5d7cc;padding:7px 12px;border-radius:30px;font-size:.75rem}.desk-metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:24px 0}.desk-metrics>div{border-left:3px solid #a9bb80;padding:12px;background:#f5f7f5}.desk-metrics strong,.desk-metrics span,.desk-metrics small{display:block}.desk-metrics strong{font-size:1.55rem}.desk-metrics small{color:#536964}.desk-queue,.desk-comparison{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.desk-queue>div,.desk-case{padding:16px;border:1px solid #d5e0db;border-radius:10px;overflow-wrap:anywhere}.desk-queue p{font-size:.82rem}.desk-actions{display:flex;gap:8px}.desk-actions button{font-size:.8rem}.desk-case{background:#f5f7f5}.desk-case h4{margin-bottom:5px}button:disabled{opacity:.5;cursor:not-allowed}@media(max-width:700px){.desk-metrics{grid-template-columns:repeat(2,1fr)}.desk-queue,.desk-comparison{grid-template-columns:1fr}}`;
 const marker='<section class="panel"><h2>Research priorities';
 if(!html.includes(marker))throw Error('Research workbench insertion point missing.');
 const depth='const {auditSourceChronology}=(()=>{'+read('./source-chronology.mjs').replace(/^export /gm,'')+';return {auditSourceChronology};})();\nconst {newsDossier}=(()=>{'+read('./news-depth.mjs').replace(/^import .*\n/gm,'').replace(/^export /gm,'')+';return {newsDossier};})();';
 const sma='const {smaResearchSetup,smaOutcomeEvidence}=(()=>{'+read('./sma-research.mjs').replace(/^export /gm,'')+';return {smaResearchSetup,smaOutcomeEvidence};})();';
 const chain='const {thesisChain}=(()=>{'+read('./thesis-chain.mjs').replace(/^import .*\n/gm,'').replace(/^export /gm,'')+';return {thesisChain};})();';
 const payments='const {payoffIndex,impactBrief}=(()=>{'+read('./payoff.mjs').replace(/^export /gm,'')+';return {payoffIndex,impactBrief};})();';
 const script=payments+'\n'+chain+'\n'+depth+'\n'+sma+'\n'+read('./diligence.mjs').replace(/^export /gm,'')+'\n'+read('./desk-client.js');
 return html.replace('</style>',style+'</style>').replace(marker,read('./desk-template.html')+marker).replace('</body>','<script>\n'+script+'\n</script></body>');
}

import fs from 'node:fs';
import {runScan} from './core.mjs';
const report=await runScan({cacheEnabled:false,emit:e=>{if(e.type==='progress')console.log(e.message);}});
fs.writeFileSync(new URL('../validation-scan.json',import.meta.url),JSON.stringify(report,null,2));
fs.writeFileSync(new URL('../historical-outcome-audit.json',import.meta.url),JSON.stringify(report.validation,null,2));
console.log(JSON.stringify({startedAt:report.startedAt,status:report.status,scope:report.scope,validation:report.validation},null,2));

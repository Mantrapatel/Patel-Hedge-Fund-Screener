import {Collector,safeURL,eventType} from './core.mjs';
import {indexUniverse,indexRow,readRow} from './index-scan.mjs';
import {attachResearchReview} from './research-workers.mjs';
import {buildCaseBrief} from './case-brief.mjs';
import {workflowURL} from './workflow.mjs';
export async function researchExactStory(input,options={}){
 if(!input||typeof input.symbol!=='string'||!/^[A-Z0-9.\-]{1,12}$/.test(input.symbol)||typeof input.url!=='string'||input.url.length>2000||!safeURL(input.url)||!workflowURL(input.url))throw Error('Invalid company/event request.');
 const manifest=await indexUniverse(options),identity=manifest.rows.find(r=>r.symbol===input.symbol);if(!identity?.company)throw Error('Current listing identity unavailable.');
 const c=new Collector({...options,limit:24,maxTime:60000}),fresh=await indexRow(identity,c),story=fresh.headlines.find(h=>workflowURL(h.url)===workflowURL(input.url));
 if(!story)throw Error('This event is absent from the current bounded company feed. Its saved evidence remains unchanged; no different catalyst was substituted.');
 const lead={...story,company:identity.company,type:eventType(story.title)||'unclassified'};
 // Limit catalyst attempts to exactly the requested observed lead. No second event fallback.
 const scoped={...fresh,catalyst:lead,leads:[lead],sources:[],upcoming:[],disclosure:null};
 const row=attachResearchReview(await readRow(scoped,c));if(workflowURL(row.catalyst?.url)!==workflowURL(story.url))throw Error('Event identity mismatch; response withheld.');row.brief=buildCaseBrief(row);
 return {row,sourceHealth:[...(manifest.sourceHealth||[]),...c.logs],completedAt:new Date(c.clock()).toISOString(),scope:'One current-feed event; existing bounded disclosure, price and contrary-source research. No fallback to a different event.',requests:manifest.requests+c.count};
}

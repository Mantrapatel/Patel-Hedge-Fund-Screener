import {workflowVenue} from "./workflow.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('./workflow-client.js',import.meta.url),'utf8');
const helperStart=source.indexOf('function renderRelationshipEmpty('),helperEnd=source.indexOf('\nfunction sourceStatus(',helperStart);
const renderStart=source.indexOf('function renderCase(){'),renderEnd=source.indexOf('\nasync function refreshExact()',renderStart);
assert.ok(helperStart>=0&&helperEnd>helperStart&&renderStart>=0&&renderEnd>renderStart);

function renderCasePanel(sourcesRead,edges=[]){
 const node=(tag,text='',className='')=>({tag,textContent:String(text??''),className,children:[],append(...items){this.children.push(...items);this.lastChild=this.children.at(-1);},replaceChildren(...items){this.children=[...items];this.lastChild=this.children.at(-1);},setAttribute(key,value){this[key]=value;}});
 const host=node('main'),row={symbol:'FICT',name:'Fictional Industries',catalyst:{title:'Fictional contract',url:'https://issuer.example/contract'},sources:[],headlines:[],verdict:'WATCH',technical:{available:false}};
 const sandbox={workflowVenue,context:{row,key:'FICT|https://issuer.example/contract|fictional contract',reportAt:'2026-11-25T10:00:00Z',reportStatus:'COMPLETE',savedAt:null,origin:'Selected news item',followReport:false,message:'',messageType:null},requestBusy:false,activeRefresh:null,revision:1,saved:[],R:{completedAt:'2026-11-25T10:00:00Z',status:'COMPLETE'},$w:()=>host,n:node,section(title){const s=node('section');s.append(node('h4',title));return s;},button(label){return node('button',label);},anchor(label,url){const a=node('a',label);a.href=url;return a;},workflowURL:value=>{try{const url=new URL(value);return url.protocol==='https:'?url.href:null;}catch{return null;}},workflowKey:()=> 'FICT|https://issuer.example/contract|fictional contract',workflowSources:()=>[],workflowState:()=>({label:'Source review pending',tone:'missing',detail:'No source text matched.'}),buildCaseBrief:()=>({headline:'Fictional contract',leadURL:row.catalyst.url,facts:[],timeline:{firstPublic:'UNKNOWN',locatedDisclosure:null,articlePublication:null,trigger:'No dated trigger is verified.'},nextDecisiveEvidence:'Read issuer source',reference:null,reaction:{available:false},hurdle:null,opposing:[],whyNotQualified:['Predictive edge not validated.'],scenarios:[]}),renderNewsDiscovery:()=>null,companyInfluence:()=>({edges,sourcesRead,extracted:edges.length}),drawChart(){},stamp:value=>value||'UNKNOWN',fmt:String,sourceStatus(){return 'UNUSED';},contextMessageClass:()=>'',saveCase(){},refreshExact(){},legacyShow(){},rows:()=>[row],workflowQueue:()=>[]};
 const context=vm.createContext(sandbox);vm.runInContext(source.slice(helperStart,helperEnd)+'\n'+source.slice(renderStart,renderEnd)+'\nrenderCase();',context);
 const flatten=(item)=>[item,...(item?.children||[]).flatMap(flatten)];return flatten(host);
}

test('empty exposure state is a plain status, not a fabricated relationship map',()=>{
 for(const sourceCount of [0,2]){const nodes=renderCasePanel(sourceCount),text=nodes.map(node=>node.textContent).join(' ');assert.ok(nodes.some(node=>node.className==='wf-link-empty-state'));assert.ok(!nodes.some(node=>['wf-link-map','wf-link-node','wf-link-arrow'].includes(node.className)));assert.doesNotMatch(text,/Beneficiary \/ loser unassigned|→|\?/);if(sourceCount)assert.match(text,/No source-backed relationship path tied to this issuer/);else assert.match(text,/waiting for matched source text/);}
 const readText=renderCasePanel(2).map(node=>node.textContent).join(' ');assert.match(readText,/no explicit relationship path tied to this issuer/);assert.match(readText,/does not establish that the company has no exposure/);
 const edge={from:'Fictional Industries',condition:'supplier relationship',to:'Fictional Components',sourceQuote:'We supply the company.',mechanism:'Potential supply interruption.',needs:'Contract confirmation.',adverse:'The customer may change supplier.',timing:'Contract term unknown.',identity:'Unverified entity match.',url:'https://issuer.example/source'},edgeNodes=renderCasePanel(1,[edge]);assert.ok(edgeNodes.some(node=>node.className==='wf-link-map'));assert.ok(edgeNodes.some(node=>node.href==='https://issuer.example/source'));assert.ok(!edgeNodes.some(node=>node.className==='wf-link-empty-state'));
});

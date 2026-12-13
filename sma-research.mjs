// Fixed research-triage rules. No calibrated edge or verdict override.
export function smaResearchSetup(row,asOf){
 const t=row.technical,p=row.price,now=Date.parse(asOf),session=Date.parse(t?.sessionAt);
 if(!t?.available||!Number.isFinite(t.distancePct)||!Number.isFinite(t.slope)||!Number.isFinite(session)||!Number.isFinite(now)||session>now||now-session>4*86400000)return {priority:0,state:'UNAVAILABLE / STALE',reason:'Comparable recent completed-session SMA inputs are required.',qualified:false};
 const cross=['CROSS ABOVE','CROSS BELOW'].includes(t.state),aligned=t.state==='CROSS ABOVE'?t.slope>0:t.state==='CROSS BELOW'?t.slope<0:false,near=Math.abs(t.distancePct)<=.5,extended=Math.abs(t.distancePct)>=3;
 const label=cross?(t.state==='CROSS ABOVE'?'UPWARD CROSS':'DOWNWARD CROSS')+(aligned?' · SLOPE ALIGNED':' · SLOPE OPPOSED / FLAT'):t.state==='TOUCH'?'EXACT TOUCH':near?'WITHIN 0.5% OF SMA5':extended?'EXTENDED ≥3% FROM SMA5':t.state;
 const trigger=t.state==='CROSS ABOVE'?'Next completed close must stay above its recomputed SMA5; inspect volume and event evidence.':t.state==='CROSS BELOW'?'Watch for continuation below SMA5 versus a reclaim above it. A downward cross is not an upside trigger.':'A completed close on the opposite side of its contemporaneous SMA5 is needed to establish a crossing.';
 return {priority:cross?(aligned?3:2):near?1:0,state:label,reason:trigger,slope:t.slope,distancePct:t.distancePct,sessionAt:t.sessionAt,quoteProvisional:t.quoteComparison||null,extended,qualified:false,method:'Priority is a fixed research heuristic: aligned crossings, other crossings, then proximity within 0.5%. A 3% distance flag warns of extension. These thresholds have not been optimized or validated.'};
}
export function smaOutcomeEvidence(rows){
 const median=v=>{const a=[...v].sort((a,b)=>a-b),m=Math.floor(a.length/2);return a.length?(a.length%2?a[m]:(a[m-1]+a[m])/2):null;};
 return ['CROSS ABOVE','CROSS BELOW'].map(direction=>({direction,horizons:[3,4].map(h=>{const samples=rows.flatMap(row=>(row.technical?.samples||[]).filter(s=>s.direction===direction).map(s=>s.horizons?.find(x=>x.sessions===h)?.net25bpsPct)).filter(v=>typeof v==='number'&&Number.isFinite(v));return {sessions:h,n:samples.length,medianNetPct:median(samples),positive:samples.filter(v=>v>0).length,nonPositive:samples.filter(v=>v<=0).length,closedAt15:samples.filter(v=>v>=15).length};}),validatedEdge:false}));
}

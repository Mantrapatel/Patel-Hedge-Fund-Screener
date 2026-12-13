import test from 'node:test';import assert from 'node:assert/strict';
import {DESK_SOURCES,parseDeskFeed,parseDeskCalendar,deskTime,dedupeDesk,deskURL,collectDesk,deskBrief} from './desk.mjs';
import {parseDeskRule,deskMatches,deskNewItems,deskHeadlineMatches,deskCompanyMentions} from './desk-rules.mjs';
const s=DESK_SOURCES[0],at='2026-11-03T12:00:00Z';
const rss='<rss><channel><item><title>Fictional Corp revenue</title><link>https://example.com/a</link><pubDate>Tue, 03 Nov 2026 12:00:00 GMT</pubDate></item></channel></rss>';
test('RSS retains publication vs retrieval and does not claim article read',()=>{const r=parseDeskFeed(rss,s,'2026-11-03T13:00:00Z')[0];assert.equal(r.publishedAt,'2026-11-03T12:00:00.000Z');assert.equal(r.contentRead,false);assert.notEqual(r.publishedAt,r.retrievedAt);});
test('RSS publisher feed text is sanitized, bounded, and remains distinct from article-read evidence',()=>{const xml=rss.replace('</item>',"<description><![CDATA[<p>Revenue rose &#36;2m &amp; margins improved.</p><script>alert(1)</script><style>.x{display:none}</style>]]></description></item>"),r=parseDeskFeed(xml,s,at)[0];assert.equal(r.feedText,'Revenue rose $2m & margins improved.');assert.equal(r.contentRead,false);const long=rss.replace('</item>',`<description>${'x'.repeat(1300)}</description></item>`);assert.equal(parseDeskFeed(long,s,at)[0].feedText.length,1200);assert.equal(parseDeskFeed(rss,s,at)[0].feedText,null);});
test('Atom SEC updated timestamp and alternate link',()=>{const r=parseDeskFeed('<feed><entry><title>4 - Fictional</title><link rel="self" href="https://example.com/self"/><link rel="alternate" href="https://example.com/filing"/><updated>2026-11-03T08:00:00-05:00</updated></entry></feed>',s,at)[0];assert.equal(r.url,'https://example.com/filing');assert.equal(r.publishedAt,'2026-11-03T13:00:00.000Z');});
test('Atom summary markup and named entities become plain feed text',()=>{const r=parseDeskFeed('<feed><entry><title>Fictional filing</title><link href="https://example.com/filing"/><summary type="html">&lt;p&gt;Board&apos;s update &mdash; complete&lt;/p&gt;</summary></entry></feed>',s,at)[0];assert.equal(r.feedText,"Board's update — complete");assert.equal(r.contentRead,false);});
test('RSS content:encoded fills missing description and summary, sanitized as feed text',()=>{const xml=rss.replace('</item>',"<content:encoded><![CDATA[<p>Publisher details &amp; outlook.</p><script>ignore()</script>]]></content:encoded></item>"),r=parseDeskFeed(xml,s,at)[0];assert.equal(r.feedText,'Publisher details & outlook.');assert.equal(r.contentRead,false);assert.equal(r.kind,'Feed metadata only');});
test('Atom inline content is fallback after description, summary and RSS extension fields; external content src is not read',()=>{const base='<feed><entry><title>Fictional filing</title><link href="https://example.com/filing"/>',inline=parseDeskFeed(base+'<content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Inline Atom details.</p></div></content></entry></feed>',s,at)[0],priority=parseDeskFeed(base+'<summary>Short summary.</summary><content type="text">Longer inline text.</content></entry></feed>',s,at)[0],external=parseDeskFeed(base+'<content src="https://example.com/article" type="text"/></entry></feed>',s,at)[0];assert.equal(inline.feedText,'Inline Atom details.');assert.equal(priority.feedText,'Short summary.');assert.equal(external.feedText,null);for(const row of [inline,priority,external])assert.equal(row.contentRead,false);});
test('unsafe feed URLs rejected, HTML kept as inert text',()=>{assert.equal(parseDeskFeed(rss.replace('https://example.com/a','javascript:alert(1)'),s,at).length,0);const r=parseDeskFeed(rss.replace('Fictional Corp revenue','&lt;img src=x onerror=alert(1)&gt;'),s,at)[0];assert.ok(r.title.includes('<img'));assert.equal(deskURL('https://user:pass@example.com'),null);});
test('missing timezone remains unknown',()=>assert.equal(deskTime('2026-11-03T12:00:00'),null));
test('challenge HTML is not a successful empty feed',()=>assert.throws(()=>parseDeskFeed('<html>Access denied</html>',s,at)));
const ics='BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Jobs\nDTSTART;TZID=America/New_York:20261106T083000\nEND:VEVENT\nBEGIN:VEVENT\nSUMMARY:Other release\nDTSTART;TZID=America/New_York:20261106T083000\nEND:VEVENT\nEND:VCALENDAR';
test('calendar preserves source timezone without fabricating UTC',()=>{const r=parseDeskCalendar(ics,DESK_SOURCES[5],at)[0];assert.equal(r.timezone,'America/New_York');assert.equal(r.scheduledAt,null);assert.equal(r.scheduledLocal,'2026-11-06 08:30:00');});
test('same-day calendar releases are not collapsed',()=>assert.equal(dedupeDesk(parseDeskCalendar(ics,DESK_SOURCES[5],at)).length,2));
test('duplicate news URLs collapse across categories',()=>{const a=parseDeskFeed(rss,s,at)[0];assert.equal(dedupeDesk([a,{...a,category:'Filings'}]).length,1);});
test('unknown calendar timezone is explicit',()=>assert.equal(parseDeskCalendar(ics.replaceAll(';TZID=America/New_York',''),DESK_SOURCES[5],at)[0].timezone,'UNKNOWN'));
test('transparent rules combine groups with AND and terms with OR',()=>{const r=parseDeskRule('sector:energy; ticker:FAKE; term:guidance|earnings');assert.equal(r.recognized,true);const rows=[{symbol:'FAKE',name:'Fictional Energy',sector:'Energy'}];assert.equal(deskMatches({title:'Fictional Energy guidance raised'},r,rows),true);assert.equal(deskMatches({title:'Fictional Energy production'},r,rows),false);assert.equal(deskMatches({title:'Unrelated Energy earnings'},r,rows),false);});
test('rule parser rejects every unknown or incomplete clause instead of applying a partial filter',()=>{for(const value of ['term:guidance; nonsense','term:guidance; bogus:thing','sector:energy;;term:guidance','ticker:AAPL|','"unfinished phrase','ticker:AAPL trailing text','term:guidance, bogus:topic'])assert.equal(parseDeskRule(value).recognized,false,value);for(const value of ['sector:energy; term:guidance|earnings','"merger, acquisition"; ticker:BRK.B','term:"guidance cut"'])assert.equal(parseDeskRule(value).recognized,true,value);});
test('repeated clauses require AND across groups while alternatives remain OR within each group',()=>{const rule=parseDeskRule('term:earnings|revenue; term:guidance|outlook');assert.deepEqual(rule.termGroups,[['earnings','revenue'],['guidance','outlook']]);assert.equal(deskMatches({title:'Acme guidance update'},rule,[]),false);assert.equal(deskMatches({title:'Acme earnings update'},rule,[]),false);assert.equal(deskMatches({title:'Acme revenue and guidance update'},rule,[]),true);assert.equal(deskMatches({title:'Acme earnings and outlook update'},rule,[]),true);});
test('scan-attributed company works with ticker filter even without headline full name',()=>assert.equal(deskMatches({title:'Results reported',companySymbol:'FAKE'},parseDeskRule('ticker:FAKE'),[{symbol:'FAKE',name:'Fictional Energy'}]),true));
test('unrecognized prose is not secretly converted into AI rules',()=>assert.equal(parseDeskRule('Find guaranteed winners tomorrow').recognized,false));
test('new-observation alerts omit already seen and unknown-time items',()=>{assert.deepEqual(deskNewItems([{id:'a',publishedAt:at},{id:'b',publishedAt:null},{id:'c',publishedAt:at}],new Set(['a'])).map(x=>x.id),['c']);});
test('Form 4 lead is not called buying',()=>assert.match(deskBrief({category:'Insiders',title:'4 filing'}),/not proof/));
test('all provider failures report INCOMPLETE and stop at fixed budget',async()=>{let n=0;const r=await collectDesk({cache:false,fetcher:async()=>{n++;return new Response('no',{status:403});}});assert.equal(r.status,'INCOMPLETE');assert.equal(n,6);assert.equal(r.items.length,0);assert.ok(r.health.every(x=>x.status==='UNAVAILABLE'));});
test('rate limiting is not retried or hidden',async()=>{let n=0;const r=await collectDesk({cache:false,fetcher:async()=>{n++;return new Response('no',{status:429});}});assert.equal(n,6);assert.match(r.health[0].detail,/Rate limited/);});
test('partial fetch failure preserves successful source data',async()=>{const r=await collectDesk({cache:false,fetcher:async url=>new Response(url===s.url?rss:'no',{status:url===s.url?200:503})});assert.equal(r.status,'PARTIAL');assert.equal(r.items.length,1);});
test('redirects are not followed',async()=>{const r=await collectDesk({cache:false,fetcher:async(u,o)=>{assert.equal(o.redirect,'manual');return new Response(null,{status:302,headers:{location:'http://127.0.0.1'}});}});assert.equal(r.status,'INCOMPLETE');});
test('successful reports cached without relabeling retrieval time',async()=>{let n=0;const f=async u=>{n++;return new Response(u.includes('bls.ics')?ics:rss);};const a=await collectDesk({fetcher:f,now:()=>2000000000000});const b=await collectDesk({fetcher:f,now:()=>2000000000100});assert.equal(n,6);assert.equal(b.cacheHit,true);assert.equal(a.completedAt,b.completedAt);});

test('corporate does not trigger macro-rate analysis',()=>assert.match(deskBrief({category:'Equities',title:'Fictional corporate acquisition'}),/Discovery lead/));
test('ownership dedup retains insider classification',()=>assert.equal(dedupeDesk([{url:'https://example.com/a',category:'Filings'},{url:'https://example.com/a',category:'Insiders'}])[0].category,'Insiders'));

test('transient partial feed failure is retried only after one minute, without losing successful sources',async()=>{
 let time=2100000000000,calls=0,fail=true;
 const fetcher=async url=>{calls++;if(url===s.url&&fail)return new Response('',{status:404});return new Response(url.includes('bls.ics')?ics:rss,{status:200});};
 const first=await collectDesk({fetcher,now:()=>time});assert.equal(first.status,'PARTIAL');assert.equal(calls,6);
 fail=false;time+=59999;const cached=await collectDesk({fetcher,now:()=>time});assert.equal(cached.status,'PARTIAL');assert.equal(cached.cacheHit,true);assert.equal(calls,6);
 time+=2;const recovered=await collectDesk({fetcher,now:()=>time});assert.equal(recovered.status,'COMPLETE');assert.equal(recovered.cacheHit,false);assert.equal(calls,12);
});
test('a rate-limited provider keeps the five-minute pause even when other feeds succeed',async()=>{
 let time=2200000000000,calls=0;const fetcher=async url=>{calls++;return new Response(url===s.url?'':url.includes('bls.ics')?ics:rss,{status:url===s.url?429:200});};
 const first=await collectDesk({fetcher,now:()=>time});assert.equal(first.status,'PARTIAL');time+=61000;
 const cached=await collectDesk({fetcher,now:()=>time});assert.equal(cached.cacheHit,true);assert.equal(calls,6);
});


test('company feed attribution requires a complete issuer name or explicit ticker, not a shared word',()=>{
 const row={symbol:'SO',name:'Southern Company',company:{name:'Southern Company Common Stock'}};
 const unrelated={title:'CMA proposes accepting Co-op’s remedies over Southern Co-op acquisition'};
 assert.equal(deskHeadlineMatches(unrelated,row),false);assert.equal(deskCompanyMentions(unrelated,[row]).length,0);
 assert.equal(deskHeadlineMatches({title:'Southern Company announces quarterly results'},row),true);
 assert.equal(deskHeadlineMatches({title:'Utility updates results (NYSE: SO)'},row),true);
 assert.equal(deskHeadlineMatches({title:'Utility reports SO earnings'},row),false);
 assert.equal(deskHeadlineMatches({title:'Southern CompanyX announces results'},row),false);
});

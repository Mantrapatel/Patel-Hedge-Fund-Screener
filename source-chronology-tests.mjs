// FICTIONAL deterministic fixtures. Never loaded into the live product.
import test from 'node:test';
import assert from 'node:assert/strict';
import {auditSourceChronology} from './source-chronology.mjs';
const asOf='2026-11-06T12:00:00Z';
const source={url:'https://example.test/event',publishedAt:'2026-11-05T10:00:00Z',retrievedAt:'2026-11-05T11:00:00Z',contentRead:true,subjectConfirmed:true,eventMatch:true};
const audit=(patch={},options={asOf})=>auditSourceChronology([{...source,...patch}],options);
const codes=result=>result.rows[0].issues.map(issue=>issue.code);

test('Valid timeline exposes scoped eligibility and explicit limitations',()=>{
 const r=audit();
 assert.equal(r.status,'CONSISTENT');
 assert.equal(r.rows[0].eligibleForChronologySupportedEventEvidence,true);
 assert.deepEqual(r.counts,{sources:1,consistent:1,incomplete:0,issuesFound:0,issues:0,eligibleForChronologySupportedEventEvidence:1});
 assert.equal(r.futureCheckPerformed,true);
 assert.match(r.statement,/Chronology consistency is not verified freshness/);
 assert.match(r.statement,/does not establish first disclosure or an informational edge/);
 assert.equal('verified' in r.rows[0],false);
});
test('Offsets compare instants rather than strings, including across calendar days',()=>{
 assert.equal(audit({publishedAt:'2026-11-05T12:00:00+02:00',retrievedAt:'2026-11-05T06:00:00-05:00'}).status,'CONSISTENT');
 assert.equal(audit({publishedAt:'2026-11-06T00:30:00+14:00',retrievedAt:'2026-11-05T11:00:00Z'}).status,'CONSISTENT');
 assert(codes(audit({publishedAt:'2026-11-05T09:00:00-03:00'})).includes('PUBLICATION_AFTER_RETRIEVAL'));
});
test('Reject unzoned timestamps, non-string dates and loose formats',()=>{
 for(const value of ['2026-11-05T10:00:00','2026-11-05','Thu, 05 Nov 2026 10:00:00 GMT',123,new Date(asOf),' 2026-11-05T10:00:00Z','2026-11-05T10:00Z','2026-11-05T10:00:00-00:00']){
  for(const field of ['publishedAt','retrievedAt','checkedAt']){
   const r=audit({[field]:value});
   assert.equal(r.status,'ISSUES FOUND',String(value));
   assert.equal(r.rows[0].eligibleForChronologySupportedEventEvidence,false);
   assert(r.rows[0].issues.some(issue=>issue.severity==='invalid'));
  }
 }
});
test('Reject calendar rollover, bad leap days, invalid clocks and offsets',()=>{
 for(const value of ['2026-02-29T10:00:00Z','2026-04-31T10:00:00Z','1900-02-29T10:00:00Z','2026-00-05T10:00:00Z','2026-13-05T10:00:00Z','2026-11-00T10:00:00Z','2026-11-05T24:00:00Z','2026-11-05T10:60:00Z','2026-11-05T10:00:60Z','2026-11-05T10:00:00+24:00','2026-11-05T10:00:00+01:60'])assert(codes(audit({publishedAt:value})).includes('INVALID_PUBLISHED_AT'),value);
 for(const publishedAt of ['2024-02-29T10:00:00Z','2000-02-29T10:00:00Z','2026-11-05T10:00:00.123Z'])assert.equal(audit({publishedAt}).status,'CONSISTENT');
});
test('Cached old retrieval stays original, without inventing freshness',()=>{
 const r=audit({publishedAt:'2020-01-01T00:00:00Z',retrievedAt:'2020-01-02T00:00:00Z',retrievedFromCache:true,checkedAt:asOf});
 assert.equal(r.status,'CONSISTENT');
 assert.equal(r.rows[0].retrievedAt,'2020-01-02T00:00:00Z');
 assert.match(r.statement,/not verified freshness/);
});
test('Reversed clocks and missing or invalid cache checks block eligibility',()=>{
 assert(codes(audit({publishedAt:'2026-11-05T12:00:00Z'})).includes('PUBLICATION_AFTER_RETRIEVAL'));
 assert(codes(audit({retrievedFromCache:true,checkedAt:'2026-11-05T10:30:00Z'})).includes('CACHE_CHECK_BEFORE_RETRIEVAL'));
 const r=audit({retrievedFromCache:true});
 assert.equal(r.status,'INCOMPLETE');
 assert.deepEqual(codes(r),['MISSING_CHECKED_AT']);
 assert.equal(r.rows[0].eligibleForChronologySupportedEventEvidence,false);
 assert(codes(audit({retrievedFromCache:true,checkedAt:'bad'})).includes('INVALID_CHECKED_AT'));
 assert.equal(audit({retrievedFromCache:true,checkedAt:source.retrievedAt}).status,'CONSISTENT');
});
test('Future checks cover all dates only against valid explicit asOf',()=>{
 const future='2099-01-01T00:00:00Z';
 for(const [field,code] of [['publishedAt','PUBLISHED_AFTER_AS_OF'],['retrievedAt','RETRIEVED_AFTER_AS_OF'],['checkedAt','CHECKED_AFTER_AS_OF']])assert(codes(audit({[field]:future})).includes(code));
 const inputs=[{...source,publishedAt:future,retrievedAt:future,checkedAt:future}];
 const r=auditSourceChronology(inputs);
 assert.equal(r.status,'CONSISTENT');
 assert.equal(r.futureCheckPerformed,false);
 assert.equal(auditSourceChronology(inputs,{}).status,'CONSISTENT');
 assert.equal(audit({publishedAt:asOf,retrievedAt:asOf,checkedAt:asOf}).status,'CONSISTENT');
});
test('Invalid explicit asOf fails closed, even with empty sources',()=>{
 for(const value of [undefined,null,'','bad','2026-11-06T12:00:00','2026-02-30T12:00:00Z',0]){
  const r=audit({}, {asOf:value});
  assert.equal(r.status,'ISSUES FOUND');
  assert.equal(r.futureCheckPerformed,false);
  assert(codes(r).includes('INVALID_AS_OF'));
  assert.equal(r.rows[0].eligibleForChronologySupportedEventEvidence,false);
  assert.equal(r.counts.issues,1);
  assert.equal(auditSourceChronology([],{asOf:value}).status,'ISSUES FOUND');
 }
});
test('Missing timestamps are incomplete, not silently consistent',()=>{
 for(const value of [undefined,null,'']){
  const r=audit({publishedAt:value,retrievedAt:value});
  assert.equal(r.status,'INCOMPLETE');
  assert.deepEqual(codes(r),['MISSING_PUBLISHED_AT','MISSING_RETRIEVED_AT']);
 }
 assert.equal(auditSourceChronology([]).status,'INCOMPLETE');
 assert.equal(auditSourceChronology([null,undefined,{}]).counts.incomplete,3);
 assert.throws(()=>auditSourceChronology(null),TypeError);
});
test('Unread, unconfirmed and context sources are not eligible despite consistent chronology',()=>{
 for(const patch of [{contentRead:false},{contentRead:undefined},{contentRead:'true'},{subjectConfirmed:false},{subjectConfirmed:1},{eventMatch:false}]){
  const r=audit(patch);
  assert.equal(r.status,'CONSISTENT');
  assert.equal(r.rows[0].eligibleForChronologySupportedEventEvidence,false);
  assert(r.rows[0].eligibilityReasons.length>0);
 }
 assert.equal(audit({eventMatch:undefined}).rows[0].eligibleForChronologySupportedEventEvidence,false);
});
test('Mixed-source counts and status precedence are deterministic',()=>{
 const r=auditSourceChronology([source,{...source,publishedAt:null},{...source,retrievedAt:'bad'}],{asOf});
 assert.equal(r.status,'ISSUES FOUND');
 assert.deepEqual(r.counts,{sources:3,consistent:1,incomplete:1,issuesFound:1,issues:2,eligibleForChronologySupportedEventEvidence:1});
 for(const row of r.rows)for(const issue of row.issues)assert.equal(typeof issue.explanation,'string');
});
test('Audit does not mutate frozen inputs or consult the wall clock',()=>{
 const inputs=Object.freeze([Object.freeze({...source})]),options=Object.freeze({asOf});
 const originalNow=Date.now;
 Date.now=()=>{throw Error('Wall clock forbidden');};
 try{assert.deepEqual(auditSourceChronology(inputs,options),auditSourceChronology(inputs,options));assert.equal(auditSourceChronology(inputs).status,'CONSISTENT');}
 finally{Date.now=originalNow;}
});

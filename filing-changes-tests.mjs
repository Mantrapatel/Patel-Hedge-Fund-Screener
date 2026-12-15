import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";

const ctx = {};
vm.runInNewContext(fs.readFileSync("docs/filing-changes.js","utf8"),ctx);
const {filingIndex,filingChanges} = ctx;
const filing = {
  form:"8-K", at:"2026-01-02",
  url:"https://www.sec.gov/Archives/edgar/data/123/000000098726000001/0000000987-26-000001-index.htm"
};
const make = (filings,issuer="000123") => ({symbol:"TEST",issuer,filings});
const snapshot = (...rows) => ({rows,sources:{filings:{}}});
const diff = (a,b) => filingChanges(snapshot(a),snapshot(b),[a],[b]);

test("Filing keys allow a separate submitting agent and reject issuer or accession mismatches",()=>{
  assert.equal(filingIndex(make([filing])).get("0000000987-26-000001").cik,"123");
  for (const url of [
    filing.url.replace("/123/","/124/"),filing.url.replace("01-index","02-index"),
    filing.url.replace("www.sec.gov","example.org"),filing.url+"?extra",filing.url+"\n"
  ]) assert.throws(()=>filingIndex(make([{...filing,url}])));
  for (const at of ["2026-02-30","2026-01-02T02:00Z","2099-01-01",null])
    assert.throws(()=>filingIndex(make([{...filing,at}])));
  assert.throws(()=>filingIndex(make([filing,filing])));
});
test("Same accession with new metadata stays one item and URL padding is immaterial",()=>{
  const a = make([filing]);
  const padded = {...filing,url:filing.url.replace("/123/","/000123/")};
  assert.equal(diff(a,make([padded])).length,0);
  const items=diff(a,make([{...padded,form:"8-K/A"}],"123"));
  assert.equal(items.length,1);
  assert.equal(items[0].status,"Metadata changed");
  assert.equal(items[0].previous.form,"8-K");
});
test("Compare eligible listings in either screen and withhold unavailable feeds and ambiguous issuers",()=>{
  const a = make([filing]), b=make([]);
  assert.equal(filingChanges(snapshot(a),snapshot(b),[a],[])[0].status,"Baseline only");
  assert.equal(filingChanges(snapshot(b),snapshot(a),[],[a])[0].status,"Loaded only");
  assert.equal(filingChanges(snapshot(b),snapshot(a),[],[]).length,0);
  assert.equal(diff(a,make([],"777")).length,0);
  assert.equal(filingChanges(snapshot(a),{rows:[b],sources:{}},[a],[b]),null);
});
test("Real daily edition has unique accession keys per listing and no self-differences",()=>{
  const data=JSON.parse(fs.readFileSync("docs/daily.json","utf8"));
  for (const r of data.rows) assert.equal(filingIndex(r).size,r.filings.length);
  const result=filingChanges(data,data,data.rows,data.rows);
  if (data.sources.filings) assert.equal(result.length,0);
  else assert.equal(result,null);
});

test("Local submissions match issuer and accession, including third-party filers",()=>{
  const row = make([filing]);
  const key = "0000000987-26-000001";
  function check(changes={},cik="0000000123") {
    return ctx.compareSubmissions(row,{cik,filings:{recent:{
      accessionNumber:[key],form:["8-K"],filingDate:["2026-01-01"],...changes
    }}})[0];
  }
  assert.equal(check().state,"same");
  assert.equal(check({form:["8-K/A"]}).state,"different");
  assert.equal(check({accessionNumber:[key.replace(/1$/,"2")]}).state,"missing");
  assert.throws(()=>check({},"987"));
  for (const invalid of [{form:[]},{form:[null]},{filingDate:["2026-02-30"]},
    {filingDate:["2099-01-01"]},{accessionNumber:[key,key],form:["8-K","8-K"],
      filingDate:["2026-01-01","2026-01-01"]}]) assert.throws(()=>check(invalid));
});

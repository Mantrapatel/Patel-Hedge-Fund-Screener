import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root=path.dirname(fileURLToPath(import.meta.url));

test('built Worker classifies scan errors at the actual API route',async()=>{
 execFileSync(process.execPath,['build.mjs'],{cwd:root,stdio:'ignore'});
 const built=await import(pathToFileURL(path.join(root,'dist/server/index.js')).href+'?test='+Date.now());
 const request=body=>new Request('https://hedge.example/api/index/batch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const invalid=await built.default.fetch(request({session:null,offset:0,phase:'discover',blocked:[]}),{});
 assert.equal(invalid.status,400);assert.deepEqual(await invalid.json(),{error:'Invalid batch.',code:'invalid_batch'});
 const expired=await built.default.fetch(request({session:'no-such-session',offset:0,phase:'discover',blocked:[]}),{});
 assert.equal(expired.status,410);assert.deepEqual(await expired.json(),{error:'Scan session expired. Start a new scan; collected results remain partial.',code:'session_expired'});
});

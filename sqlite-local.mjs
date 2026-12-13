// Development/test adapter only. Production uses Sites D1 and generated migrations.
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
export function localDatabase(path=':memory:'){
 const db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys = ON');for(const file of fs.readdirSync(new URL('./drizzle/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())for(const sql of fs.readFileSync(new URL('./drizzle/'+file,import.meta.url),'utf8').split('--> statement-breakpoint').filter(x=>x.trim()))db.exec(sql.replace('CREATE TABLE ','CREATE TABLE IF NOT EXISTS ').replace('CREATE INDEX ','CREATE INDEX IF NOT EXISTS '));
 const prepare=sql=>{const s=db.prepare(sql);const wrap=values=>({bind:(...v)=>wrap(v),all:async()=>({results:s.all(...values)}),run:async()=>s.run(...values)});return wrap([]);};
 return {prepare,batch:async statements=>{db.exec('BEGIN');try{const results=[];for(const s of statements)results.push(await s.run());db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e;}},close:()=>db.close()};
}

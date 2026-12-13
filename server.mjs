import http from 'node:http';
import {handle} from './worker.mjs';
import fs from 'node:fs';
import {localDatabase} from './sqlite-local.mjs';
fs.mkdirSync(new URL('./.sites-runtime/',import.meta.url),{recursive:true});
const DB=localDatabase(new URL('./.sites-runtime/audit.sqlite',import.meta.url).pathname);
const port=Number(process.env.PORT||8787);
const server=http.createServer(async(req,res)=>{try{const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>4096){res.writeHead(413);res.end('Body too large');return;}chunks.push(chunk);}const body=Buffer.concat(chunks);const request=new Request('http://127.0.0.1:'+port+req.url,{method:req.method,headers:req.headers,...(body.length?{body}:{}),duplex:'half'});const response=await handle(request,{DB});res.writeHead(response.status,Object.fromEntries(response.headers));if(response.body)for await(const chunk of response.body){if(res.destroyed)break;res.write(chunk);}res.end();}catch(e){if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:String(e.message)}));}});
server.listen(port,'127.0.0.1',()=>console.log('Hedge connected research: http://127.0.0.1:'+port));

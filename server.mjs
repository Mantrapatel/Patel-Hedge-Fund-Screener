import http from 'node:http';
import {handle} from './worker.mjs';
import fs from 'node:fs';
import {localDatabase} from './sqlite-local.mjs';

const port = Number(process.env.PORT || 8787);
const hosted = process.env.RENDER === 'true';
const host = hosted ? '0.0.0.0' : '127.0.0.1';
const origin = hosted ? new URL(process.env.RENDER_EXTERNAL_URL).origin : 'http://127.0.0.1:' + port;
fs.mkdirSync(new URL('./.sites-runtime/', import.meta.url), {recursive:true});
const DB = localDatabase(new URL('./.sites-runtime/audit.sqlite', import.meta.url).pathname);

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4096) {
        res.writeHead(413);
        res.end('Body too large');
        return;
      }
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const request = new Request(origin + req.url, {
      method:req.method, headers:req.headers, ...(body.length ? {body} : {}), duplex:'half'
    });
    const response = await handle(request, {DB, temporaryStorage:hosted});
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) for await (const chunk of response.body) {
      if (res.destroyed) break;
      res.write(chunk);
    }
    res.end();
  } catch {
    if (!res.headersSent) res.writeHead(500, {'Content-Type':'application/json'});
    res.end(JSON.stringify({error:'Request failed'}));
  }
});
server.listen(port, host, () => console.log('Patel Research Universe listening on ' + origin));

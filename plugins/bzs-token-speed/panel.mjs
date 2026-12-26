import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {sessionId} from './store.mjs';
import {snapshot} from './service.mjs';

const id = sessionId(process.argv[2]);
await snapshot(id);
const root = '/'+randomBytes(24).toString('hex')+'/';
const html = readFileSync(new URL('panel.html',import.meta.url));
const server = createServer(async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");
  if (req.method !== 'GET' || req.headers.host !== address || ![root,root+'data'].includes(req.url)) {
    res.writeHead(404).end();
    return;
  }
  if (req.url === root) {
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
    return;
  }
  try {
    const data = await snapshot(id);
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(data));
  } catch {res.writeHead(503).end();}
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const address = '127.0.0.1:'+server.address().port;
console.log('http://'+address+root);

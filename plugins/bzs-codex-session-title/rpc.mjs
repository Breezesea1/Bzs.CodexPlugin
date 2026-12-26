import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {isAbsolute} from 'node:path';

const {version} = JSON.parse(readFileSync(new URL('./.codex-plugin/plugin.json',import.meta.url),'utf8'));

export function executable() {
  const bin = process.env.CODEX_APP_RUNTIME_CLI_PATH;
  return bin && isAbsolute(bin) ? bin : process.platform === 'win32' ? 'codex.exe' : 'codex';
}

// One private stdio connection. Never resume a real conversation to rename it.
export async function withServer(fn,{args=[],timeout=20000}={}) {
  const child = spawn(executable(), ['app-server', '--listen', 'stdio://',...args], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending = new Map();
  let sequence = 0;
  let failure;
  function fail(error) {
    failure = error;
    for (const {reject} of pending.values()) reject(error);
    pending.clear();
  }
  child.on('error', fail);
  child.stdin.on('error', fail);
  const closed = new Promise(resolve=>child.once('close',code=>{
    fail(new Error('App Server exited: ' + code));
    resolve();
  }));
  const lines = createInterface({input:child.stdout});
  lines.on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method || !pending.has(msg.id)) return;
    const {resolve,reject} = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  });
  const send = msg => child.stdin.write(JSON.stringify(msg)+'\n');
  function call(method,params={}) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve,reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(method+' timed out'));
      }, timeout);
      pending.set(id, {
        resolve: v => {clearTimeout(timer); resolve(v);},
        reject: e => {clearTimeout(timer); reject(e);},
      });
      send({method,id,params});
    });
  }
  try {
    await call('initialize',{clientInfo:{name:'bzs_headline',title:'Headline',version}});
    send({method:'initialized'});
    return await fn(call);
  } finally {
    child.stdin.end();
    lines.close();
    child.stdout.destroy();
    if (child.exitCode === null) child.kill();
    await closed;
  }
}

export function listModels() {
  // Catalog lookups from the settings server must not start another copy of the plugin.
  return withServer(async rpc=>{
    const result = [];
    let cursor;
    do {
      const page = await rpc('model/list',{cursor});
      for (const m of page.data) result.push({model:m.model,efforts:m.supportedReasoningEfforts.map(s=>s.reasoningEffort)});
      cursor = page.nextCursor;
    } while (cursor);
    return result;
  },{args:['--disable','plugins','--disable','hooks','-c','mcp_servers={}'],timeout:6000});
}

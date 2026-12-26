import {homedir} from 'node:os';
import {join} from 'node:path';
import {readFileSync, readdirSync, statSync} from 'node:fs';

export const home = process.env.CODEX_HOME || join(homedir(),'.codex');
export const directory = join(home,'bzs','tokenpulse');
export const pattern = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
export function sessionId(value = process.env.CODEX_THREAD_ID) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('请明确指定当前 Codex 线程 UUID (session_id)');
  return value;
}
export function timingPath(id) {return join(directory,sessionId(id)+'.json');}
export function timing(id) {
  try {return JSON.parse(readFileSync(timingPath(id),'utf8'));}
  catch (err) {if(err.code === 'ENOENT') return {rows:[]}; throw err;}
}

// Rollout days use the local calendar at creation. A resumed thread may be months old.
export function* sessions(root=join(home,'sessions')) {
  for (const entry of readdirSync(root,{withFileTypes:true})) {
    const file = join(root,entry.name);
    if (entry.isDirectory() && /^\d{2,4}$/.test(entry.name)) yield* sessions(file);
    if (!entry.isFile() || !entry.name.startsWith('rollout-') || !entry.name.endsWith('.jsonl')) continue;
    const id = entry.name.slice(-42,-6);
    if (pattern.test(id)) {
      paths.set(id,file);
      yield {file,id};
    }
  }
}
const paths = new Map();
export function locate(id) {
  sessionId(id);
  const known = paths.get(id);
  if (known && statSync(known,{throwIfNoEntry:false})?.isFile()) return known;
  for (const entry of sessions()) {
    if (entry.id !== id) continue;
    return entry.file;
  }
  throw new Error('未找到该会话，请核对 session_id 和 CODEX_HOME');
}

export function usage(u) {
  function count(key) {
    const n = u?.[key] ?? u?.[key.replace(/_([a-z])/g,(_,c)=>c.toUpperCase())] ?? 0;
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('无效 token 数');
    return n;
  }
  return {input_tokens:count('input_tokens'),output_tokens:count('output_tokens'),
    reasoning_tokens:count('reasoning_output_tokens'),cache_read_input_tokens:count('cached_input_tokens'),
    cache_creation_input_tokens:count('cache_write_input_tokens')};
}

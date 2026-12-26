import {createReadStream,statSync} from 'node:fs';
import {sessionId,sessions,locate,timing,usage} from './store.mjs';
import {aggregate,throughput} from './metrics.mjs';

const cache = new Map();
const empty = () => ({offset:0,turns:[],rows:[],fallback:[],totals:usage(),seen:new Set()});
function add(list,row) {
  list.unshift(row);
  if (list.length > 300) list.pop();
}
function consume(state,id,{type,timestamp,payload:p}) {
  const at = Date.parse(timestamp);
  if (!['session_meta','turn_context','token_usage_record','event_msg'].includes(type)) return;
  if (type === 'session_meta') {
    if (p.id !== id) throw new Error('会话文件 ID 不一致');
    state.verified = true;
    state.kind = typeof p.source === 'object' ? 'subagent' : p.source;
  }
  if (type === 'turn_context') state.model = p.model;
  if (type === 'token_usage_record' && p.usage && (!p.thread_id || p.thread_id === id)) {
    if (p.response_id && state.seen.has(p.response_id)) return;
    if (p.response_id) {
      state.seen.add(p.response_id);
      if (state.seen.size > 300) state.seen.delete(state.seen.values().next().value);
    }
    const row = {...usage(p.usage),completed_at:at,model_id:p.model};
    add(state.rows,row);
    if (state.active && (!p.turn_id || p.turn_id === state.active.id)) {
      state.active.output += row.output_tokens;
      state.active.count++;
    }
  }
  if (type !== 'event_msg') return;
  switch (p.type) {
    case 'task_started':
      state.active = {id:p.turn_id,start:at,output:0,count:0,fallback:0};
      break;
    case 'token_count': {
      const info = p.info;
      if (!info?.total_token_usage) break;
      const total = usage(info.total_token_usage);
      // Rate-limit updates can repeat the previous last_token_usage verbatim.
      const delta = Object.fromEntries(Object.entries(total).map(([k,n])=>[k,n-state.totals[k]]));
      state.totals = total;
      if (Object.values(delta).some(n=>n<0) || !(delta.input_tokens || delta.output_tokens)) break;
      add(state.fallback,{...delta,completed_at:at,model_id:state.model});
      if (state.active) state.active.fallback += delta.output_tokens;
      break;
    }
    case 'turn_aborted': case 'task_aborted':
      delete state.active;
      break;
    case 'task_complete': {
      const turn = state.active;
      if (!turn || (turn.id && p.turn_id && turn.id !== p.turn_id)) break;
      const ms = p.duration_ms ?? (at-turn.start);
      const output = turn.count ? turn.output : turn.fallback;
      if (ms > 0 && output > 0) add(state.turns,{completedAt:at,outputTokens:output,durationMs:ms,
        tokPerSec:output*1000/ms,ttftMs:p.time_to_first_token_ms ?? null});
      delete state.active;
    }
  }
}

// Read only appended, complete lines. Leave a partially written final record for the next poll.
async function parse(file,id) {
  const {size,ino,birthtimeMs} = statSync(file);
  const key = ino+':'+birthtimeMs;
  let s = cache.get(file);
  if (!s || s.key !== key || size < s.offset) s = {...empty(),key};
  if (!size) throw new Error('会话记录尚未写入');
  if (size === s.offset) return s;
  cache.delete(file);
  const stream = createReadStream(file,{start:s.offset,end:size-1});
  let tail = Buffer.alloc(0);
  for await (const chunk of stream) {
    const bytes = tail.length ? Buffer.concat([tail,chunk]) : chunk;
    let start = 0;
    for (;;) {
      const end = bytes.indexOf(10,start);
      if (end < 0) break;
      const line = bytes.toString('utf8',start,end).trim();
      if (line) consume(s,id,JSON.parse(line));
      start = end+1;
    }
    s.offset += start;
    tail = bytes.subarray(start);
  }
  if (!s.verified) throw new Error('未能验证 Codex 会话元数据');
  if (cache.size >= 32) cache.delete(cache.keys().next().value);
  cache.set(file,s);
  return s;
}
const reads = new Map();
export async function snapshot(value,now=Date.now()) {
  const id = sessionId(value);
  const file = locate(id);
  if (!reads.has(file)) reads.set(file,parse(file,id).finally(()=>reads.delete(file)));
  const s = await reads.get(file);
  const {rows,pending} = timing(id);
  const source = s.rows.length ? 'token_usage_record' : 'token_count';
  const records = s.rows.length ? s.rows : s.fallback;
  const speed = throughput(rows,now);
  const running = pending && pending.turn === s.active?.id && now-pending.start < 1800000;
  return {session:{id,kind:s.kind},source,requestCount:records.length,
    ...aggregate(records),
    live:running ? {phase:'request',elapsedMs:now-pending.start} :
      s.active ? {phase:'turn',elapsedMs:now-s.active.start} : {phase:'idle'},
    speed,timedRequests:rows.length,
    latestTurn:s.turns[0] ?? null,turns:s.turns.slice(0,24).reverse()};
}

export async function board(now=Date.now()) {
  const list = [];
  for (const {file,id} of sessions()) {
    if (statSync(file,{throwIfNoEntry:false})?.mtimeMs < now-3600000) continue;
    try {
      const s = await snapshot(id,now);
      if (s.lastRequestAt >= now-3600000) list.push({id,lastRequestAt:s.lastRequestAt,
        requests:s.requestCount,outputTokens:s.totals.outputTokens,kind:s.session.kind});
    } catch {list.push({id,error:'会话读取失败'});}
  }
  return list.sort((a,b)=>(b.lastRequestAt||0)-(a.lastRequestAt||0));
}

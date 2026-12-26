import {createInterface} from 'node:readline';
import {snapshot,board} from './service.mjs';

const descriptions = {
  token_speed:'查询当前 Codex 会话吞吐、首 token 延迟、用量与缓存。优先传入当前线程 UUID。',
  token_speed_detail:'返回会话最近 300 条用量统计、计时样本和整轮数据 JSON。',
  token_speed_board:'列出近一小时内有请求的本地会话 ID 和各自统计窗口用量。',
};
const tools = Object.entries(descriptions).map(([name,description])=>({name,description,
  inputSchema:{type:'object',additionalProperties:false,properties:name === 'token_speed_board' ? {} :
    {session_id:{type:'string',description:'Codex thread UUID'}}}}));
const rate = n => n == null ? '暂无样本' : n.toFixed(1)+' tok/s';
function summary(s) {
  return [
    'TokenPulse · '+s.session.id+' · '+s.live.phase,
    '请求端到端（含首字等待） '+rate(s.speed.latest?.tokPerSec)+' · 近 10 分钟 '+rate(s.speed.recent10m)+' · 加权 '+rate(s.speed.overall)+' · 峰值 '+rate(s.speed.peak?.tokPerSec),
    '上个完整轮次（含工具） '+rate(s.latestTurn?.tokPerSec)+' · 首 token '+(s.latestTurn?.ttftMs == null ? '未知' : s.latestTurn.ttftMs+' ms'),
    '最近 '+s.requestCount+' 条用量 · 输入 '+s.totals.inputTokens+' · 输出 '+s.totals.outputTokens+' · 推理 '+s.totals.reasoningTokens+' · 缓存命中 '+(s.cacheHitRatio == null ? '—' : (s.cacheHitRatio*100).toFixed(1)+'%'),
  ].join('\n');
}
export async function handle({id,method,params}) {
  const ok = result => ({jsonrpc:'2.0',id,result});
  const err = (code,message) => ({jsonrpc:'2.0',id,error:{code,message}});
  if (id === undefined) return;
  if (method === 'initialize') return ok({protocolVersion:'2024-11-05',capabilities:{tools:{}},
    serverInfo:{name:'bzs-token-speed',version:'1.0.0'}});
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({tools});
  if (method !== 'tools/call') return err(-32601,'method not found');
  const name = params?.name;
  if (!Object.hasOwn(descriptions,name)) return err(-32602,'unknown tool');
  try {
    const result = name === 'token_speed_board' ? await board() : await snapshot(params.arguments?.session_id);
    return ok({content:[{type:'text',text:name === 'token_speed' ? summary(result) : JSON.stringify(result)}]});
  } catch (e) {
    return ok({isError:true,content:[{type:'text',text:e instanceof SyntaxError ? '会话记录格式无效' : e.message}]});
  }
}
for await (const line of createInterface({input:process.stdin})) {
  try {
    const result = await handle(JSON.parse(line));
    if (result) console.log(JSON.stringify(result));
  } catch {console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'parse error'}}));}
}

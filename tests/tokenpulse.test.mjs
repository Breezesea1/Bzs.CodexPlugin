import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fixture,id,turn} from './fixture.mjs';

const {home,file,data,record}=fixture();
after(()=>rmSync(home,{recursive:true,force:true}));
process.env.CODEX_HOME=home;
delete process.env.CODEX_THREAD_ID;
const {throughput}=await import('../plugins/bzs-token-speed/metrics.mjs');
const {snapshot,board}=await import('../plugins/bzs-token-speed/service.mjs');
const root=join(import.meta.dirname,'../plugins/bzs-token-speed');
const usage={input_tokens:200,cached_input_tokens:150,output_tokens:100,reasoning_output_tokens:15};
const count=['event_msg',{type:'token_count',info:{total_token_usage:usage,last_token_usage:usage}}];
const usageRow=['token_usage_record',{response_id:'fixture',turn_id:turn,thread_id:id,usage,model:'fixture'}];

test('missing and invalid thread IDs never fall back to a recent conversation',async()=>{
  await assert.rejects(snapshot(),/UUID/);
  await assert.rejects(snapshot('../'),/UUID/);
  await assert.rejects(snapshot(turn),/未找到/);
});
test('legacy duplicate token_count and an unfinished trailing record',async()=>{
  const row=record(data[4]);
  writeFileSync(file,[...data.slice(0,4),count,count].map(record).join('')+row.slice(0,14));
  const first=await snapshot(id);
  assert.equal(first.requestCount,1);
  assert.equal(first.latestTurn,null);
  appendFileSync(file,row.slice(14));
  const end=await snapshot(id);
  assert.equal(end.latestTurn.tokPerSec,50);
  assert.equal(end.latestTurn.ttftMs,null);
  assert.equal(end.speed.latest,null);
  assert.equal(end.cacheHitRatio,0.75);
});
test('turn usage and request timings are independent and do not double count',async()=>{
  const start=Date.now();
  const event=(name,extra={})=>{
    const child=spawnSync(process.execPath,[join(root,'timing.mjs')],{
      input:JSON.stringify({session_id:id,turn_id:turn,hook_event_name:name,...extra}),encoding:'utf8'});
    assert.equal(child.status,0,child.stderr);
  };
  appendFileSync(file,[data[1],usageRow,usageRow,count].map(record).join(''));
  event('PreModelRequest');
  assert.equal((await snapshot(id)).live.phase,'request');
  const path=join(home,'bzs','tokenpulse',id+'.json');
  const state=JSON.parse(readFileSync(path));
  state.pending.start=start-2000;
  writeFileSync(path,JSON.stringify(state));
  event('PostModelRequest',{status:'completed',token_usage:usage});
  appendFileSync(file,record(['event_msg',{...data[4][1],time_to_first_token_ms:420}]));
  const s=await snapshot(id);
  assert.equal(s.totals.outputTokens,100);
  assert.equal(s.totals.reasoningTokens,15);
  assert.equal(s.requestCount,1);
  assert.equal(s.timedRequests,1);
  assert.equal(s.latestTurn.ttftMs,420);
  assert.equal(s.latestTurn.tokPerSec,50);
  assert.equal(s.speed.latest.mode,'e2e');
  assert.ok(s.speed.latest.tokPerSec>0 && s.speed.latest.tokPerSec<=50);
  assert.equal(s.live.phase,'idle');
  event('PreModelRequest');
  event('PostModelRequest',{status:'failed',token_usage:usage});
  assert.equal((await snapshot(id)).timedRequests,1);
  assert.equal((await board())[0].id,id);
});
test('stdio MCP handles initialize, listing, calls and notification without leaking text',()=>{
  const send=(method,params,id)=>JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n';
  const call=(name,args,i)=>send('tools/call',{name,arguments:args},i);
  const input=send('initialize',{},1)+send('notifications/initialized',{})+send('tools/list',{},2)+
    call('token_speed',{session_id:id},3)+call('token_speed_detail',{session_id:id},4)+
    call('token_speed_board',{},5)+call('token_speed',{},6);
  const result=spawnSync(process.execPath,[join(root,'mcp.mjs')],{encoding:'utf8',input});
  assert.equal(result.status,0,result.stderr);
  const replies=result.stdout.trim().split('\n').map(line=>JSON.parse(line).result);
  assert.equal(replies.length,6);
  assert.equal(replies[1].tools.length,3);
  assert.match(replies[2].content[0].text,/75.0%/);
  assert.equal(JSON.parse(replies[3].content[0].text).requestCount,1);
  assert.equal(JSON.parse(replies[4].content[0].text)[0].id,id);
  assert.equal(replies[5].isError,true);
  assert.doesNotMatch(result.stdout,/修复邮箱/);
});
test('request averages are time-weighted and recent window excludes old samples',()=>{
  const rows=[{completed_at:1000000,output_tokens:200,duration_ms:1000},
    {completed_at:1,output_tokens:100,duration_ms:9000}];
  const speed=throughput(rows,1000001);
  assert.equal(speed.overall,30);
  assert.equal(speed.recent10m,200);
  assert.equal(speed.peak.tokPerSec,200);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {fixture,id,turn} from './fixture.mjs';

const {home,file,data,record}=fixture();
process.env.CODEX_HOME=home;
const {processThread}=await import('../plugins/bzs-codex-session-title/backend.mjs');
const {files,load,save}=await import('../plugins/bzs-codex-session-title/state.mjs');
const path=files(id).state;
const event={session_id:id,turn_id:turn,transcript_path:file};
const title='🧩 邮箱注册｜修复验证';
const decision={finishReason:'stop',text:JSON.stringify({action:'rename',title,reason:'用户目标'})};
test.after(()=>rmSync(home,{recursive:true,force:true}));

function snapshot(id,status='completed') {
  return {id,status,items:[{type:'userMessage',content:[{type:'text',text:id}]}]};
}

function server(turns,transcript=file) {
  const thread={id,path:transcript,cwd:home,name:'初始标题'};
  let writes=0;
  const open=fn=>fn(methodHandler);
  async function methodHandler(method,params) {
    if (method==='thread/read') return {thread};
    if (method==='thread/turns/list') return {data:turns()};
    assert.equal(method,'thread/name/set');
    assert.equal(load(path).pendingTitle,params.name);
    thread.name=params.name;
    writes++;
  }
  return {open,writes:()=>writes};
}

test('reread a completed Stop when the independent server snapshot predates task_complete',async()=>{
  save(path,{startup:true});
  let reads=0;
  const app=server(()=>[snapshot(turn,++reads===1?'interrupted':'completed')]);
  const result=await processThread(event,true,async()=>decision,app.open);
  assert.equal(result.status,'renamed');
  assert.equal(app.writes(),1);
});

test('a partial task_complete at EOF triggers another read of the Stop',async()=>{
  save(path,{startup:true});
  const transcript=join(home,'partial.jsonl');
  const content=data.map(record).join('');
  writeFileSync(transcript,content.slice(0,-5));
  let reads=0;
  const app=server(()=>{
    if (++reads===1) return [snapshot(turn,'interrupted')];
    if (reads===2) appendFileSync(transcript,content.slice(-5));
    return [snapshot(turn)];
  },transcript);
  const result=await processThread({...event,transcript_path:transcript},true,async()=>decision,app.open);
  assert.equal(result.status,'renamed');
  assert.equal(app.writes(),1);
});

test('a rejected final check leaves the next Stop eligible for a first title',async()=>{
  save(path,{startup:true});
  let reads=0;
  const app=server(()=>++reads<3?[snapshot(turn)]:[snapshot('B'),snapshot(turn)]);
  await assert.rejects(processThread(event,true,async()=>decision,app.open),/改名前/);
  assert.equal(app.writes(),0);
  assert.equal(load(path).pendingTitle,undefined);
  const next=server(()=>[snapshot('C','inProgress'),snapshot('B'),snapshot(turn)]);
  const retry=await processThread({...event,turn_id:'B'},true,async context=>{
    assert.deepEqual(context.turns.map(t=>t.user),[turn,'B']);
    return decision;
  },next.open);
  assert.equal(retry.status,'renamed');
  assert.equal(next.writes(),1);
});

test('an archived transcript is skipped before reading turns',async()=>{
  const archived=join(home,'archived_sessions');
  mkdirSync(archived);
  const old=join(archived,'thread.jsonl');
  writeFileSync(old,'');
  const app=server(assert.fail,old);
  const result=await processThread(event,true,assert.fail,app.open);
  assert.equal(result.status,'archived');
  assert.equal(app.writes(),0);
});

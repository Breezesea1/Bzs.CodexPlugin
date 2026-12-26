import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renameOnDesktop} from '../plugins/bzs-codex-session-title/desktop.mjs';
import {id,turn} from './fixture.mjs';

const stop = {hook_event_name:'Stop',session_id:id,turn_id:turn};
const title = '🧩 邮箱注册｜修复验证';
process.env.CODEX_APP_TOOLS_PIPE_PATH = 'fixture';

function desktop({pluginId='codex-app-tools@openai-bundled',current='原始标题',failWrite=false}={}) {
  const steps = [];
  const app = {name:'codex_app',pluginId,tools:{read_thread:{},set_thread_title:{}}};
  const result = value => ({content:[{type:'text',text:JSON.stringify(value)}]});
  async function rpc(method,params) {
    if (method === 'thread/start') {
      assert.equal(params.ephemeral,true);
      return {thread:{id:'temporary',ephemeral:true}};
    }
    assert.equal(params.threadId,'temporary');
    if (method === 'mcpServerStatus/list') return {data:[app]};
    assert.equal(method,'mcpServer/tool/call');
    assert.equal(params.server,app.name);
    assert.deepEqual(params._meta,{'openai/threadId':id,'openai/turnId':turn});
    steps.push(params.tool);
    if (params.tool === 'read_thread') {
      assert.deepEqual(params.arguments,{threadId:id,includeTurns:false});
      return result({thread:{id,kind:'codex',hostId:'local',title:current}});
    }
    assert.equal(params.tool,'set_thread_title');
    assert.deepEqual(params.arguments,{threadId:id,source:'codex',title});
    if (failWrite) throw new Error('timeout');
    return result({threadId:id,title});
  }
  const run = (check=()=>steps.push('check')) =>
    renameOnDesktop(stop,title,'原始标题',check,fn=>fn(rpc));
  return {steps,run};
}

test('desktop uses the Stop context and rechecks the thread immediately before writing',async()=>{
  const {steps,run} = desktop();
  assert.equal(await run(),true);
  assert.deepEqual(steps,['read_thread','check','set_thread_title']);
});

test('only unavailable desktop discovery permits the ordinary write path',async()=>{
  const other = desktop({pluginId:'other'});
  assert.equal(await other.run(),false);
  assert.deepEqual(other.steps,[]);
  const offline = async()=>{throw new Error('offline');};
  assert.equal(await renameOnDesktop(stop,title,'原始标题',assert.fail,offline),false);
  const uncertain = desktop({failWrite:true});
  await assert.rejects(uncertain.run(),/timeout/);
  assert.deepEqual(uncertain.steps,['read_thread','check','set_thread_title']);
});

test('manual edits and locks during desktop startup prevent both writes',async()=>{
  const changed = desktop({current:'手动改名'});
  await assert.rejects(changed.run(),/标题已变化/);
  assert.deepEqual(changed.steps,['read_thread']);
  const locked = desktop();
  await assert.rejects(locked.run(()=>{throw new Error('locked');}),/locked/);
  assert.deepEqual(locked.steps,['read_thread']);
});

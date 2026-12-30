import {after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';

const home=mkdtempSync(join(tmpdir(),'headline-routes-'));
process.env.CODEX_HOME=home;
after(()=>rmSync(home,{recursive:true,force:true}));
const {validateConfig,configFile}=await import('../plugins/bzs-codex-session-title/state.mjs');
const {schedule,routingState,namingBudgetMs}=await import('../plugins/bzs-codex-session-title/routing.mjs');
const {runNaming}=await import('../plugins/bzs-codex-session-title/naming.mjs');
const cliPath=join(import.meta.dirname,'../plugins/bzs-codex-session-title/cli.mjs');
const cfg=(models,opts={})=>validateConfig({enabled:true,models:models.map(model=>({model})),...opts});
const success={text:JSON.stringify({action:'rename',title:'🧩 邮箱注册｜修复验证',reason:'需求明确'}),finishReason:'stop'};

test('configure validates before saving, preserves disable, and select restores single/default',()=>{
  const cli=(...args)=>spawnSync(process.execPath,[cliPath,...args],{encoding:'utf8'});
  assert.equal(cli('disable').status,0);
  const spec=join(home,'multi.json');
  writeFileSync(spec,JSON.stringify({models:[{model:'a',effort:'low',timeoutMs:3000},{model:'b'}]}));
  const saved=cli('configure',spec);
  assert.equal(saved.status,0,saved.stderr);
  assert.equal(JSON.parse(saved.stdout).strategy,'fallback');
  assert.equal(JSON.parse(saved.stdout).enabled,false);
  const original=readFileSync(configFile,'utf8');
  for (const invalid of [{models:[]},{models:[{}]},{models:[{model:'a',effort:'wrong'}]},
    {models:[{model:'a',timeoutMs:0}]},{models:[{model:'a'},{model:'a'}]},
    {models:[{model:'a'}],strategy:'wrong'},{models:[{model:'a'}],failureThreshold:-1}]) {
    writeFileSync(spec,JSON.stringify(invalid));
    assert.equal(cli('configure',spec).status,1);
    assert.equal(readFileSync(configFile,'utf8'),original);
  }
  assert.deepEqual(JSON.parse(cli('select','legacy/model','low').stdout),{enabled:false,model:'legacy/model',effort:'low'});
  assert.deepEqual(JSON.parse(cli('select','default').stdout),{enabled:false});
});

test('legacy single-model errors still surface without dispatching a backup',async()=>{
  const original=new Error('model down');
  let count=0;
  await assert.rejects(schedule({model:'single',effort:'low'},async selected=>{
    count++;
    assert.equal(selected.model,'single');
    throw original;
  }),e=>e===original);
  assert.equal(count,1);
});

test('four 60s fallback attempts fit within the naming and Stop hook budgets',async()=>{
  const hooks=JSON.parse(readFileSync(join(import.meta.dirname,'../plugins/bzs-codex-session-title/hooks/hooks.json'),'utf8'));
  assert.equal(hooks.hooks.Stop[0].hooks[0].timeout*1000,namingBudgetMs+30000);
  const models=['one','two','three','four'].map(model=>({model,timeoutMs:60000}));
  let clock=1000;
  const windows=[];
  const result=await schedule(validateConfig({enabled:true,models}),async entry=>{
    windows.push(entry.deadline-clock);
    clock=entry.deadline;
    if(entry.model!=='four') throw Object.assign(new Error('timeout'),{code:'ETIMEDOUT'});
    return entry.model;
  },{now:()=>clock,beforeAttempt:()=>{clock+=5000;}});
  assert.equal(result,'four');
  assert.deepEqual(windows,[60000,60000,60000,60000]);
});

test('fallback validates JSON and title before success, with a shared per-model deadline',async()=>{
  const attempts=[];
  let title='原题',writes=0;
  const models=['broken','invalid','valid','unused'].map(model=>({model,effort:'low',timeoutMs:2500}));
  const result=await runNaming({
    apply:true,
    schedule:fn=>schedule(validateConfig({enabled:true,models}),fn,{now:()=>1000,attempts,apply:true}),
    backend:{
      read:async()=>({title,turnCount:1,fingerprint:'a'}),
      saveState:async()=>{},
      generate:async(_,selected)=>{
        assert.equal(selected.deadline,3500);
        assert.equal(selected.effort,'low');
        if(selected.model==='broken') return {finishReason:'stop',text:'not JSON'};
        if(selected.model==='invalid') return {...success,text:success.text.replace('🧩','X')};
        return success;
      },
      rename:async value=>{writes++;title=value;},
    },
  });
  assert.equal(result.status,'renamed');
  assert.equal(writes,1);
  assert.deepEqual(attempts.map(a=>[a.model,a.status]),[['broken','invalid_output'],['invalid','invalid_title'],['valid','ok']]);
});

test('cooldown survives calls, expiry retries primary, successful request resets failures',async()=>{
  let clock=100;
  const options={apply:true,now:()=>clock,attempts:[]};
  const settings=cfg(['limited','healthy'],{failureThreshold:2,cooldownMs:1000});
  const call=async ({model})=>{
    if (model==='limited') throw Object.assign(new Error('private prompt'),{status:429});
    return model;
  };
  for(let i=0;i<3;i++) assert.equal(await schedule(settings,call,options),'healthy');
  assert.deepEqual(options.attempts.map(a=>a.status),['rate_limited','ok','rate_limited','ok','ok']);
  assert.doesNotMatch(JSON.stringify(options.attempts),/private/);
  assert.equal(routingState().failures.limited.retryAt,1100);
  clock=1100;
  assert.equal(await schedule(settings,async s=>s.model,options),'limited');
  assert.equal(routingState().failures.limited,undefined);
});

test('all failed, all cooling and budget exhaustion never manufacture successful decisions',async()=>{
  const settings=cfg(['cold1','cold2'],{failureThreshold:1});
  const options={apply:true,now:()=>1000};
  let count=0;
  const fail=async()=>{count++;throw new Error('offline');};
  await assert.rejects(schedule(settings,fail,options),{reasonCode:'models_exhausted'});
  await assert.rejects(schedule(settings,fail,options),{reasonCode:'all_cooling'});
  await assert.rejects(schedule(cfg(['next']),fail,{...options,deadline:1000}),{reasonCode:'deadline'});
  assert.equal(count,2);
});

test('round-robin rotates across concurrent callers but a preview leaves the cursor untouched',async()=>{
  const settings=cfg(['first','second','third'],{strategy:'round-robin'});
  const pick=async entry=>entry.model;
  const before=routingState();
  assert.equal(await schedule(settings,pick),'first');
  assert.deepEqual(routingState(),before);
  const picks=await Promise.all([1,2,3].map(()=>schedule(settings,pick,{apply:true})));
  assert.deepEqual(picks.sort(),['first','second','third']);
  assert.equal(await schedule(settings,pick,{apply:true}),'first');
});

test('random tries candidates in shuffled order without replacement',async()=>{
  const attempts=[];
  await assert.rejects(schedule(cfg(['x','y','z'],{strategy:'random'}),async()=>{throw Error('offline');},
    {random:()=>0,attempts}),{reasonCode:'models_exhausted'});
  assert.deepEqual(attempts.map(a=>a.model),['y','z','x']);
});

test('a write failure is never mistaken for a model failure',async()=>{
  let calls=0;
  const backend={
    read:async()=>({title:'原题',turnCount:1,fingerprint:'s'}),
    saveState:async()=>{},
    generate:async()=>{calls++;return success;},
    rename:async()=>{throw Error('write failed');},
  };
  await assert.rejects(runNaming({backend,apply:true,schedule:fn=>schedule(cfg(['a','b']),fn)}),/write failed/);
  assert.equal(calls,1);
});

test('stop dispatching when the lock or configuration changes between attempts',async()=>{
  const attempts=[];
  let allowed=true;
  const beforeAttempt=()=>{if (!allowed) throw Error('locked');};
  await assert.rejects(schedule(cfg(['primary','backup']),async()=>{
    allowed=false;
    throw Error('offline');
  },{attempts,beforeAttempt}),/locked/);
  assert.equal(attempts.length,1);
  assert.equal(attempts[0].model,'primary');
});

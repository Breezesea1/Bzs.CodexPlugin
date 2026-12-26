import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const home=mkdtempSync(join(tmpdir(),'headline-settings-'));
process.env.CODEX_HOME=home;
after(()=>rmSync(home,{recursive:true,force:true}));
const {settingsForm,applySettings}=await import('../plugins/bzs-codex-session-title/settings.mjs');
const {validateConfig,config,configFile,updateConfig}=await import('../plugins/bzs-codex-session-title/state.mjs');
const catalog=[
  {model:'one/flash',efforts:['low','high']},
  {model:'two/flash',efforts:['medium']},
  {model:'local-mini',efforts:['low']},
];
const a={model:'one/flash',effort:'low',timeoutMs:12345};
const b={model:'two/flash',effort:'medium',timeoutMs:30000};
const plan=validateConfig({enabled:false,models:[a,b],cooldownMs:0,strategy:'round-robin'});
const edit=(cfg,set)=>applySettings(cfg,set,catalog);

test('native groups reference every scalar once and preserve full route IDs',()=>{
  const {schema,values,layout}=settingsForm(plan,catalog);
  assert.deepEqual(layout.flatMap(g=>g.items.map(i=>i.property)),Object.keys(schema.properties));
  assert.equal(values.model5,'未使用');
  assert.equal(values.model1,a.model);
  assert.equal(values.timeoutMs1,12345);
  assert.deepEqual(schema.properties.effort2.enum,['继承默认档位','medium']);
  assert.deepEqual(schema.properties.model3.enum,['未使用','local-mini']);
  for (const [key,field] of Object.entries(schema.properties)) {
    assert(['integer','string','boolean'].includes(field.type));
    if (field.enum) assert(field.enum.includes(values[key]));
  }
  assert.equal(edit(plan,values),plan);
});

test('swap keeps effort and timeout, unused slots append and removal closes gaps',()=>{
  const swapped=edit(plan,{model1:b.model});
  assert.deepEqual(swapped.models,[b,a]);
  const added=edit(swapped,{model5:'local-mini'});
  assert.equal(added.models[2].model,'local-mini');
  assert.equal(added.models.length,3);
  const removed=edit(added,{model2:'未使用'});
  assert.equal(removed.models[1].model,'local-mini');
  assert.equal(removed.strategy,plan.strategy);
  assert.equal(removed.enabled,false);
  const changed=edit(plan,{model2:'local-mini'});
  assert.equal(changed.models[1].effort,undefined);
  assert.equal(changed.models[1].timeoutMs,b.timeoutMs);
  assert.deepEqual(plan.models,[a,b]);
});

test('inherited, legacy and multi-model configurations round trip without an implicit route',()=>{
  const initial={enabled:true};
  const base=settingsForm(initial,catalog);
  assert.equal(base.values.model1,'继承 Codex 默认模型');
  assert(!('model2' in base.values));
  const legacy=edit(initial,{model1:a.model});
  assert.equal(legacy.model,a.model);
  assert(!legacy.models);
  const single=edit(legacy,{effort1:'low',timeoutMs1:12345});
  assert.deepEqual(single,{...initial,...a});
  assert.equal(edit(single,{effort1:'继承默认档位'}).effort,undefined);
  const multi=edit(single,{model2:b.model});
  assert.deepEqual(multi.models[0],a);
  assert.equal(multi.model,undefined);
  const one=edit(multi,{model2:'未使用'});
  assert.deepEqual(edit(one,{model1:base.values.model1}),initial);
  assert.equal(edit(single,{strategy:'random'}).strategy,'random');
});

test('unavailable catalog and more than five models do not truncate or reroute a plan',()=>{
  const models=Array.from({length:7},(_,i)=>({model:'missing/'+i,effort:'high'}));
  const cfg=validateConfig({enabled:true,models});
  const form=settingsForm(cfg,[]);
  assert(form.schema.properties.model7.enum.includes('missing/6'));
  assert.deepEqual(applySettings(cfg,{enabled:false},[]).models,models);
  assert.deepEqual(edit(cfg,{timeoutMs7:111}).models[6],{...models[6],timeoutMs:111});
});

test('invalid or stale updates are rejected and leave the entire file unchanged',async()=>{
  const {enabled,...rest}=plan;
  await updateConfig(()=>({...rest,enabled}));
  const before=readFileSync(configFile);
  await updateConfig(current=>edit(current,{cooldownMs:1}));
  await updateConfig(current=>edit(current,{cooldownMs:0}));
  assert.deepEqual(readFileSync(configFile),before);
  for (const set of [null,{},[],{enabled:0},{enabled:true,timeoutMs1:0},{timeoutMs1:210001},
    {timeoutMs1:0.5},{effort1:'medium'},{model1:'other/model'},{model1:'local-mini',model2:'local-mini'},
    {model6:'one/flash'},{effort5:'low'},{constructor:1},{strategy:'auto'},{cooldownMs:-1},{failureThreshold:0}]) {
    await assert.rejects(updateConfig(current=>edit(current,set)));
    assert.deepEqual(readFileSync(configFile),before);
  }
  await Promise.all([{enabled:true},{cooldownMs:400},{effort1:'high'}].map(set=>updateConfig(cfg=>edit(cfg,set))));
  assert.deepEqual(config(),{...plan,enabled:true,cooldownMs:400,models:[{...a,effort:'high'},b]});
});

test('MCP supports both discovery modes and limits native tools to settings',()=>{
  const requests=['server/discover','initialize','tools/list','not-supported','ping'].map((method,id)=>
    JSON.stringify({jsonrpc:'2.0',id,method,params:{protocolVersion:'2025-06-18'}}));
  const result=spawnSync(process.execPath,[join(import.meta.dirname,'../plugins/bzs-codex-session-title/settings-server.mjs')],
    {input:['{','{"method":"notifications/initialized"}',...requests].join('\n'),encoding:'utf8',timeout:5000});
  assert.equal(result.status,0,result.stderr);
  const rows=result.stdout.trim().split(/\r?\n/).map(s=>JSON.parse(s));
  assert.equal(rows.length,6);
  const [bad,modern,legacy,list,unknown,ping]=rows;
  assert.equal(bad.error.code,-32700);
  assert.equal(unknown.error.code,-32601);
  assert.equal(ping.id,4);
  const ext=modern.result.capabilities.extensions['openai/settings'];
  assert.deepEqual(ext,legacy.result.capabilities.experimental['openai/settings']);
  assert.deepEqual(list.result.tools.map(t=>t.name),[ext.readTool,ext.updateTool]);
  assert(list.result.tools.every(t=>t._meta.ui.visibility.join()==='app'));
  assert.equal(list.result.tools[0].annotations.readOnlyHint,true);
});

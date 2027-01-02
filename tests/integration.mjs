import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {appendFileSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fixture,id,turn} from './fixture.mjs';

const {home,file,data:records,record}=fixture();
process.env.CODEX_HOME=home;
// The synthetic hook must never contact the caller's live desktop.
delete process.env.CODEX_APP_TOOLS_PIPE_PATH;
const root=process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname,'..');
const {withServer,executable}=await import('../plugins/bzs-codex-session-title/rpc.mjs');
const opts={windowsHide:true,cwd:home,encoding:'utf8',timeout:30000};
const codex=(...args)=>JSON.parse(execFileSync(executable(),['plugin',...args,'--json'],opts));
let calls=0;
let onRequest;
const requests=[];
const mock=createServer(async(req,res)=>{
  if (!req.url.endsWith('/responses')) return res.writeHead(404).end();
  let body='';
  for await (const chunk of req) body+=chunk;
  assert.match(body,/修复邮箱注册/);
  assert.doesNotMatch(body,/下一轮未完成的内容/);
  calls++;
  onRequest?.();
  const request=JSON.parse(body);
  requests.push(request.model);
  if (request.model==='test-stalled') return; // The client must terminate this process before falling back.
  const title=request.model==='test-invalid' ? 'bad title' :
    request.model==='test-backup' ? '🧩 邮箱注册｜调整验证流程' : '🧩 邮箱注册｜修复验证';
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const item={type:'message',role:'assistant',id:'msg_1',status:'completed',phase:'final_answer',
    content:[{type:'output_text',text:JSON.stringify({action:'rename',title,reason:'用户目标'})}]};
  function send(type,fields){res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n');}
  send('response.created',{response:{id:'resp_1',status:'in_progress'}});
  send('response.output_item.done',{output_index:0,item});
  send('response.completed',{response:{id:'resp_1',status:'completed',output:[item],usage:{input_tokens:50,output_tokens:30,total_tokens:80}}});
  res.end();
});
mock.listen(0,'127.0.0.1');
await once(mock,'listening');
let panel;
async function settingsClient(rpc,server) {
  const {thread}=await rpc('thread/start',{cwd:home,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'});
  return (tool,args={})=>rpc('mcpServer/tool/call',{threadId:thread.id,server,tool,arguments:args});
}
try {
  writeFileSync(join(home,'config.toml'),'model = "gpt-5.2"\nmodel_provider = "fixture"\n[model_providers.fixture]\nname = "local fixture"\nwire_api = "responses"\nbase_url = "http://127.0.0.1:'+mock.address().port+'/v1"\nrequest_max_retries = 0\nstream_max_retries = 0\n');
  assert.equal(codex('marketplace','add',root).marketplaceName,'bzs-codex');
  const headline=codex('add','bzs-codex-session-title@bzs-codex').installedPath;
  const pulse=codex('add','bzs-token-speed@bzs-codex').installedPath;
  await withServer(async rpc=>{
    const hooks=(await rpc('hooks/list',{cwds:[home]})).data[0];
    assert.deepEqual(hooks.errors,[]);
    assert.deepEqual(hooks.hooks.filter(h=>h.pluginId?.endsWith('@bzs-codex')).map(h=>h.eventName).sort(),
      ['postModelRequest','preModelRequest','sessionStart','stop']);
    const {data}=await rpc('mcpServerStatus/list');
    const mcp=data.find(s=>s.name==='bzs-token-speed');
    assert.deepEqual(Object.keys(mcp.tools).sort(),['token_speed','token_speed_board','token_speed_detail'],mcp.toolsError);
    const native=data.find(s=>s.name==='bzs-headline-settings');
    assert.equal(native.pluginId,'bzs-codex-session-title@bzs-codex');
    assert.deepEqual(Object.keys(native.tools).sort(),['settings.read','settings.update'],native.toolsError);
    const capability=(native.serverCapabilities.extensions ?? native.serverCapabilities.experimental)['openai/settings'];
    assert.deepEqual(capability,{readTool:'settings.read',updateTool:'settings.update'});
    const call=await settingsClient(rpc,native.name);
    const first=await call(capability.readTool);
    assert(!first.isError,JSON.stringify(first.content));
    assert.equal(first.structuredContent.values.enabled,true);
    const disable=await call(capability.updateTool,{set:{enabled:false}});
    assert.equal(disable.structuredContent.values.enabled,false);
    const bad=await call(capability.updateTool,{set:{enabled:true,timeoutMs1:0}});
    assert.equal(bad.isError,true);
    assert.equal((await call(capability.readTool)).structuredContent.values.enabled,false);
  });
  console.log('OK marketplace, installed hooks and MCP tools');
  async function hook(kind,extra,expectedExit=0) {
    const proc=spawn(process.execPath,[join(headline,'hook.mjs')],{...opts,timeout:45000});
    let out='',err='';
    proc.stdout.on('data',v=>out+=v);
    proc.stderr.on('data',v=>err+=v);
    proc.stdin.end(JSON.stringify({session_id:id,turn_id:turn,transcript_path:file,hook_event_name:kind,...extra}));
    const [code]=await once(proc,'close');
    assert.equal(code,expectedExit,err);
    if (expectedExit===0) assert.deepEqual(JSON.parse(out),{});
    else assert.match(err,/Headline/);
  }
  const name=()=>withServer(async rpc=>(await rpc('thread/read',{threadId:id})).thread.name);
  const lastRun=()=>JSON.parse(readFileSync(join(home,'bzs','headline',id+'.status.json')));
  const status=()=>lastRun().status;
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[join(headline,'cli.mjs'),...args],opts));
  assert.equal(cli('status',id).enabled,false);
  await hook('SessionStart',{source:'startup'});
  await hook('Stop');
  assert(!existsSync(join(home,'bzs','headline',id+'.status.json')));
  assert(!existsSync(join(home,'bzs','headline',id+'.json')));
  assert.equal(calls,0);
  assert.equal(cli('enable').enabled,true);
  await hook('SessionStart',{source:'startup'});
  await hook('Stop');
  assert.equal(status(),'renamed');
  assert.equal(lastRun().renameVia,'app-server');
  assert.equal(await name(),'🧩 邮箱注册｜修复验证');
  await hook('Stop');
  assert.equal(status(),'unchanged');
  await withServer(rpc=>rpc('thread/name/set',{threadId:id,name:'手动命名'}));
  await hook('Stop');
  assert.equal(status(),'manual_title');
  assert.equal(await name(),'手动命名');
  assert.equal(calls,1);
  console.log('OK synthetic Stop input, real CLI with mock model, persisted name, dedup and manual lock');
  const plan=join(home,'plan.json');
  const configure=(...models)=>{
    writeFileSync(plan,JSON.stringify({models}));
    cli('configure',plan);
    cli('unlock',id);
  };
  configure({model:'test-invalid',effort:'low'},{model:'test-stalled',timeoutMs:4000},
    {model:'test-backup',effort:'high',timeoutMs:15000});
  await withServer(async rpc=>{
    const call=await settingsClient(rpc,'bzs-headline-settings');
    const form=(await call('settings.read')).structuredContent;
    assert.equal(form.values.model3,'test-backup');
    assert(form.schema.properties.model1.enum.includes('test-backup'));
    const swap=async model1=>(await call('settings.update',{set:{model1}})).structuredContent.values;
    const first=await swap('test-backup');
    assert.equal(first.effort1,'high');
    assert.equal(first.timeoutMs1,15000);
    assert.equal(cli('status',id).models[0].model,'test-backup');
    assert.deepEqual(await swap('test-invalid'),form.values);
  });
  console.log('OK native settings, persisted pause, model order and CLI round trip');
  await hook('Stop');
  assert.equal(status(),'renamed');
  assert.deepEqual(requests.slice(1),['test-invalid','test-stalled','test-backup']);
  const report=cli('status',id).last;
  assert.deepEqual(report.attempts.map(a=>a.status),['invalid_title','timeout','ok']);
  assert.equal(await name(),'🧩 邮箱注册｜调整验证流程');
  await withServer(rpc=>rpc('thread/name/set',{threadId:id,name:'保留此名称'}));
  configure({model:'test-invalid'});
  await hook('Stop',{},1);
  assert.equal(cli('status',id).last.code,'models_exhausted');
  assert.equal(await name(),'保留此名称');
  assert.equal(calls,5);
  console.log('OK installed CLI, invalid title, timed-out process, backup, all-failed original title');
  cli('select','default');
  const nextTurn=randomUUID();
  const second=records.slice(1).map(record).join('').replaceAll(turn,nextTurn);
  const {processThread}=await import(pathToFileURL(join(headline,'backend.mjs')));
  const unfinished=records.slice(1,-1).map(record).join('').replaceAll(turn,nextTurn)
    .replaceAll('修复邮箱注册','下一轮未完成的内容');
  for (const scenario of ['during','before','aborted','manual-during','restored-during','locked','managed']) {
    const threadId=randomUUID();
    const transcript=file.replace(id,threadId);
    const event={session_id:threadId,transcript_path:transcript,turn_id:turn};
    const stateFile=join(home,'bzs','headline',threadId+'.json');
    const setName=name=>withServer(rpc=>rpc('thread/name/set',{threadId,name}));
    const readName=()=>withServer(async rpc=>(await rpc('thread/read',{threadId})).thread.name);
    writeFileSync(transcript,records.map(record).join('').replaceAll(id,threadId));
    await hook('SessionStart',{...event,source:'startup'});
    await setName('修复邮箱注册');
    const startNext=()=>appendFileSync(transcript,unfinished);
    if (scenario==='before' || scenario==='during') {
      if (scenario==='before') startNext();
      else onRequest=startNext;
      try { await hook('Stop',event); }
      finally { onRequest=undefined; }
      assert.equal(cli('status',threadId).last.status,'renamed',scenario);
      assert.equal(await readName(),'🧩 邮箱注册｜修复验证');
      assert.equal(JSON.parse(readFileSync(stateFile)).lastUserId,turn);
      const active=await processThread({session_id:threadId},false,assert.fail);
      assert.equal(active.status,'running');
      continue;
    }
    if (scenario==='managed') {
      await hook('Stop',event);
      event.turn_id=randomUUID();
      appendFileSync(transcript,second.replaceAll(nextTurn,event.turn_id));
    }
    const original=await readName();
    const result=await processThread(event,true,async()=>{
      startNext();
      if (scenario==='aborted') {
        appendFileSync(transcript,record(['event_msg',{type:'turn_aborted',turn_id:nextTurn,reason:'interrupted'}]));
      }
      if (scenario==='manual-during' || scenario==='restored-during') await setName('手动保留');
      if (scenario==='restored-during') await setName(original);
      if (scenario==='locked') cli('lock',threadId);
      return {finishReason:'stop',text:JSON.stringify({action:'rename',title:'🧩 邮箱注册｜调整验证流程',reason:'用户目标'})};
    });
    const expected={aborted:'interrupted','manual-during':'stale_result','restored-during':'manual_title',
      locked:'locked',managed:'stale_result'};
    assert.equal(result.status,expected[scenario],scenario);
    assert.equal(await readName(),scenario==='manual-during'?'手动保留':original);
  }
  console.log('OK first Stop across a live turn, genuine interruption, manual edits and locks');
  for (const scenario of ['failed','interrupted','manual','restored','empty','overlap']) {
    const threadId=randomUUID();
    const transcript=file.replace(id,threadId);
    const event={session_id:threadId,transcript_path:transcript};
    const stateFile=join(home,'bzs','headline',threadId+'.json');
    const first=records.map(record).join('').replaceAll(id,threadId);
    writeFileSync(transcript,first);
    const setName=name=>withServer(rpc=>rpc('thread/name/set',{threadId,name}));
    await hook('SessionStart',{...event,source:'startup'});
    if (scenario!=='empty') await setName('修复邮箱注册');
    const decision={finishReason:'stop',text:JSON.stringify({action:'rename',title:'🧩 邮箱注册｜修复验证',reason:'用户目标'})};
    if (scenario==='overlap') {
      let latest;
      const old=await processThread({...event,turn_id:turn},true,async()=>{
        appendFileSync(transcript,second);
        latest=processThread({...event,turn_id:nextTurn},true,async()=>decision);
        return decision;
      });
      assert.equal(old.status,'stale_result');
      assert.equal((await latest).status,'renamed');
      assert.equal(JSON.parse(readFileSync(stateFile)).lastUserId,nextTurn);
      continue;
    }
    if (scenario==='empty') {
      const result=await processThread({...event,turn_id:turn},true,async()=>{
        await setName('手动保留');
        return decision;
      });
      assert.equal(result.status,'stale_result');
    } else if (scenario==='failed') {
      cli('select','test-invalid');
      await hook('Stop',event,1);
      assert.ok(JSON.parse(readFileSync(stateFile)).initialTitleHash);
      cli('select','default');
    } else {
      // An interrupted first turn produces no Stop. Its initial name remains in the index.
      const aborted=records.slice(0,-1).concat([['event_msg',{type:'turn_aborted',turn_id:turn,reason:'interrupted'}]]);
      writeFileSync(transcript,aborted.map(record).join('').replaceAll(id,threadId));
      if (scenario==='manual' || scenario==='restored') await setName('手动保留');
      if (scenario==='restored') await setName('修复邮箱注册');
    }
    appendFileSync(transcript,second);
    const before=calls;
    await hook('Stop',{...event,turn_id:nextTurn});
    const manual=['manual','restored','empty'].includes(scenario);
    assert.equal(cli('status',threadId).last.status,manual?'manual_title':'renamed',scenario);
    assert.equal(calls-before,manual?0:1);
    const current=await withServer(async rpc=>(await rpc('thread/read',{threadId})).thread.name);
    const protectedName=scenario==='restored'?'修复邮箱注册':'手动保留';
    assert.equal(current,manual?protectedName:'🧩 邮箱注册｜修复验证');
    if (!manual) assert.equal(JSON.parse(readFileSync(stateFile)).initialTitleHash,undefined);
  }
  console.log('OK overlapping Stops, retry after failure or interruption, and edits before the first Stop');
  panel=spawn(process.execPath,[join(pulse,'panel.mjs'),id],opts);
  panel.stderr.pipe(process.stderr);
  const url=String((await once(panel.stdout,'data'))[0]).trim();
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}\/$/);
  assert.match(await (await fetch(url)).text(),/TokenPulse/);
  assert.equal((await (await fetch(url+'data')).json()).session.id,id);
  assert.equal((await fetch(new URL('/data',url))).status,404);
  console.log('OK session-bound loopback dashboard');
} finally {
  if (panel && panel.exitCode === null) {panel.kill();await once(panel,'close');}
  await new Promise(resolve=>mock.close(resolve));
  // Windows can keep the fixture directory busy for more than 6s after the CLI exits.
  await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:250});
}

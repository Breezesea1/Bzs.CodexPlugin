import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fixture,id,turn} from './fixture.mjs';

const {home,file}=fixture();
process.env.CODEX_HOME=home;
const root=process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname,'..');
const {withServer,executable}=await import('../plugins/bzs-codex-session-title/rpc.mjs');
const opts={windowsHide:true,cwd:home,encoding:'utf8',timeout:30000};
const codex=(...args)=>JSON.parse(execFileSync(executable(),['plugin',...args,'--json'],opts));
let calls=0;
const mock=createServer(async(req,res)=>{
  if (!req.url.endsWith('/responses')) return res.writeHead(404).end();
  let body='';
  for await (const chunk of req) body+=chunk;
  assert.match(body,/修复邮箱注册/);
  calls++;
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const item={type:'message',role:'assistant',id:'msg_1',status:'completed',phase:'final_answer',
    content:[{type:'output_text',text:JSON.stringify({action:'rename',title:'🧩 邮箱注册｜修复验证',reason:'用户目标'})}]};
  function send(type,fields){res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n');}
  send('response.created',{response:{id:'resp_1',status:'in_progress'}});
  send('response.output_item.done',{output_index:0,item});
  send('response.completed',{response:{id:'resp_1',status:'completed',output:[item],usage:{input_tokens:50,output_tokens:30,total_tokens:80}}});
  res.end();
});
mock.listen(0,'127.0.0.1');
await once(mock,'listening');
let panel;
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
    const mcp=(await rpc('mcpServerStatus/list')).data.find(s=>s.name==='bzs-token-speed');
    assert.deepEqual(Object.keys(mcp.tools).sort(),['token_speed','token_speed_board','token_speed_detail'],mcp.toolsError);
  });
  console.log('OK marketplace, installed hooks and MCP tools');
  async function hook(kind,extra) {
    const proc=spawn(process.execPath,[join(headline,'hook.mjs')],{...opts,timeout:45000});
    let out='',err='';
    proc.stdout.on('data',v=>out+=v);
    proc.stderr.on('data',v=>err+=v);
    proc.stdin.end(JSON.stringify({session_id:id,turn_id:turn,transcript_path:file,hook_event_name:kind,...extra}));
    const [code]=await once(proc,'close');
    assert.equal(code,0,err);
    assert.deepEqual(JSON.parse(out),{});
  }
  const name=()=>withServer(async rpc=>(await rpc('thread/read',{threadId:id})).thread.name);
  const status=()=>JSON.parse(readFileSync(join(home,'bzs','headline',id+'.status.json'))).status;
  await hook('SessionStart',{source:'startup'});
  await hook('Stop');
  assert.equal(status(),'renamed');
  assert.equal(await name(),'🧩 邮箱注册｜修复验证');
  await hook('Stop');
  assert.equal(status(),'unchanged');
  await withServer(rpc=>rpc('thread/name/set',{threadId:id,name:'手动命名'}));
  await hook('Stop');
  assert.equal(status(),'manual_title');
  assert.equal(await name(),'手动命名');
  assert.equal(calls,1);
  console.log('OK synthetic Stop input, real CLI with mock model, persisted name, dedup and manual lock');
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
  mock.close();
  rmSync(home,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}

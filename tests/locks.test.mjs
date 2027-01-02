import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync,spawn} from 'node:child_process';
import {once} from 'node:events';

const home=mkdtempSync(join(tmpdir(),'headline-lock-'));
process.env.CODEX_HOME=home;
const moduleUrl=new URL('../plugins/bzs-codex-session-title/state.mjs',import.meta.url).href;
const {exclusive,configFile,directory}=await import(moduleUrl);
mkdirSync(directory,{recursive:true});
const lock=configFile+'.lock';
test.after(()=>rmSync(home,{recursive:true,force:true}));

test('recover an exited legacy PID and release on exception',async()=>{
  const child=spawnSync(process.execPath,['-e','']);
  assert.equal(child.status,0);
  writeFileSync(lock,String(child.pid));
  await assert.rejects(exclusive(lock,()=>{
    assert.equal(readFileSync(lock,'utf8'),String(process.pid));
    throw new Error('task failed');
  },{deadline:Date.now()+500}),/task failed/);
  assert.equal(existsSync(lock),false);
});

test('a legacy process can release and replace the lock during a PID probe',async t=>{
  const child=spawnSync(process.execPath,['-e','']);
  assert.equal(child.status,0);
  writeFileSync(lock,String(child.pid));
  const kill=process.kill;
  let probes=0;
  t.mock.method(process,'kill',(pid,signal)=>{
    if (pid===child.pid && signal===0 && ++probes===2) {
      unlinkSync(lock);
      writeFileSync(lock,String(process.pid),{flag:'wx'});
    }
    return kill(pid,signal);
  });
  await assert.rejects(exclusive(lock,assert.fail,{deadline:Date.now()+100}),{code:'EBUSY'});
  assert.equal(probes,2);
  assert.equal(readFileSync(lock,'utf8'),String(process.pid));
  rmSync(lock);
});

test('live and unknown owners retain their locks until deadline',async()=>{
  for(const owner of [String(process.pid),'','0','-1','123x','4294967297']){
    writeFileSync(lock,owner);
    const deadline=Date.now()+30;
    await assert.rejects(exclusive(lock,()=>assert.fail(),{deadline}),{code:'EBUSY'});
    assert.ok(Date.now()>=deadline);
    assert.equal(readFileSync(lock,'utf8'),owner);
    rmSync(lock);
  }
});

test('two processes recovering a crashed owner enter one at a time',async()=>{
  const run=body=>spawn(process.execPath,['--input-type=module','-e',
    'import {exclusive,configFile} from '+JSON.stringify(moduleUrl)+'; await exclusive(configFile+".lock",async()=>{'+body+'});'
  ],{stdio:['ignore','inherit','inherit','ipc']});
  const owner=run('process.send("ready"); setInterval(()=>{},1000);');
  const closed=once(owner,'exit');
  await Promise.race([once(owner,'message'),closed.then(()=>assert.fail('owner exited early'))]);
  owner.kill();
  await closed;
  const marker=join(home,'active');
  const contenders=[1,2].map(()=>run(`
    const fs=await import('node:fs');
    const marker=${JSON.stringify(marker)};
    fs.writeFileSync(marker,'',{flag:'wx'});
    await new Promise(resolve=>setTimeout(resolve,350));
    fs.unlinkSync(marker);
  `));
  const results=await Promise.all(contenders.map(child=>once(child,'exit')));
  assert.deepEqual(results.map(([code])=>code),[0,0]);
  assert.equal(existsSync(lock),false);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {matchesTranscript,project} from '../plugins/bzs-codex-session-title/backend.mjs';
import {files} from '../plugins/bzs-codex-session-title/state.mjs';

test('only actual user input and final assistant answers are projected',()=>{
  const items=[
    {type:'userMessage',content:[{type:'text',text:'目标'},{type:'image',url:'hidden'}]},
    {type:'agentMessage',phase:'commentary',text:'progress'},
    {type:'commandExecution',aggregatedOutput:'secret'},
    {type:'agentMessage',phase:'final_answer',text:'完成'},
  ];
  assert.deepEqual(project({id:'t',items}),{id:'t',user:'目标',assistant:['完成']});
  assert.throws(()=>files('../../etc'),/UUID/);
});

test('resolve Windows directory aliases without accepting other or archived sessions', t=>{
  const home = mkdtempSync(join(tmpdir(),'bzs-path-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const sessions = join(home,'sessions');
  const alias = join(home,'alias');
  const archived = join(home,'archived_sessions');
  mkdirSync(sessions);
  mkdirSync(archived);
  symlinkSync(sessions,alias,process.platform === 'win32' ? 'junction' : 'dir');
  const file = join(sessions,'a.jsonl');
  const other = join(sessions,'b.jsonl');
  const old = join(archived,'a.jsonl');
  for (const path of [file,other,old]) writeFileSync(path,'');
  assert.equal(matchesTranscript(file,join(alias,'a.jsonl')),true);
  assert.equal(matchesTranscript(file,other),false);
  assert.equal(matchesTranscript(old,old),false);
  assert.throws(()=>matchesTranscript(file,join(alias,'missing.jsonl')),/ENOENT/);
});

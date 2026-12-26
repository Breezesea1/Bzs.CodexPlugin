import {test} from 'node:test';
import assert from 'node:assert/strict';
import {project} from '../plugins/bzs-codex-session-title/backend.mjs';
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

import {mkdirSync,renameSync,writeFileSync} from 'node:fs';
import {directory,timing,timingPath,sessionId,usage} from './store.mjs';

const now = Date.now();
let input = '';
for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
const event = JSON.parse(input);
if (!event.agent_id && event.turn_id && ['PreModelRequest','PostModelRequest'].includes(event.hook_event_name)) {
  const id = sessionId(event.session_id);
  const state = timing(id);
  if (event.hook_event_name === 'PreModelRequest') {
    state.pending = {turn:event.turn_id,start:now,model:event.model};
  } else {
    const prev = state.pending;
    delete state.pending;
    if (prev?.turn === event.turn_id && event.status === 'completed' && event.token_usage && now > prev.start) {
      state.rows.unshift({...usage(event.token_usage),started_at:prev.start,completed_at:now,
        model_id:event.model || prev.model,duration_ms:now-prev.start,query_source:'model_hook'});
      state.rows.length = Math.min(300,state.rows.length);
    }
  }
  mkdirSync(directory,{recursive:true,mode:0o700});
  const path = timingPath(id);
  const tmp = path+'.'+process.pid+'.tmp';
  writeFileSync(tmp,JSON.stringify(state),{mode:0o600});
  renameSync(tmp,path);
}
console.log('{}');

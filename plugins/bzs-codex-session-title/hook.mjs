import {processThread} from './backend.mjs';
import {config,files,load,save} from './state.mjs';

async function handle(event) {
  if (process.env.BZS_HEADLINE_CHILD || event.stop_hook_active || event.agent_id || !config().enabled) return;
  const paths = files(event.session_id);
  if (event.hook_event_name === 'SessionStart' && event.source === 'startup') {
    if (!load(paths.state,null)) save(paths.state,{startup:true});
    return;
  }
  if (event.hook_event_name !== 'Stop' || !event.transcript_path || !event.turn_id) return;
  try {
    const result = await processThread(event,true);
    save(paths.status,{at:new Date(),status:result.status});
  } catch (error) {
    save(paths.status,{at:new Date(),status:'error',code:error.reasonCode || error.code || 'worker_failed'});
    throw error;
  }
}
try {
  let input = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
  await handle(JSON.parse(input));
  console.log('{}');
} catch {
  console.error('Headline 命名失败，请用 cli.mjs status 和 preview 检查');
  process.exitCode = 1;
}

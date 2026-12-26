import {config,configFile,directory,files,load,save} from './state.mjs';
import {processThread} from './backend.mjs';
import {withServer} from './rpc.mjs';

async function main(command='status',arg,effort) {
  const current = config();
  const id = arg || process.env.CODEX_THREAD_ID;
  switch (command) {
    case 'status':
      return {directory,...current,...(id ? {last:load(files(id).status,null),policy:load(files(id).policy,null),manualLock:!!load(files(id).state,{}).locked} : {})};
    case 'enable': case 'disable':
      save(configFile,{...current,enabled:command === 'enable'});
      return config();
    case 'select':
      if (!arg || !/^[a-zA-Z0-9][\w./:-]*$/.test(arg) || (effort && !['minimal','low','medium','high','xhigh'].includes(effort))) {
        throw new Error('select MODEL [minimal|low|medium|high|xhigh]');
      }
      save(configFile,{...current,model:arg === 'default' ? undefined : arg,effort});
      return config();
    case 'models':
      return withServer(async rpc => {
        const result = [];
        let cursor;
        do {
          const page = await rpc('model/list',{cursor});
          for (const m of page.data) result.push({model:m.model,efforts:m.supportedReasoningEfforts.map(s=>s.reasoningEffort)});
          cursor = page.nextCursor;
        } while (cursor);
        return result;
      });
    case 'lock': case 'unlock':
      save(files(id).policy,{locked:command === 'lock'});
      return load(files(id).policy);
    case 'preview': case 'apply':
      return processThread({session_id:id},command === 'apply');
    default: throw new Error('status | models | select | enable | disable | lock | unlock | preview | apply');
  }
}
try {console.log(JSON.stringify(await main(...process.argv.slice(2)),null,2));}
catch (e) {console.error(e.message);process.exitCode=1;}

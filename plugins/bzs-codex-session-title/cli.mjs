import {config,directory,files,load,save,updateConfig} from './state.mjs';
import {routingState,lastRunFile} from './routing.mjs';
import {processThread} from './backend.mjs';
import {listModels} from './rpc.mjs';

async function main(command='status',arg,effort) {
  const id = arg || process.env.CODEX_THREAD_ID;
  switch (command) {
    case 'status': {
      const current = config();
      return {directory,...current,lastRun:load(lastRunFile,null),...(current.models ? {routing:routingState()} : {}),
        ...(id ? {last:load(files(id).status,null),policy:load(files(id).policy,null),manualLock:!!load(files(id).state,{}).locked} : {})};
    }
    case 'enable': case 'disable':
      return updateConfig(current=>({...current,enabled:command === 'enable'}));
    case 'select': {
      if (!arg) throw new Error('select MODEL [EFFORT]');
      return updateConfig(current=>({enabled:current.enabled,model:arg === 'default' ? undefined : arg,effort}));
    }
    case 'configure': {
      if (!arg) throw new Error('configure <JSON 文件>');
      const spec = load(arg,null);
      if (!spec?.models || Object.keys(spec).some(key=>!['models','strategy','cooldownMs','failureThreshold'].includes(key))) {
        throw new Error('请提供包含 models 的模型配置文件，暂停状态由 enable / disable 管理');
      }
      return updateConfig(current=>({...spec,enabled:current.enabled}));
    }
    case 'models':
      return listModels();
    case 'lock': case 'unlock':
      save(files(id).policy,{locked:command === 'lock'});
      return load(files(id).policy);
    case 'preview': case 'apply':
      return processThread({session_id:id},command === 'apply');
    default: throw new Error('status | models | configure | select | enable | disable | lock | unlock | preview | apply');
  }
}
try {console.log(JSON.stringify(await main(...process.argv.slice(2)),null,2));}
catch (e) {console.error(e.message);process.exitCode=1;}

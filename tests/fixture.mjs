import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
export const id = '0198b610-8104-7cfa-9759-42b5648a7351';
export const turn = '0198b610-8104-7cfa-9759-42b5648a7352';
export function fixture() {
  const home = mkdtempSync(join(tmpdir(),'bzs-codex-'));
  const folder = join(home,'sessions/2026/12/26');
  mkdirSync(folder,{recursive:true});
  const file = join(folder,'rollout-2026-12-26T09-00-00-'+id+'.jsonl');
  const timestamp = new Date().toISOString();
  const data = [
    ['session_meta',{id,timestamp,cwd:home,originator:'codex_cli_rs',cli_version:'0.177.4',source:'cli',model_provider:'openai'}],
    ['event_msg',{type:'task_started',turn_id:turn,started_at:Math.floor(Date.now()/1000)-2}],
    ['response_item',{type:'message',role:'user',content:[{type:'input_text',text:'修复邮箱注册'}]}],
    ['event_msg',{type:'user_message',message:'修复邮箱注册',images:[],local_images:[],text_elements:[]}],
    ['event_msg',{type:'task_complete',turn_id:turn,last_agent_message:'完成',duration_ms:2000,completed_at:Math.floor(Date.now()/1000)}],
  ];
  const record = ([type,payload]) => JSON.stringify({timestamp,type,payload})+'\n';
  writeFileSync(file,data.map(record).join(''));
  return {home,file,data,record};
}

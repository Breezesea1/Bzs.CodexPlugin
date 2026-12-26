import {mkdirSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';

export const directory = join(process.env.CODEX_HOME || join(homedir(),'.codex'),'bzs','headline');
export const configFile = join(directory,'config.json');
export function files(id) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new Error('需要有效的 Codex 线程 UUID');
  const root = join(directory,id);
  return {state:root+'.json', policy:root+'.policy.json',lock:root+'.lock',status:root+'.status.json'};
}
export function load(path, fallback) {
  try {
    const value = JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('无效配置');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}
export function save(path, value) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  const tmp = path+'.'+randomUUID();
  writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
  renameSync(tmp,path);
}
export function config() {
  const settings = {enabled:true,...load(configFile,{})};
  if (typeof settings.enabled !== 'boolean' ||
      (settings.model !== undefined && !/^[a-zA-Z0-9][\w./:-]*$/.test(settings.model)) ||
      (settings.effort !== undefined && !['minimal','low','medium','high','xhigh'].includes(settings.effort))) {
    throw new Error('Headline 配置无效');
  }
  return settings;
}
export async function exclusive(lock, task) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  for (let i=0;;i++) {
    try { writeFileSync(lock,String(process.pid),{flag:'wx'}); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (i >= 450) throw new Error('Headline busy: '+lock);
      await wait(250);
    }
  }
  try {return await task();} finally {unlinkSync(lock);}
}

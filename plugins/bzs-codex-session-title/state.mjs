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
export const efforts = ['minimal','low','medium','high','xhigh','max','ultra','persistent'];
export const strategies = ['fallback','round-robin','random'];
export const modelId = /^[a-zA-Z0-9][\w./:-]*$/;
function checkModel(entry,required) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      ((required || entry.model !== undefined) &&
       (typeof entry.model !== 'string' || !modelId.test(entry.model))) ||
      (entry.effort !== undefined && !efforts.includes(entry.effort)) ||
      (entry.timeoutMs !== undefined && (!Number.isSafeInteger(entry.timeoutMs) || entry.timeoutMs < 1 || entry.timeoutMs > 210000))) {
    throw new Error('Headline 模型、思考档位或超时无效');
  }
}

export function validateConfig(settings) {
  if (typeof settings.enabled !== 'boolean') throw new Error('enabled 必须为布尔值');
  if (settings.models === undefined) {
    if (settings.strategy !== undefined) throw new Error('strategy 需要 models');
    checkModel(settings,false);
    return settings;
  }
  if (settings.model !== undefined || settings.effort !== undefined || settings.timeoutMs !== undefined) {
    throw new Error('models 与顶层 model、effort、timeoutMs 不能混用');
  }
  if (!Array.isArray(settings.models) || !settings.models.length) throw new Error('models 不能为空');
  const ids = new Set();
  for (const entry of settings.models) {
    checkModel(entry,true);
    if (Object.keys(entry).some(k=>!['model','effort','timeoutMs'].includes(k))) throw new Error('未知模型配置字段');
    if (ids.has(entry.model)) throw new Error('models 中存在重复模型');
    ids.add(entry.model);
  }
  const {strategy='fallback',failureThreshold=2,cooldownMs=60000} = settings;
  if (!strategies.includes(strategy)) throw new Error('无效的模型调度策略');
  if (!Number.isSafeInteger(failureThreshold) || failureThreshold<1 ||
      !Number.isSafeInteger(cooldownMs) || cooldownMs<0 || cooldownMs>86400000) {
    throw new Error('失败次数或冷却时间无效');
  }
  return {...settings,strategy,failureThreshold,cooldownMs};
}

export function config() {
  const current=load(configFile,{});
  if (current.enabled===undefined) current.enabled=true;
  return validateConfig(current);
}
// Serialize the CLI and the native settings editor, including their read/modify step.
export function updateConfig(change) {
  return exclusive(configFile+'.lock',()=>{
    const current = config();
    const next = validateConfig(change(current));
    if (JSON.stringify(next) !== JSON.stringify(current)) save(configFile,next);
    return next;
  });
}
// Settings and routing hold short locks. A Stop waiting for the previous
// turn shares its own absolute deadline with the calls that follow.
export async function exclusive(lock, task, {deadline=Date.now()+3000}={}) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  for (;;) {
    try { writeFileSync(lock,String(process.pid),{flag:'wx'}); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const remaining = deadline-Date.now();
      if (remaining <= 0) throw Object.assign(new Error('Headline busy: '+lock),{code:'EBUSY'});
      await wait(Math.min(250,remaining));
    }
  }
  try {return await task();} finally {unlinkSync(lock);}
}

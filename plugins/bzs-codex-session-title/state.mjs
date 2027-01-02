import {createServer} from 'node:net';
import {closeSync,fstatSync,linkSync,mkdirSync,openSync,readFileSync,realpathSync,
  renameSync,statSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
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

// Only competing recoveries need a guard. The OS releases it on process exit.
function guardPath() {
  const key=createHash('sha256').update(realpathSync.native(directory).toLowerCase()).digest('hex');
  return process.platform === 'win32'
    ? String.raw`\\.\pipe\bzs-headline-acquire-v1`+key
    : '\0bzs-headline-acquire-v1'+key;
}

function exited(lock) {
  let fd;
  try {
    fd=openSync(lock,'r');
    const value=readFileSync(fd,'utf8');
    if (!/^[1-9]\d{0,9}$/.test(value) || Number(value)>0x7fffffff) return false;
    try { process.kill(Number(value),0); return false; }
    catch (error) { if (error.code!=='ESRCH') return false; }
    // An older client can release the file and exit during the PID probe.
    // Keep its handle open so a replacement cannot reuse its file identity.
    const owner=fstatSync(fd,{bigint:true});
    const current=statSync(lock,{bigint:true});
    return owner.ino===current.ino && owner.dev===current.dev;
  } catch {
    return false;
  } finally {
    if (fd!==undefined) closeSync(fd);
  }
}

function publish(lock) {
  // Publish a complete legacy PID even if killed during the write.
  const tmp=lock+'.'+randomUUID();
  writeFileSync(tmp,String(process.pid),{flag:'wx',mode:0o600});
  try {
    linkSync(tmp,lock);
    return true;
  } catch (error) {
    if (error.code!=='EEXIST') throw error;
    return false;
  } finally { unlinkSync(tmp); }
}

async function tryAcquire(lock,deadline) {
  if (Date.now()>=deadline) return false;
  if (publish(lock)) return true;
  if (!exited(lock)) return false;
  const guard=createServer(socket=>socket.destroy());
  try {
    await new Promise((resolve,reject)=>{
      guard.once('error',reject);
      guard.listen({path:guardPath(),exclusive:true},resolve);
    });
  } catch (error) {
    if (error.code==='EADDRINUSE') return false;
    throw error;
  }
  try {
    if (Date.now()>=deadline || !exited(lock)) return false;
    unlinkSync(lock);
    return publish(lock);
  } finally {
    await new Promise(resolve=>guard.close(resolve));
  }
}

// Settings and routing hold short locks. A Stop shares its absolute deadline.
export async function exclusive(lock, task, {deadline=Date.now()+3000}={}) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  while (!await tryAcquire(lock,deadline)) {
    const remaining=deadline-Date.now();
    if (remaining<=0) throw Object.assign(new Error('Headline busy: '+lock),{code:'EBUSY'});
    await wait(Math.min(250,remaining));
  }
  try {return await task();} finally {unlinkSync(lock);}
}

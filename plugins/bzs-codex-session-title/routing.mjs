import {join} from 'node:path';
import {directory,exclusive,load,save} from './state.mjs';

const path = join(directory,'routing.json');
export const namingBudgetMs = 270000;
export const lastRunFile = join(directory,'last-run.json');
export function routingState() {
  return load(path,{cursor:0,failures:{}});
}

// Keep the global lock only during small read/modify/write operations. Model calls run outside it.
async function update(change) {
  return exclusive(path+'.lock',()=>{
    const state = routingState();
    const result = change(state);
    save(path,state);
    return result;
  });
}

function ordered(settings,state,now,random) {
  const {models,strategy} = settings;
  const ready = entry => (state.failures[entry.model]?.retryAt ?? 0) <= now;
  if (strategy === 'round-robin') {
    const start = state.cursor % models.length;
    const order = [...models.slice(start),...models.slice(0,start)].filter(ready);
    if (order.length) state.cursor = (models.indexOf(order[0])+1)%models.length;
    return order;
  }
  const order = models.filter(ready);
  if (strategy === 'random') {
    for (let i=order.length-1;i>0;i--) {
      const j = Math.floor(random()*(i+1));
      [order[i],order[j]] = [order[j],order[i]];
    }
  }
  return order;
}

function record(state,model,settings,ok,now) {
  if (ok) {
    delete state.failures[model];
    return;
  }
  const previous = state.failures[model];
  const count = (previous?.count ?? 0)+1;
  state.failures[model] = count >= settings.failureThreshold
    ? {count:0,retryAt:now+settings.cooldownMs} : {count,retryAt:0};
}

function failureCode(error) {
  if (error.reasonCode === 'model_output_invalid') return error.code === 'invalid_title' ? 'invalid_title' : 'invalid_output';
  if (error.code === 'ETIMEDOUT') return 'timeout';
  if (error.status === 429 || error.code === 'rate_limited') return 'rate_limited';
  return 'exec_failed';
}

export async function schedule(settings,attempt,{
  apply=false,attempts=[],now=Date.now,random=Math.random,deadline=now()+namingBudgetMs,
  beforeAttempt=()=>{},
}={}) {
  const multi = !!settings.models;
  const plan = state=>ordered(settings,state,now(),random);
  let order = [settings];
  if (multi) {
    const rotate = apply && settings.strategy === 'round-robin';
    order = rotate ? await update(plan) : plan(routingState());
  }
  if (!order.length) {
    throw Object.assign(new Error('所有模型均在冷却，保留原标题'),{reasonCode:'all_cooling'});
  }
  for (const entry of order) {
    await beforeAttempt();
    const start = now();
    if (start >= deadline) throw Object.assign(new Error('命名时间预算已耗尽'),{reasonCode:'deadline'});
    const info = {model:entry.model ?? 'default',effort:entry.effort ?? 'default'};
    // The legacy single-model mode keeps its original 90s per-call timeout.
    const end = multi ? Math.min(deadline,start+(entry.timeoutMs ?? 90000)) : deadline;
    try {
      const result = await attempt({...entry,deadline:end});
      info.status = 'ok';
      return result;
    } catch (error) {
      info.status = failureCode(error);
      if (!multi) throw error;
    } finally {
      const finished = now();
      info.durationMs = Math.max(0,finished-start);
      attempts.push(info);
      if (multi && apply) await update(state=>record(state,entry.model,settings,info.status==='ok',finished));
    }
  }
  throw Object.assign(new Error('所有候选模型均失败，保留原标题'),{reasonCode:'models_exhausted'});
}

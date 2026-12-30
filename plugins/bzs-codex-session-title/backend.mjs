import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {basename,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {runNaming} from './naming.mjs';
import {withServer} from './rpc.mjs';
import {renameOnDesktop} from './desktop.mjs';
import {generate} from './model.mjs';
import {schedule,lastRunFile,namingBudgetMs} from './routing.mjs';
import {directory,load,save,config,files,exclusive} from './state.mjs';

export function matchesTranscript(threadPath, hookPath) {
  if (!threadPath) return false;
  // On Windows Codex expands 8.3 aliases, while the hook can still receive a short path.
  const actual = realpathSync.native(threadPath);
  if (/[\\/]archived_sessions[\\/]/.test(actual)) return false;
  return !hookPath || actual === realpathSync.native(hookPath);
}

export function project(turn) {
  const user = [], assistant = [];
  for (const item of turn.items) {
    if (item.type === 'userMessage') {
      for (const part of item.content) if (part.type === 'text') user.push(part.text);
    } else if (item.type === 'agentMessage' && (!item.phase || item.phase === 'final_answer')) {
      assistant.push(item.text);
    }
  }
  return {id:turn.id,user:user.join('\n'),assistant};
}

// A first turn can end without Stop. Check for edits before the first decision,
// including a manual rename back to the desktop's original title.
async function hasDifferentTitle(threadId,title) {
  const path = join(directory,'..','..','session_index.jsonl');
  let index;
  try {
    index = await open(path,'r');
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  try {
    for await (const line of index.readLines()) {
      if (!line.includes(threadId)) continue;
      let entry;
      try { entry = JSON.parse(line); }
      catch { continue; } // The last append may be incomplete.
      if (entry?.id === threadId && typeof entry.thread_name === 'string' && entry.thread_name !== title) {
        return true;
      }
    }
    return false;
  } finally {
    await index.close();
  }
}

export async function processThread(event,apply=false,model=generate) {
  const threadId = event.session_id;
  const paths = files(threadId);
  const deadline = Date.now()+namingBudgetMs;
  const attempts = [];
  let renameVia;
  return exclusive(paths.lock,async () => {
    try {
      const result = await run();
      if (apply) save(paths.status,{at:new Date(),status:result.status,attempts,renameVia});
      return {...result,attempts,renameVia};
    } catch (error) {
      if (apply) save(paths.status,{at:new Date(),status:'error',code:error.reasonCode || error.code || 'worker_failed',attempts,renameVia});
      throw error;
    } finally {
      if (apply && attempts.length) save(lastRunFile,{at:new Date(),attempts});
    }
  },{deadline});

  async function run() {
    const settings = config();
    if (!settings.enabled) return {status:'disabled'};
    if (load(paths.policy,null)?.locked) return {status:'locked'};
    const state = load(paths.state,{});
    return withServer(async rpc => {
      const metadata = async () => {
        const {thread} = await rpc('thread/read',{threadId});
        if (thread.id !== threadId || thread.ephemeral || thread.parentThreadId ||
            !matchesTranscript(thread.path,event.transcript_path)) {
          throw new Error('无法确认活动会话归属');
        }
        return thread;
      };
      const list = (limit,sortDirection) => rpc('thread/turns/list',{threadId,limit,sortDirection,itemsView:'full'});
      async function read({titleOnly=false}={}) {
        const thread = await metadata();
        const title = thread.name ?? '';
        if (titleOnly) return {title};
        const page = await list(6,'desc');
        const last = page.data[0];
        const turns = page.data.map(project).reverse();
        if (page.nextCursor) {
          const first = (await list(1,'asc')).data[0];
          if (first) turns.unshift(project(first));
        }
        const policy = load(paths.policy,null);
        const fingerprint = createHash('sha256').update(JSON.stringify(turns)).digest('hex');
        return {
          title,turns,turnCount:turns.length,latestUserId:last?.id,fingerprint,
          running:last?.status === 'inProgress' || thread.status?.type === 'active',
          deleted:last && ['failed','interrupted'].includes(last.status),
          titlePolicy:typeof policy?.locked === 'boolean' ? policy : null,project:basename(thread.cwd),
        };
      }
      // Stop can precede the final task_complete record on disk.
      let initial = await read();
      for (let i=0; event.turn_id && i<12 && (initial.running || initial.latestUserId !== event.turn_id); i++) {
        await wait(300);
        initial = await read();
      }
      if (!initial.turns.some(turn => turn.user.trim())) return {status:'empty'};
      if (!state.lastFingerprint && !state.locked && !initial.titlePolicy && state.pendingTitle !== initial.title) {
        initial.manualOverride = !!initial.title;
        if (state.startup) {
          // Persist even an empty baseline before the model can fail or become stale.
          const titleHash = createHash('sha256').update(initial.title).digest('hex');
          initial.manualOverride = (state.initialTitleHash !== undefined && state.initialTitleHash !== titleHash) ||
            await hasDifferentTitle(threadId,initial.title);
          if (apply && !initial.manualOverride && state.initialTitleHash === undefined) {
            state.initialTitleHash = titleHash;
            save(paths.state,state);
          }
        }
      }
      const backend = {
        read:opts => opts ? read(opts) : initial,
        generate:(context,selected) => model(context,selected,directory),
        saveState:value => save(paths.state,value),
        async rename(name,expectedTitle) {
          async function check() {
            const latest = await read();
            if (latest.title !== expectedTitle || latest.fingerprint !== initial.fingerprint ||
                latest.running || latest.deleted || latest.titlePolicy?.locked || !config().enabled) {
              throw new Error('改名前会话或策略已变化');
            }
          }
          if (await renameOnDesktop(event,name,expectedTitle,check)) {
            renameVia = 'desktop';
            return;
          }
          await check();
          renameVia = 'app-server';
          await rpc('thread/name/set',{threadId,name});
        },
      };
      const result = await runNaming({backend,state,apply,eventUserId:event.turn_id,
        schedule:attempt=>schedule(settings,attempt,{apply,attempts,deadline,
          beforeAttempt() {
            if (load(paths.policy,null)?.locked || JSON.stringify(config()) !== JSON.stringify(settings)) {
              throw Object.assign(new Error('模型配置或锁定策略已变化'),{reasonCode:'settings_changed'});
            }
          },
        }),
        renameOptions:{requireFormat:true,maxTurns:6,projectHint:initial.project}});
      if (apply && ['renamed','kept','unchanged'].includes(result.status) && load(paths.policy,null)?.locked === false) {
        // End explicit takeover. Later manual changes must be protected again.
        save(paths.policy,{auto:true});
      }
      return result;
    });
  }
}

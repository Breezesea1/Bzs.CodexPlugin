import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {executable} from './rpc.mjs';

const instructions = readFileSync(new URL('./prompt.md',import.meta.url),'utf8')
  .replaceAll('{{max_title_chars}}','48');

export function generate(context, config, directory) {
  const args = ['exec','--ephemeral','--skip-git-repo-check','--sandbox','read-only',
    '--disable','hooks','--disable','plugins','--disable','apps','--disable','shell_tool',
    '--disable','multi_agent','--disable','memories','-c','web_search="disabled"',
    '-c','mcp_servers={}','-c','approval_policy="never"','-c','project_doc_max_bytes=0',
    '--output-schema',join(import.meta.dirname,'decision.json')];
  if (config.model) args.push('--model',config.model);
  if (config.effort) args.push('-c','model_reasoning_effort='+JSON.stringify(config.effort));
  const timeout = Math.min(config.timeoutMs ?? 90000, (config.deadline ?? Infinity)-Date.now());
  const timedOut = () => Object.assign(new Error('模型调用超时'),{code:'ETIMEDOUT'});
  if (timeout <= 0) return Promise.reject(timedOut());
  return new Promise((resolve,reject) => {
    const proc = spawn(executable(), [...args,'-'], {
      cwd:directory, windowsHide:true, env:{...process.env,BZS_HEADLINE_CHILD:'1'},
      stdio:['pipe','pipe','pipe'],
    });
    let output = '', limited = false, expired = false;
    const timer = setTimeout(()=>{
      expired = true;
      proc.kill();
      proc.stdout.destroy();
      proc.stderr.destroy();
    },timeout);
    timer.unref();
    proc.stdout.setEncoding('utf8').on('data',chunk => {output += chunk;});
    // stderr includes the prompt. Never put it in diagnostic logs.
    proc.stderr.setEncoding('utf8').on('data',chunk=>{
      if (/^ERROR: .*\b(429|rate.limit|too many requests)\b/im.test(chunk)) limited = true;
    });
    proc.on('error',reject);
    proc.stdin.on('error',error=>{if (!expired) {proc.kill();reject(error);}});
    proc.once('close',(code,signal) => {
      clearTimeout(timer);
      if (expired) reject(timedOut());
      else if (code !== 0) reject(Object.assign(new Error('codex exec failed ('+(signal ?? code)+')'),
        {code:limited ? 'rate_limited' : 'exec_failed'}));
      else resolve({text:output,finishReason:'stop'});
    });
    proc.stdin.end(instructions+'\n'+JSON.stringify(context));
  });
}

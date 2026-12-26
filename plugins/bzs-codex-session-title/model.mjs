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
  return new Promise((resolve,reject) => {
    const proc = spawn(executable(), [...args,'-'], {
      cwd:directory, windowsHide:true, timeout:90000, env:{...process.env,BZS_HEADLINE_CHILD:'1'},
      stdio:['pipe','pipe','pipe'],
    });
    let output = '';
    proc.stdout.setEncoding('utf8').on('data',chunk => {output += chunk;});
    // stderr includes the prompt. Never put it in diagnostic logs.
    proc.stderr.resume();
    proc.on('error',reject);
    proc.stdin.on('error',reject);
    proc.once('close',(code,signal) => {
      if (code !== 0) reject(new Error('codex exec failed ('+(signal ?? code)+')'));
      else resolve({text:output,finishReason:'stop'});
    });
    proc.stdin.end(instructions+'\n'+JSON.stringify(context));
  });
}

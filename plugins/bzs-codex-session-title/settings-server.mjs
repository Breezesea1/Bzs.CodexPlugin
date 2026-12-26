import {createInterface} from 'node:readline';
import {readFileSync} from 'node:fs';
import {config,updateConfig} from './state.mjs';
import {listModels} from './rpc.mjs';
import {applySettings,settingsForm} from './settings.mjs';

const {version}=JSON.parse(readFileSync(new URL('./.codex-plugin/plugin.json',import.meta.url),'utf8'));
const serverInfo={name:'bzs-headline-settings',title:'Headline',version};
const readTool='settings.read', updateTool='settings.update';
const extensions={'openai/settings':{readTool,updateTool}};
const capabilities={tools:{},extensions};
const object={type:'object'};
const ui={visibility:['app']};
const tools=[
  {name:readTool,title:'读取 Headline 设置',_meta:{ui},annotations:{readOnlyHint:true,openWorldHint:false},
    inputSchema:{...object,properties:{},additionalProperties:false},
    outputSchema:{...object,properties:{schema:object,values:object,layout:{type:'array',items:object}},required:['schema','values']}},
  {name:updateTool,title:'更新 Headline 设置',_meta:{ui},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},
    inputSchema:{...object,properties:{set:{...object,minProperties:1,additionalProperties:{type:['string','integer','boolean']}}},
      required:['set'],additionalProperties:false},
    outputSchema:{...object,properties:{values:object},required:['values']}},
];

// Never launch an App Server during MCP discovery. A save is followed by a fresh read.
let catalog=[], expires=0;
async function settings(name,args) {
  if (!args || typeof args!=='object' || Array.isArray(args) ||
      !(name===readTool ? !Object.keys(args).length :
        name===updateTool && Object.keys(args).length===1 && Object.hasOwn(args,'set'))) {
    throw new Error('无效的设置请求');
  }
  if (Date.now()>=expires) {
    try { catalog=await listModels(); }
    catch { catalog=[]; }
    expires=Date.now()+(catalog.length ? 30000 : 3000);
  }
  if (name===readTool) return settingsForm(config(),catalog);
  const next=await updateConfig(current=>applySettings(current,args.set,catalog));
  return {values:settingsForm(next,catalog).values};
}

async function request(method,params) {
  switch (method) {
    case 'server/discover':
      return {supportedVersions:['2026-07-28'],ttlMs:60000,cacheScope:'private',
        _meta:{'io.modelcontextprotocol/serverInfo':serverInfo},capabilities};
    case 'initialize':
      return {protocolVersion:params.protocolVersion,serverInfo,capabilities:{...capabilities,experimental:extensions}};
    case 'ping': return {};
    case 'tools/list': return {tools};
    case 'tools/call':
      try {
        const structuredContent=await settings(params.name,params.arguments ?? {});
        return {content:[],structuredContent};
      } catch (error) {
        // Do not expose file paths, config contents or subprocess diagnostics to the client.
        const text=error.code || error instanceof SyntaxError || error instanceof TypeError
          ? '无法读写 Headline 设置，请检查本地配置文件和权限。' : error.message;
        return {isError:true,content:[{type:'text',text}]};
      }
    default: throw Object.assign(new Error('Method not found'),{code:-32601});
  }
}

for await (const line of createInterface({input:process.stdin})) {
  let msg;
  try {msg=JSON.parse(line);}
  catch {console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}}));continue;}
  if (msg?.id===undefined) continue;
  const response={jsonrpc:'2.0',id:msg.id};
  try {
    const result=await request(msg.method,msg.params ?? {});
    response.result=msg.method==='initialize' ? result : {resultType:'complete',...result};
  } catch (error) {
    response.error={code:error.code ?? -32603,message:error.message};
  }
  console.log(JSON.stringify(response));
}

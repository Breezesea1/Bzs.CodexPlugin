import {withServer} from './rpc.mjs';
import {directory} from './state.mjs';

const plugin = 'codex-app-tools@openai-bundled';
const server = 'codex_app';

// The temporary thread hosts MCP only. The originating Stop event identifies
// the desktop conversation, both as the caller and as the explicit target.
async function connect(rpc, event) {
  const {thread} = await rpc('thread/start',{
    cwd:directory, ephemeral:true, approvalPolicy:'never', sandbox:'read-only',
  });
  if (!thread.ephemeral) return null;
  const {data} = await rpc('mcpServerStatus/list',{threadId:thread.id,serverName:server});
  const app = data.find(entry => entry.name === server && entry.pluginId === plugin);
  if (!app?.tools?.read_thread || !app.tools.set_thread_title) return null;

  const threadId = event.session_id;
  async function call(tool,args) {
    const result = await rpc('mcpServer/tool/call',{
      threadId:thread.id, server, tool, arguments:{threadId,...args},
      _meta:{'openai/threadId':threadId,'openai/turnId':event.turn_id},
    });
    if (result.isError) throw new Error('桌面端工具调用失败');
    return JSON.parse(result.content[0].text);
  }
  const {thread:current} = await call('read_thread',{includeTurns:false});
  if (current?.id !== threadId || current.kind !== 'codex' || current.hostId !== 'local') return null;
  return {current,call};
}

export async function renameOnDesktop(event,name,expectedTitle,check,openServer=withServer) {
  if (event.hook_event_name !== 'Stop' || !event.turn_id || !process.env.CODEX_APP_TOOLS_PIPE_PATH) return false;
  let connected = false;
  try {
    return await openServer(async rpc => {
      const app = await connect(rpc,event);
      if (!app) return false;
      connected = true;
      if (expectedTitle && app.current.title !== expectedTitle) throw new Error('桌面端标题已变化');
      await check();
      const saved = await app.call('set_thread_title',{source:'codex',title:name});
      if (saved.threadId !== event.session_id || saved.title !== name) throw new Error('桌面端改名确认不一致');
      return true;
    },{
      args:['--disable','hooks','--disable','apps','-c','mcp_servers={}',
        '-c','plugins.'+plugin+'.mcp_servers.codex_app.enabled=true'],
      timeout:3000,
    });
  } catch (error) {
    // Fall back only during discovery. Never replay a rejected or uncertain write.
    if (connected) throw error;
    return false;
  }
}

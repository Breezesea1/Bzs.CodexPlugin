# TokenPulse

从本机 Codex 会话记录读取用量，通过可选的模型请求 Hook 添加计时。无需修改 app.asar 或访问模型凭据。

## 查询

| MCP 工具 | 返回内容 |
| --- | --- |
| `token_speed` | 最新请求、近 10 分钟加权均速、窗口均速和峰值、上轮吞吐与缓存 |
| `token_speed_detail` | 最近最多 300 条用量的汇总、按模型计数、最近 32 个计时样本及 24 轮历史 |
| `token_speed_board` | 最近一小时内有模型流量的本地会话，包括 ID、活动时间与窗口统计 |

前两个工具接收 `session_id`，使用 Codex 线程 UUID。未提供时只使用进程的 CODEX_THREAD_ID。共享 MCP 连接可能没有当前线程信息，请优先显式传入。找不到会话会返回错误，避免误查同目录下的其他对话。

## 本地面板

在仓库根目录运行以下命令，打开终端打印的地址。在 Codex 环境中可用 `$env:CODEX_THREAD_ID` 代替示例 UUID。

```powershell
node .\plugins\bzs-token-speed\panel.mjs "<线程 UUID>"
```

面板绑定单一会话，通过 127.0.0.1 随机端口和随机访问路径提供服务。不要分享该地址。每 1.5 秒刷新一次，页面隐藏时停止刷新。可暂停、悬停或使用方向键查看最近 24 个样本。Ctrl+C 退出。当前采用独立浏览器面板，没有注入输入框或自动跟随桌面切换会话。

## 统计口径

- 请求速率按输出 token 除以 PreModelRequest 到 PostModelRequest 的经过时间计算。包含首字等待和部分 Hook 调度开销。仅统计有用量、耗时至少 80 ms 的成功样本。同步 Hook 每次请求启动两个短时 Node 进程，有额外开销。
- 轮次速率按该轮输出 token 除以整轮耗时计算，包含工具和等待。首 token 延迟只使用 task_complete 提供的 time_to_first_token_ms。请求进行中显示计时，结束后才给出速度。没有逐 token 流式解码速度。
- 汇总以本地 sessions 目录下的 token_usage_record 为主。旧格式使用 token_count 累计差值去重。输入包含缓存读取，输出包含推理时不重复相加。计时与用量的窗口分别保留最近 300 条，启用 Hook 前的历史请求没有计时。
- 面板和 MCP 只输出统计数据。计时文件位于 `$CODEX_HOME/bzs/tokenpulse`。会话文件格式可能随 Codex 版本变化，当前要求本机存在 UUID 命名的 JSONL 会话，未落盘的临时会话和纯云端会话不可用。

# Headline

在新建会话中，每轮结束后根据原始目标与最近 6 轮内容生成稳定标题，例如「🧩 邮箱注册｜修复验证码过期」。保留原插件的多语言提示词、格式检查、重试和手动改名保护。

## 使用

从仓库根目录运行以下 PowerShell 命令。将线程 ID 替换为目标会话 UUID。在有 CODEX_THREAD_ID 的环境中可以省略 ID。

```powershell
$cli = ".\plugins\bzs-codex-session-title\cli.mjs"
$id = "<线程 UUID>"
node $cli status $id
node $cli models
node $cli select "<模型ID>" low
node $cli select default
node $cli preview $id
node $cli lock $id
node $cli unlock $id
node $cli apply $id
node $cli disable
node $cli enable
```

- `preview` 会调用模型，但不写标题。`apply` 立即执行一次。模型和推理档位应从 `models` 输出中选择，默认继承本机 Codex CLI 配置。暂停与选模是全局设置。
- `lock` 固定本线程，`unlock` 允许下一次成功处理时接管当前标题。安装前已有名称的会话默认跳过。插件已接管后发现标题被外部改动会停用该线程的自动改名。用 `status` 查看最近一次 Hook 状态。
- 仅在收到 startup 的新会话首轮，将初始名称视为宿主自动生成。Codex 未提供可靠的标题来源标记，首轮中途手动改名请先锁定。写入前会复查标题、指纹和锁，接口本身没有原子条件写入，极短的并发窗口仍存在。
- 用户状态在 `$CODEX_HOME/bzs/headline`。若客户端强制终止留下 `<UUID>.lock`，先核实文件记录的进程已退出再清理该文件。关闭会话可能取消尚未完成的异步 Hook。

## 实现与数据范围

通过 App Server 的 `thread/read` 和 `thread/turns/list` 读取指定会话，仅提取用户文本和助手最终答复，跳过工具结果、推理和进度消息。发送给命名模型的数据包括当前标题、项目目录末级名称、原始需求前 800 个字符和最近 6 轮截取的文本（每轮用户 2000、助手 3000 个字符）。请在允许该模型处理这些内容的环境启用。每次生成通常调用一次模型，格式校验需要时最多重试一次。

命名通过 `codex exec --ephemeral` 在独立目录中运行，使用只读沙箱并关闭子进程 Hooks、插件、Apps、Shell 工具和网页搜索。不读取或复制 ZCode 的凭据。模型返回结构化决策，校验通过后用 `thread/name/set` 写入并读回确认。当前已打开的桌面列表可能需要刷新才能显示新名称。

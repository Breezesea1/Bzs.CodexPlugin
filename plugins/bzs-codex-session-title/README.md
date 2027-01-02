# Headline

在新建会话中，每轮结束后根据原始目标与最近 6 轮内容生成稳定标题，例如「🧩 邮箱注册｜修复验证码过期」。保留原插件的多语言提示词、格式检查、重试和手动改名保护。

## 在 Codex 桌面端设置

打开插件列表，进入已安装的 **Headline** 详情页，在 **设置** 中修改。升级后若仍显示旧版，请重新打开 Codex 并检查插件及两个 Hook 的启用和信任状态。未提供原生设置入口的客户端可继续使用命令行。

1. 用「启用自动命名」暂停或恢复命名。暂停后仍可编辑设置。
2. 在「模型 1」选择完整模型 ID。默认继承 Codex 的模型，选定具体模型后显示调度策略、备用顺位和故障处理。只选择允许接收会话摘要的模型。
3. 从空位添加模型时会追加到队尾。选择已有模型会交换两项的位置，档位和超时随模型移动。选「未使用」可移除一项，其余顺位前移。仅剩一项时可恢复继承默认模型。
4. 按模型设置思考档位和超时（毫秒）。替换模型会保留超时，原档位不受支持时恢复默认档位。界面提供五个顺位，已通过 CLI 配置更多模型时会展示全部。

每次修改单独保存，下一次命名读取新配置。设置服务通过本地 stdio MCP 提供 `openai/settings`，与 CLI 共用 `$CODEX_HOME/bzs/headline/config.json`。读取设置时按需查询 Codex 模型目录，成功结果缓存 30 秒。目录不可用时保留已配置模型。读取和保存设置不会生成标题，也不会读取会话正文。

## 命令行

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
- 对收到 startup 的新会话，插件在首次尝试前记下标题指纹，并核对本机 `session_index.jsonl` 中该会话的改名记录。首轮中断、模型超时或新消息使结果过期时，初始标题未变就能在后续轮次重试。检测到标题变动时会保护手动改名。若首次记录本身就是手动标题，请用 `lock` 固定。写入前会复查标题、指纹和锁，接口本身没有原子条件写入，极短的并发窗口仍存在。
- 首次命名时，如果下一轮已经开始且仍在进行，插件只根据截至本次 Stop 的已完成内容生成标题。后续轮次完成后由新的 Stop 处理。独立 App Server 将未结束的轮次显示为 `interrupted` 时，插件会核对本机会话记录里的轮次事件。最近状态中 `running` 表示仍在进行，`interrupted` 表示中断，`failed` 表示失败，`archived` 表示会话已归档。
- 用户状态在 `$CODEX_HOME/bzs/headline`。客户端强制终止后，下次申请同一把锁时，插件会自动回收已确认进程退出的 PID 锁。持锁进程仍在运行或无法确认归属时，会等待到超时。关闭会话可能取消尚未完成的异步 Hook。

## 多模型调度

原来的单模型设置仍然有效。使用多模型时，先运行 `node $cli models` 查看本机的模型 ID 和可用档位，再复制 [示例配置](models.example.json) 并按需编辑。文件只列入允许处理会话内容的模型。以下命令在仓库根目录执行。

```powershell
$cli = ".\plugins\bzs-codex-session-title\cli.mjs"
node $cli configure ".\plugins\bzs-codex-session-title\models.example.json"
node $cli status
```

`configure` 校验文件格式并写入用户配置，保留原有启用或暂停状态。模型 ID 必须唯一，插件不校验账号访问权限。单模型用 `node $cli select "<模型ID>" low`，恢复继承 Codex 默认选项用 `node $cli select default`。这些命令仅改变本插件的设置。回退到旧版前先恢复单模型。

| strategy | 如何选用模型 |
| --- | --- |
| `fallback`（默认） | 按数组顺序依次尝试 |
| `round-robin` | 每项命名任务轮换首选模型，轮询位置由本机各会话共享 |
| `random` | 每次打乱顺序，同一任务不重复选择已失败的模型 |

- 模型按顺序调用，得到合法决策就停止。每个模型可单独设置 `effort` 和 `timeoutMs`（默认 90000 毫秒）。多模型下同一模型的格式反馈重试共用其时间上限。Stop Hook 的上限为 300 秒，启动后前 270 秒用于等待会话就绪和调用模型，剩余 30 秒预留给写回。四个模型各设置 60000 毫秒时，前 270 秒中还可容纳 30 秒的其他开销。
- 调用失败、超时、无效 JSON 或不合规的新标题会触发切换。某个模型连续失败 `failureThreshold` 次（默认 2）后跳过 `cooldownMs` 毫秒（默认 60000，设为 0 关闭），到期可重试。全部失败或冷却时保留原标题并报告错误。写入失败不会触发切换。
- `status` 中 `lastRun.attempts` 按调用次序列出最近一次任务的模型、档位、耗时和结果。超时记为 `timeout`，可识别的限流记为 `rate_limited`，其他执行错误记为 `exec_failed`。`routing.failures` 记录跨会话的失败次数和冷却到期时间（Unix 毫秒）。`status <线程 UUID>` 还显示该线程的最后处理结果。预览不改变轮询位置和冷却记录。

## 实现与数据范围

通过 App Server 的 `thread/read` 和 `thread/turns/list` 读取指定会话，仅提取用户文本和助手最终答复，跳过工具结果、推理和进度消息。发送给命名模型的数据包括当前标题、项目目录末级名称、原始需求前 800 个字符和最近 6 轮截取的文本（每轮用户 2000、助手 3000 个字符）。请在允许该模型处理这些内容的环境启用。通常只调用一次。若模型要求保留不合规的旧标题，会带反馈再试一次。启用多模型后，失败转移会将同一份对话摘要输入发送给下一候选，可能产生额外用量。

命名通过 `codex exec --ephemeral` 在独立目录中运行，使用只读沙箱并关闭子进程 Hooks、插件、Apps、Shell 工具和网页搜索。不读取或复制 ZCode 的凭据。

自动改名时，Stop Hook 优先通过本机 Codex 桌面端的 `read_thread` 核对会话，再调用 `set_thread_title`，让已打开的客户端直接处理改名。插件使用只读临时会话连接内置工具，传入原会话和轮次 ID，无需额外调用模型。写入后通过 `thread/read` 读回确认。

运行 `node $cli status $id` 查看最近一次改名的 `last.renameVia`。值为 `desktop` 表示桌面端已确认写入。桌面工具不可用或使用 CLI 手动改名时，插件通过 `thread/name/set` 写入，记录为 `app-server`，侧边栏可能需要刷新。桌面写入超时或确认异常时，插件会报告错误并保留待核对状态，避免重复写入。

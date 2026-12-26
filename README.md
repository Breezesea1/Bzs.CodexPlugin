# Bzs Codex Plugins

本地 Codex 插件市场，包含从 Bzs.ZCodePlugin 移植的两个独立插件。无需安装 npm 依赖或修改客户端文件。

| 插件 | 安装名 | 功能 |
| --- | --- | --- |
| [Headline](plugins/bzs-codex-session-title/README.md) | `bzs-codex-session-title` | 每轮结束后自动生成「emoji 对象｜目标」标题，支持多模型故障转移、轮询、随机选择、暂停、预览和锁定 |
| [TokenPulse](plugins/bzs-token-speed/README.md) | `bzs-token-speed` | 会话用量、缓存命中、请求吞吐、整轮首 token 延迟、三个 MCP 工具与本地动态图表 |

## 在 Windows 上安装

使用 Node.js 22.14+ 和支持插件市场、Hooks 与 App Server 的 Codex。确保命令行能找到 `node` 和 `codex.exe`。桌面端提供 `CODEX_APP_RUNTIME_CLI_PATH` 时，Headline 优先用该可执行文件。开发验证环境为 Windows、Node.js 25.1.0、Codex Desktop CLI 0.180.0-alpha.5.1。

在仓库根目录打开 PowerShell，按需安装其中一个或两个插件。

```powershell
codex plugin marketplace add (Get-Location).Path
codex plugin add bzs-codex-session-title@bzs-codex
codex plugin add bzs-token-speed@bzs-codex
```

重新打开 Codex，在 Hooks 设置或 CLI 的 `/hooks` 中审核并信任需要的脚本。只安装插件不会自动信任 Hook。Headline 使用 SessionStart 和异步 Stop。TokenPulse 的 PreModelRequest、PostModelRequest 用于请求计时，只查历史用量时可以不启用。请用新会话验收，旧会话的已有名称默认受保护。

启用 Headline 后会额外调用 Codex 配置的模型，可能产生费用。先查看 [Headline 的数据范围](plugins/bzs-codex-session-title/README.md)。TokenPulse 本地面板由用户按需启动，未修改 Codex 输入框。

## 开发与验证

```powershell
npm test
npm run test:integration
```

单元测试使用合成会话，覆盖标题决策、手动锁、漂移、JSONL 增量读取、重复计数、请求计时和 MCP stdio。集成测试需要本机 Codex 和回环网络，在临时 CODEX_HOME 安装两个插件，检查 Hook 和 MCP 发现，以合成事件调用安装后的脚本，通过模拟 Responses 服务驱动真实 codex exec，重新打开 App Server 核对标题，并验证面板接口。测试不会替用户信任 Hook，未覆盖真实账号模型表现和桌面侧栏刷新。

## CI 与发布

推送分支、提交 PR 或手工运行 [GitHub Actions](https://github.com/Breezesea1/Bzs.CodexPlugin/actions/workflows/ci.yml) 会执行两组检查。

- Linux 使用最低支持版本 Node.js 22.14.0 运行单元测试。
- Windows 使用 Node.js 24 运行单元测试，从当前提交打包插件市场，在临时目录解压并用 Codex CLI 0.177.4 运行集成测试。无需配置 API Key。

Windows 任务成功后可在工作流页面下载 `bzs-codex-marketplace` 产物，保留 14 天。解开外层压缩包，按 `SHA256SUMS` 核对内层 ZIP，再解压内层 ZIP 进行本地安装。ZIP 只包含市场清单、插件目录和根 README。开发测试请使用源码仓库。

`npm run package` 从当前 HEAD 生成 `dist/` 下的 ZIP 和校验文件，未提交的改动不参与打包。根 `package.json` 中的版本代表市场发行版，每个插件在自己的 `.codex-plugin/plugin.json` 中维护版本。

正式发行时，在已验证的提交上推送与市场版本完全一致的标签，例如 `v1.0.0`。标签流水线重新验证，两个任务均通过后才会校验并上传同一份 ZIP 和 SHA256SUMS 到 [GitHub Releases](https://github.com/Breezesea1/Bzs.CodexPlugin/releases)。普通推送和手动运行不创建 Release。

## 移除

```powershell
codex plugin remove bzs-codex-session-title@bzs-codex
codex plugin remove bzs-token-speed@bzs-codex
codex plugin marketplace remove bzs-codex
```

移除插件不会撤销已改的标题。用户状态保存在 `$CODEX_HOME/bzs`，默认位于 `~/.codex/bzs`。插件升级时应保留该目录。

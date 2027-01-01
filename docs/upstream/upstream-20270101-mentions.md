# 补移植输入框 @ 分类与多选

从 `codex/upstream-20270101` 的 `a7e8cc0d026b2067fe29c67df37f189e5dd016b0` 建立 `codex/upstream-20270101-mentions`。本次补回先前选择性评估暂缓的输入框改动。上游核对至 `002cf803926fc74283387fb99f330ad48cd6eb79`，不推进全仓、浏览器或选择性评估截止点。

## 提交对应关系

| 上游 | 本地 | 范围 |
| --- | --- | --- |
| `428e3cc81902ebcbbe9c3f9797e212e4f80d2dcb` | `9e221dca663296a559c907921034275e4240f350` | 文件和文件夹过滤、分类、多选基础组件与引用路径提示。共享模块随下列提交适配。 |
| `680ca134ffe57cc67fc531884b10150339d18bfe` | `50ae2192d5b78b0b61e4db1a7a6bc634bbaf7e25` | 按分区加载候选、过期请求取消、批量选择接口、事务写入及草稿事件。 |
| `ca780cc7931bb019e5a2e9a2285db94723ac2a81` | `96cefb12db544f0453c8f5f69f812759fb486f28` | 跨分类选择、核对已选项、替换引用、慢操作取消和同名文件路径提示。采用此次改动的 F2 和引用菜单，移除早期方向键编辑设置。 |
| `eaeb419098c582acca6af2a72d380e4572f1cf52` | `96cefb12db544f0453c8f5f69f812759fb486f28` | 仅取引用编辑需要的 `useContextMenu` 和生命周期测试，不替换其他菜单。 |
| `b0e43bae3cba5d06a27a3ace1e214d813dc58671` | `c19fbfda58495e2d3fa061fbf8b08a511f4efdbc`、`96cefb12db544f0453c8f5f69f812759fb486f28` | 复用上一轮的原标签页运行时。本轮补回网页分类、来源图标、状态提示。 |
| `002cf803926fc74283387fb99f330ad48cd6eb79` | `4206c7ea2c6f0cc3b9d680235921e3db5fd6d868` | 多选、上一个分类、下一个分类、返回的自定义、清除、冲突检查及恢复。 |

## 联合接线与本地适配

以上四个输入框提交的编辑器接线集中于 `8538a695da13930c2dc2b8cee28e86be855cf567`。输入框子任务在 `/home/lenovo/code/Lexora-mention-editor` 的 `codex/upstream-20270101-mention-editor` 上完成，临时提交 `0ccf36b5be3a7250add96b414426c13ab56954a2` 的十个文件已纳入联合接线，并在集成版本修复中文组词期间保留筛选、首次重编辑时解析工作目录与目录返回快捷键。验收以联合接线提交为准。

- 在任务输入框键入 `@`，顶部依次显示全部、文件、伙伴、会话、网页、引用。`@fi:` 只查文件，`@fo:` 只查文件夹。Windows 默认用 Ctrl+Enter 勾选、Shift+上下键连选、Alt+上下键切换分类、Alt+左键返回。选中文件引用后可按 F2 或打开引用菜单替换。
- 文件、伙伴、会话和引用可以跨分类勾选，网页单独选择。已有多选时先确认或取消，再选原标签页。已有会话中选择来源才请求发现和授权。网页发送前继续校验有效性。
- 保留本地目录授权、WSL 文件处理、Office 与正文选区、中文输入触发、大段文字转附件、草稿和任务布局。使用本地资源来源与数据库，不引入 SSH 工作区、远程文件协议、历史索引迁移、插件 API 升级或 Rust 引擎变化。

## 验证

- WSL 联合 Vitest 60 个文件、734 项通过。范围包括输入框、草稿、文件和文件夹搜索、批量写入和回滚、快捷键、引用投影、Office 选区与网页引用等。服务端另跑 18 个文件、359 项通过，两次范围有交集，不累计。
- `pnpm type-check`（应用和 Node）、变更 TS/Vue 文件的 ESLint 零警告、`git diff --check` 和 `node --check .playwright/scripts/__tests__/file-explorer.e2e.mjs` 通过。补充顶栏网页入口、多选隔离和新任务草稿测试。
- Windows `D:\dev\Lexora-win` 干净检出 `8538a695da13930c2dc2b8cee28e86be855cf567`。从实际桌面使用开发数据目录 `.xtlaw-dev` 启动 `XTLaw Dev`，窗口响应并激活，`runtime.ready` 1 次，凭据解密和启动失败均为 0。控制台仍有 2 条 `SANDBOX_BACKGROUND_PREPARATION_FAILED` 和 1 条 `EXTENSION_OPERATION_FAILED`，上一轮预览也有相同提示，影响未确认。
- Windows Playwright E2E、外部浏览器实际授权、真实 Office 联合交互、打包与安装包验证未跑。用户在 Windows 预览反馈其他目录正常。一个不可读的空间绑定路径经 Windows 核查返回 `ENOENT`，保留原绑定。

## 合并与云端验证范围

本地 `master` 已快进合入 `b4067dd4cb800ba6c66b22a874296e237366ea27`。与预览提交 `8538a695d` 的差异只有文档。文件树、浏览器、引用面板相关临时分支与工作树已清理。独立聊天过程折叠功能不在本次合并范围。

按要求跳过 macOS。现有 `XTLaw CI` 将 `docs/` 变更归入原生平台矩阵，无法单独取消一个平台。本次在 `QAyong/XTLaw` 以 `origin/master` 为基线，用仅含非文档差异的草稿 PR 验证，包含本地主线此前两笔聊天停止修复。执行前比对全部非文档文件并预检 `workspace=true`、`repository=true`、`native=false`。原生平台矩阵整体跳过，保留 Linux 工作区和 Windows 平台检查，不改工作流、不推送 `master`、不发布。

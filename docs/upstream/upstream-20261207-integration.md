# 2026-12-07 上游桌面修复与 Windows 环境集成

- 集成分支 `codex/upstream-20261207`，独立 worktree `/home/lenovo/code/lexora-upstream-20261207`，起点 `af35c33d57f2d559584040d1ab7b68596a7ed8c4`（`master`）。
- 本轮按维护者确认范围处理 `acbf7d4bfb490df7457f1b44d1e49dab8f09d4b4..e3c44bb425df641b1b2382385d4fea18f430d4b1` 的 19 项（18 个普通提交 + 1 个 PR 合并提交），共移植 10 项、保留本地等价实现 1 项、跳过/暂缓 8 项。
- 连续基线 `docs/upstream-baseline.json` 的 `lastChecked` 保持 `ea0435c3fba15180be6fa3802eaaebe858657867`（历史区间及本轮暂缓的 5 项尚未全量闭合）。

| 上游提交 | 本地处理 |
| --- | --- |
| `254cfe48` | `d7bc2e0e1bf31ae28b3fefc37d68b4c452a429c8`。移植流式回复说明顺序与正文残留修复；本地已删除上游对应 transcript Playwright 文件，沿用本地状态。 |
| `fe9d8983` | 跳过本轮。PR #765 合并提交（内容已由 `254cfe48` 移植）。 |
| `b07ef17c` | 跳过本轮。纯 Android 服务连接与配对恢复。 |
| `89bcefce` | `c8772c7bb848ac76ad3308e3fe43ea2564cabd7a`。沿用 XTLaw 的 `<webview>` 宿主、响应式预览和现有浏览器 IPC，移植工具提示位置、拾取取消与区分失败原因的中英文反馈。 |
| `56fa8cc1` | `e2eb80660d38017423279270fc825b6a68ad3149`（并在 `e1be20f2afa9bb99e4b691ad783a7707baeca8ac` 修正 `ResourceSelectionQuoteMenu.vue` 的 `<script>` 块顺序以满足 ESLint `import/first`）。接入 XTLaw 选区菜单，保留「复制」、Monaco 引用和插件文档定位，支持跨分屏引用对话消息并定位来源。 |
| `7a9d07dd` | 跳过本轮。移动端补充消息附件投递。 |
| `5f02ea39` | `68e5f8db430268567e2a903ad2e7b751d7dfed25`。移植 Windows PowerShell 与控制台中文编码修复，完整保留 `shellCapability.ts` 的 4 处 XTLaw WSL 引导定制。 |
| `c305710e` | `5f5413a4140c46a88ec95b691ba130f4a6a7b194`。上游修复依赖本地未移植的分页侧栏，在 XTLaw 现有任务侧栏中适配防意外收缩并补充 `useTaskIndexData` 回归测试。 |
| `fac1eda5` | 本地等价实现 `de172d9d7`（`Sync automation notification seen state with conversation read`）。上游合并时扩展为 75 文件的桌面+移动端通用结果阅读回执体系，本轮保留本地轻量实现，暂不引入。 |
| `906c4375` | `de65d8bd115eac9220ced6d3491236af31e7014f`。保留本地永久删除校验与归档流程，删除最后一个打开任务时复用本地 `newTask()` 打开草稿，并更新归档 E2E 用例。 |
| `1940c509` | 跳过本轮（待后续单独评估）。桌面和 Android 按编号跳转消息分支（26 文件 / 16 冲突），列为非紧急体验增强。 |
| `b3f454d3` | `55427f49722a60b818f5cb7d055041ddbf17eb0e`。在现有对话工具栏与令牌用量组件中收窄 `20rem` 以下间距，沿用本地作用域样式。 |
| `744154ec` | `045e65fa28d922e97ac3d38d2b13467856025cd3`。移植代码块折叠、复制与 Markdown 预览；升级 `markstream-vue` 并新增 `markstream-core`（`^2.0.33`），同步更新 `pnpm-workspace.yaml` 和 `pnpm-lock.yaml`，并在 `apps/buddy/uno.config.ts` 补齐 `bg-reading` 到 `--buddy-reading` 的主题映射。 |
| `3d656da8` | 跳过本轮（待后续单独评估）。拖拽折叠任务侧栏并优化分屏布局（28 文件 / 17 冲突），与 XTLaw 任务布局定制和本地分屏规划交叉。 |
| `1cb8ed65` | `33efd32ded7784cfd378da0a1c51ab9a25fd4dcf`。在 `shared/platform/index.ts` 与 `sandboxEnvironment.ts` 透传 `PROCESSOR_ARCHITECTURE`、`PROCESSOR_ARCHITEW6432`，沿用本地 Electron utility process；按规则排除 `.github/workflows/ci.yml` 及本地不存在的独立 `service_launcher.rs` 相关 Rust 文件。 |
| `a17af942` | `dad937e2499b9573cbcbf756049c2d28cf8b9f6a`（并在 `e1be20f2afa9bb99e4b691ad783a7707baeca8ac` 修正 `buddyServiceEnvironment.spec.ts` 的 `style/quote-props`）。适配到本地 `buddyServiceEnvironment.ts` 透传 `LEXORA_BUDDY_HOST_SHELL_DIR_*`，在 `service/src/index.ts` 的 `runBuddyService()` 开头提取并从 `process.env` 移除，在 `shellCapability.ts` 宿主命令执行时恢复；按规则排除 `.github/workflows/ci.yml` 及独立 `service_launcher.rs` / `entry.ts` / `serviceProcess.ts` / `serviceEnvironment.ts`。 |
| `646a9eea` | 跳过本轮（待后续单独成轮）。本地快照与云备份失败处理（46 文件 / 11 冲突），体量较大，留待与快照备份专项一并评估。 |
| `e3c44bb4` | 跳过本轮（暂缓，待确认迁移编号）。压缩任务变更快照并缩短备份停机时间（29 文件 / 15 冲突），引入上游 `v44` 迁移；本地 `BUDDY_SCHEMA_VERSION` 已到 44（对应上游 `v42`）且上游 `v43` 尚未引入。 |

## 验证

- **依赖与类型检查**：WSL 中执行 `CI=true pnpm install --frozen-lockfile` 通过；最终 `NODE_OPTIONS=--max-old-space-size=6144 pnpm --dir apps/buddy type-check` 通过。
- **代码规范与边界审查**：全部改动文件 `npx eslint` 和 `git diff --check master..HEAD` 通过；`.github/workflows` 与 Rust 文件零改动；新增行无面向用户的 `Lexora` 品牌泄漏。独立审查子代理已只读复核 8 个高风险冲突文件（`shellCapability.ts`、`buddyServiceEnvironment.ts`、`service/src/index.ts`、`useBrowserElementReference.ts`、`builtinSelectionReferenceProviders.ts`、`ResourceSelectionQuoteMenu.vue`、`DesktopMarkdownCodeBlock.vue`、`uno.config.ts`），结论为通过。
- **定向 Vitest**：
  - 批次 1（流式回复、浏览器元素引用、跨分屏消息引用）：28 个测试文件、427 项用例全部通过。
  - 批次 2（Windows 编码与 WSL 引导、任务侧栏、删除任务、窄栏工具栏、代码块折叠与 Markdown 预览）：25 个测试文件、249 项通过，1 项仅限 Windows 原生 PowerShell 用例在 WSL 按平台跳过。
  - 批次 3（MSVC 架构变量与 Windows 宿主命令目录变量）：9 个测试文件（7 个运行、2 个整文件按平台/环境跳过），81 项通过、8 项跳过（6 项 Windows 原生用例 + 2 项需 `LEXORA_TEST_MISE`）、0 失败。
  - ESLint 修复复测（`buddyServiceEnvironment.spec.ts`、`desktopSelectionReferences.spec.ts`、`ResourceReferenceUi.spec.ts`）：3 个测试文件、77 项通过、3 项跳过、0 失败。
- **未跑项**：Windows 桌面开发预览、Windows 原生宿主/PowerShell 集成用例、Playwright E2E、Windows 打包与安装包验证未在 WSL 中运行（修改过的 `.playwright/` 脚本已通过 `node --check`）。

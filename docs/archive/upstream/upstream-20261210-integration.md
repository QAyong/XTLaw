# 2026-12-10 上游对话预览与发送修复集成

- 集成分支 `codex/upstream-20261210`，独立 worktree `/home/lenovo/code/lexora-upstream-20261210`，起点 `fb5cb80770b1037cbfd4fea18addb05ca3ae335c`（`master`）。
- 上游区间 `e3c44bb425df641b1b2382385d4fea18f430d4b1..b7297ae586ffb568cc4831598279c272ef3f46e4` 共 7 项，完整移植 3 项，部分移植 2 项，跳过 2 项。
- 历史集成缺口仍未闭合，包括上一轮暂缓的上游迁移。`docs/upstream-baseline.json` 的 `lastChecked` 保持 `ea0435c3fba15180be6fa3802eaaebe858657867`。

| 上游提交 | 本地处理 |
| --- | --- |
| `89f3bcbfa665e3a26c7eaf6730388c232f1976bc` | 跳过。Android 对话输入框样式及回到最新消息按钮属于移动端。 |
| `edf477db526ce12379656df8151edcd1b4b446af` | `bba0dfceea8e8179c72a0f57975a29d9a2abdd43`。为对话正文图片接入点击与键盘预览，沿用 XTLaw 的选区引用、对话滚动视口和布局。 |
| `5ed3875d021c48db98f40548638b74b89c15144c` | `1697bf666d70c6f5f60c93362bb73e614d256f13`。沿用本地 Windows `titleBarOverlay` 的 `win32` 判定，preload 提供预览能力及开关 IPC，主进程使用挂在主窗下的独立原生模态窗。两处入口共用 `desktopRendererDocumentUrl` 和现有开发 URL 校验。Windows 由模态窗接管输入，取代本地 `f47a15b958720c3896fc5a98ad239d7d5df08114` 的 CSS 避让方案。macOS 继续用 `NModal`，保留 `.is-mac-native-controls` 顶部避让。独立窗口沿用 XTLaw 品牌、主题、排版和既有文件媒体协议。 |
| `9a1a9e51d092311a13bcaeb2d4fac7d599ade89f` | 跳过。上游 v0.25.0 的版本号调整涉及根目录、桌面、Android 及 Cargo 元数据。 |
| `77f7018122d13a36f32e01ac2ae4d5f6fab3713c` | `735bcf58321ef3a2dfa12d065e702761e95f49f6`。五个指定上游文件覆盖分叉点跳过工具消息、用 `findByMessageId` 校验运行中的追加输入、编辑重发时删除锚点之后残留的工具消息，以及相应用例。另扩展本地 `useChatRunSync.spec.ts` 覆盖编辑会裁剪而重新生成会保留的情形。跳过依赖 `productProtocol` / `operation-recovery` 的其余恢复流程。 |
| `671b81ef6e54b92afb49911fd436cb64d7586a21` | `d8ba505f50ddbcbb57a8df42792bf2915c11ec3b`。在本地对话列表根节点注册原生 `load` 捕获监听，避免 Vue 的父级委托监听使同毫秒挂载的图片子级回调被忽略。本地没有上游的 `ChatInputImageThumbnail`，回归用例通过列表插槽重挂载带 Vue `load` 回调的图片，验证父级预览标记与子级回调均执行。保留既有 HTTPS 图片及 `no-referrer` 用例。 |
| `b7297ae586ffb568cc4831598279c272ef3f46e4` | `0a418cfc386541c4dfc604609e9269faa6deb115`。仅移植 `useChatTurnExecution.ts` 和对应单测，在构造运行类指令草稿前拒绝会话引用材料，沿用本地跟进消息判定。跳过未引入的 `productProtocol` 下命令内容及两份协议测试文件。 |

## 验证

- 依赖安装 `CI=true pnpm install --frozen-lockfile` 成功，锁文件无差异。安装阶段 Prisma 打印了 Node 版本提示，命令退出码为 0。
- `NODE_OPTIONS=--max-old-space-size=6144 pnpm --dir apps/buddy type-check` 通过，0 个类型错误。
- `pnpm --dir apps/buddy exec eslint` 检查 `master..HEAD` 的全部 29 个新增或改动 TS、Vue 文件，0 个错误。`git diff --check master..HEAD` 通过。
- 本地编译 Linux 的 `lexora-buddy-file-reader` 与 `lexora-buddy-image-transform` 后运行定向 Vitest，52 个测试文件、644 项通过，0 失败、0 跳过。覆盖图片窗口 IPC、窗口和标题栏、导航策略、preload、媒体协议、聊天资源及输入校验、发送与时间线同步、对话正文和共享媒体组件。
- WSL 下 `pnpm --dir apps/buddy exec electron-vite build` 通过。构建产物包含单独的 `image-preview.html`、预览脚本及 UnoCSS 样式。产物保留 macOS 顶部避让选择器，Windows 独立页没有标题栏节点，预览主题令牌复用现有解析结果。
- `.github/workflows/`、Rust 源码及 Cargo 清单与锁文件、`apps/mobile/`、`src/mobile-reader/`、`pnpm-lock.yaml`、`docs/upstream-baseline.json` 均为零差异。新增行无面向用户的上游品牌文案。
- 未在 WSL 运行 Windows 桌面开发预览、Playwright E2E、Windows 打包及安装包验证。
- 云端 CI 与合入：[草稿 PR #97](https://github.com/QAyong/XTLaw/pull/97)（`4c539e4441f0c18f6cd3a50b2d71006ba2bcbe68`）对应的 [XTLaw CI #48483477864](https://github.com/QAyong/XTLaw/actions/runs/48483477864) 全部通过（含 `CI Gate`、`Scope`、`Repository checks`、`Workspace checks`、`Windows platform checks` `win32-x64`/`win32-arm64`、`Native test runtime` 及 `Native checks` `linux-x64`/`linux-arm64`/`win32-x64`/`win32-arm64`/`darwin-arm64`；`Website quality`、`Workspace dependency cache` 按范围跳过）。经维护者确认合并到本地 `master` 并关闭草稿 PR #97。

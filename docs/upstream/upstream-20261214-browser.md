# 2026-12-14 浏览器跨轮复用与用户接管

> 本文保留分轮移植时的状态。最终合并范围、Windows 联合验证与回退步骤见[联合记录](upstream-20261214-joint.md)。

第一轮已快进合入本地 master，原工作树和临时分支已清理。本轮基于 c3fbb211c5ce44b6adb6d14c8052ece2ce19d330，在 codex/upstream-20261214-browser 分支及 /home/lenovo/code/xtlaw-browser-1214 工作树移植。范围沿用[同日第一轮记录](upstream-20261214-integration.md)，以下两项取代原暂缓决定，其余处理不变。历史缺口仍保留，连续基线未推进。

| 上游提交 | 本地提交 | 处理 |
| --- | --- | --- |
| d62e8dee38a26398ab098121072e6ceff6643213 | 36fc5cdfc9238fad3251136fe942552b5676f0ef | 适配移植，13 个冲突文件。按任务、分支和伙伴复用仍存活的网页，每轮重新获取观察和控制状态。保留本地浏览器下载提示、页面对话框、选区、响应式视口和独立窗口。控制条覆盖页面顶部，裁剪原生视图以留出交接按钮。 |
| 456a53afa0a9d3416ccb0c6c6e25e3cd79021eb0 | e0b4c9023d16fff704409143233935c70e9afeb6 | 顺序移植后 5 个冲突文件。交互任务按页签 ID 申请接管普通网页，校验页面版本及控制状态，保留桌面页签身份。排除无痕页、其他任务绑定的页面和已移出主窗口的页面。保留本地 CodeMode、图片及权限扩展。 |

两次代码提交共改动 63 个文件。无依赖、迁移、Rust 或工作流变更。工具标识继续使用 lexora_browser，面向用户的品牌沿用 XTLaw。

## 验证

- WSL 冻结锁文件安装。复用主工作树的 Linux 原生读取、图像转换、进程控制和搜索工具，搜索工具通过仓库校验。
- 应用和主进程类型检查、变更文件 ESLint、git diff --check 通过。浏览器、资源面板、授权、运行上下文等 72 个文件 753 个用例通过，补测工具披露和授权 RPC 两个文件 14 个用例通过。
- Playwright 仅通过 --list 发现 browser-workspace 场景。Windows 开发预览、Playwright E2E、打包、安装包验证和云端 CI 未跑。实机需检查跨轮表单保留、接管和交还、缩放时点击定位、下载及元素选区。
- 与 codex/task-plugin-windows 只读试合并显示 useTaskResourcePanel.ts 一处文件冲突，集成时保留 prepareContextMove 以及 browser 中的 setManualTabTask。未合并插件分支。本轮记录时未合入 master，未推送。

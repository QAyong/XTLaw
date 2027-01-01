# 2026-12-14 Pi 1.10.0 集成

> 本文保留分轮移植时的状态。最终合并范围、Windows 联合验证与回退步骤见[联合记录](upstream-20261214-joint.md)。

本轮从本地 master `c3fbb211c5ce44b6adb6d14c8052ece2ce19d330` 创建分支 codex/upstream-20261214-pi，工作树 /home/lenovo/code/xtlaw-pi-1214。只处理[第一轮](upstream-20261214-integration.md)暂缓的 Pi 升级。浏览器集成和插件窗口仍在各自分支。历史缺口未闭合，lastChecked 保持 ea0435c3。

| 上游提交 | 本地提交 | 处理 |
| --- | --- | --- |
| 7fe28f1984303b735f1f811f276a15289fd71cee | dc89acb230c480fe7277d522ef4b19004d1dd5c6 | 适配移植 Pi 1.10.0、三个运行时补丁、工具发现和上下文统计、请求头与流式响应、Windows Git Bash 命令传递及相关测试。 |

## 本地差异

- 保留 apps/buddy/package.json 集中管理依赖的方式，不引入上游单独的 service 清单。用 pnpm install 生成锁文件。Pi 系列统一为 1.10.0，另涉及 cross-spawn 7.1.2 和 minimatch 11.0.9。三份补丁与上游目标版本一致。
- 更新本地运行时和安装包检查中的 Pi 版本断言。文本生成与分类工具测试从系统消息的 codemode 段检查工具目录，保留实际 QuickJS 调用、并发、用量和按配置开放的断言。
- 本地没有上游测试对应的 daemon 启动分支，保留现有 agentInput.e2e.mjs。未改迁移、Rust 或发布工作流。

## 验证

WSL 下重新冻结安装通过。check-pi-runtime.mjs 实测 QuickJS WASM 工具调用、图片缩放工作线程及 resizeImage 入口。复用本机 Linux 原生程序及搜索和沙箱资源，搜索工具和 bubblewrap 通过仓库校验。

桌面应用与主进程类型检查、变更文件 ESLint、git diff --check 通过。定向 Vitest 41 个文件，384 个用例通过，Windows 原生 Git Bash 与 PowerShell 两个用例按平台跳过。覆盖 CodeMode、工具发现、上下文、模型请求、Codex 和 DeepSeek 原生搜索、Shell 及 WSL。Windows 开发预览、Playwright E2E、打包、安装包验证和云端 CI 未跑。

代码提交分别与 codex/upstream-20261214-browser、codex/task-plugin-windows 只读试合并，均无文本冲突。未做三分支联合运行验证。记录时未合入 master，未推送。

# 2026-12-14 第四轮集成 · 历史对话与分支草稿

> 本文保留分轮移植时的状态。最终合并范围、Windows 联合验证与回退步骤见[联合记录](upstream-20261214-joint.md)。

基于本地 master `c3fbb211c5ce44b6adb6d14c8052ece2ce19d330`，在 `codex/upstream-20261214-drafts` 独立移植。记录时尚未合并、推送。

[上游 #820](https://github.com/useLexora/Lexora/pull/820) `d9a73c14eafe3d8431e9f0ed3e79dddd55435813` → 本地 `7884adb05fbe3afd5326285f526feaf67469ea26`（部分移植，保留 -x 来源）。

## 范围与取舍

- 工作区池在历史内容可读时返回任务。草稿可独立重试，恢复成功后当前任务投影自动更新。运行时刷新并行读取历史和恢复草稿。
- 复用现有 composer_drafts 的 conversation_id 和 branch_id 查询。查询无记录后才走正常打开流程，查询失败保留历史并停止写入。未改表、未新增迁移，未改动既有迁移或版本登记。
- 新任务允许先输入，恢复前限制发送和保存。分支错配拒绝载入，检测到竞争输入复用本地冲突选择。未编辑历史可在恢复失败时离开，有未保存编辑时阻止关闭。
- 保留本地画布、分屏、独立窗口、归档只读和退出保存。跳过依赖上游产品身份协议的 RendererDraftStore、draftRecovery IPC 和异常退出恢复副本，崩溃时尚未写入的输入仍可能丢失。未引入历史存储重构和后续迁移。历史缺口未补齐，连续 lastChecked 不变。

## 验证

WSL 下应用与主进程类型检查、变更文件 ESLint、git diff --check 通过。工作台、草稿、会话导航、IPC 和 RPC 定向 Vitest 共 39 个文件、403 个用例通过。测试夹具有 Vue onScopeDispose 警告。窗口切换和延迟响应使用模拟测试。Windows 预览、Playwright E2E、打包、安装包验证和云端 CI 未跑。

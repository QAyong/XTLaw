# 2026-12-14 第五、六轮上游集成

> 本文保留分轮移植时的状态。最终合并范围、Windows 联合验证与回退步骤见[联合记录](upstream-20261214-joint.md)。

从本地 master `c3fbb211c5ce44b6adb6d14c8052ece2ce19d330` 创建 `codex/upstream-20261214-history-buddies`，工作树位于 `/home/lenovo/code/xtlaw-history-1214`。两轮共用迁移链，按顺序 cherry-pick -x，分别提交。记录时未合入 master，未推送。

| 轮次 | 上游提交 → 本地提交 | 适配内容 |
| --- | --- | --- |
| 五 | 623eff88ba94c2864dfa045fe92dbd642197ed74 → b088e0af2653c730723727ba675a15b007994805 | 历史任务排序索引和后台回填、任务变化通知、轻量大纲、消息定位和向后翻页、活动详情延迟加载、新建草稿提前显示。保留本地归档、分支、画布、工作区池和桌面 RPC。 |
| 六 | 682abb7cb0840e6d9a8e639a2dba3a8f1e4bb68f → 04c3bf871077121f0a12733a4ceb22b3b52c4e96 | 头像按内容去重和按需读取，伙伴列表只返回摘要，保留插件页所需 npcIds。头像变更不使协作快照过期，执行配置变更仍使旧快照失效。补齐等待用户回答提示。保留晓晓、原有市场子代理及模型校验。使用 xtlaw-avatar 和本地进程消息传输，服务协议 21 → 22。 |
| 暂缓 | a77135d71af22bbea3c2e07ecc34e92618606b8d → 跳过 | #821 涉及上游 WSL 集成终端，按用户决定暂缓 WSL。 |

## 数据库兼容决定

用户确认保留本地 archive-v42 格式和既有 +2 编号偏移。原迁移不改。上游 v43 持久化、v44 快照包、v45 WSL 暂缓，本地 v45～v47 留空，拒绝把这些未知版本当成本地旧库升级。后续若补入相关功能，已升级的库必须通过新的向前迁移补齐。

| 上游文件 | 本地登记 | 数据处理 |
| --- | --- | --- |
| v46TaskHistory | v48 | 创建排序表、索引和触发器。回填未完时使用原查询，恢复备份后重建排序数据。 |
| v47TaskActivity | v49 | 优化增量更新。省略依赖 v43 command_receipts 的 outline_receipts 索引。缺少设备记录时大纲来源回退为 unknown。 |
| v48BuddyAvatarImages | v50 | 同一事务内建表、将历史图片转换为引用并更新版本。保留超过 24 张的旧图库，非法数据会回滚该步，修复后可重试。 |
| v49BuddyExecutionRevision | v51 | 从原 revision 初始化 execution_revision。 |

本地 v44 及以上的已知版本升级前校验存储标识、必要列和触发器。拒绝带 storage_profile 的异构数据库。旧版程序无法直接读取升级后的 v51 库，上线前应保留升级前备份。测试均使用临时库或内存库。

## 验证与遗留

- 第五轮 WSL 定向 Vitest 157 文件，1,631 通过、1 跳过。覆盖排序回填和游标、分支大纲、归档、存储备份、桌面 RPC、工作台、任务状态和会话组件。
- 第六轮 WSL 定向 Vitest 93 文件，770 通过、1 跳过。覆盖 v44 到 v51 升级、损坏头像回滚与重试、共享头像清理、选择性备份、执行版本、插件、头像协议和引导页。另复跑头像存储 6 项通过。两轮测试有重叠，跳过项为 Windows 专属 ACL 验证。
- 两轮应用及主进程类型检查、变更 TS/Vue 的 ESLint 和 git diff --check 通过。5 个 E2E 脚本通过 node --check。测试有 Vue、Naive UI 和路由警告。Windows 开发预览、Playwright E2E、打包、安装包验证和云端 CI 未跑。没有测量真实历史库的性能增益。
- 代码试合并与第四轮草稿分支在 ActiveTaskProjection、TaskWorkspacePool、useTaskWorkspacePersistence、useTaskLifecycle 冲突，合并需同时保留草稿重试和新任务提前输入。插件窗口分支的 index.html 需合并内容安全策略。浏览器和 Pi 分支单独试合并无代码文本冲突。合并时需汇总各轮基线备注，历史缺口保留。

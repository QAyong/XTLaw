# 2026-12-25 第一轮历史修复专项移植

从本地 master `464a4ef95746f530fdbeeab539da79f797d49f4c` 创建 `codex/upstream-20261225`。本次查看至上游 `e03198ec8bd6f869aac87cf7186c74b0b674ffc2`，仅补移两项。历史缺口仍在，全仓和浏览器连续基线不变。历史自动预备 PR #63 未包含这两项。

| 上游提交 → 本地提交 | 处理 |
| --- | --- |
| `310f974e58579c6e9437583db7e7988f6bcbe990` → `c86b3430037a03a4e38dfe2191d332d71a125eda` | 运行中接收补充消息时，无论是否指定模型，都在同一事务内用接收时间更新会话和消息。 |
| `448843caf2767ba64adcfc01ad8ab0b74737ea55` → `cadd95347f67551356046b232a4e360bcd83e9e5` | 初始化时仅清理全局、由应用管理且已下线的技能安装记录。 |

本地适配 `24994edc912ad9fbb1ea5e76307a16d16a1c9860` 保留全部功能模块声明的技能，验证 `lexora-buddy-animation` 暂不可用时禁用状态仍保留。上游测试用空草稿创建会话，在本地会进入提问回复路径，改用独立草稿。历史排序沿用入队时间，接收后更新会话时间。补验模型选择和附件失败时的事务回滚。

本轮暂缓 `1da90cc4` 大规模模块重构、`abc167c2` 浏览器专项和 `db7dd981` 联网搜索专项。跳过 `e03198ec`，本地没有 Android 工程。

WSL 下 Buddy 应用和 Node 类型检查通过。chatQueueRepository、conversationActivity、skillInstallation 三个测试文件共 46 项通过。五个改动的 TypeScript 文件通过 ESLint 零警告检查，git diff --check 通过。Windows 预览、打包、安装包验证和 Playwright E2E 未跑。

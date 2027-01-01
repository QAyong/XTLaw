# XTLaw 联合验证与回退说明（2026-12-14）

联合分支 `codex/upstream-20261214-joint` 从本地 master 的 `c3fbb211c5ce44b6adb6d14c8052ece2ce19d330` 建立。Windows 验证提交为 `1f1c76ec50493e15b44970a9fed995f550d26449`，应用代码与 `f5de7544bd553e51f0cff2d74c4faf62814e0f46` 一致，两者仅任务窗口测试有差异。后续文档提交不改变运行代码。本地 `master` 已快进到联合记录提交 `c64fa888acd4009d03f248a64055a3d441e87217`。本次收尾仅更新文档。

## 合并范围与远端审查

以远端 `master` 的 `ed6f251fd8165392b633e53d4da6030636a3782c` 为审查基线。PR 还包含此前只在本地的图片生成本地参考图支持 `46b8d2735` 和[第一轮六项移植](upstream-20261214-integration.md)。第二至第六轮及插件窗口的对应提交见下表。各轮文档中的分支、合并与测试状态均为当时快照。

通过 `QAyong/XTLaw` 的 `codex/upstream-20261214-joint` 分支向 `master` 提交审查，远端合并和发布另行决定。云端检查以 PR 的 Checks 为准。

## 为什么联合验证

历史读取和草稿恢复同时修改工作台，浏览器和插件窗口共用资源面板，头像读取和独立窗口共用 CSP。单轮测试无法覆盖这些交叉路径。保留各轮原提交与来源，先快进到第五、六轮，再依次合并草稿、浏览器、Pi 和插件窗口。第一轮已在基线上，见[第一轮记录](upstream-20261214-integration.md)。

| 上游提交或本地来源 | 本地实现 | 联合分支上的整合点 |
| --- | --- | --- |
| [第二轮](upstream-20261214-browser.md) d62e8dee、456a53af | 36fc5cdf、e0b4c902 | 3b7be901，手动页签归属与接管 |
| [第三轮](upstream-20261214-pi.md) 7fe28f19 | dc89acb2 | 47e6bbee，Pi 1.10.0 及本地补丁 |
| [第四轮](upstream-20261214-drafts.md) d9a73c14 | 7884adb0，部分移植 | ca1cf513，历史先显示和恢复失败重试 |
| [第五、六轮](upstream-20261214-history-buddies.md) 623eff88、682abb7c | b088e0af、04c3bf87 | 049d75d3，排序、大纲、头像与协作 |
| 本地插件窗口分支 42fbee67 | 24a3afca、1ceee4e8、42fbee67 | 3b0d664b，插件视图和跨窗移动确认 |

没有引入上游 WSL、产品存储协议或异常退出草稿副本。上游 a77135d7 终端继续暂缓。连续检查点仍是 ea0435c3fba15180be6fa3802eaaebe858657867，历史缺口未解决。

## 冲突处理与回归

- ActiveTaskProjection 分开提供可阅读任务和已恢复的交互任务。TaskWorkspacePool 按 reading 模式打开，保留新草稿布局准备、历史索引和任务有效性检查。草稿失败后保留正文与重试入口。
- useTaskLifecycle 并行加载正文和草稿，交互初始化等待恢复。useTaskWorkspacePersistence 保留分支作用域检查和晚到内容冲突处理。恢复中允许输入，发送仍要求 ready，未保存编辑阻止关闭。分支、大纲和锚点分页沿用历史任务实现。
- 资源面板同时保留 prepareContextMove 和 setManualTabTask。CSP 保留插件脚本哈希及 xtlaw-avatar: 图片来源。空白页曾提示输入网址却没有地址栏，622c76cb 让空白页直接显示工具栏，跨窗移动仍须等待原生页面可用。
- 伙伴计数角标曾拦截按钮点击，f5de7544 让点击穿透装饰角标。测试按当前导航定位，复用隔离凭据工具，恢复本地服务器地址，并等待运行时就绪后再写入测试会话。
- 任务窗口首次组合复跑时，子窗口内容为空。跟踪记录未证实移动前已写入文字，测试库中对应草稿也为空。1f1c76ec 改为点击并逐键输入，先断言主窗口文字，再检查移窗、最小化、关闭保护、重启内容和窗口位置。单独连续 3 次和最终组合均通过。原 fill 失败的根因未确定，不能据此排除启动阶段的输入竞争。

## 验证结果

| 环境 | 已执行 | 结果 |
| --- | --- | --- |
| WSL | 冻结锁文件安装，应用与主进程类型检查，变更的 TS、Vue 和 MJS 文件 ESLint，差异空白检查 | 通过 |
| WSL | 变更的 spec 加工作台、任务、存储、浏览器、伙伴、插件、Pi 和服务定向 Vitest | 274 个文件，2,644 项通过，3 项跳过 |
| Windows | 独立工作树安装依赖，准备内置扩展，electron-vite build，Pi 运行时资源检查 | 通过。原生源码相同，复用 Windows 克隆的原生程序与搜索工具 |
| Windows | StorageMigration、archiveSchemaMigration、buddyAvatarImages | 32 项通过，包含 Windows 私有 ACL |
| Windows | shellPrograms.spec | 9 项通过，2 项跳过 |
| Windows | Playwright 测试配置，运行标识 joint-1214-final-1f1c | 7 项全部通过，约 2.1 分钟 |

Windows 覆盖浏览器跨轮复用与交接、伙伴设置、图库重启、网页引用首次发送、两个资源窗口移动同一网页、任务窗口恢复、同名伙伴各自提问与回答。插件窗口有组件和主进程测试，未用真实 Office 插件做人工拖放验收。测试实例与开发目录隔离。一次失败实例的 stderr 出现 SANDBOX_BACKGROUND_PREPARATION_FAILED，未确定原因，未验证完整沙箱能力。

### 复跑命令

在对应平台的独立干净工作树根目录执行。Windows 需准备 Electron、对应平台原生程序、搜索工具和内置扩展。不要切换运行中的预览克隆。

~~~bash
pnpm install --frozen-lockfile
NODE_OPTIONS=--max-old-space-size=6600 pnpm --dir apps/buddy type-check
git diff --check c3fbb211c HEAD
git diff --name-only -z --diff-filter=ACMR c3fbb211c HEAD -- '*.mjs' '*.ts' '*.vue' | xargs -0 pnpm exec eslint
cd apps/buddy
NO_COLOR=1 pnpm test $(git diff --relative --name-only --diff-filter=ACMR c3fbb211c HEAD -- '*.spec.ts') src/app/workbench/ src/modules/tasks/state/ src/modules/tasks/widgets/transcript/ src/modules/tasks/widgets/workspace/ src/modules/tasks/model/transcript/ service/src/storage/ registerConversationRpc registerConversationArchiveRpc ExecutionPresentationService executionInputPresentation localChatIpc buddyService.integration registerExecutionRpc DesktopNotificationService service/src/buddies/ service/src/agent/execution/ ExtensionCapabilitySync src/modules/buddies/ src/modules/onboarding/ DesktopTaskPartners actorContextOptions runtimeProtocol DesktopRuntimeHost buddyAvatar useTaskCapability executionCanvas src/modules/extensions/ buddies.spec avatarProtocol localChatError browser Browser codemodeModels ShellCapability PiRuntime useModelProvider contentWindowDocument SurfaceHitRegions pluginWindow
~~~

~~~powershell
pnpm --dir apps/buddy exec install-electron --no
node packaging/buddy/release/prepare-bundled-extensions.mjs
pnpm --dir apps/buddy exec electron-vite build
node packaging/buddy/release/check-pi-runtime.mjs
pnpm --dir apps/buddy test StorageMigration.spec archiveSchemaMigration.spec buddyAvatarImages.spec shellPrograms.spec
pnpm exec playwright test --config .playwright/scripts/playwright.config.mjs browser-workspace.e2e.mjs companion-settings.e2e.mjs contextPanelDraftAdoption.e2e.mjs context-content-windows.e2e.mjs:6 task-window-restore.e2e.mjs:8 agent-queue.e2e.mjs:147
~~~

## 升级验证和回退

在 Windows 提交 3b0d664b 上只读打开正在使用的开发库，通过 SQLite 在线备份生成临时一致副本。后续提交未改存储代码。对副本调用 openBuddyDatabase，确认 v44 升至 v51、完整性为 ok、外键检查无异常、排序表覆盖会话、图库引用可解析，等待历史回填完成后重开。升级前与重开后均为 25 个会话、1,009 条消息、7 个伙伴、41 份草稿、53 条运行记录。计数核对不覆盖每条内容。临时副本已删除，原开发库未升级，正式用户库未参与。

数据库沿用 archive-v42，保留本地 v45～v47 空号。上游文件 v46 至 v49 登记为本地 v48 至 v51。缺少 command_receipts，省略 outline_receipts 索引。后续如补旧依赖，要写新的向前迁移。头像转换失败回滚该次迁移，前面成功的迁移可能已提交。

1. 联调期间无需回退原预览。Windows 原克隆保持在 42fbee67，现有 Electron 进程未关闭。隔离测试副本不能用作正式回退备份。
2. 正式切换前先退出对应程序及后台服务。为开发目录 C:\Users\Lenovo\.xtlaw-dev 建立完整的 .xtlaw-dev.bak-日期 备份，另行备份实际使用的外部数据目录，确认可读和可恢复。正式环境应另备其自己的目录，禁止混用开发数据。记录原应用提交及库版本。
3. 在干净克隆检出明确提交，按 [Windows 开发说明](../../windows-dev-notes.md) 从桌面上下文启动，核对本次 runtime.ready 和 credential.decrypt.failed 日志，再检查历史、分支、草稿、头像、插件窗口和权限。此次未对现有开发配置执行这一步。
4. 回退时先停新版，另存升级后的数据和新增工作。恢复同一时间点的整套旧目录与关联数据，使用与备份匹配的旧程序启动。禁止旧程序直开 v51、手动降低 user_version 或混用两个版本的 WAL 文件。恢复旧备份会丢失备份后的修改，需要单独保全。

本地尚未执行全量 check:buddy、全量 E2E、安装包打包及安装验证和正式用户库升级。原工作区的两份未跟踪规格草案未纳入合并或 PR。

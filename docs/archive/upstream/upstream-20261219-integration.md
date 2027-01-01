# 2026-12-19 图片预览、目录选择与对话滚动

从本地 `master` 的 `5a93d150690634aafb382b2e9974741bda46241b` 创建 `codex/upstream-20261219`，工作树为 `/home/lenovo/code/xtlaw-1219`。逐项试合并 `c32fcbc9d..42168f15b`，按确认范围移植四项。后续已通过 [PR #102](https://github.com/QAyong/XTLaw/pull/102) 合入主线，详见[联合验证与合并记录](upstream-20261219-media.md)。历史缺口和旧自动预备 PR #63 未处理，连续基线保留 `ea0435c3`。

| 上游 | 本地提交或决定 | 范围与原因 |
| --- | --- | --- |
| `9b3c1b9b7` | 暂缓 | 开发者工具和只读诊断需适配本地浏览器。 |
| `3f98bed76` | 暂缓 | 新页签、下载和图标留待浏览器批次。 |
| `9b54f4593` | 暂缓 | 大附件传输涉及 WSL、SSH 和原生文件引擎。 |
| `184f3a274` | 暂缓 | 误接管和一次性密码修复需联查浏览器交互。 |
| `6aca432ab` | 暂缓 | 标签恢复、移窗和本地 HTML 涉及浏览器及资源面板。 |
| `cb153ee60` | 暂缓 | 标签菜单需结合本地资源面板布局评估。 |
| `f824b75cf` | 暂缓 | 下载管理依赖此前下载支持。 |
| `f91b809b5` | `f1ff94ae593a31450381e9d23f1943109ce764ce` | 更新预览工具栏和顶栏拖窗，保留原图与网络图片 PNG 保存区分、加载检查和 macOS 控件留白。 |
| `b506afe5b` | 暂缓 | 保持新装默认资源面板模式不变。 |
| `2da46cf03` | 暂缓 | 图片访问和保存协议需单独核对。 |
| `28934f1ae` | 暂缓 | 操作栏收起留待浏览器批次。 |
| `52b5ba28c` | 暂缓 | 本地已有混合图片引用，待核对其余差异。 |
| `78581b8d5` | `b23f1f0dae3ea254f52b23b4a66e4d9770a1a47f` | 弹窗最大宽度改为 540px，使用 NScrollbar，保留默认文件夹和分组。 |
| `bc0787245` | 暂缓 | 正文图片引用需结合图片访问协议评估。 |
| `7f241600f` | `33b8921c2d259db092273177e5daf3af2c9392b3` | 连续工具调用期间稳定行高与已完成状态，保留本地过程折叠和分支操作。流式参数适配 DesktopMarkdownContent.vue。本地没有对应的 transcript-history.e2e.mjs 及其测试环境，未引入该上游 E2E 用例。 |
| `42168f15b` | `0b193f6e5d99d64a89b076f3af9373e0eb7ca5cc` | 修复分屏调整时滚动锚点漂移与重复恢复，包含视口回归测试。 |

## 验证

WSL 离线冻结锁文件安装成功。应用和主进程类型检查通过，使用 6144 MiB Node 堆上限。改动的 20 个源码和测试文件 ESLint 通过，`git diff --check` 通过。定向 Vitest 39 个文件、412 项通过，筛选条件为 `widgets/transcript model/transcript DesktopContextWindowActions imagePreview shared/ui/media DesktopMarkdownContent buddyTheme`。未改依赖、迁移、原生代码或发布配置。

Windows 开发预览、Playwright E2E、打包和安装包验证未跑。仍需实机检查顶栏拖动与按钮点击、长目录列表滚动、连续调用工具和拖动分屏时的阅读位置。

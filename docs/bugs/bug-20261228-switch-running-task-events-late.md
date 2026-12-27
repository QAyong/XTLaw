# Bug：切换到正在执行的会话时文字先显示、工具执行块晚插入跳动

## 现象
模型正在跑工具/执行时，切换到该会话：用户消息和已落库文字先显示，工具调用、思考过程、执行活动块在 loading 结束后逐个插入，导致画面断层、内容被顶开、滚动位置二次偏移。

## 根因
- `b088e0af2`（移植上游 `623eff88b`，`v0.7.2` 起）在 `useChatRunSync.ts` 的 `refreshSnapshot` 中把 `settledScopeKey.value = ...`（控制 `isLoadingConversation` 结束）挪到了 `await loadEventWindows` 之前。
- 同时 `eventView: 'reading'` 的 `summarized` 集合排除了 `running` / `queued` 的 run，首屏快照的 `runEvents` 只含已完成 run 的摘要；正在运行的 run 只有 `eventWindows` 元数据，事件桶初始为空。
- 结果是 loading 遮罩撤掉时 running run 的执行事件尚未加载；随后 `loadEventWindows` 逐个 run 串行拉取并逐次 `commitWindow`，造成工具块晚插入。已完成历史会话无感，是因为它们走了 `summarized` 摘要，首屏快照已包含标题事件。

## 修复
在 `refreshSnapshot` 中保持 `flight.snapshot.resolve()` 位置不变（保留 `waitForEvents: false` 契约），把 `settledScopeKey.value` 移到 `await loadEventWindows(page, request)` 之后并加 `isCurrent(request)` 守卫。遮罩在 `DesktopPaneBoundary` 下保持内容挂载但隐藏，事件拉齐后再一次性揭示，同时不影响当前会话的后台流式刷新（`settledScopeKey` 已等于当前 `scopeKey`）。

## 验证
- `vitest run useChatRunSync.spec.ts useChatExecutionTree.spec.ts useChatConversations.spec.ts useTaskCapability.spec.ts`（94 通过）
- `vitest run instantTaskSwitchRecovery.spec.ts useTaskNavigation.spec.ts`（23 通过）
- Windows 桌面端实机切换预览：未跑（WSL 环境限制）。

## 上游
上游 `useLexora/Lexora` 同样存在该顺序问题，已另走 `upstream-pr/*` 分支提 PR。

import type { DesktopTaskPinnedItem, DesktopTaskSidebarSection } from '@buddy-electron/shared/desktopApi'
import type { LocalConversationSummary } from '@buddy-shared/conversation/conversationApi'
import type { LocalTaskMarkState } from '@buddy-shared/conversation/taskMarkApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'

import type { Ref } from 'vue'
import type { TaskIndex, TaskSidebarActivity } from '../../contracts'
import type { TaskIndexManagementOptions } from './useTaskIndexManagement'
import type { DesktopTaskPinnedDropPosition, TaskIndexRow } from '@/modules/tasks/widgets/task-index/taskPinnedItems'
import { useIntervalFn } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'
import {
  DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY,
  prependDesktopTaskPinnedItem,
  removeDesktopTaskPinnedItem,
  reorderDesktopTaskPinnedItems,
  resolveSpaceActivities,
  resolveTaskIndexProjection,
  resolveTasksSectionActivity,
  spaceConversationGroupKey,
} from '@/modules/tasks/widgets/task-index/taskPinnedItems'
import { useTaskIndexManagement } from './useTaskIndexManagement'

interface UseTaskIndexControllerOptions extends TaskIndexManagementOptions {
  activities?: () => ReadonlyMap<string, TaskSidebarActivity>
  markStates: () => ReadonlyMap<string, LocalTaskMarkState>
  onUpdatePinnedItems: (items: DesktopTaskPinnedItem[]) => void
  pinnedItems: Readonly<Ref<ReadonlyArray<DesktopTaskPinnedItem>>>
  sidebar: () => TaskIndex['sidebar']
  spaces: Readonly<Ref<ReadonlyArray<LocalSpace>>>
  tasks: Readonly<Ref<ReadonlyArray<LocalConversationSummary>>>
}

interface DesktopTaskPinnedDropTarget {
  key: string
  position: DesktopTaskPinnedDropPosition
}

export function filterArchivedSpaceRows(rows: readonly TaskIndexRow[], archivedSpaceIds: ReadonlySet<string>): TaskIndexRow[] {
  if (archivedSpaceIds.size === 0)
    return [...rows]
  const archivedGroupKeys = new Set([...archivedSpaceIds].map(spaceConversationGroupKey))
  return rows.filter((row) => {
    if (row.kind === 'space')
      return !archivedSpaceIds.has(row.space.id)
    if (row.kind === 'task')
      return !row.task.spaceId || !archivedSpaceIds.has(row.task.spaceId)
    return !archivedGroupKeys.has(row.groupKey)
  })
}

export function useTaskIndexController(options: UseTaskIndexControllerOptions) {
  const management = useTaskIndexManagement(options)
  const relativeTimeNow = shallowRef(Date.now())
  const draggedPinnedItemKey = shallowRef<string | null>(null)
  const pinnedDropTarget = shallowRef<DesktopTaskPinnedDropTarget | null>(null)
  const activeSpaces = computed(() => options.spaces.value.filter(
    space => space.revokedAt === null,
  ))
  const expandedConversationGroups = shallowRef<ReadonlySet<string>>(new Set())
  const projection = computed(() => resolveTaskIndexProjection({
    expandedConversationGroups: expandedConversationGroups.value,
    expandedSpaceIds: new Set(activeSpaces.value
      .filter(space => isSpaceExpanded(space.id))
      .map(space => space.id)),
    markedTaskIds: new Set([...options.markStates().values()]
      .filter(state => state.markId !== null)
      .map(state => state.conversationId)),
    pinnedItems: options.pinnedItems.value,
    spaces: options.spaces.value,
    tasks: options.tasks.value,
    unreadTaskIds: new Set([...options.markStates().values()]
      .filter(state => state.unread)
      .map(state => state.conversationId)),
  }))
  const archivedSpaceIds = computed(() => new Set(options.spaces.value
    .filter(space => space.revokedAt === null && space.archivedAt)
    .map(space => space.id)))
  const pinnedItems = computed(() => projection.value.pinnedItems)
  const pinnedRows = computed(() => filterArchivedSpaceRows(projection.value.pinnedRows, archivedSpaceIds.value))
  const spaceRows = computed(() => filterArchivedSpaceRows(projection.value.spaceRows, archivedSpaceIds.value))
  const taskRows = computed(() => projection.value.taskRows)
  const taskActivities = computed(() => options.activities?.() ?? new Map())
  const spaceActivities = computed(() => resolveSpaceActivities(options.tasks.value, taskActivities.value))
  const tasksSectionActivity = computed(() => resolveTasksSectionActivity(
    options.tasks.value,
    new Set(pinnedItems.value
      .filter(item => item.kind === 'conversation')
      .map(item => item.id)),
    taskActivities.value,
  ))

  useIntervalFn(() => {
    relativeTimeNow.value = Date.now()
  }, 60_000, {
    immediateCallback: true,
  })

  watch(
    activeSpaces,
    spaces => options.sidebar().pruneSpaces(new Set(spaces.map(space => space.id))),
    { immediate: true },
  )

  function isSpaceExpanded(spaceId: string) {
    return !options.sidebar().collapsedSpaceIds.value.has(spaceId)
  }

  function toggleSpace(spaceId: string) {
    const expanded = !isSpaceExpanded(spaceId)
    if (!expanded)
      resetConversationGroups(groupKey => groupKey === spaceConversationGroupKey(spaceId))
    void options.sidebar().setSpaceExpanded(spaceId, expanded)
  }

  function isSectionExpanded(section: DesktopTaskSidebarSection) {
    return !options.sidebar().collapsedSections.value.has(section)
  }

  function setSectionExpanded(section: DesktopTaskSidebarSection, expanded: boolean) {
    if (!expanded) {
      resetConversationGroups(groupKey => section === 'tasks'
        ? groupKey === DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY
        : groupKey.startsWith('space:'))
    }
    void options.sidebar().setSectionExpanded(section, expanded)
  }

  function expandConversationGroup(groupKey: string) {
    expandedConversationGroups.value = new Set([groupKey])
  }

  function resetConversationGroups(predicate: (groupKey: string) => boolean) {
    const next = [...expandedConversationGroups.value].filter(groupKey => !predicate(groupKey))
    if (next.length !== expandedConversationGroups.value.size)
      expandedConversationGroups.value = new Set(next)
  }

  function recordScrollAnchor(section: DesktopTaskSidebarSection, index: number) {
    options.sidebar().recordScrollAnchor(section, index)
  }

  const scrollAnchors = computed(() => options.sidebar().scrollAnchors.value)

  // Edit the saved order so pinning elsewhere cannot discard unloaded or archived tasks.
  function pinSpace(spaceId: string) {
    options.onUpdatePinnedItems(prependDesktopTaskPinnedItem(
      options.pinnedItems.value,
      { id: spaceId, kind: 'space' },
    ))
  }

  function pinTask(conversationId: string) {
    options.onUpdatePinnedItems(prependDesktopTaskPinnedItem(
      options.pinnedItems.value,
      { id: conversationId, kind: 'conversation' },
    ))
  }

  function unpinItem(pinKey: string) {
    options.onUpdatePinnedItems(removeDesktopTaskPinnedItem(options.pinnedItems.value, pinKey))
  }

  function beginPinnedDrag(pinKey: string) {
    draggedPinnedItemKey.value = pinKey
    pinnedDropTarget.value = null
  }

  function enterPinnedDropTarget(pinKey: string, position: DesktopTaskPinnedDropPosition | null) {
    if (position && draggedPinnedItemKey.value && draggedPinnedItemKey.value !== pinKey)
      pinnedDropTarget.value = { key: pinKey, position }
    else if (pinnedDropTarget.value?.key === pinKey)
      pinnedDropTarget.value = null
  }

  function getPinnedDropPosition(pinKey: string | undefined) {
    return pinKey && pinnedDropTarget.value?.key === pinKey
      ? pinnedDropTarget.value.position
      : undefined
  }

  function reorderPinnedItem(source: string, target: string, position: DesktopTaskPinnedDropPosition) {
    options.onUpdatePinnedItems(reorderDesktopTaskPinnedItems(options.pinnedItems.value, source, target, position))
  }

  function dropPinnedItem(pinKey: string, position: DesktopTaskPinnedDropPosition) {
    if (draggedPinnedItemKey.value)
      reorderPinnedItem(draggedPinnedItemKey.value, pinKey, position)
    endPinnedDrag()
  }

  function endPinnedDrag() {
    draggedPinnedItemKey.value = null
    pinnedDropTarget.value = null
  }

  return {
    ...management,
    beginPinnedDrag,
    draggedPinnedItemKey,
    dropPinnedItem,
    endPinnedDrag,
    enterPinnedDropTarget,
    expandConversationGroup,
    getPinnedDropPosition,
    reorderPinnedItem,
    isSectionExpanded,
    isSpaceExpanded,
    pinTask,
    pinSpace,
    pinnedItems,
    pinnedRows,
    recordScrollAnchor,
    spaceActivities,
    taskActivities,
    tasksSectionActivity,
    scrollAnchors,
    setSectionExpanded,
    spaceRows,
    taskRows,
    relativeTimeNow,
    toggleSpace,
    unpinItem,
  }
}

import type { DesktopTaskPinnedItem } from '@buddy-electron/shared/desktopApi'
import type { LocalConversationSummary } from '@buddy-shared/conversation/conversationApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { TaskSidebarActivity } from '../../contracts'

export type TaskIndexRow
  = { hasUnread: boolean } & ({
    key: string
    kind: 'space'
    pinKey?: string
    pinnedTopLevel?: boolean
    space: LocalSpace
  }
  | {
    task: LocalConversationSummary
    key: string
    kind: 'task'
    pinKey?: string
    pinnedTopLevel?: boolean
    spaceTask?: boolean
  }
  | {
    groupKey: string
    key: string
    kind: 'expand'
    remaining: number
  })

export interface TaskIndexProjection {
  pinnedItems: DesktopTaskPinnedItem[]
  pinnedRows: TaskIndexRow[]
  spaceRows: TaskIndexRow[]
  taskRows: TaskIndexRow[]
}

export type DesktopTaskPinnedDropPosition = 'after' | 'before'

export const DESKTOP_TASK_SIDEBAR_CONVERSATION_LIMIT = 5
export const DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY = 'tasks'

export function spaceConversationGroupKey(spaceId: string): string {
  return `space:${spaceId}`
}

const activityPriority: Record<TaskSidebarActivity, number> = {
  idle: 0,
  running: 1,
  awaiting_answer: 2,
  awaiting_approval: 3,
}

export function resolveSidebarActivity(
  task: LocalConversationSummary,
  activities: ReadonlyMap<string, TaskSidebarActivity> = new Map(),
): TaskSidebarActivity {
  return activities.get(task.id) ?? task.activity
}

export function resolveSpaceActivities(
  tasks: ReadonlyArray<LocalConversationSummary>,
  activities: ReadonlyMap<string, TaskSidebarActivity> = new Map(),
): ReadonlyMap<string, TaskSidebarActivity> {
  const resolved = new Map<string, TaskSidebarActivity>()
  for (const task of tasks) {
    const activity = resolveSidebarActivity(task, activities)
    if (!task.spaceId || activity === 'idle')
      continue
    const current = resolved.get(task.spaceId) ?? 'idle'
    if (activityPriority[activity] > activityPriority[current])
      resolved.set(task.spaceId, activity)
  }
  return resolved
}

export function resolveTasksSectionActivity(
  tasks: ReadonlyArray<LocalConversationSummary>,
  pinnedConversationIds: ReadonlySet<string> = new Set(),
  activities: ReadonlyMap<string, TaskSidebarActivity> = new Map(),
): TaskSidebarActivity | undefined {
  let activity: TaskSidebarActivity | undefined
  for (const task of tasks) {
    const resolved = resolveSidebarActivity(task, activities)
    if (task.spaceId !== null || pinnedConversationIds.has(task.id) || resolved === 'idle')
      continue
    if (activity === undefined || activityPriority[resolved] > activityPriority[activity])
      activity = resolved
  }
  return activity
}

export function resolveTaskIndexProjection(input: {
  conversationLimit?: number
  expandedConversationGroups?: ReadonlySet<string>
  expandedSpaceIds: ReadonlySet<string>
  markedTaskIds: ReadonlySet<string>
  pinnedItems: ReadonlyArray<DesktopTaskPinnedItem>
  spaces: ReadonlyArray<LocalSpace>
  tasks: ReadonlyArray<LocalConversationSummary>
  unreadTaskIds?: ReadonlySet<string>
}): TaskIndexProjection {
  const isUnread = (task: LocalConversationSummary) => input.unreadTaskIds?.has(task.id) ?? false
  const conversationLimit = input.conversationLimit ?? DESKTOP_TASK_SIDEBAR_CONVERSATION_LIMIT
  const expandedGroups = input.expandedConversationGroups ?? new Set<string>()
  const activeSpaces = input.spaces.filter(space => space.revokedAt === null)
  const spacesById = new Map(activeSpaces.map(space => [space.id, space]))
  const globalTasks = input.tasks.filter(task => task.spaceId === null)
  const tasksById = new Map(input.tasks.map(task => [task.id, task]))
  const tasksBySpace = new Map<string, LocalConversationSummary[]>()

  for (const task of input.tasks) {
    if (!task.spaceId)
      continue
    const tasks = tasksBySpace.get(task.spaceId) ?? []
    tasks.push(task)
    tasksBySpace.set(task.spaceId, tasks)
  }

  for (const tasks of tasksBySpace.values()) {
    tasks.sort((left, right) => Number(input.markedTaskIds.has(right.id)) - Number(input.markedTaskIds.has(left.id)))
  }

  const pinnedItems = resolveVisiblePinnedItems({
    items: input.pinnedItems,
    spacesById,
    tasksById,
  })
  const pinnedSpaceIds = new Set(pinnedItems
    .filter(item => item.kind === 'space')
    .map(item => item.id))
  const pinnedConversationIds = new Set(pinnedItems
    .filter(item => item.kind === 'conversation')
    .map(item => item.id))

  return {
    pinnedItems,
    pinnedRows: pinnedItems.flatMap((item) => {
      const pinKey = getDesktopTaskPinnedItemKey(item)
      if (item.kind === 'conversation') {
        return [{
          hasUnread: input.unreadTaskIds?.has(item.id) ?? false,
          task: tasksById.get(item.id)!,
          key: `pinned:${pinKey}`,
          kind: 'task' as const,
          pinKey,
          pinnedTopLevel: true,
        }]
      }

      const space = spacesById.get(item.id)!
      const spaceTasks = (tasksBySpace.get(space.id) ?? [])
        .filter(task => !pinnedConversationIds.has(task.id))
      const rows: TaskIndexRow[] = [{
        hasUnread: spaceTasks.some(isUnread),
        key: `pinned:${pinKey}`,
        kind: 'space',
        pinKey,
        pinnedTopLevel: true,
        space,
      }]
      if (!input.expandedSpaceIds.has(space.id))
        return rows
      return rows.concat(capConversationRows(spaceTasks.map(task => ({
        hasUnread: isUnread(task),
        task,
        key: `pinned:${pinKey}:conversation:${task.id}`,
        kind: 'task' as const,
        pinKey,
        spaceTask: true,
      })), {
        expanded: expandedGroups.has(spaceConversationGroupKey(space.id)),
        groupKey: spaceConversationGroupKey(space.id),
        limit: conversationLimit,
      }))
    }),
    spaceRows: activeSpaces
      .filter(space => !pinnedSpaceIds.has(space.id))
      .flatMap(space => createSpaceRows(
        space,
        (tasksBySpace.get(space.id) ?? [])
          .filter(task => !pinnedConversationIds.has(task.id)),
        input.expandedSpaceIds.has(space.id),
        {
          expanded: expandedGroups.has(spaceConversationGroupKey(space.id)),
          limit: conversationLimit,
        },
        isUnread,
      )),
    taskRows: capConversationRows(
      globalTasks
        .filter(task => !pinnedConversationIds.has(task.id))
        .map(task => ({
          hasUnread: isUnread(task),
          task,
          key: task.id,
          kind: 'task' as const,
        })),
      {
        expanded: expandedGroups.has(DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY),
        groupKey: DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY,
        limit: conversationLimit,
      },
    ),
  }
}

function capConversationRows(
  rows: TaskIndexRow[],
  input: { expanded: boolean, groupKey: string, limit: number },
): TaskIndexRow[] {
  if (input.expanded || rows.length <= input.limit)
    return rows
  return [
    ...rows.slice(0, input.limit),
    {
      hasUnread: rows.slice(input.limit).some(row => row.hasUnread),
      groupKey: input.groupKey,
      key: `${input.groupKey}:expand`,
      kind: 'expand',
      remaining: rows.length - input.limit,
    },
  ]
}

export function prependDesktopTaskPinnedItem(
  items: ReadonlyArray<DesktopTaskPinnedItem>,
  item: DesktopTaskPinnedItem,
): DesktopTaskPinnedItem[] {
  const key = getDesktopTaskPinnedItemKey(item)
  return items.some(candidate => getDesktopTaskPinnedItemKey(candidate) === key)
    ? [...items]
    : [item, ...items]
}

export function removeDesktopTaskPinnedItem(
  items: ReadonlyArray<DesktopTaskPinnedItem>,
  key: string,
): DesktopTaskPinnedItem[] {
  return items.filter(item => getDesktopTaskPinnedItemKey(item) !== key)
}

export function reorderDesktopTaskPinnedItems(
  items: ReadonlyArray<DesktopTaskPinnedItem>,
  sourceKey: string,
  targetKey: string,
  position: DesktopTaskPinnedDropPosition,
): DesktopTaskPinnedItem[] {
  const sourceIndex = items.findIndex(item => getDesktopTaskPinnedItemKey(item) === sourceKey)
  const targetIndex = items.findIndex(item => getDesktopTaskPinnedItemKey(item) === targetKey)
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex)
    return [...items]

  const next = [...items]
  const [source] = next.splice(sourceIndex, 1)
  const nextTargetIndex = next.findIndex(item => getDesktopTaskPinnedItemKey(item) === targetKey)
  if (nextTargetIndex < 0)
    return [...items]
  next.splice(position === 'after' ? nextTargetIndex + 1 : nextTargetIndex, 0, source)
  return next
}

export function getDesktopTaskPinnedItemKey(item: DesktopTaskPinnedItem): string {
  return `${item.kind}:${item.id}`
}

function createSpaceRows(
  space: LocalSpace,
  tasks: ReadonlyArray<LocalConversationSummary>,
  expanded: boolean,
  conversationCap: { expanded: boolean, limit: number },
  isUnread: (task: LocalConversationSummary) => boolean,
): TaskIndexRow[] {
  const rows: TaskIndexRow[] = [{
    hasUnread: tasks.some(isUnread),
    key: `space:${space.id}`,
    kind: 'space',
    space,
  }]
  if (!expanded)
    return rows
  return rows.concat(capConversationRows(tasks.map(task => ({
    hasUnread: isUnread(task),
    task,
    key: `space:${space.id}:conversation:${task.id}`,
    kind: 'task' as const,
    spaceTask: true,
  })), {
    expanded: conversationCap.expanded,
    groupKey: spaceConversationGroupKey(space.id),
    limit: conversationCap.limit,
  }))
}

function resolveVisiblePinnedItems(input: {
  items: ReadonlyArray<DesktopTaskPinnedItem>
  spacesById: ReadonlyMap<string, LocalSpace>
  tasksById: ReadonlyMap<string, LocalConversationSummary>
}): DesktopTaskPinnedItem[] {
  const keys = new Set<string>()
  return input.items.filter((item) => {
    const key = getDesktopTaskPinnedItemKey(item)
    if (keys.has(key))
      return false
    const exists = item.kind === 'space'
      ? input.spacesById.has(item.id)
      : input.tasksById.has(item.id)
    if (exists)
      keys.add(key)
    return exists
  })
}

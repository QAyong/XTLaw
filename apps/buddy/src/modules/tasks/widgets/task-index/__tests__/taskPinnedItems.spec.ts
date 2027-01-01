import type { LocalConversationSummary } from '@buddy-shared/conversation/conversationApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import { describe, expect, it } from 'vitest'
import {
  DESKTOP_TASK_SIDEBAR_CONVERSATION_LIMIT,
  DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY,
  resolveSpaceActivities,
  resolveTaskIndexProjection,
  resolveTasksSectionActivity,
  spaceConversationGroupKey,
} from '../taskPinnedItems'

function createTask(id: string, spaceId: string | null): LocalConversationSummary {
  return {
    id,
    spaceId,
    title: id,
    updatedAt: '2026-09-29T00:00:00.000Z',
    activity: 'idle',
  } as LocalConversationSummary
}

function createSpace(id: string): LocalSpace {
  return {
    id,
    name: id,
    icon: null,
    iconColor: null,
    primaryDirectory: null,
    revokedAt: null,
  } as unknown as LocalSpace
}

describe('taskIndexProjection pinned conversations', () => {
  it('pins a conversation that belongs to a Space', () => {
    const projection = resolveTaskIndexProjection({
      expandedSpaceIds: new Set(['space-a']),
      pinnedItems: [{ kind: 'conversation', id: 'task-a1' }],
      spaces: [createSpace('space-a')],
      tasks: [createTask('task-a1', 'space-a'), createTask('task-a2', 'space-a')],
    })

    expect(projection.pinnedRows).toEqual([
      { hasUnread: false, task: expect.objectContaining({ id: 'task-a1' }), key: 'pinned:conversation:task-a1', kind: 'task', pinKey: 'conversation:task-a1', pinnedTopLevel: true },
    ])
    expect(projection.spaceRows.flatMap(row => row.kind === 'task' ? [row.task.id] : [])).toEqual(['task-a2'])
  })

  it('keeps a pinned Space conversation out of the pinned Space expansion', () => {
    const projection = resolveTaskIndexProjection({
      expandedSpaceIds: new Set(['space-a']),
      pinnedItems: [{ kind: 'space', id: 'space-a' }, { kind: 'conversation', id: 'task-a1' }],
      spaces: [createSpace('space-a')],
      tasks: [createTask('task-a1', 'space-a'), createTask('task-a2', 'space-a')],
    })

    expect(projection.pinnedRows.map(row => row.key)).toEqual([
      'pinned:space:space-a',
      'pinned:space:space-a:conversation:task-a2',
      'pinned:conversation:task-a1',
    ])
  })

  it('drops pinned conversations that no longer exist', () => {
    const projection = resolveTaskIndexProjection({
      expandedSpaceIds: new Set(['space-a']),
      pinnedItems: [{ kind: 'conversation', id: 'task-gone' }],
      spaces: [createSpace('space-a')],
      tasks: [createTask('task-a1', 'space-a')],
    })

    expect(projection.pinnedRows).toEqual([])
  })
})

describe('taskIndexProjection conversation limit', () => {
  const tasks = Array.from({ length: 8 }, (_, index) => createTask(`task-${index}`, null))

  it('caps the tasks group and appends an expand row with the remaining count', () => {
    const projection = resolveTaskIndexProjection({
      expandedSpaceIds: new Set(),
      pinnedItems: [],
      spaces: [],
      tasks,
    })

    expect(projection.taskRows).toHaveLength(DESKTOP_TASK_SIDEBAR_CONVERSATION_LIMIT + 1)
    expect(projection.taskRows.at(-1)).toEqual({
      groupKey: DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY,
      key: `${DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY}:expand`,
      kind: 'expand',
      hasUnread: false,
      remaining: 8 - DESKTOP_TASK_SIDEBAR_CONVERSATION_LIMIT,
    })
  })

  it('shows every conversation once the group is expanded', () => {
    const projection = resolveTaskIndexProjection({
      expandedConversationGroups: new Set([DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY]),
      expandedSpaceIds: new Set(),
      pinnedItems: [],
      spaces: [],
      tasks,
    })

    expect(projection.taskRows).toHaveLength(tasks.length)
    expect(projection.taskRows.some(row => row.kind === 'expand')).toBe(false)
  })

  it('caps a Space conversation list independently', () => {
    const projection = resolveTaskIndexProjection({
      expandedSpaceIds: new Set(['space-a']),
      pinnedItems: [],
      spaces: [createSpace('space-a')],
      tasks: Array.from({ length: 7 }, (_, index) => createTask(`task-a${index}`, 'space-a')),
    })

    const taskRows = projection.spaceRows.filter(row => row.kind !== 'space')
    expect(taskRows).toHaveLength(DESKTOP_TASK_SIDEBAR_CONVERSATION_LIMIT + 1)
    expect(taskRows.at(-1)).toMatchObject({
      groupKey: spaceConversationGroupKey('space-a'),
      kind: 'expand',
      remaining: 2,
    })
  })

  it('does not add an expand row when the group fits the limit', () => {
    const projection = resolveTaskIndexProjection({
      expandedSpaceIds: new Set(),
      pinnedItems: [],
      spaces: [],
      tasks: tasks.slice(0, DESKTOP_TASK_SIDEBAR_CONVERSATION_LIMIT),
    })

    expect(projection.taskRows).toHaveLength(DESKTOP_TASK_SIDEBAR_CONVERSATION_LIMIT)
    expect(projection.taskRows.some(row => row.kind === 'expand')).toBe(false)
  })
})

describe('taskIndexProjection unread summaries', () => {
  it('follows the sidebar location of pinned conversations and folders', () => {
    const input = {
      expandedSpaceIds: new Set<string>(),
      pinnedItems: [
        { kind: 'conversation', id: 'task-pinned' },
        { kind: 'space', id: 'space-pinned' },
      ] as const,
      spaces: [createSpace('space-a'), createSpace('space-pinned')],
      tasks: [
        createTask('task-pinned', 'space-a'),
        createTask('task-marked', 'space-a'),
        createTask('task-in-pinned-space', 'space-pinned'),
        createTask('task-global', null),
      ],
    }
    const unreadTaskIds = new Set(['task-pinned', 'task-in-pinned-space', 'task-global'])
    const projection = resolveTaskIndexProjection({ ...input, unreadTaskIds })

    expect(projection.pinnedRows.map(row => row.hasUnread)).toEqual([true, true])
    expect(projection.spaceRows.map(row => row.hasUnread)).toEqual([false])
    expect(projection.taskRows.map(row => row.hasUnread)).toEqual([true])
    expect(resolveTaskIndexProjection(input).pinnedRows.some(row => row.hasUnread)).toBe(false)
  })

  it('marks the expand row only when an unread conversation is beyond the limit', () => {
    const input = {
      conversationLimit: 1,
      expandedSpaceIds: new Set<string>(),
      pinnedItems: [],
      spaces: [],
      tasks: [createTask('visible', null), createTask('hidden', null)],
    }
    const visibleUnread = resolveTaskIndexProjection({ ...input, unreadTaskIds: new Set(['visible']) })
    const hiddenUnread = resolveTaskIndexProjection({ ...input, unreadTaskIds: new Set(['hidden']) })
    expect(visibleUnread.taskRows.at(-1)).toMatchObject({ kind: 'expand', hasUnread: false })
    expect(hiddenUnread.taskRows.at(-1)).toMatchObject({ kind: 'expand', hasUnread: true })

    const expanded = resolveTaskIndexProjection({
      ...input,
      expandedConversationGroups: new Set([DESKTOP_TASK_SIDEBAR_TASKS_GROUP_KEY]),
      unreadTaskIds: new Set(['hidden']),
    })
    expect(expanded.taskRows.map(row => [row.kind, row.hasUnread])).toEqual([['task', false], ['task', true]])
  })
})

describe('taskIndexProjection Space task order', () => {
  it('keeps input order within regular and pinned Spaces', () => {
    const projection = resolveTaskIndexProjection({
      expandedSpaceIds: new Set(['space-a', 'space-b']),
      pinnedItems: [{ kind: 'space', id: 'space-b' }],
      spaces: [createSpace('space-a'), createSpace('space-b')],
      tasks: [
        createTask('a-second', 'space-a'),
        createTask('a-first', 'space-a'),
        createTask('a-third', 'space-a'),
        createTask('b-second', 'space-b'),
        createTask('b-first', 'space-b'),
      ],
    })
    const labels = (rows: typeof projection.spaceRows) => rows.map(row => row.kind === 'space' ? row.space.id : row.kind === 'task' ? row.task.id : row.key)

    expect(labels(projection.spaceRows)).toEqual(['space-a', 'a-second', 'a-first', 'a-third'])
    expect(labels(projection.pinnedRows)).toEqual(['space-b', 'b-second', 'b-first'])
  })
})

describe('resolveSpaceActivities', () => {
  it('summarizes each Space with its most urgent activity', () => {
    const tasks = [
      { ...createTask('task-a1', 'space-a'), activity: 'running' },
      { ...createTask('task-a2', 'space-a'), activity: 'awaiting_approval' },
      { ...createTask('task-b1', 'space-b'), activity: 'running' },
      { ...createTask('task-b2', 'space-b'), activity: 'running' },
      { ...createTask('task-c1', 'space-c'), activity: 'awaiting_approval' },
      { ...createTask('task-c2', 'space-c'), activity: 'running' },
      createTask('task-d1', 'space-d'),
      { ...createTask('task-global', null), activity: 'awaiting_approval' },
    ] as LocalConversationSummary[]

    expect(Object.fromEntries(resolveSpaceActivities(tasks))).toEqual({
      'space-a': 'awaiting_approval',
      'space-b': 'running',
      'space-c': 'awaiting_approval',
    })
  })
})

describe('resolveTasksSectionActivity', () => {
  it('summarizes ungrouped tasks and prefers approval over running', () => {
    const tasks = [
      { ...createTask('running-first', null), activity: 'running' },
      { ...createTask('approval', null), activity: 'awaiting_approval' },
      { ...createTask('running-after', null), activity: 'running' },
      { ...createTask('space-task', 'space-a'), activity: 'running' },
      { ...createTask('pinned', null), activity: 'awaiting_approval' },
      createTask('idle', null),
    ] as LocalConversationSummary[]

    expect(resolveTasksSectionActivity(tasks, new Set(['pinned']))).toBe('awaiting_approval')
  })

  it('lets a waiting answer outrank running but not approval', () => {
    const tasks = [
      { ...createTask('running', null), activity: 'running' as const },
      { ...createTask('waiting', null), activity: 'running' as const },
      { ...createTask('approval', 'space-a'), activity: 'running' as const },
    ]
    const activities = new Map<string, 'awaiting_answer' | 'awaiting_approval'>([
      ['waiting', 'awaiting_answer'],
      ['running', 'awaiting_answer'],
      ['approval', 'awaiting_approval'],
    ])

    expect(resolveTasksSectionActivity(tasks, new Set(), activities)).toBe('awaiting_answer')
    expect(resolveSpaceActivities([
      { ...createTask('running', 'space-a'), activity: 'running' },
      { ...createTask('approval', 'space-a'), activity: 'awaiting_approval' },
    ], activities).get('space-a')).toBe('awaiting_approval')
  })

  it('returns running when nothing is waiting for approval', () => {
    const tasks = [
      { ...createTask('running', null), activity: 'running' },
      { ...createTask('approval-first', null), activity: 'idle' },
    ] as LocalConversationSummary[]

    expect(resolveTasksSectionActivity(tasks)).toBe('running')
  })

  it('ignores idle, spaced, and pinned tasks', () => {
    const tasks = [
      createTask('idle', null),
      { ...createTask('space-task', 'space-a'), activity: 'running' },
      { ...createTask('pinned', null), activity: 'awaiting_approval' },
    ] as LocalConversationSummary[]

    expect(resolveTasksSectionActivity(tasks, new Set(['pinned']))).toBeUndefined()
  })
})

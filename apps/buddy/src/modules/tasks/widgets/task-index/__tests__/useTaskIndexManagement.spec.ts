import type { LocalConversation } from '@buddy-shared/conversation/conversationApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import { expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { useTaskIndexManagement } from '../useTaskIndexManagement'

it('holds permanent deletion behind the existing confirmation target and submits its captured revision only on confirm', () => {
  const scope = effectScope()
  const deleteTask = vi.fn()
  const target: LocalConversation = {
    id: 'task-one',
    title: 'Task one',
    buddyId: 'default',
    activeBranchId: 'branch',
    spaceId: null,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-02T00:00:00Z',
    deletedAt: null,
    archivedAt: null,
    metadataRevision: 12,
    approvalPolicy: 'policy',
    executionProfile: 'workspace_write',
    modelSelection: null,
  }
  const controller = scope.run(() => useTaskIndexManagement({
    spaces: shallowRef<readonly LocalSpace[]>([]),
    getUntitledLabel: () => 'Untitled',
    onCreateSpace: async () => true,
    onDeleteTask: deleteTask,
    onDeleteSpace() {},
    onNewTask() {},
    onOpenSpaceDirectory() {},
    onRenameTask() {},
    onUpdateSpace: async () => true,
  }))!
  try {
    controller.requestTaskDelete(target)
    expect(controller.taskDeleteTarget.value).toEqual(target)
    expect(deleteTask).not.toHaveBeenCalled()
    controller.confirmTaskDelete()
    expect(deleteTask).toHaveBeenCalledWith('task-one', 12)
    expect(controller.taskDeleteTarget.value).toBeNull()
  }
  finally {
    scope.stop()
  }
})

it('opens space archive confirmation from the menu and only archives on confirm', () => {
  const scope = effectScope()
  const onArchiveSpace = vi.fn()
  const active: LocalSpace = { id: 'space-a', name: 'Space A', icon: 'folder', iconColor: 'default', activeRunCount: 0, additionalDirectories: [], createdAt: '2026-09-08T00:00:00.000Z', memoryScope: 'space_only', primaryDirectory: null, revokedAt: null, updatedAt: '2026-09-08T00:00:00.000Z' }
  const archived: LocalSpace = { ...active, id: 'space-archived', archivedAt: '2026-11-01T00:00:00.000Z' }
  const controller = scope.run(() => useTaskIndexManagement({
    spaces: shallowRef<readonly LocalSpace[]>([active, archived]),
    getUntitledLabel: () => 'Untitled',
    onArchiveSpace,
    onCreateSpace: async () => true,
    onDeleteTask() {},
    onDeleteSpace() {},
    onNewTask() {},
    onOpenSpaceDirectory() {},
    onRenameTask() {},
    onUpdateSpace: async () => true,
  }))!
  try {
    controller.selectSpaceMenuAction(archived, 'archive')
    expect(controller.spaceArchiveTarget.value).toBeNull()
    controller.selectSpaceMenuAction(active, 'archive')
    expect(controller.spaceArchiveTarget.value?.id).toBe('space-a')
    expect(controller.spaceDeleteTarget.value).toBeNull()
    expect(onArchiveSpace).not.toHaveBeenCalled()
    controller.confirmSpaceArchive()
    expect(onArchiveSpace).toHaveBeenCalledExactlyOnceWith('space-a')
    expect(controller.spaceArchiveTarget.value).toBeNull()
  }
  finally {
    scope.stop()
  }
})

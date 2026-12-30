import type { LexoraDesktopApi } from '@buddy-electron/shared/desktopApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { Ref } from 'vue'
import type { TaskIndex } from '../../contracts'
import type { TaskSpaceInput } from './typing'
import type { ApplicationSettings } from '@/modules/settings'
import { useDebounceFn } from '@vueuse/core'
import { computed, onScopeDispose, readonly, shallowRef } from 'vue'
import { resolveLocalChatErrorMessage } from '@/shared/lib/localChatError'
import { migrateLegacyTaskDrafts } from '../drafts/migrateLegacyTaskDrafts'
import { createTaskArchiveActions } from './createTaskArchiveActions'
import { useTaskActivities } from './useTaskActivities'
import { useTaskIndexData } from './useTaskIndexData'
import { useTaskMarks } from './useTaskMarks'
import { useTaskPinnedItems } from './useTaskPinnedItems'
import { useTaskSidebarPreferences } from './useTaskSidebarPreferences'

interface TaskIndexOptions {
  api: LexoraDesktopApi['localChat']
  applicationSettings: ApplicationSettings
  ready: Readonly<Ref<boolean>>
  beforeTaskDelete?: (id: string) => Promise<boolean>
  beforeTaskMove?: (id: string) => Promise<boolean>
  onTaskRemoved?: (id: string, source: 'history' | 'archive') => void | Promise<void>
  onSpaceCreated?: (id: string) => Promise<void>
  onSpaceArchived?: (id: string) => Promise<void>
}

export function useTaskIndex(options: TaskIndexOptions) {
  const { api, applicationSettings } = options
  const data = useTaskIndexData({ api })
  const archivedSpaceIds = computed(() => new Set(data.spaces.value.filter(space => space.archivedAt).map(space => space.id)))
  const visibleConversations = computed(() => data.conversations.value.filter(conversation =>
    !conversation.archivedAt && !conversation.deletedAt && (!conversation.spaceId || !archivedSpaceIds.value.has(conversation.spaceId)),
  ))
  const errorMessage = shallowRef<string | null>(null)
  let disposed = false
  function setError(error: unknown) {
    if (!disposed)
      errorMessage.value = resolveLocalChatErrorMessage(error, applicationSettings.language.value)
  }
  const activity = useTaskActivities({ api: api.executions, tasks: visibleConversations, onError: setError })
  const stopConversationChanges = api.conversations.onChanged(conversation => data.applyConversation(conversation))
  const refreshSpaces = useDebounceFn(() => disposed ? undefined : data.refreshSpaces().catch(setError), 50, { maxWait: 250 })
  const refreshSpaceAndHistory = useDebounceFn(() => disposed ? undefined : data.refreshIndex().catch(setError), 50, { maxWait: 250 })
  const changedIds = new Set<string>()
  const refreshChanged = useDebounceFn(() => {
    if (disposed)
      return
    const ids = [...changedIds]
    changedIds.clear()
    void data.refreshChanged(ids).catch(setError)
  }, 16, { maxWait: 100 })
  const stopHistoryChanges = api.conversations.onHistoryChanged(({ conversationId }) => {
    changedIds.add(conversationId)
    void refreshChanged()
    void refreshSpaces()
  })
  const pins = useTaskPinnedItems(applicationSettings)
  const sidebar = useTaskSidebarPreferences(applicationSettings)
  const marks = useTaskMarks({ api: api.taskMarks, conversations: visibleConversations, language: applicationSettings.language, ready: options.ready })
  async function refreshAfterMutation() {
    await data.refreshIndex().catch(setError)
  }
  async function createSpace(input: TaskSpaceInput): Promise<LocalSpace | null> {
    try {
      const space = await api.spaces.create(input)
      if (!disposed) {
        data.applySpace(space)
        await refreshAfterMutation()
      }
      return space
    }
    catch (error) {
      setError(error)
      return null
    }
  }
  const index: TaskIndex = {
    archive: createTaskArchiveActions({
      api: api.conversations,
      ready: options.ready,
      beforeClose: options.beforeTaskDelete,
      onClosed: id => disposed ? undefined : options.onTaskRemoved?.(id, 'archive'),
      refresh: refreshAfterMutation,
    }),
    activities: activity.activities,
    history: {
      search: input => api.conversations.searchHistory(input),
    },
    marks,
    pinnedItems: pins.pinnedItems,
    setPinnedItems: pins.setPinnedItems,
    sidebar,
    spaces: data.spaces,
    tasks: visibleConversations,
    refresh: data.refreshIndex,
    async createSpace(input) {
      const space = await createSpace(input)
      if (space && !disposed)
        await options.onSpaceCreated?.(space.id)
      return !!space
    },
    async updateSpace(input) {
      try {
        const space = await api.spaces.update(input)
        if (!disposed) {
          data.applySpace(space)
          await refreshAfterMutation()
        }
        return true
      }
      catch (error) {
        setError(error)
        return false
      }
    },
    async deleteSpace(id) {
      try {
        await api.spaces.delete(id)
        await refreshAfterMutation()
        return true
      }
      catch (error) {
        setError(error)
        return false
      }
    },
    async archiveSpace(id) {
      try {
        const space = await api.spaces.archive(id)
        if (!disposed) {
          data.applySpace(space)
          await options.onSpaceArchived?.(id).catch(setError)
          await refreshAfterMutation()
        }
        return true
      }
      catch (error) {
        setError(error)
        return false
      }
    },
    async restoreSpace(id) {
      try {
        const space = await api.spaces.restore(id)
        if (!disposed) {
          data.applySpace(space)
          await refreshAfterMutation()
        }
        return true
      }
      catch (error) {
        setError(error)
        return false
      }
    },
    async deleteTask(id, expectedRevision) {
      if (!options.ready.value || expectedRevision === undefined)
        return
      try {
        if (options.beforeTaskDelete && !await options.beforeTaskDelete(id))
          return
        if (!options.ready.value || !await api.conversations.deletePermanently(id, expectedRevision))
          return
        if (!disposed)
          await options.onTaskRemoved?.(id, 'history')
        await refreshAfterMutation()
      }
      catch (error) {
        setError(error)
      }
    },
    async renameTask(id, title) {
      try {
        const conversation = await api.conversations.rename(id, title)
        if (!disposed)
          data.applyConversation(conversation)
        return true
      }
      catch (error) {
        setError(error)
        return false
      }
    },
    async moveTaskToSpace(id, spaceId) {
      if (options.beforeTaskMove && !await options.beforeTaskMove(id))
        return false
      const conversation = await api.conversations.moveToSpace(id, spaceId)
      if (!disposed)
        data.applyConversation(conversation)
      return true
    },
    async selectSpaceDirectory(source) {
      try {
        return await api.spaces.selectDirectory(source)
      }
      catch (error) {
        setError(error)
        return null
      }
    },
    async openSpaceDirectory(spaceId) {
      const directory = data.spaces.value.find(space => space.id === spaceId && !space.revokedAt)?.primaryDirectory
      if (!directory || directory.revokedAt)
        return false
      try {
        await api.spaces.revealFile({ spaceId, directoryId: directory.id, revision: directory.revision, path: '' })
        return true
      }
      catch (error) {
        setError(error)
        return false
      }
    },
  }
  const spaceRevisions = new Map<string, number>()
  const stopSpaceChanges = api.spaces.onChanged((event) => {
    if (disposed || (spaceRevisions.get(event.sourceId) ?? 0) >= event.revision)
      return
    spaceRevisions.set(event.sourceId, event.revision)
    if (spaceRevisions.size > 16)
      spaceRevisions.delete(spaceRevisions.keys().next().value!)
    void (event.kind === 'updated' ? refreshSpaceAndHistory() : refreshSpaces())
  })
  function dispose() {
    disposed = true
    activity.dispose()
    stopHistoryChanges()
    stopConversationChanges()
    stopSpaceChanges()
    marks.dispose()
    data.dispose()
  }
  onScopeDispose(dispose, true)
  async function initialize() {
    await data.initialize()
    await migrateLegacyTaskDrafts(api, data.conversations.value)
  }
  return { index, data, createSpace, initialize, refresh: data.refreshIndex, dispose, errorMessage: readonly(errorMessage), dismissError: () => errorMessage.value = null }
}

export type TaskIndexController = ReturnType<typeof useTaskIndex>

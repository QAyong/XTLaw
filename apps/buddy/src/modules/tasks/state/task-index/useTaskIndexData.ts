import type { LexoraDesktopApi } from '@buddy-electron/shared/desktopApi'
import type { LocalConversation, LocalConversationSummary } from '@buddy-shared/conversation/conversationApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'

import { CONVERSATION_HISTORY_LOOKUP_LIMIT } from '@buddy-shared/conversation/conversationHistoryApi'
import { onScopeDispose, readonly, shallowRef } from 'vue'

const RECENT_TASK_LIMIT = 100

function compareTasks(left: LocalConversationSummary, right: LocalConversationSummary) {
  return (right.lastActivityAt ?? right.updatedAt).localeCompare(left.lastActivityAt ?? left.updatedAt)
    || right.createdAt.localeCompare(left.createdAt)
    || (left.id < right.id ? 1 : left.id > right.id ? -1 : 0)
}

interface UseTaskIndexDataOptions {
  api: {
    conversations: Pick<LexoraDesktopApi['localChat']['conversations'], 'list' | 'getHistoryEntries'>
    spaces: Pick<LexoraDesktopApi['localChat']['spaces'], 'list'>
  }
}

export function useTaskIndexData(options: UseTaskIndexDataOptions) {
  const spaces = shallowRef<ReadonlyArray<LocalSpace>>([])
  const conversations = shallowRef<ReadonlyArray<LocalConversationSummary>>([])
  let conversationListGeneration = 0
  let conversationReads = Promise.resolve()
  let spaceListGeneration = 0
  let disposed = false
  let initialized = false
  let initialization: Promise<void> | null = null
  function dispose() {
    disposed = true
    conversationListGeneration += 1
    spaceListGeneration += 1
  }
  onScopeDispose(dispose)

  async function refreshIndex() {
    if (disposed)
      return
    await Promise.all([refreshSpaces(), refreshConversations()])
    initialized = true
  }

  function initialize(): Promise<void> {
    if (initialized)
      return Promise.resolve()
    initialization ??= refreshIndex().finally(() => initialization = null)
    return initialization
  }

  async function refreshSpaces() {
    const generation = ++spaceListGeneration
    try {
      const nextSpaces = await options.api.spaces.list()
      if (!disposed && generation === spaceListGeneration)
        spaces.value = nextSpaces
    }
    catch (error) {
      if (!disposed && generation === spaceListGeneration)
        throw error
    }
  }

  function enqueueConversationRead(work: () => Promise<void>): Promise<void> {
    const read = conversationReads.then(work)
    conversationReads = read.catch(() => {})
    return read
  }

  function refreshConversations() {
    return enqueueConversationRead(readConversations)
  }

  async function readConversations() {
    if (disposed)
      return
    const generation = ++conversationListGeneration
    try {
      const recent = await options.api.conversations.list(RECENT_TASK_LIMIT)
      if (disposed || generation !== conversationListGeneration)
        return
      if (recent.length < RECENT_TASK_LIMIT) {
        conversations.value = recent
        return
      }

      // A full recent page can omit tasks that were already shown in expanded history.
      const recentIds = new Set(recent.map(task => task.id))
      const missingIds = conversations.value
        .filter(task => !task.archivedAt && !task.deletedAt && !recentIds.has(task.id))
        .map(task => task.id)
      if (!missingIds.length) {
        conversations.value = recent
        return
      }

      const retained: LocalConversationSummary[] = []
      for (let offset = 0; offset < missingIds.length; offset += CONVERSATION_HISTORY_LOOKUP_LIMIT) {
        const entries = await options.api.conversations.getHistoryEntries(missingIds.slice(offset, offset + CONVERSATION_HISTORY_LOOKUP_LIMIT))
        if (disposed || generation !== conversationListGeneration)
          return
        retained.push(...entries.map(entry => entry.conversation))
      }
      conversations.value = [...recent, ...retained].sort(compareTasks)
    }
    catch (error) {
      if (!disposed && generation === conversationListGeneration)
        throw error
    }
  }

  function refreshChanged(ids: readonly string[]) {
    return enqueueConversationRead(async () => {
      for (let offset = 0; offset < ids.length; offset += CONVERSATION_HISTORY_LOOKUP_LIMIT) {
        if (disposed)
          return
        const batch = ids.slice(offset, offset + CONVERSATION_HISTORY_LOOKUP_LIMIT)
        const before = new Map(conversations.value.map(task => [task.id, task]))
        const entries = await options.api.conversations.getHistoryEntries(batch)
        if (disposed)
          return
        const next = new Map(conversations.value.map(task => [task.id, task]))
        const updated = new Map(entries.map(({ conversation }) => [conversation.id, conversation]))
        for (const id of batch) {
          const task = next.get(id)
          const entry = updated.get(id)
          if (task !== before.get(id)) {
            // A metadata notice may arrive while the activity lookup is in flight.
            if (task && entry && !task.archivedAt && !task.deletedAt)
              next.set(id, { ...task, activity: entry.activity, lastActivityAt: entry.lastActivityAt ?? task.lastActivityAt })
            continue
          }
          if (entry && !entry.archivedAt && !entry.deletedAt)
            next.set(id, entry)
          else
            next.delete(id)
        }
        conversations.value = [...next.values()].sort(compareTasks)
      }
    })
  }

  function applySpace(space: LocalSpace) {
    replaceSpaces([...spaces.value.filter(item => item.id !== space.id), space])
  }

  function replaceSpaces(value: ReadonlyArray<LocalSpace>) {
    spaceListGeneration += 1
    spaces.value = value
  }

  function applyConversation(conversation: LocalConversation, refreshUnknown = true) {
    const existing = conversations.value.find(item => item.id === conversation.id)
    if (!existing) {
      if (refreshUnknown && !conversation.archivedAt && !conversation.deletedAt)
        void refreshConversations().catch(() => {})
      return
    }
    conversationListGeneration += 1
    conversations.value = conversations.value.map(item => item.id === conversation.id
      ? { ...item, ...conversation, lastActivityAt: conversation.lastActivityAt ?? item.lastActivityAt }
      : item)
  }

  function updateConversationBranch(
    conversationId: string,
    branchId: string,
    updatedAt: string,
  ) {
    conversationListGeneration += 1
    conversations.value = conversations.value.map(conversation => conversation.id === conversationId
      ? { ...conversation, activeBranchId: branchId, updatedAt }
      : conversation)
  }

  return {
    dispose,
    initialize,
    applyConversation,
    applySpace,
    conversations: readonly(conversations),
    spaces: readonly(spaces),
    refreshIndex,
    refreshSpaces,
    refreshConversations,
    refreshChanged,
    replaceSpaces,
    updateConversationBranch,
  }
}

export type TaskIndexData = ReturnType<typeof useTaskIndexData>

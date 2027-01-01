import type { TaskChatWorkspace } from '@/modules/tasks/contracts'
import type { TaskResourcePanel } from '@/modules/tasks/state/context-panel/useTaskResourcePanel'
import { computed, effectScope, onScopeDispose, watchEffect } from 'vue'
import { useContextChanges } from './useContextChanges'
import { useWorkspaceFilePreview } from './useWorkspaceFilePreview'

export function useContextResourceViews(panel: TaskResourcePanel, context: TaskChatWorkspace['context']) {
  function cache<T>(create: (id: string) => T) {
    const entries = new Map<string, { state: T, dispose: () => void }>()
    watchEffect(() => {
      const live = new Set(panel.allTabs.value.map(tab => tab.id))
      for (const [id, entry] of entries) {
        if (!live.has(id)) {
          entry.dispose()
          entries.delete(id)
        }
      }
    })
    onScopeDispose(() => entries.forEach(entry => entry.dispose()))
    return (id: string) => {
      const previous = entries.get(id)
      if (previous)
        return previous.state
      const scope = effectScope(true)
      const state = scope.run(() => create(id))!
      entries.set(id, { state, dispose: () => scope.stop() })
      return state
    }
  }
  function visible(id: string) {
    const selected = panel.groupActiveTab(panel.groupOf(id))
    return selected?.id === id ? selected : null
  }
  return {
    files: cache((id) => {
      const tab = computed(() => {
        const active = visible(id)
        return active?.kind === 'files' ? active : null
      })
      return useWorkspaceFilePreview(tab, context.files, panel.hasTab, panel.updateTreeView)
    }),
    changes: cache((id) => {
      const tab = computed(() => {
        const active = visible(id)
        return active?.kind === 'changes' ? active : null
      })
      return useContextChanges({ tab, hasTab: panel.hasTab, getOverview: context.getChangeOverview, getChangeSet: context.getChangeSet })
    }),
  }
}

export type ContextResourceViews = ReturnType<typeof useContextResourceViews>

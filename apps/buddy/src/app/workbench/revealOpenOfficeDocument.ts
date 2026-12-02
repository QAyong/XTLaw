import type { ContextPanelSource } from '@buddy-shared/context-panel/contextPanel'
import type { FileOpeningProvider } from '@buddy-shared/files/fileOpening'
import type { FileTarget } from '@buddy-shared/spaces/spaceFileApi'
import type { TaskResourcePanel } from '@/modules/tasks/contracts'
import type { WorkbenchController } from '@/workbench/services/WorkbenchController'
import { readFileTarget, sameFileTarget } from '@buddy-shared/spaces/spaceFileApi'

const officeExtension = /\.(?:docx|xlsx|pptx)$/i

interface RevealOpenDocumentOptions {
  provider?: FileOpeningProvider | null
  source?: ContextPanelSource
}

// A configured opener must match the open plugin view. Without an opener resolver, Office files retain their path-based lookup.
export function revealOpenOfficeDocument(controller: WorkbenchController, resources: Pick<TaskResourcePanel, 'tabs' | 'revealView'>, target: FileTarget, options?: RevealOpenDocumentOptions): boolean {
  const provider = options?.provider
  const viewType = provider?.implicit && provider.renderer === 'extension' ? provider.viewTypes?.standalone : undefined
  if (!viewType && (provider !== undefined || !officeExtension.test(target.path)))
    return false
  const conversationId = options?.source?.conversationId
  for (const tab of resources.tabs.value) {
    if (tab.kind !== 'view' || (conversationId && otherTask(tab, conversationId)))
      continue
    const view = controller.layout.views[tab.viewId]
    if (view?.location !== 'context' || view.resource.scheme !== 'extension' || !controller.registry.views.has(view.type))
      continue
    if (viewType && view.type !== viewType)
      continue
    const file = readFileTarget(view.resource.data.fileTarget)
    if (!file || !sameFileTarget(file, target))
      continue
    resources.revealView(view.id, options?.source)
    controller.focus(view.id)
    return true
  }
  return false
}

function otherTask(tab: { scope: string, source?: { conversationId: string } }, conversationId: string): boolean {
  if (tab.source?.conversationId && tab.source.conversationId !== conversationId)
    return true
  return tab.scope.startsWith('task:') && tab.scope !== `task:${conversationId}`
}

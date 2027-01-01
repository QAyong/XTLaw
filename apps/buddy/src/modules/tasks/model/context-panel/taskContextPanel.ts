import type { DesktopContextPanelMode } from '@buddy-electron/shared/desktopApi'
import type { LocalChangeSetSummary } from '@buddy-shared/changes/changeApi'
import type { ContextPanelSource } from '@buddy-shared/context-panel/contextPanel'
import type { DeepReadonly } from '@buddy-shared/runtime/apiValidation'
import type { FileTarget } from '@buddy-shared/spaces/spaceFileApi'
import type { BrowserRestore } from './browserTabRestore'
import type { FileTreeView } from './fileTreeView'
import { browserAgentTabId } from '@buddy-shared/browser/session'

export type ContextPanelScope = `task:${string}` | `draft:${string}` | 'independent' | 'workspace'
export type ContextPanelSelectionScope = ContextPanelScope | `space:${string}`

export function contextPanelSelectionScope(mode: DesktopContextPanelMode, scope: ContextPanelScope, spaceIds: ReadonlyMap<string, string | null>): ContextPanelSelectionScope {
  if (mode === 'independent')
    return 'independent'
  const spaceId = mode === 'space' ? spaceIds.get(scope) : null
  return spaceId ? `space:${spaceId}` : scope
}

interface ContextTabSource {
  pinned?: boolean
  scope: ContextPanelScope
  source?: ContextPanelSource
}

export interface TaskChangesContextTab extends ContextTabSource {
  branchId: string | null
  revision: string
  changeSet: LocalChangeSetSummary | null
  conversationId: string
  id: string
  kind: 'changes'
}

export interface TaskTerminalContextTab extends ContextTabSource {
  kind: 'terminal'
  id: string
  sessionId: string
  cwd?: string
}

export interface TaskBrowserContextTab extends ContextTabSource {
  conversationId: string | null
  id: string
  kind: 'browser'
  browserKey?: string
  restore?: BrowserRestore
}

export interface TaskFilesContextTab extends ContextTabSource {
  id: string
  kind: 'files'
  // The single current file relative to this tab's binding, or '' when only the tree is shown.
  target: FileTarget
  // A separate file tab opened from a file manager; ordinary opens never reuse it as a manager.
  standalone?: boolean
  linkPosition?: { lineNumber: number, column: number, length?: number }
  rootName: string
  // Where "locate" points in the tree; selecting a file clears it.
  treeTarget?: { path: string, kind: 'file' | 'directory' }
  treeView?: DeepReadonly<FileTreeView>
  // A folder to open in the tree; a new token asks to expand it again after the user collapsed it.
  expand?: { path: string, token: string }
  // Shows or folds the tree pane; a new token applies it again after the user toggled the pane.
  tree?: { visible: boolean, token: string }
}

export interface TaskViewContextTab extends ContextTabSource {
  dirty?: boolean
  id: string
  kind: 'view'
  viewId: string
  label: string
}

export interface ContextPanelGroupTarget { id: string, title: string }

export interface ContextPanelTab {
  movable?: boolean
  pinned?: boolean
  dirty?: boolean
  id: string
  title: string
  tooltip?: string
  icon: 'file' | 'folder' | 'changes' | 'browser' | 'terminal'
  favicon?: string
  fileName?: string
}

export type TaskContextTab = TaskBrowserContextTab
  | TaskChangesContextTab
  | TaskFilesContextTab
  | TaskTerminalContextTab
  | TaskViewContextTab

export function spaceTaskBrowserTab(
  conversationId: string | null,
  browserKey?: string,
): TaskBrowserContextTab | null {
  return conversationId
    ? {
        conversationId,
        scope: taskContextPanelScope(conversationId),
        id: browserTabId(conversationId, browserKey),
        kind: 'browser',
        ...(browserKey && { browserKey }),
      }
    : null
}

export function agentBrowserTab(source: ContextPanelSource): TaskBrowserContextTab {
  const browserKey = browserAgentTabId(source.runId, source.tabId)
  return {
    conversationId: source.conversationId,
    scope: taskContextPanelScope(source.conversationId),
    id: browserTabId(source.conversationId, browserKey),
    kind: 'browser',
    browserKey,
    source,
  }
}

export function isAgentBrowserTab(tab: TaskContextTab): boolean {
  return tab.kind === 'browser' && !!tab.source && tab.browserKey === browserAgentTabId(tab.source.runId, tab.source.tabId)
}

export function browserTabId(conversationId: string | null, browserKey?: string): string {
  const prefix = conversationId === null ? 'browser:manual' : `browser:${conversationId}`
  return browserKey ? `${prefix}:${browserKey}` : prefix
}

export function changeTabId(conversationId: string): string {
  return `changes:${conversationId}`
}

export function taskContextPanelScope(conversationId: string): ContextPanelScope {
  return `task:${conversationId}`
}

export function contextTabSource(tab: TaskContextTab | null): ContextPanelSource | null {
  if (tab?.kind === 'browser' && tab.source)
    return { ...tab.source }
  const source = tab?.kind === 'changes' ? tab.changeSet ?? tab.source : tab?.source
  return source ? { conversationId: source.conversationId, runId: source.runId } : null
}

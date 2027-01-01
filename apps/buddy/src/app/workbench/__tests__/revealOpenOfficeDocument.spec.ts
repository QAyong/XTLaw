// @vitest-environment jsdom
import type { DesktopBrowserApi } from '@buddy-electron/shared/desktopApi'
import type { LocalArtifact } from '@buddy-shared/artifacts/artifactApi'
import type { ContextPanelSource } from '@buddy-shared/context-panel/contextPanel'
import type { FileOpeningProvider } from '@buddy-shared/files/fileOpening'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { FileTarget, SpaceFileTarget } from '@buddy-shared/spaces/spaceFileApi'
import type { TaskResourcePanel } from '@/modules/tasks/contracts'
import type { WorkbenchView } from '@/workbench/common/workbench'
import { builtinFileOpeningProviders, resolveFileOpening } from '@buddy-shared/files/fileOpening'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import { contextPanelFixture } from '@/modules/tasks/state/context-panel/__tests__/contextPanelFixture'
import { useTaskResourcePanel } from '@/modules/tasks/state/context-panel/useTaskResourcePanel'
import { ContributionRegistry } from '@/workbench/services/ContributionRegistry'
import { WorkbenchController } from '@/workbench/services/WorkbenchController'
import { ContextTabProjection } from '../ContextTabProjection'
import { revealOpenOfficeDocument } from '../revealOpenOfficeDocument'

const now = '2026-09-10T00:00:00.000Z'
const target: SpaceFileTarget = { spaceId: 'space', directoryId: 'directory', revision: 1, path: 'report.docx' }

function artifact(path = target.path, overrides: Partial<LocalArtifact> = {}): LocalArtifact {
  return { artifactId: 'artifact', conversationId: 'conversation', createdAt: now, kind: 'file', mimeType: 'application/octet-stream', name: path.split('/').at(-1)!, path: `/workspace/${path}`, previewUrl: null, runId: 'run', sizeBytes: 100, sourceArtifactId: null, sourceToolCallId: 'tool', updatedAt: now, ...overrides }
}

function fixture(extra: { mode?: 'task' | 'space' | 'independent', providers?: FileOpeningProvider[], defaults?: Record<string, { standalone?: string }> } = {}) {
  const space: LocalSpace = {
    id: 'space',
    name: 'Files',
    icon: 'folder',
    iconColor: 'default',
    memoryScope: 'space_only',
    activeRunCount: 0,
    additionalDirectories: [],
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
    primaryDirectory: { id: 'directory', spaceId: 'space', root: '/workspace', canonicalRoot: '/workspace', revision: 1, accessGrantedAt: now, resourcesTrustedAt: now, revokedAt: null, createdAt: now, updatedAt: now },
  }
  const registry = new ContributionRegistry()
  const registration = registry.register('office-test', (scope) => {
    scope.view({ id: 'office-test.editor', renderer: 'office-test.editor', label: 'Office', locations: ['context'], multiple: true, supports: resource => resource.scheme === 'extension' })
    scope.view({ id: 'office-test.other', renderer: 'office-test.other', label: 'Other', locations: ['context'], multiple: true, supports: resource => resource.scheme === 'extension' })
    scope.view({ id: 'office-test.fallback', renderer: 'office-test.fallback', label: 'Preview', locations: ['context'], multiple: true, supports: resource => resource.scheme === 'file-preview' })
  })
  const controller = new WorkbenchController(registry)
  const browser: Pick<DesktopBrowserApi, 'onChildTabOpened' | 'onDetachedPageClosed' | 'setManualTabTask' | 'listDetachedSessions' | 'chooseHtml' | 'onStateChanged' | 'onGuestsChanged' | 'listGuests' | 'ensureSession' | 'revealAgentPage' | 'close' | 'openArtifact' | 'openFile' | 'navigate'> = {
    onGuestsChanged: () => () => {},
    listGuests: async () => [],
    onStateChanged: () => () => {},
    onChildTabOpened: () => () => {},
    onDetachedPageClosed: () => () => {},
    setManualTabTask: async () => {},
    listDetachedSessions: async () => [],
    chooseHtml: async () => { throw new Error('Unexpected HTML') },
    revealAgentPage: async () => { throw new Error('Unexpected reveal') },
    ensureSession: async () => { throw new Error('unexpected browser session') },
    close: async () => {},
    openArtifact: async () => { throw new Error('unexpected browser preview') },
    openFile: async () => { throw new Error('unexpected browser file link') },
    navigate: async () => { throw new Error('unexpected browser navigation') },
  }
  const { scope, options, operations } = contextPanelFixture({
    activeConversationId: shallowRef<string | null>('conversation'),
    activeSpace: shallowRef(space),
    spaces: shallowRef([space]),
    ...(extra.mode ? { mode: shallowRef(extra.mode), scopeSpaceIds: shallowRef(new Map<string, string | null>([['task:conversation', 'space'], ['task:other', 'space']])) } : {}),
  })
  const files = {
    resolve: async () => {
      throw new Error('unexpected file resolution')
    },
  }
  const open = vi.fn(async () => {})
  const fileOpening = extra.providers
    ? { ensureReady: async () => {}, resolve: (name: string, location: 'standalone') => resolveFileOpening({ providers: [...builtinFileOpeningProviders, ...extra.providers!], defaults: extra.defaults ?? {} }, name, location), open }
    : undefined
  let panel: TaskResourcePanel
  const reveal = vi.fn((file: FileTarget, source?: ContextPanelSource) => {
    const provider = fileOpening?.resolve(file.path, 'standalone').provider
    return revealOpenOfficeDocument(controller, panel, file, { provider, source })
  })
  panel = scope.run(() => useTaskResourcePanel({ ...options, artifactFileRoot: async () => ({ conversationId: 'conversation', root: '/elsewhere', path: 'report.docx', kind: 'file' }), autoCollapse: shallowRef(false), linkOpening: shallowRef('in-app'), files, browser, ...(fileOpening ? { fileOpening } : {}), revealOpenOfficeDocument: reveal }))!
  const projection = new ContextTabProjection(controller, () => panel, () => true)
  onTestFinished(async () => {
    projection.dispose()
    await controller.dispose()
  })
  async function openEditor(file: SpaceFileTarget = target, scheme = 'extension', viewType?: string, state?: WorkbenchView['state']) {
    return (await controller.open({ scheme, id: JSON.stringify(file), data: { fileTarget: { ...file } } }, file.path, { ...(viewType ? { viewType } : {}), ...(state ? { state } : {}) }))!
  }
  return { panel, controller, operations, reveal, open, openEditor, registration }
}

function implicitDocument(extensions: string[], viewType = 'office-test.editor'): FileOpeningProvider {
  return {
    id: `${viewType}.files`,
    title: 'Document',
    extensions,
    locations: ['standalone'],
    builtin: false,
    available: true,
    renderer: 'extension',
    extensionId: 'office-test',
    viewTypes: { standalone: viewType },
    implicit: true,
  }
}

describe('revealing an open Office document that lives in a granted directory', () => {
  it('matches the open editor by conversation, root and path, and not by another root', async () => {
    const f = fixture()
    const granted = { conversationId: 'conversation-1', root: '/work/out', path: 'brief.docx' }
    const id = (await f.controller.open({ scheme: 'extension', id: JSON.stringify(granted), data: { fileTarget: { ...granted } } }, 'brief.docx'))!
    expect(revealOpenOfficeDocument(f.controller, f.panel, granted)).toBe(true)
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'view', viewId: id })
    expect(revealOpenOfficeDocument(f.controller, f.panel, { ...granted, root: '/work/other' })).toBe(false)
    expect(revealOpenOfficeDocument(f.controller, f.panel, { ...granted, conversationId: 'conversation-2' })).toBe(false)
    expect(revealOpenOfficeDocument(f.controller, f.panel, { ...granted, path: 'notes.txt' })).toBe(false)
    expect(revealOpenOfficeDocument(f.controller, f.panel, target)).toBe(false)
  })
})

describe('revealing an open Office document from an artifact card', () => {
  it.each(['report.docx', 'report.xlsx', 'report.pptx', 'REPORT.DOCX'])('returns repeated %s card clicks to the existing editor without touching the file manager', async (path) => {
    const f = fixture()
    const card = artifact(path)
    await f.panel.openArtifact(card)
    const files = f.panel.activeTab.value!
    expect(files.kind).toBe('files')
    // The first open still goes through the existing file-manager/plugin path.
    expect(f.controller.layout.views).toEqual({})
    const id = await f.openEditor({ ...target, path })
    const edits = { unsaved: 'keep these edits', documentInfo: { title: 'Report', dirty: true } }
    f.controller.updateView(id, { state: edits })
    expect(f.panel.allTabs.value.find(tab => tab.kind === 'view' && tab.viewId === id)).toMatchObject({ dirty: true, scope: 'task:conversation' })
    const openTabs = f.panel.allTabs.value.map(tab => tab.id)
    for (let i = 0; i < 3; i++) {
      await f.panel.openArtifact(card)
      expect(f.panel.activeTab.value).toMatchObject({ kind: 'view', viewId: id, dirty: true, scope: 'task:conversation' })
      expect(f.controller.context.view?.id).toBe(id)
    }
    expect(f.panel.allTabs.value.map(tab => tab.id)).toEqual(openTabs)
    expect(f.panel.allTabs.value.find(tab => tab.id === files.id)).toBe(files)
    expect(Object.keys(f.controller.layout.views)).toEqual([id])
    expect(f.controller.layout.views[id].state).toEqual(edits)
  })

  it('reveals the editor after manually returning to an expanded file tree without changing that tree', async () => {
    const f = fixture()
    await f.panel.openArtifact(artifact())
    f.panel.openDirectory('/workspace/docs', { conversationId: 'conversation', runId: 'run' })
    const files = f.panel.activeTab.value!
    expect(files).toMatchObject({ kind: 'files', tree: { visible: true } })
    const id = await f.openEditor()
    f.panel.selectTab(files.id)
    expect(f.panel.activeTab.value?.kind).toBe('files')
    await f.panel.openArtifact(artifact())
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'view', viewId: id })
    expect(f.panel.allTabs.value.find(tab => tab.id === files.id)).toBe(files)
  })

  it('reopens a collapsed resource panel on the existing editor', async () => {
    const f = fixture()
    await f.panel.openArtifact(artifact())
    const id = await f.openEditor()
    await f.panel.toggle()
    expect(f.panel.isOpen.value).toBe(false)
    await f.panel.openArtifact(artifact())
    await nextTick()
    expect(f.panel.isOpen.value).toBe(true)
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'view', viewId: id })
  })

  it('returns to the Office file tab after the editor closes, preserving another file preview', async () => {
    const f = fixture()
    await f.panel.openArtifact(artifact('notes.md', { artifactId: 'notes' }))
    const notes = f.panel.activeTab.value!
    await f.panel.openArtifact(artifact())
    const files = f.panel.activeTab.value!
    expect(files.id).not.toBe(notes.id)
    const id = await f.openEditor()
    f.panel.selectTab(notes.id)
    await f.panel.openArtifact(artifact())
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'view', viewId: id })
    await f.controller.close(id)
    await f.panel.openArtifact(artifact())
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'files', id: files.id })
    expect(f.panel.allTabs.value).toMatchObject([
      { id: notes.id, target: { path: 'notes.md' } },
      { id: files.id, target: { path: 'report.docx' } },
    ])
  })

  it.each([
    { path: 'other/report.docx' },
    { spaceId: 'other-space' },
    { directoryId: 'other-directory' },
    { revision: 2 },
  ])('does not focus an editor for a different file target: %j', async (overrides) => {
    const f = fixture()
    const id = await f.openEditor({ ...target, ...overrides })
    await f.panel.openArtifact(artifact())
    expect(f.panel.activeTab.value?.kind).toBe('files')
    expect(f.panel.activeTab.value?.id).not.toBe(id)
  })

  it('does not reuse plugin tabs outside the current resource scope', async () => {
    const f = fixture()
    const id = await f.openEditor()
    f.panel.openView(id, 'Other task', { conversationId: 'other', runId: 'other-run' })
    await f.panel.openArtifact(artifact())
    expect(f.panel.activeTab.value?.kind).toBe('files')
  })

  it('does not focus an unregistered plugin editor', async () => {
    const f = fixture()
    await f.openEditor()
    f.registration()
    await f.panel.openArtifact(artifact())
    expect(f.panel.activeTab.value?.kind).toBe('files')
  })

  it.each(['report.md', 'report.png', 'report.pdf', 'report.csv'])('leaves non-Office %s cards on their original path', async (path) => {
    const f = fixture()
    await f.openEditor({ ...target, path })
    await f.panel.openArtifact(artifact(path))
    expect(f.panel.activeTab.value?.kind).toBe('files')
  })

  it('does not treat the built-in fallback as an Office plugin editor', async () => {
    const f = fixture()
    await f.openEditor(target, 'file-preview')
    await f.panel.openArtifact(artifact())
    expect(f.panel.activeTab.value?.kind).toBe('files')
  })

  it('leaves folder cards on the file-manager path', async () => {
    const f = fixture()
    await f.openEditor()
    await f.panel.openArtifact(artifact(target.path, { kind: 'directory', mimeType: 'inode/directory' }))
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'files', tree: { visible: true } })
    expect(f.reveal).not.toHaveBeenCalled()
  })

  it.each(['report.pdf', 'sheet.csv'])('returns to the already open %s plugin selected for that type and keeps its edits', async (path) => {
    const extension = path.slice(path.lastIndexOf('.'))
    const f = fixture({ providers: [implicitDocument([extension])] })
    const card = artifact(path)
    await f.panel.openArtifact(card)
    const files = f.panel.activeTab.value!
    const file = { ...target, path }
    // Host openFile stores version/value and no contextSource; the tab scope is the task that opened it.
    const id = await f.openEditor(file, 'extension', 'office-test.editor', {
      version: 0,
      value: {},
      unsaved: 'keep these edits',
      documentInfo: { title: 'Report', dirty: true },
    })
    const opened = f.panel.allTabs.value.find(tab => tab.kind === 'view' && tab.viewId === id)
    expect(opened).toMatchObject({ dirty: true, scope: 'task:conversation' })
    expect(opened).not.toHaveProperty('source')
    f.panel.selectTab(files.id)
    await f.panel.toggle()
    expect(f.panel.isOpen.value).toBe(false)
    const laterRun = { ...card, runId: 'later-run' }
    for (let i = 0; i < 3; i++) {
      await f.panel.openArtifact(laterRun)
      expect(f.panel.isOpen.value).toBe(true)
      expect(f.panel.activeTab.value).toMatchObject({ kind: 'view', viewId: id, dirty: true, scope: 'task:conversation' })
      expect(f.panel.activeTab.value).not.toHaveProperty('source')
      expect(f.controller.context.view?.id).toBe(id)
    }
    expect(f.panel.allTabs.value.find(tab => tab.id === files.id)).toBe(files)
    expect(f.controller.layout.views[id].state).toMatchObject({ unsaved: 'keep these edits' })
    expect(f.operations.at(-1)).toMatchObject({ action: 'open', source: { conversationId: 'conversation', runId: laterRun.runId } })
  })

  it('keeps the built-in viewer selected when an implicit plugin has the file open', async () => {
    const f = fixture({ providers: [implicitDocument(['.csv'])], defaults: { '.csv': { standalone: 'lexora.text' } } })
    await f.openEditor({ ...target, path: 'sheet.csv' }, 'extension', 'office-test.editor')
    await f.panel.openArtifact(artifact('sheet.csv'))
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'sheet.csv' } })
  })

  it('does not let a different plugin take a file the selected implicit provider owns', async () => {
    const f = fixture({ providers: [implicitDocument(['.pdf'])] })
    const file = { ...target, path: 'report.pdf' }
    const wrong = await f.openEditor(file, 'extension', 'office-test.other', { unsaved: 'other plugin' })
    const selected = await f.openEditor(file, 'extension', 'office-test.editor', { unsaved: 'selected plugin' })
    await f.panel.openArtifact(artifact('report.pdf'))
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'view', viewId: selected })
    expect(f.controller.context.view?.id).toBe(selected)
    expect(f.controller.layout.views[wrong].state).toEqual({ unsaved: 'other plugin' })
    expect(f.controller.layout.views[selected].state).toEqual({ unsaved: 'selected plugin' })
  })

  it('leaves the file manager in place when only an unselected plugin has the file open', async () => {
    const f = fixture({ providers: [implicitDocument(['.pdf'])] })
    const wrong = await f.openEditor({ ...target, path: 'report.pdf' }, 'extension', 'office-test.other')
    await f.panel.openArtifact(artifact('report.pdf'))
    expect(f.panel.activeTab.value?.kind).toBe('files')
    expect(f.panel.activeTab.value?.id).not.toBe(wrong)
  })

  it('does not focus the selected provider for a different file of the same type', async () => {
    const f = fixture({ providers: [implicitDocument(['.pdf'])] })
    const id = await f.openEditor({ ...target, path: 'other.pdf' }, 'extension', 'office-test.editor')
    await f.panel.openArtifact(artifact('report.pdf'))
    expect(f.panel.activeTab.value?.kind).toBe('files')
    expect(f.panel.activeTab.value?.id).not.toBe(id)
  })

  it('does not reuse another task\'s plugin view for the same file when that tab is visible', async () => {
    const f = fixture({ mode: 'space', providers: [implicitDocument(['.pdf'])] })
    const id = await f.openEditor({ ...target, path: 'report.pdf' }, 'extension', 'office-test.editor')
    f.panel.openView(id, 'Other task', { conversationId: 'other', runId: 'other-run' })
    await f.panel.openArtifact(artifact('report.pdf'))
    expect(f.panel.activeTab.value?.kind).toBe('files')
    expect(f.panel.activeTab.value?.id).not.toBe(id)
  })

  it('keeps an explicitly selected standalone opener instead of focusing an open implicit view', async () => {
    const reader: FileOpeningProvider = { id: 'office-test.reader', title: 'Reader', extensions: ['.pdf'], locations: ['standalone'], builtin: false, available: true, renderer: 'extension', extensionId: 'office-test', viewTypes: { standalone: 'office-test.other' } }
    const f = fixture({ providers: [implicitDocument(['.pdf']), reader], defaults: { '.pdf': { standalone: reader.id } } })
    await f.openEditor({ ...target, path: 'report.pdf' }, 'extension', 'office-test.editor')
    await f.panel.openArtifact(artifact('report.pdf'))
    expect(f.open).toHaveBeenCalledWith(expect.objectContaining({ name: 'report.pdf' }), expect.objectContaining({ id: reader.id }), expect.any(Function), expect.any(AbortSignal))
    expect(f.reveal).not.toHaveBeenCalled()
    expect(f.panel.allTabs.value.some(tab => tab.kind === 'files')).toBe(false)
  })

  it('does not take another root\'s file for the editor that is open, and opens its own tab', async () => {
    const f = fixture()
    await f.openEditor()
    await f.panel.openArtifact(artifact(target.path, { path: '/elsewhere/report.docx' }))
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/elsewhere', path: 'report.docx' } })
    expect(f.reveal).toHaveBeenCalledExactlyOnceWith({ conversationId: 'conversation', root: '/elsewhere', path: 'report.docx' }, { conversationId: 'conversation', runId: 'run' })
  })
})

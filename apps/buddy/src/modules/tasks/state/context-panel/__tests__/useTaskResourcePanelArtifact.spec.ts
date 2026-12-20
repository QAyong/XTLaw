import type { DesktopBrowserApi } from '@buddy-electron/shared/desktopApi'
import type { ArtifactFileRoot, LocalArtifact } from '@buddy-shared/artifacts/artifactApi'
import type { FileOpeningProvider } from '@buddy-shared/files/fileOpening'
import type { TaskFile } from '@buddy-shared/files/taskFileApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { FileTarget, SpaceFileTarget } from '@buddy-shared/spaces/spaceFileApi'
// @vitest-environment jsdom
import { builtinFileOpeningProviders, resolveFileOpening } from '@buddy-shared/files/fileOpening'
import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { useTaskResourcePanel } from '@/modules/tasks/state/context-panel/useTaskResourcePanel'
import { contextPanelFixture } from './contextPanelFixture'

const now = '2026-09-10T00:00:00.000Z'

function space(): LocalSpace {
  return {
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
}

// A space created without a local folder: it works in its own default folder, which the service derives.
function folderlessSpace(): LocalSpace {
  const { primaryDirectory: _primaryDirectory, ...rest } = space()
  return { ...rest, primaryDirectory: null, workspaceDirectory: { id: 'workspace:space', spaceId: 'space', root: '/data/spaces/space/workspace', canonicalRoot: '/data/spaces/space/workspace', revision: 1, accessGrantedAt: now, revokedAt: null, createdAt: now, updatedAt: now } }
}

// Where the service would say an output sits: the folder it was written to, which is all these tests need.
const written = new Map<string, LocalArtifact>()
async function outputFileRoot(artifactId: string): Promise<ArtifactFileRoot> {
  const item = written.get(artifactId)!
  const directory = item.kind === 'directory'
  const root = directory ? item.path : item.path.slice(0, item.path.lastIndexOf('/')) || '/'
  return { conversationId: item.conversationId, root, path: directory ? '' : item.path.slice(root.length + 1), kind: item.kind }
}

function artifact(overrides: Partial<LocalArtifact> = {}): LocalArtifact {
  const value: LocalArtifact = { artifactId: 'artifact', conversationId: 'conversation', createdAt: now, kind: 'file', mimeType: 'text/markdown', name: 'report.md', path: '/workspace/docs/report.md', previewUrl: null, runId: 'run', sizeBytes: 100, sourceArtifactId: null, sourceToolCallId: 'tool', updatedAt: now, ...overrides }
  written.set(value.artifactId, value)
  return value
}

function folder(overrides: Partial<LocalArtifact> = {}): LocalArtifact {
  return artifact({ artifactId: 'folder', kind: 'directory', mimeType: 'inode/directory', name: 'reports', path: '/workspace/docs/reports', sizeBytes: 0, ...overrides })
}

function fixture(activeSpace: LocalSpace | null = space(), extra: { providers?: FileOpeningProvider[], defaults?: Record<string, { standalone?: string }>, ensureReady?: () => Promise<void>, outputs?: LocalArtifact[], spaces?: LocalSpace[], resolveFile?: (conversationId: string, href: string) => Promise<TaskFile>, revealOpenOfficeDocument?: (target: FileTarget) => boolean, artifactFileRoot?: (artifactId: string) => Promise<ArtifactFileRoot> } = {}) {
  const browser: Pick<DesktopBrowserApi, 'onChildTabOpened' | 'onDetachedPageClosed' | 'setManualTabTask' | 'listDetachedSessions' | 'chooseHtml' | 'onStateChanged' | 'onGuestsChanged' | 'listGuests' | 'ensureSession' | 'close' | 'openArtifact' | 'openFile' | 'navigate'> = {
    onGuestsChanged: () => () => {},
    listGuests: async () => [],
    navigate: async () => { throw new Error('unexpected navigation') },
    onStateChanged: () => () => {},
    onChildTabOpened: () => () => {},
    onDetachedPageClosed: () => () => {},
    setManualTabTask: async () => {},
    listDetachedSessions: async () => [],
    chooseHtml: async () => { throw new Error('Unexpected HTML') },
    ensureSession: async () => { throw new Error('unexpected session') },
    close: async () => {},
    openArtifact: async () => { throw new Error('unexpected browser artifact') },
    openFile: async () => { throw new Error('unexpected browser file link') },
  }
  const activeConversationId = shallowRef<string | null>('conversation')
  const { scope, options } = contextPanelFixture({ activeConversationId, activeSpace: shallowRef(activeSpace), spaces: shallowRef(extra.spaces ?? (activeSpace ? [activeSpace] : [])), runOutputs: shallowRef(extra.outputs ? [{ runId: 'run', createdAt: now, sourceToolCallId: 'tool', artifacts: extra.outputs }] : []) })
  const open = vi.fn(async () => {})
  const files = { resolve: async ({ conversationId, href }: { conversationId: string, href: string }): Promise<TaskFile> => {
    if (extra.resolveFile)
      return extra.resolveFile(conversationId, href)
    const path = href.startsWith('/') ? href : `/workspace/${href}`
    const spaceRoot = activeSpace?.primaryDirectory?.root ?? activeSpace?.workspaceDirectory?.root
    const root = spaceRoot && (path === spaceRoot || path.startsWith(`${spaceRoot}/`))
      ? spaceRoot
      : path.slice(0, path.lastIndexOf('/')) || '/'
    return { target: { conversationId, path }, root, relativePath: path === root ? '' : path.slice(root.length + 1), name: path.split('/').at(-1)!, kind: 'file', mimeType: 'application/octet-stream', sizeBytes: 10, updatedAt: now }
  } }
  const fileOpening = {
    ensureReady: vi.fn(() => extra.ensureReady ? extra.ensureReady() : Promise.resolve()),
    resolve: (name: string, location: 'standalone') => resolveFileOpening({ providers: [...builtinFileOpeningProviders, ...(extra.providers ?? [])], defaults: extra.defaults ?? {} }, name, location),
    open,
  }
  const panel = scope.run(() => useTaskResourcePanel({ ...options, artifactFileRoot: extra.artifactFileRoot ?? outputFileRoot, fileOpening, ...(extra.revealOpenOfficeDocument ? { revealOpenOfficeDocument: extra.revealOpenOfficeDocument } : {}), autoCollapse: shallowRef(false), linkOpening: shallowRef('in-app'), files, browser }))!
  return { panel, open, fileOpening, activeConversationId, onInvalidFileLink: options.onInvalidFileLink, onError: options.onError as unknown as ReturnType<typeof vi.fn> }
}

describe('markdown document links', () => {
  it('opens ordinary links as ordered second-level documents in the same file tab with source and position, and ignores stale source clicks', async () => {
    const { panel, onInvalidFileLink } = fixture()
    await panel.openArtifact(artifact())
    const tab = panel.activeTab.value
    if (tab?.kind !== 'files')
      throw new Error('Expected file tab')
    await panel.openDocumentLink(tab.id, tab.target, '../../outside.md')
    expect(onInvalidFileLink).toHaveBeenCalledOnce()
    expect(panel.activeTab.value?.id).toBe(tab.id)
    expect(panel.allTabs.value).toHaveLength(1)

    await panel.openDocumentLink(tab.id, tab.target, '../main.ts#L101C4')
    const linked = panel.activeTab.value
    if (linked?.kind !== 'files')
      throw new Error('Expected linked file tab')
    expect(linked).toMatchObject({ id: tab.id, target: { ...tab.target, path: 'main.ts' }, documents: ['docs/report.md', 'main.ts'], linkPosition: { lineNumber: 101, column: 4 }, source: { conversationId: 'conversation', runId: 'run' } })
    expect(panel.allTabs.value).toHaveLength(1)

    panel.clearLinkPosition(linked.id)
    expect(panel.allTabs.value.find(item => item.id === linked.id)).toMatchObject({ linkPosition: undefined })

    // A late click from the previous document view carries a stale document target and must be ignored.
    await panel.openDocumentLink(tab.id, tab.target, 'late.md')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'main.ts' }, documents: ['docs/report.md', 'main.ts'] })
    expect(onInvalidFileLink).toHaveBeenCalledOnce()

    panel.selectFile(tab.id, 'docs/report.md')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'docs/report.md' }, documents: ['docs/report.md', 'main.ts'] })

    await panel.openDocumentLink(tab.id, tab.target, 'late.md')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, kind: 'files', target: { ...tab.target, path: 'docs/late.md' }, documents: ['docs/report.md', 'main.ts', 'docs/late.md'] })
    expect(panel.allTabs.value).toHaveLength(1)
    expect(onInvalidFileLink).toHaveBeenCalledOnce()
  })

  it('deduplicates reopened documents in opening order without merging same-named files in different directories', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact())
    const tab = panel.activeTab.value
    if (tab?.kind !== 'files')
      throw new Error('Expected file tab')
    await panel.openDocumentLink(tab.id, tab.target, '../main.ts#L10')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'main.ts' }, documents: ['docs/report.md', 'main.ts'], linkPosition: { lineNumber: 10, column: 1 } })

    await panel.openDocumentLink(tab.id, { ...tab.target, path: 'main.ts' }, 'file:///workspace/main.ts#L20C3')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'main.ts' }, documents: ['docs/report.md', 'main.ts'], linkPosition: { lineNumber: 20, column: 3 } })

    await panel.openDocumentLink(tab.id, { ...tab.target, path: 'main.ts' }, 'file:///workspace/docs/report.md')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'docs/report.md' }, documents: ['docs/report.md', 'main.ts'] })

    await panel.openDocumentLink(tab.id, { ...tab.target, path: 'docs/report.md' }, './main.ts')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'docs/main.ts' }, documents: ['docs/report.md', 'main.ts', 'docs/main.ts'] })

    await panel.openDocumentLink(tab.id, { ...tab.target, path: 'docs/main.ts' }, '../main.ts')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'main.ts' }, documents: ['docs/report.md', 'main.ts', 'docs/main.ts'] })
    expect(panel.allTabs.value).toHaveLength(1)
  })

  it('keeps a relative link on a granted directory in the original task grant and source manager', async () => {
    const artifactFileRoot = async () => ({ conversationId: 'conversation', root: '/work/out', path: 'docs/report.md', kind: 'file' as const })
    const { panel } = fixture(space(), { artifactFileRoot })
    await panel.openArtifact(artifact({ path: '/work/out/docs/report.md' }))
    const tab = panel.activeTab.value
    if (tab?.kind !== 'files')
      throw new Error('Expected file tab')
    await panel.openDocumentLink(tab.id, tab.target, 'sibling.md')
    const linked = panel.activeTab.value
    expect(linked).toMatchObject({ id: tab.id, kind: 'files', target: { conversationId: 'conversation', root: '/work/out', path: 'docs/sibling.md' }, documents: ['docs/report.md', 'docs/sibling.md'], source: { conversationId: 'conversation', runId: 'run' } })
    expect(panel.allTabs.value).toHaveLength(1)
  })

  it('accepts absolute file URLs only inside an available space directory', async () => {
    const { panel, onInvalidFileLink } = fixture()
    await panel.openArtifact(artifact())
    const tab = panel.activeTab.value
    if (tab?.kind !== 'files')
      throw new Error('Expected file tab')
    await panel.openDocumentLink(tab.id, tab.target, 'file:///workspace-other/outside.md')
    expect(onInvalidFileLink).toHaveBeenCalledOnce()
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value?.id).toBe(tab.id)

    await panel.openDocumentLink(tab.id, tab.target, 'file:///workspace/notes/plan%20A.md')
    const linked = panel.activeTab.value
    expect(linked).toMatchObject({ id: tab.id, kind: 'files', target: { spaceId: 'space', directoryId: 'directory', revision: 1, path: 'notes/plan A.md' }, documents: ['docs/report.md', 'notes/plan A.md'] })
    expect(panel.allTabs.value).toHaveLength(1)
    expect(onInvalidFileLink).toHaveBeenCalledOnce()
  })

  it('respects the text viewer when it is the default for HTML', async () => {
    const { panel, onError } = fixture(space(), { defaults: { '.html': { standalone: 'lexora.text' } } })
    await panel.openArtifact(artifact())
    const tab = panel.activeTab.value!
    if (tab.kind !== 'files')
      throw new Error('Expected file tab')
    await panel.openDocumentLink(tab.id, tab.target, 'index.html')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, kind: 'files', target: { ...tab.target, path: 'docs/index.html' }, documents: ['docs/report.md', 'docs/index.html'] })
    expect(panel.allTabs.value).toHaveLength(1)
    expect(onError).not.toHaveBeenCalled()
  })

  it('reuses the existing Office window for a document link', async () => {
    const revealOpenOfficeDocument = vi.fn((target: FileTarget) => target.path === 'docs/报告 A.docx')
    const { panel } = fixture(space(), { revealOpenOfficeDocument })
    await panel.openArtifact(artifact())
    const tab = panel.activeTab.value
    if (tab?.kind !== 'files')
      throw new Error('Expected file tab')
    await panel.openDocumentLink(tab.id, tab.target, '报告%20A.docx')
    expect(revealOpenOfficeDocument).toHaveBeenCalledWith({ ...tab.target, path: 'docs/报告 A.docx' }, tab.source)
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'docs/report.md' } })
    expect(panel.allTabs.value).toHaveLength(1)
  })

  it('hands a document link to an explicitly assigned extension default opener with its space file target', async () => {
    const reader: FileOpeningProvider = { title: 'Reader', extensions: ['.custom'], locations: ['standalone'], builtin: false, available: true, renderer: 'extension', extensionId: 'tests.plugin', id: 'tests.plugin.reader' }
    const { panel, open } = fixture(space(), { providers: [reader], defaults: { '.custom': { standalone: reader.id } } })
    await panel.openArtifact(artifact())
    const tab = panel.activeTab.value
    if (tab?.kind !== 'files')
      throw new Error('Expected file tab')
    await panel.openDocumentLink(tab.id, tab.target, 'other.custom')
    expect(open).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: 'other.custom',
        kind: 'file',
        source: { kind: 'space', target: { spaceId: 'space', directoryId: 'directory', revision: 1, path: 'docs/other.custom' } },
        context: { conversationId: 'conversation', runId: 'run' },
      }),
      reader,
      expect.any(Function),
      expect.any(AbortSignal),
    )
    expect(panel.allTabs.value).toHaveLength(1)
  })

  it('does not steal focus or add a late document when the source changes while file opening is not ready', async () => {
    const { panel, fileOpening, open, onError } = fixture()
    await panel.openArtifact(artifact())
    const tab = panel.activeTab.value
    if (tab?.kind !== 'files')
      throw new Error('Expected file tab')
    panel.openView('other', 'Other')
    panel.selectTab(tab.id)

    const pending = Promise.withResolvers<void>()
    fileOpening.ensureReady.mockImplementationOnce(() => pending.promise)
    const opening = panel.openDocumentLink(tab.id, tab.target, 'late.md')
    expect(fileOpening.ensureReady).toHaveBeenCalledTimes(2)

    panel.selectTab('other')
    expect(panel.activeTab.value?.id).toBe('other')
    pending.resolve()
    await opening

    expect(panel.activeTab.value?.id).toBe('other')
    expect(panel.allTabs.value).toHaveLength(2)
    const unchanged = panel.allTabs.value.find(item => item.id === tab.id)
    if (unchanged?.kind !== 'files')
      throw new Error('Expected original file tab')
    expect(unchanged.target.path).toBe('docs/report.md')
    expect(unchanged.documents ?? []).not.toContain('docs/late.md')
    expect(open).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })
})

describe('locating task outputs', () => {
  it('locates an output inside the space and shows its tree after a card folded it', async () => {
    const artifactFileRoot = vi.fn(outputFileRoot)
    const { panel } = fixture(space(), { artifactFileRoot })
    const card = artifact()
    await panel.openArtifact(card)
    await panel.locateArtifact(card)
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { spaceId: 'space', directoryId: 'directory', path: 'docs/report.md' }, treeTarget: { path: 'docs/report.md', kind: 'file' }, tree: { visible: true } })
    expect(artifactFileRoot).not.toHaveBeenCalled()
    await panel.locateArtifact(folder({ path: '/workspace' }))
    expect(panel.activeTab.value).toMatchObject({ target: { path: '' }, treeTarget: { path: '', kind: 'directory' } })
  })

  it.each([null, space()])('locates a desktop file using its registered root, with active space %j', async (activeSpace) => {
    const artifactFileRoot = vi.fn(async () => ({ conversationId: 'conversation', root: '/desktop', path: 'reports/note.md', kind: 'file' as const }))
    const { panel } = fixture(activeSpace, { artifactFileRoot })
    const card = artifact({ path: '/desktop/reports/note.md' })
    await panel.openArtifact(card)
    const tabId = panel.activeTab.value!.id
    await panel.locateArtifact(card)
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ id: tabId, kind: 'files', rootName: 'desktop', target: { conversationId: 'conversation', root: '/desktop', path: 'reports/note.md' }, treeTarget: { path: 'reports/note.md', kind: 'file' }, tree: { visible: true }, source: { conversationId: 'conversation', runId: 'run' } })
    expect(artifactFileRoot).toHaveBeenLastCalledWith('artifact')
  })

  it.each(['reports', ''])('locates an external folder %s without opening it as a file', async (path) => {
    const { panel } = fixture(null, { artifactFileRoot: async () => ({ conversationId: 'conversation', root: '/desktop', path, kind: 'directory' }) })
    await panel.locateArtifact(folder({ path: `/desktop/${path}` }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/desktop', path: '' }, treeTarget: { path, kind: 'directory' }, tree: { visible: true } })
  })

  it('keeps the current tab when the registered directory is no longer authorized', async () => {
    const denied = new Error('DIRECTORY_NOT_AUTHORIZED')
    const { panel } = fixture(space(), { artifactFileRoot: async () => {
      throw denied
    } })
    await panel.openArtifact(artifact())
    const tab = panel.activeTab.value
    await expect(panel.locateArtifact(artifact({ path: '/desktop/report.md' }))).rejects.toBe(denied)
    expect(panel.activeTab.value).toEqual(tab)
    expect(panel.allTabs.value).toHaveLength(1)
  })

  it('does not open a late location after switching conversations', async () => {
    const pending = Promise.withResolvers<ArtifactFileRoot>()
    const { panel, activeConversationId } = fixture(null, { artifactFileRoot: () => pending.promise })
    const request = panel.locateArtifact(artifact({ path: '/desktop/note.md' }))
    activeConversationId.value = 'other'
    pending.resolve({ conversationId: 'conversation', root: '/desktop', path: 'note.md', kind: 'file' })
    await request
    expect(panel.allTabs.value).toEqual([])
  })
})

describe('opening task outputs', () => {
  it('opens an output inside the task space as a space file', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact())
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { spaceId: 'space', directoryId: 'directory', path: 'docs/report.md' }, source: { conversationId: 'conversation', runId: 'run' }, tree: { visible: false } })
    expect((panel.activeTab.value as { expand?: unknown }).expand).toBeUndefined()
  })

  it('opens binary outputs as space files so document plugins can take them', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact({ mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name: 'brief.docx', path: '/workspace/brief.docx', sizeBytes: 40 * 1024 * 1024 }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'brief.docx' }, tree: { visible: true } })
  })

  it.each(['report.docx', 'report.xlsx', 'report.pptx'])('opens an Office path link without an output card in the file manager: %s', async (name) => {
    const { panel } = fixture()
    await panel.previewFile(`/workspace/${name}`)
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { spaceId: 'space', directoryId: 'directory', path: name }, tree: { visible: true } })
  })

  it('opens a non-artifact file outside the task space in its authorized directory root', async () => {
    const { panel } = fixture()
    await panel.previewFile('/work/out/report.md')
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/work/out', path: 'report.md' }, tree: { visible: false } })
  })

  it('opens a non-artifact directory link in its authorized directory root', async () => {
    const folder = '/work/out/reports'
    const { panel } = fixture(space(), { resolveFile: async conversationId => ({ target: { conversationId, path: folder }, root: '/work/out', relativePath: 'reports', name: 'reports', kind: 'directory', mimeType: 'inode/directory', sizeBytes: 0, updatedAt: now }) })
    await panel.previewFile(folder)
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/work/out', path: '' }, expand: { path: 'reports' }, tree: { visible: true } })
  })

  it('reuses Office document reveal for a non-artifact file inside the task space', async () => {
    const reveal = vi.fn(() => true)
    const { panel } = fixture(space(), { revealOpenOfficeDocument: reveal })
    await panel.previewFile('/workspace/brief.docx')
    expect(reveal).toHaveBeenCalledWith({ spaceId: 'space', directoryId: 'directory', revision: 1, path: 'brief.docx' }, undefined)
    expect(panel.allTabs.value).toEqual([])
  })

  it('shows the tree again when an Office card is opened after a plain file card folded it', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact())
    expect(panel.activeTab.value).toMatchObject({ tree: { visible: false } })
    await panel.openArtifact(artifact({ artifactId: 'office', name: 'brief.docx', path: '/workspace/brief.docx' }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', tree: { visible: true } })
  })

  it('opens a chat link that points to a registered output in the file manager', async () => {
    const { panel } = fixture(space(), { outputs: [artifact()] })
    await panel.previewFile('/workspace/docs/report.md')
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'docs/report.md' }, tree: { visible: false } })
  })

  it('opens with a built-in provider the user picked in the file manager, like it does without one', async () => {
    const { panel } = fixture(space(), { outputs: [artifact()] })
    await panel.previewFile('/workspace/docs/report.md', undefined, 'lexora.text')
    // A built-in text opener is the file manager too; only a browser or plugin opener goes elsewhere.
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'docs/report.md' } })
    await panel.previewFile('/workspace/docs/report.md')
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'docs/report.md' } })
  })

  it('folds the tree again when reopening the same file card after locating its file', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact())
    panel.locateFile({ spaceId: 'space', directoryId: 'directory', revision: 1, path: 'docs/report.md' }, 'file')
    expect(panel.activeTab.value).toMatchObject({ treeTarget: { path: 'docs/report.md', kind: 'file' } })
    await panel.openArtifact(artifact({ artifactId: 'later', runId: 'later' }))
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'docs/report.md' }, tree: { visible: false } })
  })

  it('focuses a file already open from another run instead of opening another tab', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact())
    const tabId = panel.activeTab.value!.id
    await panel.openArtifact(artifact({ artifactId: 'sibling', name: 'next.md', path: '/workspace/docs/next.md' }))
    const siblingId = panel.activeTab.value!.id
    expect(siblingId).not.toBe(tabId)
    await panel.openArtifact(artifact({ artifactId: 'later', runId: 'later' }))
    expect(panel.activeTab.value).toMatchObject({ id: tabId, kind: 'files', target: { path: 'docs/report.md' }, source: { runId: 'later' } })
    expect(panel.allTabs.value).toMatchObject([
      { id: tabId, target: { path: 'docs/report.md' } },
      { id: siblingId, target: { path: 'docs/next.md' } },
    ])
  })

  it('opens an image from the same run alongside the Markdown preview', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact())
    const markdown = panel.activeTab.value!
    await panel.openArtifact(artifact({ artifactId: 'image', mimeType: 'image/png', name: 'chart.png', path: '/workspace/docs/chart.png' }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'docs/chart.png' } })
    expect(panel.activeTab.value?.id).not.toBe(markdown.id)
    expect(panel.allTabs.value).toEqual([markdown, panel.activeTab.value])
  })

  it.each(['/workspace/docs', '/elsewhere'])('preserves and reuses the empty folder tab at %s', async (root) => {
    const { panel } = fixture()
    const folderCard = folder({ path: root })
    await panel.openArtifact(folderCard)
    const folderTab = panel.activeTab.value!
    expect(folderTab).toMatchObject({ target: { path: '' } })

    await panel.openArtifact(artifact({ path: `${root}/report.md` }))
    const fileTab = panel.activeTab.value!
    expect(fileTab).toMatchObject({ target: { path: root === '/workspace/docs' ? 'docs/report.md' : 'report.md' } })
    expect(fileTab.id).not.toBe(folderTab.id)
    expect(panel.allTabs.value).toEqual([folderTab, fileTab])

    await panel.openArtifact(folderCard)
    expect(panel.activeTab.value).toMatchObject({ id: folderTab.id, target: { path: '' }, tree: { visible: true } })
    expect(panel.allTabs.value).toEqual([panel.activeTab.value, fileTab])
  })

  it('opens an output of a task without a space in the folder it was written to', async () => {
    const { panel } = fixture(null)
    await panel.openArtifact(artifact())
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/workspace/docs', path: 'report.md' } })
  })

  it('opens files outside the space directory in the folder they were written to', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact({ path: '/elsewhere/report.md' }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/elsewhere', path: 'report.md' } })
  })

  it('opens a folder output in the file manager with that folder expanded', async () => {
    const { panel } = fixture()
    await panel.openArtifact(folder())
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: '' }, expand: { path: 'docs/reports' }, tree: { visible: true }, source: { runId: 'run' } })
  })

  it('keeps the file open in the tab when a folder output is opened again', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact())
    const tabId = panel.activeTab.value!.id
    await panel.openArtifact(folder())
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ id: tabId, target: { path: 'docs/report.md' }, expand: { path: 'docs/reports' }, tree: { visible: true } })
    const first = (panel.activeTab.value as { expand: { token: string } }).expand.token
    await panel.openArtifact(folder())
    expect((panel.activeTab.value as { expand: { token: string } }).expand.token).not.toBe(first)
  })

  it('opens the space root folder without asking to expand anything', async () => {
    const { panel } = fixture()
    await panel.openArtifact(folder({ path: '/workspace' }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: '' } })
    expect((panel.activeTab.value as { expand?: unknown }).expand).toBeUndefined()
  })

  it('opens a folder outside the space as the root of its own tab', async () => {
    const { panel } = fixture()
    await panel.openArtifact(folder({ path: '/elsewhere/reports' }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', rootName: 'reports', target: { conversationId: 'conversation', root: '/elsewhere/reports', path: '' }, tree: { visible: true } })
  })

  it('opens large outputs of the task space in the file manager, which shows its own too-large state', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact({ artifactId: 'large-text', sizeBytes: 1024 * 1024 + 1 }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { spaceId: 'space', path: 'docs/report.md' } })
    await panel.openArtifact(artifact({ artifactId: 'large-image', mimeType: 'image/png', name: 'chart.png', path: '/workspace/chart.png', sizeBytes: 8 * 1024 * 1024 + 1 }))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { spaceId: 'space', path: 'chart.png' } })
  })

  it('opens another task\'s output in a tab of that task', async () => {
    const { panel } = fixture()
    await panel.openArtifact(artifact({ conversationId: 'other' }))
    expect(panel.allTabs.value).toMatchObject([{ kind: 'files', target: { conversationId: 'other', root: '/workspace/docs', path: 'report.md' } }])
  })

  describe('with an output outside the task space', () => {
    const located = (root: string, path: string, kind: 'file' | 'directory' = 'file', conversationId = 'conversation'): ArtifactFileRoot => ({ conversationId, root, path, kind })

    it('opens a file in a tab rooted at the directory it was written to, with the tree folded like a space file', async () => {
      const artifactFileRoot = vi.fn(async () => located('/work/out', 'docs/report.md'))
      const { panel } = fixture(space(), { artifactFileRoot })
      await panel.openArtifact(artifact({ path: '/work/out/docs/report.md' }))
      expect(artifactFileRoot).toHaveBeenCalledExactlyOnceWith('artifact')
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', rootName: 'out', target: { conversationId: 'conversation', root: '/work/out', path: 'docs/report.md' }, source: { conversationId: 'conversation', runId: 'run' }, tree: { visible: false } })
    })

    it('opens a task without a space in its workspace, and shows the tree for an Office file', async () => {
      const artifactFileRoot = vi.fn(async () => located('/data/conversations/conversation/workspace', 'brief.docx'))
      const { panel } = fixture(null, { artifactFileRoot })
      await panel.openArtifact(artifact({ name: 'brief.docx', path: '/data/conversations/conversation/workspace/brief.docx' }))
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/data/conversations/conversation/workspace', path: 'brief.docx' }, tree: { visible: true } })
    })

    it('focuses an Office editor that is already open instead of opening another tab', async () => {
      const artifactFileRoot = async () => located('/work/out', 'brief.docx')
      const reveal = vi.fn((_target: FileTarget) => true)
      const { panel } = fixture(space(), { artifactFileRoot, revealOpenOfficeDocument: reveal })
      await panel.openArtifact(artifact({ name: 'brief.docx', path: '/work/out/brief.docx' }))
      expect(reveal).toHaveBeenCalledExactlyOnceWith({ conversationId: 'conversation', root: '/work/out', path: 'brief.docx' }, { conversationId: 'conversation', runId: 'run' })
      expect(panel.allTabs.value).toEqual([])
    })

    it('opens each file from a granted root in its own tab', async () => {
      const roots: Record<string, ArtifactFileRoot> = { a: located('/work/out', 'a.md'), b: located('/work/out', 'sub/b.md'), c: located('/work/other', 'c.md') }
      const { panel } = fixture(space(), { artifactFileRoot: async id => roots[id]! })
      await panel.openArtifact(artifact({ artifactId: 'a', path: '/work/out/a.md' }))
      await panel.openArtifact(artifact({ artifactId: 'b', path: '/work/out/sub/b.md' }))
      await panel.openArtifact(artifact({ artifactId: 'c', path: '/work/other/c.md' }))
      expect(panel.activeTab.value).toMatchObject({ target: { root: '/work/other', path: 'c.md' } })
      expect(panel.allTabs.value).toMatchObject([
        { target: { root: '/work/out', path: 'a.md' } },
        { target: { root: '/work/out', path: 'sub/b.md' } },
        { target: { root: '/work/other', path: 'c.md' } },
      ])
    })

    it('opens a folder with the tree expanded to it, and the directory root itself without expanding anything', async () => {
      const roots: Record<string, ArtifactFileRoot> = { reports: located('/work/out', 'reports', 'directory'), root: located('/work/out', '', 'directory') }
      const { panel } = fixture(space(), { artifactFileRoot: async id => roots[id]! })
      await panel.openArtifact(folder({ artifactId: 'reports', path: '/work/out/reports' }))
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { root: '/work/out', path: '' }, expand: { path: 'reports' }, tree: { visible: true } })
      await panel.openArtifact(folder({ artifactId: 'root', path: '/work/out' }))
      expect(panel.allTabs.value).toHaveLength(1)
      expect(panel.activeTab.value).toHaveProperty('expand', undefined)
    })

    it('uses the output\'s own task for another task\'s output', async () => {
      const { panel } = fixture(space(), { artifactFileRoot: async () => located('/work/out', 'a.md', 'file', 'other') })
      await panel.openArtifact(artifact({ conversationId: 'other', runId: 'run-2', path: '/work/out/a.md' }))
      expect(panel.allTabs.value).toMatchObject([{ kind: 'files', target: { conversationId: 'other', root: '/work/out', path: 'a.md' }, source: { conversationId: 'other', runId: 'run-2' } }])
    })

    it('reports an output that cannot be reached instead of falling back to the output tab', async () => {
      const { panel, onError } = fixture(space(), { artifactFileRoot: () => Promise.reject(new Error('DIRECTORY_NOT_AUTHORIZED')) })
      await panel.openArtifact(artifact({ path: '/work/out/report.md' }))
      expect(onError).toHaveBeenCalledOnce()
      expect(panel.allTabs.value).toEqual([])
    })

    it('opens a quote\'s source in the tab of its granted directory and returns the target that tab shows', () => {
      const { panel } = fixture()
      const target = { conversationId: 'conversation', root: '/work/out', path: 'docs/a.md' }
      const opened = panel.openQuoteSourceFile(target)
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', target, tree: { visible: false } })
      expect(opened).toMatchObject({ target, tabId: panel.activeTab.value!.id })
      const office = panel.openQuoteSourceFile({ ...target, path: 'brief.docx' })
      expect(panel.allTabs.value).toMatchObject([{ target }, { target: { path: 'brief.docx' } }])
      expect(panel.activeTab.value).toMatchObject({ target: { path: 'brief.docx' }, tree: { visible: true } })
      expect(office?.target).toMatchObject({ path: 'brief.docx' })
      expect(panel.openQuoteSourceFile({ ...target, path: '' })).toBeNull()
    })
  })

  describe('with a plugin that opens the type through the file opening choice', () => {
    const base = { title: 'Reader', extensions: ['.docx'], locations: ['standalone'], builtin: false, available: true, renderer: 'extension', extensionId: 'tests.plugin' } as const
    const office: FileOpeningProvider = { ...base, id: 'tests.plugin.office.files', implicit: true }
    const reader: FileOpeningProvider = { ...base, id: 'tests.plugin.reader' }

    it('still opens Office documents of the task space in the file manager when the plugin takes them over on its own', async () => {
      const { panel, open } = fixture(space(), { providers: [office] })
      await panel.openArtifact(artifact({ name: 'brief.docx', path: '/workspace/brief.docx' }))
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'brief.docx' }, tree: { visible: true } })
      expect(open).not.toHaveBeenCalled()
    })

    it('hands the output to the plugin the user picked to open that type separately', async () => {
      const { panel, open } = fixture(space(), { providers: [office, reader], defaults: { '.docx': { standalone: reader.id } } })
      await panel.openArtifact(artifact({ name: 'brief.docx', path: '/workspace/brief.docx' }))
      expect(panel.allTabs.value).toHaveLength(0)
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ name: 'brief.docx' }), reader, expect.any(Function), expect.any(AbortSignal))
    })

    it('routes a user-assigned extension opener for a non-artifact file through the plugin', async () => {
      const { panel, open } = fixture(space(), { providers: [office, reader], defaults: { '.docx': { standalone: reader.id } } })
      await panel.previewFile('/workspace/brief.docx')
      expect(panel.allTabs.value).toHaveLength(0)
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ name: 'brief.docx', source: { kind: 'task', target: { conversationId: 'conversation', path: '/workspace/brief.docx' } } }), reader, expect.any(Function), expect.any(AbortSignal))
    })

    it('routes an explicitly selected extension opener for a non-artifact file through the plugin', async () => {
      const { panel, open } = fixture(space(), { providers: [office, reader] })
      await panel.previewFile('/workspace/brief.docx', undefined, reader.id)
      expect(panel.allTabs.value).toHaveLength(0)
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ name: 'brief.docx' }), reader, expect.any(Function), expect.any(AbortSignal))
    })
  })

  describe('in a space without a local folder', () => {
    const output = (path: string) => artifact({ path: `/data/spaces/space/workspace/${path}` })

    it('opens a file in its default folder as a space file with the tree folded', async () => {
      const { panel } = fixture(folderlessSpace())
      await panel.openArtifact(output('docs/report.md'))
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { spaceId: 'space', directoryId: 'workspace:space', revision: 1, path: 'docs/report.md' }, tree: { visible: false } })
    })

    it('opens a folder in its default folder expanded and focused', async () => {
      const { panel } = fixture(folderlessSpace())
      await panel.openArtifact(folder({ path: '/data/spaces/space/workspace/docs/reports' }))
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { directoryId: 'workspace:space', path: '' }, expand: { path: 'docs/reports' }, tree: { visible: true } })
    })

    it('opens another space default folder as a tab of its own', async () => {
      const { panel } = fixture(folderlessSpace())
      await panel.openArtifact(artifact({ path: '/data/spaces/other/workspace/report.md' }))
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/data/spaces/other/workspace', path: 'report.md' } })
    })

    it('opens it in the folder it was written to once the space has a local folder', async () => {
      const { panel } = fixture(space())
      await panel.openArtifact(output('docs/report.md'))
      expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/data/spaces/space/workspace/docs', path: 'report.md' } })
    })
  })
})

describe('opening the source file of a quote (Spec-043)', () => {
  const quoted = (path: string, revision = 1): SpaceFileTarget => ({ spaceId: 'space', directoryId: 'directory', revision, path })
  const otherSpace = (): LocalSpace => {
    const value = space()
    return { ...value, id: 'other', name: 'Other', primaryDirectory: { ...value.primaryDirectory!, id: 'other-directory', spaceId: 'other', root: '/other', canonicalRoot: '/other', revision: 4 } }
  }

  it('opens a plain file in the file manager tab with the tree folded, like an output card', () => {
    const { panel } = fixture()
    const opened = panel.openQuoteSourceFile(quoted('docs/report.md'))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'docs/report.md' }, tree: { visible: false } })
    expect(opened).toMatchObject({ target: { path: 'docs/report.md' }, tabId: panel.activeTab.value?.id })
    expect(opened?.viewId).toBeUndefined()
  })

  it('shows the tree for an Office file, and uses the directory revision rather than the saved one', () => {
    const { panel } = fixture()
    const opened = panel.openQuoteSourceFile(quoted('brief.docx', 0))
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { path: 'brief.docx', revision: 1 }, tree: { visible: true } })
    expect(opened?.target).toMatchObject({ revision: 1 })
  })

  it('opens different quote sources in separate tabs and reuses the same source', () => {
    const { panel } = fixture()
    const first = panel.openQuoteSourceFile(quoted('a.md'))
    const second = panel.openQuoteSourceFile(quoted('b.md'))
    expect(second?.tabId).not.toBe(first?.tabId)
    expect(second?.tabId).toBe(panel.activeTab.value?.id)
    expect(panel.openQuoteSourceFile(quoted('a.md'))?.tabId).toBe(first?.tabId)
    expect(panel.activeTab.value?.id).toBe(first?.tabId)
    expect(panel.allTabs.value).toMatchObject([{ target: { path: 'a.md' } }, { target: { path: 'b.md' } }])
  })

  it('focuses an Office editor that is already open and hands back its view', () => {
    const target = quoted('brief.docx')
    const reveal = vi.fn((_target: FileTarget) => true)
    const { panel } = fixture(space(), { revealOpenOfficeDocument: (file) => {
      reveal(file)
      panel.openView('view-1', 'brief.docx')
      return true
    } })
    const opened = panel.openQuoteSourceFile(target)
    expect(reveal).toHaveBeenCalledWith(target)
    expect(opened).toEqual({ target, tabId: 'view-1', viewId: 'view-1' })
    expect(panel.allTabs.value.some(tab => tab.kind === 'files')).toBe(false)
  })

  it('opens a quote from another available space using that directory root and current revision', () => {
    const other = otherSpace()
    const target = { spaceId: 'other', directoryId: 'other-directory', revision: 1, path: 'brief.docx' }
    const reveal = vi.fn(() => false)
    const { panel } = fixture(space(), { spaces: [space(), other], revealOpenOfficeDocument: reveal })
    const opened = panel.openQuoteSourceFile(target)
    expect(reveal).toHaveBeenCalledWith({ ...target, revision: 4 })
    expect(opened).toMatchObject({ target: { ...target, revision: 4 }, tabId: panel.activeTab.value?.id })
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { spaceId: 'other', directoryId: 'other-directory', revision: 4, path: 'brief.docx' }, tree: { visible: true } })
  })

  it('only looks for an open editor for Office files', () => {
    const reveal = vi.fn(() => true)
    const { panel } = fixture(space(), { revealOpenOfficeDocument: reveal })
    panel.openQuoteSourceFile(quoted('docs/report.md'))
    expect(reveal).not.toHaveBeenCalled()
  })

  it.each([
    ['unavailable space', { ...quoted('a.md'), spaceId: 'other' }],
    ['unavailable directory', { ...quoted('a.md'), directoryId: 'other' }],
    ['no path', quoted('')],
  ])('returns null for a quote in an unavailable %s', (_name, target) => {
    const { panel } = fixture()
    expect(panel.openQuoteSourceFile(target)).toBeNull()
    expect(panel.allTabs.value).toHaveLength(0)
  })

  it('returns null when the target space directory has been revoked', () => {
    const value = otherSpace()
    const revoked = { ...value, primaryDirectory: { ...value.primaryDirectory!, revokedAt: now } }
    const { panel } = fixture(space(), { spaces: [space(), revoked] })
    expect(panel.openQuoteSourceFile({ spaceId: 'other', directoryId: 'other-directory', revision: 4, path: 'a.md' })).toBeNull()
    expect(panel.allTabs.value).toHaveLength(0)
  })

  it('returns null when the task has no space', () => {
    const { panel } = fixture(null)
    expect(panel.openQuoteSourceFile(quoted('a.md'))).toBeNull()
  })
})

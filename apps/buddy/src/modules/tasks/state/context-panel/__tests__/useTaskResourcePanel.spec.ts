// @vitest-environment jsdom
import type { DesktopBrowserApi, DesktopBrowserState } from '@buddy-electron/shared/desktopApi'
import type { TaskFile } from '@buddy-shared/files/taskFileApi'
import type { LocalRunOutput } from '@buddy-shared/runs/runApi'
import { resolveBuiltinFileOpening } from '@buddy-shared/files/fileOpening'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import { useTaskResourcePanel } from '@/modules/tasks/state/context-panel/useTaskResourcePanel'
import { deferred } from '../../../../../../__tests__/deferred'
import { contextPanelFixture } from './contextPanelFixture'

function fixture() {
  const linkOpening = shallowRef<'in-app' | 'system'>('in-app')
  const activeConversationId = shallowRef<string | null>('conversation')
  const gate = deferred<DesktopBrowserState>()
  let sessionOpen = true
  let detachedClose!: Parameters<DesktopBrowserApi['onDetachedPageClosed']>[0]
  const browser: Pick<DesktopBrowserApi, 'setManualTabTask' | 'onStateChanged' | 'onDetachedPageClosed' | 'onGuestsChanged' | 'listGuests' | 'listDetachedSessions' | 'ensureSession' | 'close' | 'openArtifact' | 'openFile' | 'navigate'> = {
    navigate: async (sessionId, url) => ({ sessionId, conversationId: 'conversation', url } as DesktopBrowserState),
    onStateChanged: () => () => {},
    onDetachedPageClosed(listener) {
      detachedClose = listener
      return () => {}
    },
    onGuestsChanged: () => () => {},
    listGuests: async () => [],
    listDetachedSessions: async () => [],
    setManualTabTask: async () => {},
    ensureSession: () => gate.promise,
    close: async () => { sessionOpen = false },
    openFile: async () => { throw new Error('Unexpected file link') },
    openArtifact: async () => { throw new Error('preview unavailable') },
  }
  const runOutputs = shallowRef<readonly LocalRunOutput[]>([{
    runId: 'run',
    createdAt: '2026-09-08T00:00:00.000Z',
    sourceToolCallId: 'tool',
    artifacts: [{ artifactId: 'html', conversationId: 'conversation', createdAt: '2026-09-08T00:00:00.000Z', kind: 'file', mimeType: 'text/html', name: 'page.html', path: '/workspace/page.html', previewUrl: null, runId: 'run', sizeBytes: 10, sourceArtifactId: null, sourceToolCallId: 'tool', updatedAt: '2026-09-08T00:00:00.000Z' }],
  }])
  const mode = shallowRef<'task' | 'space' | 'independent'>('task')
  const { scope, options } = contextPanelFixture({ activeConversationId, mode, scopeSpaceIds: shallowRef(new Map([['task:conversation', 'space'], ['task:other', 'space']])) })
  const files = { resolve: async ({ conversationId, href }: { conversationId: string, href: string }): Promise<TaskFile> => {
    const path = href.startsWith('/') ? href : `/workspace/${href}`
    const root = path.startsWith('/workspace/') ? '/workspace' : path.slice(0, path.lastIndexOf('/')) || '/'
    return { target: { conversationId, path }, root, relativePath: path === root ? '' : path.slice(root.length + 1), name: href.split(/[\\/]/).at(-1) ?? href, kind: 'file', mimeType: 'application/octet-stream', sizeBytes: 10, updatedAt: '2026-09-08T00:00:00.000Z' }
  } }
  const fileOpening = { ensureReady: async () => {}, resolve: resolveBuiltinFileOpening, open: vi.fn(async () => {}) }
  const panel = scope.run(() => useTaskResourcePanel({ ...options, artifactFileRoot: async () => ({ conversationId: 'conversation', root: '/workspace', path: 'page.html', kind: 'file' }), autoCollapse: shallowRef(false), linkOpening, spaces: shallowRef([]), activeRunId: shallowRef(null), browser, changeSets: shallowRef([]), runOutputs, files, fileOpening }))!
  const release = () => gate.resolve({ sessionId: 'session', conversationId: 'conversation' } as DesktopBrowserState)
  return { activeConversationId, mode, browser, linkOpening, panel, detachedClose, release, runOutputs, scope, files, fileOpening, onError: options.onError, sessionOpen: () => sessionOpen }
}

describe('resource panel operations', () => {
  it('switches link destinations live and opens system links without a task session', async () => {
    const f = fixture()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const ensure = vi.spyOn(f.browser, 'ensureSession')
    const navigate = vi.spyOn(f.browser, 'navigate')
    try {
      f.linkOpening.value = 'system'
      f.activeConversationId.value = null
      await f.panel.openWebLink('https://example.com/')
      expect(open).toHaveBeenCalledExactlyOnceWith('https://example.com/', '_blank', 'noopener,noreferrer')
      expect(ensure).not.toHaveBeenCalled()
      expect(f.panel.activeTab.value).toBeNull()
      await f.panel.openWebLink('file:///workspace/report.html')
      expect(open).toHaveBeenCalledTimes(1)
      f.linkOpening.value = 'in-app'
      f.activeConversationId.value = 'conversation'
      const opening = f.panel.openWebLink('http://localhost:4173/')
      f.release()
      await opening
      expect(navigate).toHaveBeenCalledWith('session', 'http://localhost:4173/')
      expect(open).toHaveBeenCalledTimes(1)
    }
    finally {
      open.mockRestore()
      f.scope.stop()
    }
  })

  it('opens web links in their task session and retains the navigated state', async () => {
    const f = fixture()
    const opening = f.panel.openWebLink('http://127.0.0.1:8765/')
    f.release()
    await opening
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'browser', conversationId: 'conversation' })
    expect(f.panel.activeBrowserState.value).toMatchObject({ sessionId: 'session', url: 'http://127.0.0.1:8765/' })
  })

  it('removes only the named native-closed page, even in an inactive task', () => {
    const f = fixture()
    f.panel.openBrowser()
    const original = { conversationId: 'conversation', sessionId: 'first', pageId: 'page' } as DesktopBrowserState
    f.panel.retainBrowserSession(original)
    f.activeConversationId.value = 'other'
    f.panel.openBrowser()
    const other = { ...original, conversationId: 'other', sessionId: 'second' }
    f.panel.retainBrowserSession(other)
    f.detachedClose({ sessionId: 'first', pageId: 'obsolete' })
    expect(f.panel.allTabs.value).toHaveLength(2)
    f.detachedClose(original)
    expect(f.panel.allTabs.value.map(tab => tab.id)).toEqual(['browser:other'])
    expect(f.panel.activeBrowserState.value).toEqual(other)
    expect(f.panel.browserStates.value['browser:conversation']).toBeUndefined()
    expect(f.sessionOpen()).toBe(true)
  })

  it.each(['web', 'file'] as const)('does not open a pending %s link in another task', async (kind) => {
    const f = fixture()
    f.runOutputs.value = []
    let navigated = false
    f.browser[kind === 'web' ? 'navigate' : 'openFile'] = async () => {
      navigated = true
      throw new Error('unexpected navigation')
    }
    const opening = kind === 'web' ? f.panel.openWebLink('https://example.com/') : f.panel.previewFile('page.html')
    f.activeConversationId.value = 'other'
    f.release()
    await opening
    expect(navigated).toBe(false)
    expect(f.panel.activeTab.value).toBeNull()
    expect(f.panel.activeBrowserState.value).toBeNull()
  })

  it.each(['web', 'file', 'artifact'] as const)('opens a %s target in the same task without replacing its detached default page', async (kind) => {
    const f = fixture()
    f.browser.ensureSession = async (conversationId, key) => ({ sessionId: key ?? 'default', conversationId } as DesktopBrowserState)
    f.browser.openFile = async (sessionId, target) => ({ sessionId, conversationId: target.conversationId, url: `file://${target.path}` } as DesktopBrowserState)
    f.browser.openArtifact = async (sessionId, id) => ({ sessionId, conversationId: 'conversation', url: `file:///artifacts/${id}` } as DesktopBrowserState)
    const original = { conversationId: 'conversation', runId: 'original' }
    await f.panel.openWebLink('https://original.example/', original)
    f.browser.listDetachedSessions = async () => ['default']
    const source = { ...original, runId: 'next' }
    let expected: string
    if (kind === 'web') {
      expected = 'https://next.example/'
      await f.panel.openWebLink(expected, source)
    }
    else if (kind === 'file') {
      expected = 'file:///workspace/other.html'
      await f.panel.previewFile('other.html', source)
    }
    else {
      const artifact = { ...f.runOutputs.value[0]!.artifacts[0]!, runId: source.runId }
      expected = `file:///artifacts/${artifact.artifactId}`
      await f.panel.openArtifact(artifact)
    }
    const [anchor, target] = f.panel.tabs.value
    expect(anchor).toMatchObject({ id: 'browser:conversation', source: original })
    expect(target).toMatchObject({ kind: 'browser', conversationId: source.conversationId, scope: 'task:conversation', source, browserKey: expect.any(String) })
    expect(f.panel.activeBrowserState.value).toMatchObject({ url: expected, conversationId: original.conversationId })
    expect(f.panel.activeBrowserState.value?.sessionId).not.toBe('default')
    expect(f.panel.browserStates.value[anchor!.id]?.url).toBe('https://original.example/')
    f.browser.listDetachedSessions = async () => []
    await f.panel.openWebLink('https://returned.example/', original)
    expect(f.panel.activeBrowserState.value).toMatchObject({ sessionId: 'default', url: 'https://returned.example/' })
    expect(f.panel.tabs.value).toHaveLength(2)
  })

  it('does not create a replacement page when a detached-location lookup outlives its task', async () => {
    const f = fixture()
    const locations = deferred<string[]>()
    f.release()
    f.browser.listDetachedSessions = vi.fn(() => locations.promise)
    const opening = f.panel.openWebLink('https://example.com/')
    await vi.waitFor(() => expect(f.browser.listDetachedSessions).toHaveBeenCalledOnce())
    f.activeConversationId.value = 'other'
    locations.resolve(['session'])
    await opening
    expect(f.panel.allTabs.value.map(tab => tab.id)).toEqual(['browser:conversation'])
    expect(f.panel.activeBrowserState.value).toBeNull()
  })

  it('opens an unregistered task HTML link without a bound space', async () => {
    const f = fixture()
    f.runOutputs.value = []
    f.browser.openFile = async (sessionId, target) => ({ sessionId, conversationId: 'conversation', url: `file://${target.path}` } as DesktopBrowserState)
    expect(f.panel.canPreviewFile('page.html')).toBe(true)
    const opening = f.panel.previewFile('page.html')
    f.release()
    await opening
    expect(f.panel.activeBrowserState.value?.url).toBe('file:///workspace/page.html')
  })

  it.each(['page.html', '/previous-workspace/page.html', 'file:///previous-workspace/page.html'])('opens a registered HTML link by its artifact identity: %s', async (href) => {
    const f = fixture()
    const output = f.runOutputs.value[0]!
    const artifact = { ...output.artifacts[0]!, path: '/previous-workspace/page.html' }
    f.runOutputs.value = [{ ...output, artifacts: [artifact] }]
    f.browser.openArtifact = async (sessionId, artifactId) => {
      if (artifactId !== artifact.artifactId)
        throw new Error('Unknown artifact')
      return { sessionId, conversationId: artifact.conversationId, url: `file://${artifact.path}` } as DesktopBrowserState
    }
    const opening = f.panel.previewFile(href)
    f.release()
    await opening
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'browser', source: { conversationId: artifact.conversationId, runId: artifact.runId } })
    expect(f.panel.activeBrowserState.value?.url).toBe(`file://${artifact.path}`)
  })

  it('opens an artifact supplied by a child execution without a transcript lookup', async () => {
    const f = fixture()
    const artifact = { ...f.runOutputs.value[0]!.artifacts[0]!, runId: 'child-run' }
    f.runOutputs.value = []
    f.browser.openArtifact = async (sessionId, artifactId) => ({ sessionId, conversationId: 'conversation', url: `file:///workspace/${artifactId}.html` } as DesktopBrowserState)
    const opening = f.panel.openArtifact(artifact)
    f.release()
    await opening
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'browser', source: { runId: 'child-run' } })
    expect(f.panel.activeBrowserState.value?.url).toBe('file:///workspace/html.html')
  })

  it('does not guess between document artifacts with the same relative path', () => {
    const f = fixture()
    const output = f.runOutputs.value[0]!
    const artifact = { ...output.artifacts[0]!, name: 'report.md', path: '/workspace/report.md', mimeType: 'text/markdown' }
    f.runOutputs.value = [{ ...output, artifacts: [artifact, { ...artifact, artifactId: 'other', path: '/other/report.md' }] }]
    expect(f.panel.fileArtifact('report.md')).toBeNull()
    expect(f.panel.canPreviewFile('report.md')).toBe(true)
  })

  it('routes a host-selected built-in text opener through the granted-directory file manager', async () => {
    const name = 'page.html'
    const f = fixture()
    f.runOutputs.value = []
    const selected = resolveBuiltinFileOpening('report.txt', 'standalone').provider!
    f.fileOpening.resolve = () => ({ ...resolveBuiltinFileOpening(name, 'standalone'), provider: selected })
    await f.panel.previewFile(name)
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/workspace', path: 'page.html' } })
  })

  it.each(['task', 'space', 'independent'] as const)('discards a late file resolution after changing tasks in %s mode', async (mode) => {
    const f = fixture()
    f.mode.value = mode
    const pending = deferred<TaskFile>()
    f.files.resolve = () => pending.promise
    const opening = f.panel.previewFile('report.md')
    f.activeConversationId.value = 'other'
    pending.resolve({ target: { conversationId: 'conversation', path: '/workspace/report.md' }, root: '/workspace', relativePath: 'report.md', name: 'report.md', kind: 'file', mimeType: 'text/markdown', sizeBytes: 8, updatedAt: '2026-09-08T00:00:00.000Z' })
    await opening
    expect(f.panel.tabs.value).toEqual([])
  })

  it('reports a missing file without creating a resource tab', async () => {
    const f = fixture()
    const error = new Error('LEXORA_LOCAL_CHAT_ERROR:FILE_NOT_FOUND:0')
    f.files.resolve = async () => {
      throw error
    }
    await f.panel.previewFile('missing.md')
    expect(f.onError).toHaveBeenCalledWith(error)
    expect(f.panel.tabs.value).toEqual([])
  })

  it('applies an explicit opener to registered HTML without changing the host default', async () => {
    const f = fixture()
    await f.panel.previewFile('page.html', undefined, 'lexora.text')
    // The text opener shows the page's source in the file manager; the host default for HTML stays the browser.
    expect(f.panel.activeTab.value).toMatchObject({ kind: 'files', target: { conversationId: 'conversation', root: '/workspace', path: 'page.html' } })
    expect(f.fileOpening.resolve('page.html', 'standalone').provider?.id).toBe('lexora.browser')
  })

  it('updates the owning manual session across task changes without changing another tab', async () => {
    const f = fixture()
    f.activeConversationId.value = null
    f.panel.addBrowser()
    const first = f.panel.activeTab.value!
    f.panel.addBrowser()
    const second = f.panel.activeTab.value!
    if (first.kind !== 'browser' || second.kind !== 'browser')
      throw new Error('Expected browser tabs')
    const firstState = { conversationId: null, sessionId: 'first-session', title: 'First' } as DesktopBrowserState
    const secondState = { conversationId: null, sessionId: 'second-session', title: 'Second' } as DesktopBrowserState
    f.activeConversationId.value = 'other'
    f.panel.retainBrowserSession(firstState, first.browserKey)
    f.panel.retainBrowserSession(secondState, second.browserKey)
    f.panel.updateBrowserState({ ...firstState, title: 'Late first update' })
    await nextTick()
    expect(f.panel.activeBrowserState.value).toBeNull()
    expect(f.panel.tabs.value).toEqual([])
    f.activeConversationId.value = null
    expect(f.panel.activeBrowserState.value).toEqual(secondState)
    f.panel.selectTab(first.id)
    expect(f.panel.activeBrowserState.value).toEqual({ ...firstState, title: 'Late first update' })
    expect(f.sessionOpen()).toBe(true)
  })

  it('restores a failed manual close after changing tasks without taking focus', async () => {
    const f = fixture()
    const closing = deferred<void>()
    f.browser.close = () => closing.promise
    f.panel.addBrowser()
    const tab = f.panel.activeTab.value!
    if (tab.kind !== 'browser')
      throw new Error('Expected a browser tab')
    f.panel.retainBrowserSession({ conversationId: null, sessionId: 'manual-session' } as DesktopBrowserState, tab.browserKey)
    const result = f.panel.closeTab(tab.id)
    f.activeConversationId.value = 'other'
    f.panel.addBrowser()
    const selected = f.panel.activeTab.value
    closing.reject(new Error('close failed'))
    expect(await result).toBe(false)
    expect(f.panel.activeTab.value).toEqual(selected)
    expect(f.panel.tabs.value.map(tab => tab.id)).not.toContain(tab.id)
    f.activeConversationId.value = 'conversation'
    expect(f.panel.activeTab.value?.id).toBe(tab.id)
  })

  it('releases task-owned manual sessions on deletion and rejects late results for the deleted task', async () => {
    const f = fixture()
    const sessions = new Set(['first-session', 'second-session', 'late-session'])
    f.browser.close = async (id?: string) => {
      sessions.delete(id!)
    }
    f.panel.addBrowser()
    const first = f.panel.activeTab.value!
    f.panel.addBrowser()
    const late = f.panel.activeTab.value!
    f.activeConversationId.value = 'other'
    f.panel.addBrowser()
    const second = f.panel.activeTab.value!
    if (first.kind !== 'browser' || second.kind !== 'browser' || late.kind !== 'browser')
      throw new Error('Expected browser tabs')
    f.panel.retainBrowserSession({ conversationId: null, sessionId: 'first-session' } as DesktopBrowserState, first.browserKey)
    f.panel.retainBrowserSession({ conversationId: null, sessionId: 'second-session' } as DesktopBrowserState, second.browserKey)
    f.panel.discardConversation('conversation')
    f.panel.retainBrowserSession({ conversationId: null, sessionId: 'late-session' } as DesktopBrowserState, late.browserKey)
    f.panel.restoreTab(first)
    await nextTick()
    expect([...sessions]).toEqual(['second-session'])
    expect(f.panel.tabs.value).toEqual([second])
    f.activeConversationId.value = 'conversation'
    expect(f.panel.tabs.value).toEqual([])
  })

  it('closes an uninitialized manual tab and releases its late session without restoring the tab', async () => {
    const f = fixture()
    f.panel.addBrowser()
    const tab = f.panel.activeTab.value!
    expect(await f.panel.closeTab(tab.id)).toBe(true)
    if (tab.kind !== 'browser')
      throw new Error('Expected a browser tab')
    f.panel.retainBrowserSession({ sessionId: 'session', conversationId: null } as DesktopBrowserState, tab.browserKey)
    await nextTick()
    expect(f.sessionOpen()).toBe(false)
    expect(f.panel.tabs.value).toEqual([])
  })

  it('does not close a browser reopened while its old close awaits the session', async () => {
    const f = fixture()
    f.panel.openBrowser()
    const closing = f.panel.closeTab('browser:conversation')
    expect(f.panel.tabs.value.map(tab => tab.id)).toEqual(['browser:conversation'])
    f.panel.openBrowser()
    f.release()
    expect(await closing).toBe(false)
    expect(f.sessionOpen()).toBe(true)
    expect(f.panel.activeTab.value?.id).toBe('browser:conversation')
  })

  it('does not let failed artifact loading reopen a collapsed panel', async () => {
    const f = fixture()
    const opening = f.panel.openArtifact('html')
    await vi.waitFor(() => expect(f.panel.isOpen.value).toBe(true))
    f.panel.toggle()
    f.release()
    await opening
    expect(f.panel.isOpen.value).toBe(false)
    expect(f.panel.tabs.value.map(tab => tab.kind)).toEqual(['browser'])
  })

  it('finishes an explicit close across navigation when its tab has not been reopened', async () => {
    const f = fixture()
    f.panel.openBrowser()
    const closing = f.panel.closeTab('browser:conversation')
    f.activeConversationId.value = 'other'
    f.activeConversationId.value = 'conversation'
    f.release()
    await closing
    await nextTick()
    expect(f.sessionOpen()).toBe(false)
    expect(f.panel.tabs.value).toEqual([])
  })

  it('preserves the browser on close failure and reports a failed open without changing the selected opener', async () => {
    const f = fixture()
    f.browser.close = async () => {
      throw new Error('close failed')
    }
    f.panel.openBrowser()
    const closing = f.panel.closeTab('browser:conversation')
    f.release()
    expect(await closing).toBe(false)
    expect(f.panel.activeTab.value?.kind).toBe('browser')
    await f.panel.openArtifact('html')
    expect(f.onError).toHaveBeenCalled()
    expect(f.panel.activeTab.value?.kind).toBe('browser')
    expect(await f.panel.closeTab('browser:conversation')).toBe(false)
    expect(f.panel.activeTab.value?.kind).toBe('browser')
    expect(f.panel.tabs.value.map(tab => tab.kind)).toEqual(['browser'])
  })

  it('reports file-opening initialization failure in previewFile without opening a file manager tab', async () => {
    const f = fixture()
    const error = new Error('file opening failed')
    f.fileOpening.ensureReady = async () => {
      throw error
    }
    await f.panel.previewFile('report.md')
    expect(f.onError).toHaveBeenCalledWith(error)
    expect(f.panel.tabs.value).toEqual([])
  })
})

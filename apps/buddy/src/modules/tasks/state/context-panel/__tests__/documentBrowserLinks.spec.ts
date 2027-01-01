// @vitest-environment jsdom
import type { DesktopBrowserState } from '@buddy-electron/shared/desktopApi'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import { useTaskResourcePanel } from '../useTaskResourcePanel'
import { contextPanelFixture } from './contextPanelFixture'

function fixture() {
  const activeConversationId = shallowRef<string | null>('first')
  const now = '2026-12-23T00:00:00Z'
  const { scope, options } = contextPanelFixture({
    activeConversationId,
    mode: shallowRef('independent'),
    spaces: shallowRef([{
      id: 's',
      name: 'Files',
      icon: 'folder',
      iconColor: 'default',
      memoryScope: 'space_only',
      activeRunCount: 0,
      additionalDirectories: [],
      createdAt: now,
      updatedAt: now,
      revokedAt: null,
      primaryDirectory: { id: 'd', spaceId: 's', root: '/docs', canonicalRoot: '/docs', revision: 1, accessGrantedAt: now, resourcesTrustedAt: now, revokedAt: null, createdAt: now, updatedAt: now },
    }]),
  })
  const state = (conversationId: string | null): DesktopBrowserState => ({
    sessionId: 'session',
    pageId: 'page',
    conversationId,
    profileMode: 'default',
    title: '',
    url: 'about:blank',
    security: { kind: 'blank', origin: null },
    canGoBack: false,
    canGoForward: false,
    controller: 'human',
    controlEpoch: 0,
    error: null,
    status: 'idle',
    visible: true,
    zoomFactor: 1,
  })
  const browser = {
    revealAgentPage: async () => { throw new Error('Unexpected reveal') },
    ensureSession: vi.fn(async (conversationId: string | null) => state(conversationId)),
    openFile: vi.fn(async () => ({ ...state('first'), url: 'file:///docs/site.html' })),
    chooseHtml: vi.fn(async () => null),
    onStateChanged: () => () => {},
    onChildTabOpened: () => () => {},
    onDetachedPageClosed: () => () => {},
    onGuestsChanged: () => () => {},
    listDetachedSessions: async () => [],
    listGuests: async () => [],
    close: vi.fn(async () => {}),
    setManualTabTask: vi.fn(),
    navigate: vi.fn(),
    openArtifact: vi.fn(),
  }
  const panel = scope.run(() => useTaskResourcePanel({ ...options, browser, autoCollapse: shallowRef(false), linkOpening: shallowRef('in-app'), files: { resolve: vi.fn() } }))!
  return { panel, browser, activeConversationId, onError: options.onError }
}

describe('browser links from markdown files', () => {
  it('keeps the grant owner when another conversation is active and no run is attached', async () => {
    const { panel, browser, activeConversationId, onError } = fixture()
    const target = { conversationId: 'first', root: '/docs', path: 'notes/start.md' }
    panel.openGrantedFile(target, undefined, false)
    const source = panel.activeTab.value!
    activeConversationId.value = 'second'
    await nextTick()
    await panel.openDocumentLink(source.id, target, '../site.html')
    expect(onError).not.toHaveBeenCalled()
    expect(browser.openFile).toHaveBeenCalledWith('session', { conversationId: 'first', path: '/docs/site.html' })
    expect(panel.activeTab.value).toMatchObject({ kind: 'browser', conversationId: 'first' })
    expect(panel.allTabs.value).toContainEqual(source)
  })

  it('asks for file confirmation in an independent space and restores the source on cancel', async () => {
    const { panel, browser, onError } = fixture()
    panel.openFiles('s', 'd')
    const id = panel.activeTab.value!.id
    panel.selectFile(id, 'start.md')
    panel.openView('other', 'Other')
    panel.selectTab(id)
    await panel.openDocumentLink(id, { spaceId: 's', directoryId: 'd', revision: 1, path: 'start.md' }, 'site.html')
    expect(onError).not.toHaveBeenCalled()
    expect(browser.chooseHtml).toHaveBeenCalledWith('session', '/docs/site.html')
    expect(browser.openFile).not.toHaveBeenCalled()
    expect(panel.activeTab.value?.id).toBe(id)
    expect(panel.allTabs.value).toHaveLength(2)
    expect(panel.allTabs.value.some(tab => tab.kind === 'browser')).toBe(false)
  })
})

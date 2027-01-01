// @vitest-environment jsdom
import type { LocalRuntimeModelOption } from '@buddy-shared/providers/providerApi'
import type { JSONContent } from '@tiptap/core'
import type { ComposerResourceView } from '../../../state/composer/typing'
import type { DesktopChatComposerProps } from '../typing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, shallowReactive } from 'vue'
import { createChatComposerContentFromText, getChatComposerResourceIds } from '@/modules/prompt-input'
import DesktopChatComposer from '../DesktopChatComposer.vue'

const zeroRect = { bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
const originalRangeRects = { getClientRects: Range.prototype.getClientRects, getBoundingClientRect: Range.prototype.getBoundingClientRect }
const originalTextRects = { getClientRects: (Text.prototype as unknown as { getClientRects?: () => DOMRectList }).getClientRects, getBoundingClientRect: (Text.prototype as unknown as { getBoundingClientRect?: () => DOMRect }).getBoundingClientRect }
beforeEach(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => zeroRect
  Object.assign(Text.prototype, { getClientRects: () => [], getBoundingClientRect: () => zeroRect })
  vi.stubGlobal('lexoraDesktop', {
    speech: { onChanged: () => () => {}, catalog: async () => ({ providers: [], preferences: {} }) },
    app: { onHidden: () => () => {}, onBeforeQuit: () => () => {} },
    settings: { onChanged: () => () => {} },
  })
})
afterEach(() => {
  Range.prototype.getClientRects = originalRangeRects.getClientRects
  Range.prototype.getBoundingClientRect = originalRangeRects.getBoundingClientRect
  if (originalTextRects.getClientRects)
    Object.assign(Text.prototype, { getClientRects: originalTextRects.getClientRects })
  else
    delete (Text.prototype as unknown as Record<string, unknown>).getClientRects
  if (originalTextRects.getBoundingClientRect)
    Object.assign(Text.prototype, { getBoundingClientRect: originalTextRects.getBoundingClientRect })
  else
    delete (Text.prototype as unknown as Record<string, unknown>).getBoundingClientRect
  vi.unstubAllGlobals()
})
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()))

function resource(resourceId: string): ComposerResourceView {
  return {
    accepted: true,
    canRetry: false,
    resource: {
      attachmentId: `attachment-${resourceId}`,
      draftId: 'draft-1',
      kind: 'text',
      mimeType: 'text/plain',
      name: `${resourceId}.txt`,
      previewUrl: null,
      resourceId,
      sizeBytes: 1,
      state: 'ready',
    },
  }
}

function modelWithTools(toolCalling: boolean): LocalRuntimeModelOption {
  return {
    available: true,
    type: 'chat',
    sourceType: 'chat',
    typeOverride: null,
    catalogMatch: 'not_applicable',
    catalog: { source: null, selection: null, candidates: [] },
    metadataKnown: true,
    capabilityOverrides: null,
    fileInputMimeTypes: [],
    sourceCapabilities: { image: false, reasoningOptions: ['off'] },
    api: 'openai-completions',
    capabilities: ['text'],
    contextWindow: 128_000,
    displayName: toolCalling ? 'Tools' : 'Text only',
    enabled: true,
    hasParameterOverride: false,
    lastSeenAt: null,
    maxTokens: 4_096,
    modelId: toolCalling ? 'tools' : 'text-only',
    overrideContextWindow: null,
    overrideMaxTokens: null,
    providerId: 'fixture',
    reasoningOptions: [],
    serviceTiers: [],
    source: 'builtin',
    sourceContextWindow: 128_000,
    sourceMaxTokens: 4_096,
    sourceParametersUpdated: false,
    toolCalling,
  }
}

async function mountComposer() {
  const props = shallowReactive<DesktopChatComposerProps>({
    pasteTextAsAttachment: true,
    chineseInputTriggers: false,
    canUpdatePermissionSettings: true,
    canSend: true,
    composerContent: createChatComposerContentFromText(''),
    contextUsage: null,
    draft: '',
    draftId: 'draft-1',
    editorKey: 'editor-1',
    resources: [resource('old-resource'), resource('new-resource')],
    rejectedResourceIds: new Set(),
    beginImport: () => ['old-resource'],
    importPastedText: async () => null,
    readResourceText: async () => '',
    selectSource: async () => null,
    selectSources: async () => [],
    isRunning: false,
    isStopping: false,
    isSelectingFiles: false,
    isSending: false,
    isUpdatingPermissionSettings: false,
    interaction: null,
    language: 'zh-CN',
    loadContextOptions: async () => ({ files: [], skills: [] }),
    models: [],
    permissionMode: 'manual_approval',
    providers: [],
    selectedEffort: null,
    selectedModel: null,
    selectedModelId: null,
    selectedServiceTier: null,
  })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(defineComponent({
    setup() {
      return () => h(DesktopChatComposer, {
        deepSearch: false,
        ...props,
        onUpdateContent: (content: string, value: JSONContent) => {
          props.draft = content
          props.composerContent = value
        },
      })
    },
  }))
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  await nextTick()
  await nextTick()

  function dropFile() {
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { files: [new File(['notes'], 'notes.txt', { type: 'text/plain' })] } })
    root.querySelector('.desktop-chat-composer-wrap')!.dispatchEvent(event)
  }
  return { dropFile, props, root }
}

describe('chat composer prop updates', () => {
  it('offers web pages from the top tab without the bottom-right button, requires a task first and attaches only the chosen tab', async () => {
    const flow = await mountComposer()
    flow.props.composerContent = createChatComposerContentFromText('Read @')
    flow.props.draft = 'Read @'
    await nextTick()
    const input = flow.root.querySelector<HTMLElement>('[data-lexora-composer]')!
    input.focus()
    await nextTick()
    expect(flow.root.querySelector('.desktop-chat-composer__browser-pages')).toBeNull()
    const tab = flow.root.querySelector<HTMLButtonElement>('[role="tab"][aria-label="网页"]')!
    expect(tab).toBeTruthy()
    tab.click()
    await nextTick()
    expect(flow.root.textContent).toContain('先发送一条消息建立任务')
    const discoverForUser = vi.fn<NonNullable<DesktopChatComposerProps['browserMentions']>['api']['discoverForUser']>().mockResolvedValue([{
      browser: { source: 'builtin', instanceId: 'builtin', generation: 0, capabilities: ['read'] },
      tabId: 'tabcdef012345',
      referenceId: 'document',
      title: 'Visible tab',
      origin: 'https://example.test',
    }])
    const discardReferences = vi.fn(async () => {})
    flow.props.browserMentions = { conversationId: 'task', preferredSource: 'builtin', api: { discoverForUser, areReferencesCurrent: async () => true, discardReferences } }
    await nextTick()
    expect(discoverForUser).not.toHaveBeenCalled()
    const option = () => flow.root.querySelector<HTMLButtonElement>('[role="option"]')!
    expect(option().textContent).toContain('内置浏览器')
    option().click()
    await nextTick()
    await nextTick()
    expect(option().textContent).toContain('Visible tab')
    expect(option().textContent).toContain('https://example.test')
    expect(flow.props.composerContent.attrs?.resourceQuotes).toBeFalsy()
    option().click()
    await nextTick()
    expect(input.textContent).toContain('@Visible tab')
    expect(flow.props.composerContent.attrs?.resourceQuotes).toHaveLength(1)
    expect(flow.root.querySelector('[role="tab"][aria-label="网页"]')).toBeNull()

    flow.props.selectedModel = modelWithTools(false)
    flow.props.selectedModelId = 'text-only'
    await nextTick()
    expect(flow.root.querySelector('[role="alert"]')?.textContent).toContain('使用原标签页需要模型支持工具调用')

    const removeButton = flow.root.querySelector<HTMLButtonElement>('.chat-input-material-card button[aria-label]')!
    removeButton.click()
    await nextTick()
    expect(flow.props.composerContent.attrs?.resourceQuotes).toBeFalsy()
    expect(flow.root.querySelector('[role="alert"]')).toBeNull()
    expect(discardReferences).toHaveBeenCalledWith('task', ['document'])
  })

  it('switches the @web quick entry to the top pages category without opening a nested mode', async () => {
    const flow = await mountComposer()
    flow.props.composerContent = createChatComposerContentFromText('@web')
    flow.props.draft = '@web'
    await nextTick()
    const input = flow.root.querySelector<HTMLElement>('[data-lexora-composer]')!
    input.focus()
    flow.root.querySelector('.desktop-chat-composer__prosemirror')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    await nextTick()
    const entry = Array.from(flow.root.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(button => button.textContent?.includes('原标签页'))!
    expect(entry).toBeTruthy()
    expect(flow.root.querySelector('.desktop-chat-composer__browser-pages')).toBeNull()
    entry.click()
    await nextTick()
    expect(flow.root.querySelector<HTMLButtonElement>('[role="tab"][aria-label="网页"]')?.getAttribute('aria-selected')).toBe('true')
    expect(flow.root.textContent).toContain('先发送一条消息建立任务')
  })

  it('disables Stop immediately and only spins after 300 ms of continuous stopping', async () => {
    const { props, root } = await mountComposer()
    vi.useFakeTimers()
    try {
      props.isRunning = true
      props.isStopping = true
      await nextTick()
      const stop = () => root.querySelector<HTMLButtonElement>('button.composer-submit-action[aria-busy="true"]')!
      expect(stop().disabled).toBe(true)
      await vi.advanceTimersByTimeAsync(299)
      expect(stop().classList.contains('n-button--loading')).toBe(false)

      props.isStopping = false
      await nextTick()
      props.isStopping = true
      await nextTick()
      await vi.advanceTimersByTimeAsync(299)
      expect(stop().classList.contains('n-button--loading')).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(stop().classList.contains('n-button--loading')).toBe(true)

      props.isRunning = false
      await nextTick()
      expect(stop()).toBeNull()
      props.isRunning = true
      await nextTick()
      expect(stop().classList.contains('n-button--loading')).toBe(false)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('prunes rejected resources without discarding a later valid import', async () => {
    const flow = await mountComposer()
    flow.dropFile()
    await nextTick()
    expect(getChatComposerResourceIds(flow.props.composerContent)).toEqual(['old-resource'])

    flow.props.beginImport = () => ['new-resource']
    await nextTick()
    flow.dropFile()
    await nextTick()
    expect(getChatComposerResourceIds(flow.props.composerContent)).toEqual(['old-resource', 'new-resource'])

    flow.props.rejectedResourceIds = new Set(['old-resource'])
    await nextTick()
    await nextTick()
    expect(getChatComposerResourceIds(flow.props.composerContent)).toEqual(['new-resource'])
    expect(flow.root.textContent).not.toContain('old-resource.txt')
    expect(flow.root.textContent).toContain('new-resource.txt')
  })

  it('keeps attachments inline instead of floating when inlineMaterials is set', async () => {
    const flow = await mountComposer()
    flow.dropFile()
    await nextTick()
    const strip = () => flow.root.querySelector('.desktop-chat-composer__materials')
    expect(strip()?.classList.contains('is-floating')).toBe(true)

    flow.props.inlineMaterials = true
    await nextTick()
    expect(strip()?.classList.contains('is-floating')).toBe(false)
  })
})

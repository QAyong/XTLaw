// @vitest-environment jsdom
import type { DocumentMatchPosition } from '@/shared/ui/files/monacoDocumentFind'
import type { TextModelPool } from '@/workbench/browser/TextModelPool'
import type { WorkbenchContext } from '@/workbench/browser/workbenchContext'
import type { ResourceRef, WorkbenchView } from '@/workbench/common/workbench'
import type { WorkingCopyProvider } from '@/workbench/services/WorkingCopyService'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, provide, shallowRef } from 'vue'
import { WorkingCopyAutoSave } from '@/app/workbench/WorkingCopyAutoSave'
import { TextEditorPool } from '@/workbench/browser/TextEditorPool'
import { workbenchKey } from '@/workbench/browser/workbenchContext'
import { workbenchLabels } from '@/workbench/common/workbenchLabels'
import { ContributionRegistry } from '@/workbench/services/ContributionRegistry'
import { WorkbenchController } from '@/workbench/services/WorkbenchController'
import { WorkingCopyService } from '@/workbench/services/WorkingCopyService'
import DesktopFileEditor from '../DesktopFileEditor.vue'

interface StubEntry<Event extends string> {
  props: Record<string, unknown>
  emit: (event: Event, ...args: unknown[]) => void
}

const documentHarness = vi.hoisted(() => ({ instances: [] as StubEntry<'markdownEdit' | 'findResult' | 'openLink'>[] }))
const toolbarHarness = vi.hoisted(() => ({ instances: [] as StubEntry<'update:modelValue' | 'toggleSearch'>[] }))

vi.mock('naive-ui', async (importOriginal) => {
  const { defineComponent, h } = await import('vue')
  return {
    ...await importOriginal<typeof import('naive-ui')>(),
    NTooltip: defineComponent({ setup: (_, { slots }) => () => h('div', [slots.trigger?.(), slots.default?.()]) }),
    useMessage: () => ({ success() {}, info() {}, warning() {}, error() {} }),
    useDialog: () => ({ create: () => ({ destroy() {} }) }),
    NButton: defineComponent({ props: ['disabled', 'loading'], setup: (props, { slots, attrs }) => () => h('button', { ...attrs, 'data-loading': props.loading ? 'true' : undefined, 'disabled': props.disabled || props.loading }, slots.default?.()) }),
    NSwitch: defineComponent({
      props: ['value', 'disabled', 'themeOverrides'],
      emits: ['update:value'],
      setup: (props, { emit }) => () => h('button', { 'role': 'switch', 'aria-checked': String(props.value), 'disabled': props.disabled, 'onClick': () => emit('update:value', !props.value) }),
    }),
  }
})
vi.mock('@/shared/ui/contributions/WorkbenchMenu.vue', () => ({ default: { render: () => null } }))
vi.mock('@/shared/ui/selection/ResourceSelectionQuoteMenu.vue', () => ({ default: { render: () => null } }))
vi.mock('@/shared/ui/selection/useMonacoResourceQuote', () => ({ registerMonacoResourceQuote: () => ({ dispose() {} }) }))
vi.mock('@/shared/ui/monaco/desktopMonacoLayout', () => ({ observeDesktopMonacoLayout: () => () => {} }))
vi.mock('@/shared/ui/monaco/desktopMonaco', () => ({ observeDesktopMonacoTheme: () => () => {} }))
vi.mock('@/shared/ui/files/DesktopDocumentToolbar.vue', async () => {
  const { defineComponent, h, onBeforeUnmount } = await import('vue')
  return {
    default: defineComponent({
      props: ['modelValue', 'modes', 'markdownSource', 'searchable'],
      emits: ['update:modelValue', 'toggleSearch'],
      setup(props, { emit, slots }) {
        const entry = { props: props as Record<string, unknown>, emit }
        toolbarHarness.instances.push(entry)
        onBeforeUnmount(() => {
          const index = toolbarHarness.instances.indexOf(entry)
          if (index >= 0)
            toolbarHarness.instances.splice(index, 1)
        })
        return () => h('header', [
          h('div', {
            'data-testid': 'toolbar-modes',
            'data-modes': (props.modes as string[]).join(','),
            'data-markdown-source': String(props.markdownSource),
          }),
          slots.actions?.(),
        ])
      },
    }),
  }
})
vi.mock('@/shared/ui/files/DesktopDocumentContent.vue', async () => {
  const { defineComponent, h, onBeforeUnmount } = await import('vue')
  return {
    default: defineComponent({
      props: ['mode', 'text', 'editableMarkdown', 'findOpen', 'findQuery', 'findPaused'],
      emits: ['markdownEdit', 'findResult', 'openLink'],
      setup(props, { emit, slots, expose }) {
        const entry = { props: props as Record<string, unknown>, emit }
        documentHarness.instances.push(entry)
        onBeforeUnmount(() => {
          const index = documentHarness.instances.indexOf(entry)
          if (index >= 0)
            documentHarness.instances.splice(index, 1)
        })
        expose({ ready: computed(() => true), reveal: () => true })
        return () => h('div', {
          'data-testid': 'document-content',
          'data-mode': String(props.mode ?? ''),
          'data-editable-markdown': String(props.editableMarkdown),
        }, [
          (props.mode === 'source' || props.mode === 'edit') ? h('div', { class: 'source-slot' }, slots.source?.()) : null,
        ])
      },
    }),
  }
})

interface FindMatch { range: { startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number } }

class Editor {
  readonly node = document.createElement('textarea')
  text: string
  options: Record<string, unknown>
  column = 1
  decorations: unknown[] = []
  selections: unknown[] = []
  cursor?: () => void

  constructor(element: HTMLElement, options: Record<string, unknown> & { model?: { text?: string } }) {
    this.options = { ...options }
    this.text = options.model?.text ?? ''
    this.node.value = this.text
    element.append(this.node)
  }

  getModel() {
    return {
      findMatches: (needle: string): FindMatch[] => {
        const result: FindMatch[] = []
        const lines = this.text.split('\n')
        lines.forEach((line, row) => {
          if (!needle)
            return
          let column = line.indexOf(needle)
          while (column !== -1) {
            result.push({ range: { startLineNumber: row + 1, startColumn: column + 1, endLineNumber: row + 1, endColumn: column + 1 + needle.length } })
            column = line.indexOf(needle, column + needle.length)
          }
        })
        return result
      },
    }
  }

  createDecorationsCollection() {
    return {
      set: (items: unknown[]) => { this.decorations = items },
      clear: () => { this.decorations = [] },
    }
  }

  revealRangeInCenter() {}
  setSelection(selection: unknown) { this.selections.push(selection) }

  setPosition(position: { column?: number }) {
    if (position.column)
      this.column = position.column
  }

  revealPositionInCenter() {}
  saveViewState() { return { column: this.column } }
  restoreViewState(state: { column: number }) { this.column = state.column }

  onDidChangeCursorPosition(callback: () => void) {
    this.cursor = callback
    return { dispose: () => this.cursor = undefined }
  }

  onDidScrollChange() { return { dispose() {} } }
  dispose() { this.cursor = undefined }
  updateOptions(next: Record<string, unknown>) { Object.assign(this.options, next) }
  layout() {}

  setModel(model: { text?: string } | null) {
    this.text = model?.text ?? ''
    this.node.value = this.text
  }

  move(column: number) {
    this.column = column
    this.cursor?.()
  }
}

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  documentHarness.instances.length = 0
  toolbarHarness.instances.length = 0
})

function resource(path: string): ResourceRef {
  return { scheme: 'file', id: JSON.stringify(['directory', 1, path]), data: { spaceId: 'space', directoryId: 'directory', revision: 1, path, canonicalRoot: 'D:/workspace' } }
}

interface MountOptions {
  path?: string
  state?: WorkbenchView['state']
  initialText?: string
  readDocument?: WorkingCopyProvider['read']
  save?: WorkingCopyProvider['save']
  autoSave?: boolean
  linkPosition?: DocumentMatchPosition
}

async function mount(options: MountOptions = {}) {
  const path = options.path ?? 'notes.md'
  const initialText = options.initialText ?? '# Title\n\nalpha beta alpha'
  const registry = new ContributionRegistry()
  registry.register('files', (scope) => {
    scope.view({ id: 'files.editor', renderer: 'files.editor', label: 'File', locations: ['main'], multiple: true, supports: () => true })
    scope.configuration({ id: 'files.autoSave', defaultValue: 'afterDelay', validate: value => value === 'off' || value === 'afterDelay' })
  })
  const controller = new WorkbenchController(registry)
  const target = resource(path)
  const id = (await controller.open(target, path, { state: options.state ?? {} }))!
  const view = shallowRef(controller.layout.views[id]!)
  const subscription = controller.onDidChangeLayout(() => {
    view.value = controller.layout.views[id]!
  })
  const copies = new WorkingCopyService({
    read: options.readDocument ?? (async () => ({ text: initialText, etag: 'v1' })),
    save: options.save ?? (async (_, value) => ({ status: 'saved', document: value })),
  })
  const autoSave = options.autoSave ? new WorkingCopyAutoSave(copies, controller.configuration) : undefined
  autoSave?.start()

  const editors: Editor[] = []
  const editorPool = new TextEditorPool()
  const models = { acquire: async (r: ResourceRef) => ({
    model: { text: copies.get(r)?.text ?? initialText },
    release: () => {},
    monaco: { editor: { create: (element: HTMLElement, editorOptions: Record<string, unknown> & { model?: { text?: string } }) => {
      const editor = new Editor(element, editorOptions)
      editors.push(editor)
      return editor
    } } },
  }) } as unknown as TextModelPool
  const linkPosition = shallowRef<DocumentMatchPosition | undefined>(options.linkPosition)
  let positioned = 0
  const element = document.createElement('div')
  document.body.append(element)
  const errors: unknown[] = []
  const app = createApp({
    setup() {
      provide(workbenchKey, { controller, copies, autoSave, labels: shallowRef(workbenchLabels('en-US')) } as WorkbenchContext)
      return () => h(DesktopFileEditor, {
        view: view.value,
        models,
        editors: editorPool,
        language: 'en-US',
        writeClipboardText: async () => {},
        linkPosition: linkPosition.value,
        onPositioned: () => { positioned++ },
      })
    },
  })
  app.config.errorHandler = error => errors.push(error)
  app.mount(element)
  await vi.waitFor(() => expect(copies.get(target)?.loading).toBe(false))
  cleanups.push(async () => {
    app.unmount()
    autoSave?.dispose()
    editorPool.dispose()
    subscription.dispose()
    await controller.dispose()
    await copies.dispose()
    element.remove()
    expect(errors).toEqual([])
  })
  return {
    controller,
    copies,
    autoSave,
    editors,
    id,
    target,
    element,
    linkPosition,
    positioned: () => positioned,
    toolbar: () => toolbarHarness.instances.at(-1)!,
    content: () => documentHarness.instances.at(-1)!,
    mode: () => controller.layout.views[id]!.state.mode,
  }
}

describe('desktop file editor Markdown workbench wiring', () => {
  it('opens writable Markdown in editable preview with only preview and source-labelled edit entries', async () => {
    const f = await mount()
    expect(f.mode()).toBeUndefined()
    expect(f.toolbar().props.modes).toEqual(['preview', 'edit'])
    expect(f.toolbar().props.markdownSource).toBe(true)
    expect(f.content().props.mode).toBe('preview')
    expect(f.content().props.editableMarkdown).toBe(true)
    expect(typeof f.content().props.editableMarkdown).toBe('boolean')
    expect(f.editors).toHaveLength(0)
    // Writable Markdown is searchable in the inline preview.
    expect(f.toolbar().props.searchable).toBe(true)

    f.toolbar().emit('update:modelValue', 'edit')
    await vi.waitFor(() => expect(f.editors).toHaveLength(1))
    expect(f.mode()).toBe('edit')
    expect(f.content().props.mode).toBe('edit')
    expect(f.content().props.editableMarkdown).toBe(true)
    expect(f.editors[0]!.options.readOnly).toBe(false)
    expect(f.element.querySelector('[data-testid="workbench-text-editor"]')).not.toBeNull()

    f.toolbar().emit('update:modelValue', 'preview')
    await nextTick()
    expect(f.content().props.mode).toBe('preview')
    await vi.waitFor(() => expect(f.element.querySelector('[data-testid="workbench-text-editor"]')).toBeNull())
  })

  it.each([
    [{ mode: 'source' }, 'edit'],
    [{ mode: 'edit' }, 'edit'],
    [{ preview: false }, 'edit'],
  ])('keeps legacy Markdown state %j on %s', async (state, expected) => {
    const f = await mount({ state })
    await vi.waitFor(() => expect(f.content().props.mode).toBe(expected))
    if (expected === 'edit')
      await vi.waitFor(() => expect(f.editors).toHaveLength(1))
  })

  it('writes complete Markdown strings into the working copy immediately and shares them with Monaco and manual save', async () => {
    const save = vi.fn<WorkingCopyProvider['save']>(async (_, value) => ({ status: 'saved', document: { text: value.text, etag: 'v2' } }))
    const f = await mount({ save })
    const nextText = '# 更新后的完整文档\n\n第二段'
    f.content().emit('markdownEdit', nextText)
    await nextTick()
    expect(f.copies.get(f.target)).toMatchObject({ text: nextText, dirty: true })
    expect(f.content().props.text).toBe(nextText)
    expect(save).not.toHaveBeenCalled()

    f.toolbar().emit('update:modelValue', 'edit')
    await vi.waitFor(() => expect(f.editors).toHaveLength(1))
    expect(f.editors[0]!.node.value).toBe(nextText)

    // Monaco edits flow back through the working copy into preview props as well.
    f.copies.edit(f.target, `${nextText}\n\n源码补充`)
    f.toolbar().emit('update:modelValue', 'preview')
    await nextTick()
    expect(f.content().props.text).toBe(`${nextText}\n\n源码补充`)

    const manualSave = () => [...document.querySelectorAll<HTMLButtonElement>('header button')].find(button => button.getAttribute('aria-label') === 'Save')!
    await vi.waitFor(() => expect(manualSave()).toBeDefined())
    expect(manualSave().disabled).toBe(false)
    manualSave().click()
    await vi.waitFor(() => expect(f.copies.dirty(f.target)).toBe(false))
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]![1].text).toBe(`${nextText}\n\n源码补充`)
  })

  it('auto-saves inline Markdown edits made in preview mode', async () => {
    const save = vi.fn<WorkingCopyProvider['save']>(async (_, value) => ({ status: 'saved', document: { text: value.text, etag: 'v2' } }))
    const f = await mount({ autoSave: true, save })
    vi.useFakeTimers()
    try {
      f.content().emit('markdownEdit', 'auto saved body')
      await nextTick()
      expect(f.copies.dirty(f.target)).toBe(true)
      expect(save).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1100)
      expect(save).toHaveBeenCalledTimes(1)
      expect(f.copies.get(f.target)).toMatchObject({ text: 'auto saved body', dirty: false })
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('turns off inline editing and rejects markdown-edit events during conflict and blocked states', async () => {
    const save = vi.fn<WorkingCopyProvider['save']>(async () => ({ status: 'conflict', document: { text: 'disk version', etag: 'v2' } }))
    const f = await mount({ save })
    f.content().emit('markdownEdit', 'local draft')
    await f.copies.save(f.target)
    await nextTick()
    expect(f.copies.get(f.target)?.conflict).not.toBeNull()
    expect(f.content().props.editableMarkdown).toBe(false)
    // Tab identity stays stable while conflict UI is shown.
    expect(f.toolbar().props.modes).toEqual(['preview', 'edit'])
    expect(f.toolbar().props.markdownSource).toBe(true)

    f.content().emit('markdownEdit', 'must be ignored')
    await nextTick()
    expect(f.copies.get(f.target)?.text).toBe('local draft')

    f.copies.resolveConflict(f.target, 'local')
    await nextTick()
    expect(f.content().props.editableMarkdown).toBe(true)
    expect(f.copies.get(f.target)?.text).toBe('local draft')

    const unguard = f.copies.guard(() => true)
    await nextTick()
    expect(f.content().props.editableMarkdown).toBe(false)
    f.content().emit('markdownEdit', 'blocked edit')
    await nextTick()
    expect(f.copies.get(f.target)?.text).toBe('local draft')
    unguard()
    await nextTick()
    expect(f.content().props.editableMarkdown).toBe(true)
  })

  it('leaves non-writable Markdown and plain text files on the existing mode model', async () => {
    const readonlyMarkdown = await mount({ readDocument: async () => ({ text: 'read only', etag: '' }) })
    expect(readonlyMarkdown.toolbar().props.modes).toEqual(['preview'])
    expect(readonlyMarkdown.toolbar().props.markdownSource).toBe(false)
    expect(readonlyMarkdown.content().props.editableMarkdown).toBe(false)

    const plainText = await mount({ path: 'code.ts', state: {} })
    expect(plainText.toolbar().props.modes).toEqual(['source', 'edit'])
    expect(plainText.toolbar().props.markdownSource).toBe(false)
    expect(plainText.content().props.editableMarkdown).toBe(false)
    await vi.waitFor(() => expect(plainText.content().props.mode).toBe('source'))
    await vi.waitFor(() => expect(plainText.editors).toHaveLength(1))
    expect(plainText.editors[0]!.options.readOnly).toBe(true)
  })

  it('supports find in inline preview and in Monaco source mode', async () => {
    const f = await mount()
    f.toolbar().emit('toggleSearch')
    await nextTick()
    expect(f.element.querySelector('[data-testid="document-find"]')).not.toBeNull()
    expect(f.content().props.findOpen).toBe(true)

    const input = f.element.querySelector<HTMLInputElement>('[data-testid="document-find-input"]')!
    input.value = 'alpha'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    await nextTick()
    expect(f.content().props.findQuery).toBe('alpha')
    expect(f.content().props.findPaused).toBe(true)
    f.content().emit('findResult', { count: 2, capped: false })
    await nextTick()
    expect(f.element.querySelector('[data-testid="document-find-count"]')?.textContent).not.toBe('')

    // Switching to Monaco source (`edit`) keeps search active on Monaco, not DOM find props.
    f.toolbar().emit('update:modelValue', 'edit')
    await vi.waitFor(() => expect(f.editors).toHaveLength(1))
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await vi.waitFor(() => expect(f.editors[0]!.decorations.length).toBe(2))
    expect(f.content().props.findOpen).toBe(false)

    f.toolbar().emit('toggleSearch')
    await nextTick()
    await vi.waitFor(() => expect(f.editors[0]!.decorations).toHaveLength(0))
  })

  it('switches linkPosition from Markdown preview to Monaco edit and reveals the match once', async () => {
    const f = await mount({ state: { mode: 'preview' } })
    f.linkPosition.value = { lineNumber: 2, column: 2, length: 5 }
    await vi.waitFor(() => expect(f.editors).toHaveLength(1))
    await vi.waitFor(() => expect(f.positioned()).toBeGreaterThan(0))
    expect(f.mode()).toBe('edit')
    expect(f.editors[0]!.selections[0]).toEqual({ startLineNumber: 2, startColumn: 2, endLineNumber: 2, endColumn: 7 })
  })

  it('preserves persisted view state and Monaco cursor state across preview/source switches', async () => {
    const f = await mount({ state: { mode: 'edit', wrap: true, contextTabId: 'tab-1', editor: { column: 7 } } })
    await vi.waitFor(() => expect(f.editors).toHaveLength(1))
    expect(f.editors[0]!.column).toBe(7)

    f.editors[0]!.move(12)
    await vi.waitFor(() => expect(f.controller.layout.views[f.id]!.state.editor).toEqual({ column: 12 }))

    f.toolbar().emit('update:modelValue', 'preview')
    await nextTick()
    expect(f.mode()).toBe('preview')
    expect(f.controller.layout.views[f.id]!.state).toMatchObject({ mode: 'preview', wrap: true, contextTabId: 'tab-1', editor: { column: 12 } })

    f.toolbar().emit('update:modelValue', 'edit')
    await nextTick()
    expect(f.mode()).toBe('edit')
    expect(f.controller.layout.views[f.id]!.state).toMatchObject({ mode: 'edit', wrap: true, contextTabId: 'tab-1' })
  })
})

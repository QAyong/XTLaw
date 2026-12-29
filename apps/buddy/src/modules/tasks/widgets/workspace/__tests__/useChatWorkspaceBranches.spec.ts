// @vitest-environment jsdom
import type { TaskChatWorkspace } from '../../../contracts'
import type { ExtensionContext } from '@/modules/extensions/extensionContext'
import { NMessageProvider } from 'naive-ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, shallowRef } from 'vue'
import { useProvideExtensionContext } from '@/modules/extensions/extensionContext'
import DesktopExtensionMenu from '@/modules/extensions/widgets/DesktopExtensionMenu.vue'
import WorkbenchMenu from '@/shared/ui/contributions/WorkbenchMenu.vue'
import { useProvideWorkbenchUi } from '@/shared/ui/contributions/workbenchUiContext'
import { SemanticAnchorRegistry } from '@/workbench/browser/surfaces/SemanticAnchorRegistry'
import BuddyChatActionToolbar from '../../transcript/BuddyChatActionToolbar.vue'
import { useProvideChatContent } from '../../transcript/chatContentContext'
import { useChatWorkspace } from '../useChatWorkspace'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()))

describe('workspace message branch navigation', () => {
  it('jumps to a non-adjacent branch by number and restores focus', async () => {
    const fixture = mountNavigation()
    await fixture.open()
    expect(fixture.input().value).toBe('1')
    expect(document.activeElement).toBe(fixture.input())

    for (const value of ['', '5', '2.5', '3e0']) {
      fixture.type(value)
      await nextTick()
      expect(fixture.submit().disabled).toBe(true)
      fixture.enter()
      expect(fixture.activeBranchId.value).toBe('branch-1')
    }

    fixture.type('4')
    await nextTick()
    expect(fixture.submit().disabled).toBe(false)
    fixture.enter()
    await nextTick()
    expect(fixture.activeBranchId.value).toBe('branch-4')
    expect(fixture.trigger().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(fixture.trigger())
    expect(fixture.next().disabled).toBe(true)
  })

  it.each(['editing', 'sending', 'mutating', 'switching', 'archived'] as const)('disables branch controls while %s', async (state) => {
    const fixture = mountNavigation()
    fixture[state].value = true
    await fixture.open()
    expect(fixture.next().disabled).toBe(true)
    expect(fixture.input().disabled).toBe(true)
    expect(fixture.submit().disabled).toBe(true)
    expect(document.activeElement).toBe(fixture.dialog())

    fixture[state].value = false
    await nextTick()
    expect(fixture.next().disabled).toBe(false)
    expect(fixture.input().disabled).toBe(false)
    fixture.next().click()
    await nextTick()
    expect(fixture.activeBranchId.value).toBe('branch-2')
  })

  it('keeps branch browsing available while a run disables editing', async () => {
    const fixture = mountNavigation()
    fixture.running.value = true
    await fixture.open()
    expect(fixture.edit().disabled).toBe(true)
    expect(fixture.input().disabled).toBe(false)
    fixture.type('3')
    await nextTick()
    fixture.enter()
    expect(fixture.activeBranchId.value).toBe('branch-3')
  })

  it('executes a WorkbenchMenu extension action from the shared popover', async () => {
    const fixture = mountNavigation(true)
    expect(fixture.trigger().dataset.workbenchMenu).toBe('message.actions')
    await fixture.open()
    const action = [...fixture.dialog().querySelectorAll('button')].find(button => button.textContent?.trim() === 'Inspect message')!
    action.click()
    await nextTick()
    expect(fixture.executeMenu).toHaveBeenCalledWith('tests.menu', 'tests.menu.inspect', { target: 'message.actions', instanceId: undefined, resource: null, content: 'Selected message' })
    expect(fixture.trigger().getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps the default DesktopExtensionMenu dropdown for callers without a slot', async () => {
    const fixture = mountNavigation(true)
    const trigger = fixture.root.querySelector<HTMLButtonElement>('[data-workbench-menu="message.actions"]:not([aria-haspopup="dialog"])')!
    trigger.click()
    await nextTick()
    expect(trigger.disabled).toBe(false)
    expect(document.body.querySelector('.n-dropdown-menu')?.textContent).toContain('Inspect message')
  })
})

function mountNavigation(withExtension = false) {
  const editing = shallowRef(false)
  const sending = shallowRef(false)
  const mutating = shallowRef(false)
  const switching = shallowRef(false)
  const running = shallowRef(false)
  const archived = shallowRef(false)
  const activeBranchId = shallowRef('branch-1')
  const branchIds = ['branch-1', 'branch-2', 'branch-3', 'branch-4']
  const canActivateBranch = computed(() => !editing.value && !sending.value && !mutating.value && !archived.value)
  const workspace = {
    session: {
      activeBranchId,
      activeConversationId: shallowRef('conversation'),
      listActiveOutline: async () => [],
    },
    execution: {
      canActivateBranch,
      canMutateBranch: computed(() => canActivateBranch.value && !running.value),
      editingMessageId: computed(() => editing.value ? 'message' : null),
      submissionRevision: shallowRef(0),
    },
    status: { isLoading: shallowRef(false), conversationLoadFailed: shallowRef(false) },
    transcript: {
      branches: shallowRef([]),
      changeSets: shallowRef([]),
      hasOlderMessages: shallowRef(false),
      isLoadingOlderMessages: shallowRef(false),
      runEventBuckets: shallowRef(new Map()),
      runOutputs: shallowRef([]),
      runs: shallowRef([]),
      timelineItems: shallowRef([]),
    },
    language: shallowRef('zh-CN'),
    questions: { records: shallowRef([]) },
    welcomePreference: shallowRef('none'),
    welcomeItems: shallowRef([]),
  } as unknown as TaskChatWorkspace
  const executeMenu = vi.fn(async () => null)
  const root = document.createElement('div')
  root.className = 'buddy-app'
  document.body.append(root)
  const content = defineComponent({
    setup() {
      if (withExtension) {
        useProvideExtensionContext({
          language: shallowRef('zh-CN'),
          workbench: shallowRef({ values: {} }),
          state: {
            api: { executeMenu },
            installed: shallowRef([{
              enabled: true,
              compatible: true,
              manifest: {
                id: 'tests.menu',
                permissions: { selectedContent: true },
                contributes: {
                  menus: [{ id: 'tests.menu.inspect', target: 'message.actions', command: 'inspect', order: 1 }],
                  commands: [{ id: 'inspect', title: 'Inspect message' }],
                },
              },
            }]),
          },
        } as unknown as ExtensionContext)
        useProvideWorkbenchUi({
          anchors: new SemanticAnchorRegistry(),
          controlRenderer: () => null,
          slotRenderer: () => null,
          menuRenderer: DesktopExtensionMenu,
        })
      }
      useProvideChatContent({
        openWebLink: () => {},
        canPreviewFile: () => false,
        previewFile: () => {},
        writeClipboardText: async () => {},
      })
      const { transcriptBindings } = useChatWorkspace({ workspace, revealMessageId: null }, shallowRef(null))
      return () => {
        const bindings = transcriptBindings.value!
        const index = branchIds.indexOf(activeBranchId.value)
        return [
          h(BuddyChatActionToolbar, {
            actions: { disabled: bindings.actionsDisabled, showCopy: withExtension, showEdit: true, showRegenerate: false, showFollowup: false, showTime: false },
            branchActionsDisabled: !canActivateBranch.value || switching.value,
            branchNavigator: { activeBranchId: activeBranchId.value, branchIds, count: branchIds.length, index: index + 1, previousBranchId: branchIds[index - 1] ?? null, nextBranchId: branchIds[index + 1] ?? null },
            copyText: 'Selected message',
            createdAt: '2026-10-01T00:00:00Z',
            language: 'zh-CN',
            role: 'user',
            targetKey: 'message',
            onActivateBranch: (branchId: string) => activeBranchId.value = branchId,
          }),
          withExtension ? h(WorkbenchMenu, { target: 'message.actions' }) : null,
        ]
      }
    },
  })
  const app = createApp({ render: () => h(NMessageProvider, null, { default: () => h(content) }) })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  const trigger = () => root.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!
  const dialog = () => root.querySelector<HTMLElement>('[role="dialog"]')!
  const input = () => dialog().querySelector<HTMLInputElement>('[role="spinbutton"]')!
  return {
    root,
    editing,
    sending,
    mutating,
    switching,
    running,
    archived,
    activeBranchId,
    executeMenu,
    trigger,
    dialog,
    input,
    open: async () => {
      trigger().click()
      await nextTick()
      await nextTick()
    },
    type: (value: string) => {
      input().value = value
      input().dispatchEvent(new Event('input', { bubbles: true }))
    },
    enter: () => input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    submit: () => dialog().querySelector<HTMLButtonElement>('[type="submit"]')!,
    edit: () => root.querySelector<HTMLButtonElement>('[data-testid="edit-message"]')!,
    next: () => root.querySelector<HTMLButtonElement>('[aria-label="下一条分支"]')!,
  }
}

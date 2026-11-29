import type { TaskComposerHostProps } from '../typing'
import type { ChatComposerSubmitPayload } from '@/modules/prompt-input'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, shallowReactive, shallowRef } from 'vue'
import { useTaskComposer } from '../useTaskComposer'

describe('useTaskComposer canvas submission guard', () => {
  it('disables the composer and rejects a submit event until the selected branch is active', async () => {
    const send = vi.fn(async () => true)
    const props = shallowReactive({
      submissionAllowed: false,
      focusReady: true,
      language: 'en-US' as const,
      composer: {
        canUpdatePermissionSettings: shallowRef(false),
        isUpdatingPermissionSettings: shallowRef(false),
        composerContent: shallowRef(null),
        contextUsage: shallowRef(null),
        target: shallowRef({ kind: 'conversation_branch' }),
        draft: shallowRef('draft'),
        draftId: shallowRef('draft-id'),
        editorKey: shallowRef('editor'),
        resources: shallowRef([]),
        rejectedResourceIds: new Set<string>(),
        beginImport: vi.fn(),
        importPastedText: vi.fn(),
        readResourceText: vi.fn(),
        selectSource: vi.fn(),
        isSelectingFiles: shallowRef(false),
        interaction: shallowRef(null),
        listContextOptions: vi.fn(),
        models: shallowRef([]),
        isLoadingModel: shallowRef(false),
        isUpdatingModel: shallowRef(false),
        permissionMode: shallowRef('default'),
        providers: shallowRef([]),
        selectedEffort: shallowRef(null),
        selectedModel: shallowRef(null),
        selectedModelId: shallowRef(null),
        selectedServiceTier: shallowRef(null),
      },
      execution: {
        isActorInput: shallowRef(false),
        inputExecution: shallowRef(null),
        inputDelivery: shallowRef(null),
        editingMessageId: shallowRef(null),
        canSend: shallowRef(true),
        isMutatingBranch: shallowRef(false),
        isSending: shallowRef(false),
        activeRun: shallowRef<{ id: string } | null>(null),
        stoppingRunId: shallowRef(null),
        send,
        submitEditedMessage: vi.fn(async () => true),
      },
    })
    const { bindings, sendMessage } = useTaskComposer(props as unknown as Readonly<TaskComposerHostProps>)
    const payload = { content: 'draft' } as ChatComposerSubmitPayload

    expect(bindings.value.canSend).toBe(false)
    await sendMessage(payload)
    expect(send).not.toHaveBeenCalled()

    props.submissionAllowed = true
    await nextTick()
    expect(bindings.value.canSend).toBe(true)
    await sendMessage(payload)
    expect(send).toHaveBeenCalledExactlyOnceWith(payload)

    props.execution.activeRun.value = { id: 'original-run' }
    expect(bindings.value.isRunning).toBe(true)
    props.composer.target.value = { kind: 'message_followup' }
    expect(bindings.value.isRunning).toBe(false)
    expect(bindings.value.canSend).toBe(true)
  })
})

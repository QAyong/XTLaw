import type { ContextPanelApi, ContextPanelCommand, ContextPanelSource, ContextPanelState } from '@buddy-shared/context-panel/contextPanel'
import { contextPanelStateSchema } from '@buddy-shared/context-panel/contextPanel'
import { computed, onScopeDispose, shallowRef } from 'vue'

export function useContextPanelControl(options: {
  api: ContextPanelApi
  getSource: () => ContextPanelSource | null
  onTarget: (target: NonNullable<ContextPanelState['target']>) => void
  onError: (error?: unknown) => void
}) {
  const state = shallowRef<ContextPanelState>({ revision: -1, open: false, target: null })
  const initialized = shallowRef(false)
  let disposed = false
  function apply(value: ContextPanelState) {
    const next = contextPanelStateSchema.parse(value)
    if (disposed || next.revision <= state.value.revision)
      return
    state.value = next
    initialized.value = true
    if (next.open && next.target)
      options.onTarget(next.target)
  }
  const stop = options.api.onStateChanged(apply)
  void options.api.getState().then(apply).catch(options.onError)
  onScopeDispose(() => {
    disposed = true
    stop()
  })

  async function execute(command: ContextPanelCommand) {
    try {
      // Electron's contextBridge cannot clone a Vue readonly proxy from a tab.
      const nextCommand: ContextPanelCommand = command.source
        ? { ...command, source: { ...command.source } }
        : command
      apply(await options.api.execute(nextCommand))
    }
    catch (error) {
      if (!disposed)
        options.onError(error)
    }
  }

  return {
    isOpen: computed(() => state.value.open),
    initialized: computed(() => initialized.value),
    setOpen: (open: boolean) => execute({ action: open ? 'open' : 'close', source: options.getSource() }),
    open: (source = options.getSource()) => execute({ action: 'open', source }),
    close: (source = options.getSource()) => execute({ action: 'close', source }),
    toggle: () => execute({ action: state.value.open ? 'close' : 'open', source: options.getSource() }),
  }
}

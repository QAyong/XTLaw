import type { MessageApi } from 'naive-ui'
import { NButton } from 'naive-ui'
import { h } from 'vue'

export function showArchiveMessage(message: MessageApi, options: {
  label: () => string
  undoLabel: () => string
  disabled: () => boolean
  undo: () => Promise<void>
  onAfterLeave: () => void
}) {
  return message.info(() => h('span', [
    options.label(),
    ' ',
    h(NButton, {
      text: true,
      disabled: options.disabled(),
      onClick: () => { void options.undo() },
    }, { default: options.undoLabel }),
  ]), {
    duration: 6000,
    closable: true,
    onAfterLeave: options.onAfterLeave,
  })
}

<script setup lang="ts">
import type { DropdownOption } from 'naive-ui'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import type { TaskChatWorkspace } from '@/modules/tasks/contracts'
import type { ResourceOpenTarget } from '@/modules/tasks/model/context-panel/resourceOpenTarget'
import { Folder20Regular } from '@vicons/fluent'
import { useMessage } from 'naive-ui'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { ContentWindowDropdown } from '@/platform/desktop/contentWindowOverlays'
import WorkbenchResourcePanelAction from '@/workbench/browser/WorkbenchResourcePanelAction.vue'

const props = defineProps<{
  target: ResourceOpenTarget | null
  context: Pick<TaskChatWorkspace['context'], 'files'>
  language: BuddyLocale
}>()
const { t } = useBuddyI18n(() => props.language)
const message = useMessage()
const menuOpen = shallowRef(false)
const busy = shallowRef(false)
const needsApplication = shallowRef(false)
let disposed = false
let generation = 0
onScopeDispose(() => {
  disposed = true
  generation++
})
watch(() => props.target?.key, () => {
  generation++
  menuOpen.value = false
  needsApplication.value = false
}, { flush: 'sync' })
const canChooseApplication = computed(() => props.target?.kind === 'file')
const options = computed<DropdownOption[]>(() => [
  { key: 'open', label: t('desktop.context.openExternal'), disabled: busy.value },
  { key: 'reveal', label: t('desktop.context.revealResource'), disabled: busy.value },
  ...(needsApplication.value && canChooseApplication.value
    ? [{ key: 'choose-app', label: t('desktop.context.chooseApplication'), disabled: busy.value }]
    : []),
])
async function execute(action: string) {
  const target = props.target
  if (!target || busy.value || !['open', 'reveal', 'choose-app'].includes(action))
    return
  if (action === 'choose-app' && (!needsApplication.value || !canChooseApplication.value))
    return
  const version = generation
  menuOpen.value = false
  busy.value = true
  try {
    if (target.kind === 'directory') {
      await props.context.files.revealFile({ ...target.directory })
    }
    else {
      const openAction = action as 'open' | 'reveal' | 'choose-app'
      const result = await props.context.files.openFileExternal({ ...target.target, action: openAction })
      if (!disposed && version === generation) {
        if (result.status === 'choose-app') {
          needsApplication.value = true
          message.warning(t('desktop.context.chooseApplicationHint'))
          menuOpen.value = true
        }
        else if (action !== 'reveal' && result.status !== 'cancelled') {
          needsApplication.value = false
        }
      }
    }
  }
  catch {
    if (!disposed && version === generation)
      message.error(t(action === 'reveal' ? 'desktop.context.fileRevealFailed' : 'desktop.context.openFailed'))
  }
  finally {
    if (!disposed)
      busy.value = false
  }
}
</script>

<template>
  <ContentWindowDropdown v-slot="triggerProps" v-model:show="menuOpen" over-browser trigger="click" placement="bottom-end" size="small" :options="options" :disabled="!target || busy" @select="execute">
    <WorkbenchResourcePanelAction
      v-bind="triggerProps"
      :icon="Folder20Regular"
      :label="t('desktop.context.openCurrentResource')"
      :active="menuOpen"
      :disabled="!target || busy"
      data-testid="resource-open-menu"
      aria-haspopup="menu"
      :aria-expanded="menuOpen"
    />
  </ContentWindowDropdown>
</template>

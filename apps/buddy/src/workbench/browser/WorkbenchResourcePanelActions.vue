<script setup lang="ts">
import type { ResourceGroupMenu } from './useResourcePanelMenu'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { MoreHorizontal20Regular } from '@vicons/fluent'
import { NTooltip } from 'naive-ui'
import { shallowRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { ContentWindowDropdown } from '@/platform/desktop/contentWindowOverlays'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'

const props = defineProps<{
  language: BuddyLocale
  groupMenu: ResourceGroupMenu
}>()
const { t } = useBuddyI18n(() => props.language)
const menuOpen = shallowRef(false)
watch(menuOpen, (open) => {
  if (!open)
    props.groupMenu.clearPreview()
})
</script>

<template>
  <ContentWindowDropdown v-slot="triggerProps" v-model:show="menuOpen" over-browser trigger="click" placement="bottom-end" class="resource-panel-menu" role="menu" :options="groupMenu.entries" @select="key => groupMenu.select(String(key))">
    <NTooltip :delay="350" :disabled="menuOpen">
      <template #trigger>
        <button v-bind="triggerProps" class="workbench-resource-panel-action grid w-8 h-8 flex-none place-items-center p-0 border-0 rounded-icon cursor-pointer hover:(bg-hover text-strong) ui-focus-ring" :class="menuOpen ? 'bg-hover text-strong' : 'bg-transparent text-muted'" data-testid="context-panel-more" type="button" :aria-label="t('desktop.context.moreActions')" :aria-expanded="menuOpen" aria-haspopup="menu">
          <DesktopIcon :component="MoreHorizontal20Regular" :size="16" />
        </button>
      </template>
      {{ t('desktop.context.moreActions') }}
    </NTooltip>
  </ContentWindowDropdown>
</template>

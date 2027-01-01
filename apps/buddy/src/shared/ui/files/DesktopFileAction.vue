<script setup lang="ts">
import type { Component } from 'vue'
import { ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import DesktopRingSpinner from '@/shared/ui/loading/DesktopRingSpinner.vue'

defineOptions({ inheritAttrs: false })

withDefaults(defineProps<{ icon: Component, label: string, hint?: string, size?: number, active?: boolean, loading?: boolean }>(), { size: 16, active: undefined, loading: false })
</script>

<template>
  <ContentWindowTooltip trigger="hover" :delay="350">
    <template #trigger>
      <button
        v-bind="$attrs" type="button" :aria-label="label" :aria-pressed="active"
        class="ui-focus-ring grid h-[24px] w-[24px] flex-none cursor-pointer place-items-center border-0 rounded-[var(--buddy-icon-button-radius)] bg-transparent p-0 text-muted enabled:hover:(bg-hover text-fg) aria-pressed:(bg-selected text-selected-fg) disabled:(cursor-default opacity-40)"
      >
        <DesktopRingSpinner v-if="loading" />
        <DesktopIcon v-else :component="icon" :size="size" aria-hidden="true" />
        <slot />
      </button>
    </template>
    {{ hint ?? label }}
  </ContentWindowTooltip>
</template>

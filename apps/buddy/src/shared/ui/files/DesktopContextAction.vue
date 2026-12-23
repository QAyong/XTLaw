<script setup lang="ts">
import type { Component } from 'vue'
import { NButton } from 'naive-ui'
import { ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'

defineProps<{ icon: Component, label: string, size?: number, active?: boolean, disabled?: boolean }>()

defineEmits<{ click: [] }>()
</script>

<template>
  <ContentWindowTooltip trigger="hover" :delay="350">
    <template #trigger>
      <NButton class="context-action buddy-icon-button" :class="{ 'is-active': active }" quaternary :disabled="disabled" :aria-label="label" :aria-pressed="active" @click="$emit('click')">
        <template #icon>
          <DesktopIcon :component="icon" :size="size ?? 16" />
        </template>
      </NButton>
    </template>
    {{ label }}
  </ContentWindowTooltip>
</template>

<style scoped>
.context-action.n-button {
  width: var(--buddy-context-action-size);
  min-width: var(--buddy-context-action-size);
  height: var(--buddy-context-action-size);
  flex: none;
}
.context-action.is-active { background: var(--buddy-state-hover); color: var(--buddy-text-strong); }
</style>

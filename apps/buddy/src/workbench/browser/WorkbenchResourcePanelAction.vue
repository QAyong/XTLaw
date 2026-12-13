<script setup lang="ts">
import type { Component, PropType } from 'vue'
import { tooltipProps } from 'naive-ui'
import { ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'

// Let Naive UI share the tooltip's anchor and events with a parent dropdown.
defineOptions({ inheritAttrs: false, __popover__: true })

defineProps({
  icon: { type: [Object, Function] as PropType<Component>, required: true },
  label: { type: String, required: true },
  disabled: Boolean,
  disabledReason: String,
  active: Boolean,
  internalInheritedEventHandlers: tooltipProps.internalInheritedEventHandlers,
  internalSyncTargetWithParent: tooltipProps.internalSyncTargetWithParent,
})
</script>

<template>
  <ContentWindowTooltip
    trigger="hover"
    :delay="350"
    :internal-inherited-event-handlers="internalInheritedEventHandlers"
    :internal-sync-target-with-parent="internalSyncTargetWithParent"
  >
    <template #trigger>
      <span class="resource-panel-action" :class="{ 'is-disabled': disabled }">
        <button
          v-bind="$attrs"
          class="resource-panel-action__button"
          :class="{ 'is-active': active }"
          type="button"
          :disabled="disabled"
          :aria-label="label"
          :aria-description="disabled ? disabledReason : undefined"
        >
          <DesktopIcon :component="icon" size="1.25rem" aria-hidden="true" />
        </button>
      </span>
    </template>
    {{ (disabled && disabledReason) || label }}
  </ContentWindowTooltip>
</template>

<style scoped>
.resource-panel-action {
  display: grid;
  width: 2rem;
  height: 2rem;
  flex: none;
  align-self: center;
}

.resource-panel-action.is-disabled {
  cursor: not-allowed;
}

.resource-panel-action__button {
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: var(--buddy-icon-button-radius);
  background: transparent;
  color: var(--buddy-text-secondary);
  cursor: pointer;
}

.resource-panel-action__button:enabled:is(:hover, .is-active) {
  background: var(--buddy-state-hover);
  color: var(--buddy-text-strong);
}

.resource-panel-action__button:disabled {
  color: var(--buddy-text-muted);
  pointer-events: none;
}

.resource-panel-action__button:focus-visible {
  outline: 2px solid var(--buddy-focus-ring);
  outline-offset: -2px;
}
</style>

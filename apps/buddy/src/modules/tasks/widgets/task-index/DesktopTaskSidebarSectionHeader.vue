<script setup lang="ts">
import type { TaskSidebarActivity } from '../../contracts'
import { Add16Regular, ChevronDown20Regular, ChevronRight20Regular } from '@vicons/fluent'
import { computed } from 'vue'

import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import DesktopTaskActivityIcon from './DesktopTaskActivityIcon.vue'
import DesktopTaskUnreadIndicator from './DesktopTaskUnreadIndicator.vue'

const props = defineProps<{
  activity?: TaskSidebarActivity
  activityLabel?: string
  expanded: boolean
  label: string
  showAdd?: boolean
  unreadLabel?: string
}>()
const emit = defineEmits<{
  add: []
  toggle: []
}>()
const showActivity = computed(() => !props.expanded && !!props.activity && props.activity !== 'idle')
</script>

<template>
  <div class="desktop-task-sidebar__section-heading">
    <button
      class="desktop-task-sidebar__section-toggle"
      type="button"
      :aria-expanded="expanded"
      @click="emit('toggle')"
    >
      <DesktopTaskUnreadIndicator v-if="!expanded && unreadLabel" :label="unreadLabel" />
      <DesktopIcon :component="expanded ? ChevronDown20Regular : ChevronRight20Regular" />
      <span class="desktop-task-sidebar__section-label-text">{{ label }}</span>
    </button>
    <div class="desktop-task-sidebar__section-actions">
      <button
        v-if="showAdd"
        class="desktop-task-sidebar__section-add"
        type="button"
        @click="emit('add')"
      >
        <DesktopIcon :component="Add16Regular" />
      </button>
    </div>
    <span
      v-if="showActivity"
      class="desktop-task-sidebar__section-activity"
      :class="{
        'is-awaiting-answer': activity === 'awaiting_answer',
        'is-awaiting-approval': activity === 'awaiting_approval',
        'is-running': activity === 'running',
      }"
      role="status"
      :aria-label="activityLabel"
    >
      <DesktopTaskActivityIcon v-if="activity && activity !== 'idle'" :activity="activity" />
    </span>
  </div>
</template>

<style scoped lang="scss">
.desktop-task-sidebar__section-heading {
  position: relative;
  display: flex;
  height: var(--buddy-task-sidebar-section-header-size, 2rem);
  min-width: 0;
  flex: none;
  align-items: center;
  border-radius: 4px;
  color: var(--buddy-text-secondary);
  margin: 0 var(--buddy-task-sidebar-scrollbar-gutter, 0.5rem);
  transition:
    background-color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing),
    color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);

  &:hover {
    background: var(--buddy-nav-hover);
  }

  &:hover,
  &:focus-within {
    color: var(--buddy-nav-foreground);
  }
}

button {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.desktop-task-sidebar__section-toggle {
  position: relative;
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 0.25rem;
  padding: 0 0.375rem;
  text-align: left;

  .n-icon {
    flex: none;
    font-size: 14px;
  }

  &:focus-visible {
    outline: 1px solid var(--buddy-focus-ring);
    outline-offset: -1px;
  }
}

.desktop-task-sidebar__section-label-text {
  overflow: hidden;
  font-size: var(--buddy-task-sidebar-section-font-size, var(--buddy-sidebar-section-font-size));
  font-weight: var(--buddy-sidebar-section-font-weight);
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.desktop-task-sidebar__section-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--buddy-task-sidebar-action-gap, 0.125rem);
  opacity: 0;
  padding-right: 0.125rem;
  pointer-events: none;
}

.desktop-task-sidebar__section-heading:hover .desktop-task-sidebar__section-actions,
.desktop-task-sidebar__section-heading:has(:focus-visible) .desktop-task-sidebar__section-actions {
  opacity: 1;
  pointer-events: auto;
}

.desktop-task-sidebar__section-activity {
  position: absolute;
  top: 50%;
  right: 0.125rem;
  display: grid;
  width: var(--buddy-task-sidebar-action-size, 1.75rem);
  height: var(--buddy-task-sidebar-action-size, 1.75rem);
  place-items: center;
  transform: translateY(-50%);
  color: var(--buddy-text-muted);
  pointer-events: none;

  &.is-awaiting-answer,
  &.is-awaiting-approval {
    color: var(--buddy-status-warning-text);
  }
}

.desktop-task-sidebar__section-heading:hover .desktop-task-sidebar__section-activity,
.desktop-task-sidebar__section-heading:has(:focus-visible) .desktop-task-sidebar__section-activity {
  opacity: 0;
}

.desktop-task-sidebar__section-add {
  display: grid;
  width: var(--buddy-task-sidebar-action-size, 1.75rem);
  height: var(--buddy-task-sidebar-action-size, 1.75rem);
  place-items: center;
  padding: 0;
  border-radius: var(--buddy-icon-button-radius);
  color: var(--buddy-text-secondary);
  line-height: 1;

  .n-icon {
    display: flex;
    font-size: 16px;
  }

  &:hover {
    background: var(--buddy-nav-hover);
    color: var(--buddy-text-strong);
  }

  &:focus-visible {
    outline: 2px solid var(--buddy-focus-ring);
    outline-offset: -2px;
  }
}
</style>

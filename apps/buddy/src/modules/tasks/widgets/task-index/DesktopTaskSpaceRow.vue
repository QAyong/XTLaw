<script setup lang="ts">
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { DropdownOption } from 'naive-ui'
import type { TaskSidebarActivity } from '../../contracts'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import type { DesktopTaskPinnedDropPosition } from '@/modules/tasks/widgets/task-index/taskPinnedItems'
import type { TaskSpaceMenuAction } from '@/modules/tasks/widgets/task-index/useTaskIndexManagement'
import { useDragDropMonitor, useDroppable } from '@dnd-kit/vue'
import {
  Add16Regular,
  Archive20Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  FolderOpen20Regular,
  MoreHorizontal20Regular,
} from '@vicons/fluent'
import { NDropdown } from 'naive-ui'
import { computed, h, shallowRef, useId, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopOverflowingLabel from '@/modules/tasks/widgets/task-index/DesktopOverflowingLabel.vue'
import { desktopRouteLocations } from '@/shared/navigation/desktopRoutes'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import SkillIcon from '@/shared/ui/icon/SkillIcon.vue'
import DesktopSpaceIcon from '../space/DesktopSpaceIcon.vue'
import DesktopTaskActivityIcon from './DesktopTaskActivityIcon.vue'
import DesktopTaskUnreadIndicator from './DesktopTaskUnreadIndicator.vue'
import { useTaskHistoryDrag } from './useTaskHistoryDrag'

const props = defineProps<{
  dragging?: boolean
  dropPosition?: DesktopTaskPinnedDropPosition
  expanded: boolean
  language: BuddyLocale
  pinMode: 'pin' | 'unpin'
  space: LocalSpace
  reorderable?: boolean
  reorderTarget?: boolean
  activity?: TaskSidebarActivity
  unreadLabel?: string
}>()
const emit = defineEmits<{
  dragEnd: []
  dragOver: [position: DesktopTaskPinnedDropPosition | null]
  dragStart: []
  drop: [position: DesktopTaskPinnedDropPosition]
  menu: [action: TaskSpaceMenuAction]
  moveTask: [taskId: string]
  pin: []
  toggle: []
}>()
const { t } = useBuddyI18n(() => props.language)
const router = useRouter()
const showActivity = computed(() => !props.expanded && !!props.activity && props.activity !== 'idle')
const activityLabel = computed(() => props.activity === 'awaiting_answer'
  ? t('activity.awaitingAnswer')
  : props.activity === 'awaiting_approval'
    ? t('activity.approval')
    : t('run.status.running'))
const pinLabel = computed(() => props.pinMode === 'pin'
  ? t('desktop.tasks.pin')
  : t('desktop.tasks.unpin'))
const menuOptions = computed<DropdownOption[]>(() => [
  {
    icon: () => h(DesktopIcon, { component: FolderOpen20Regular, size: 14 }),
    key: 'open-directory',
    label: t('desktop.tasks.openSpaceWorkingDirectory'),
    show: Boolean(props.space.primaryDirectory),
  },
  {
    icon: () => h(DesktopIcon, { name: props.pinMode === 'pin' ? 'windowPin' : 'pinOff', size: 14 }),
    key: 'pin',
    label: pinLabel.value,
  },
  { key: 'task-management-divider', type: 'divider' },
  {
    icon: () => h(DesktopIcon, { component: SkillIcon, size: 14 }),
    key: 'skills',
    label: t('desktop.skills.manage'),
  },
  {
    icon: () => h(DesktopIcon, { name: 'edit', size: 14 }),
    key: 'edit',
    label: t('common.edit'),
  },
  {
    icon: () => h(DesktopIcon, { component: Archive20Regular, size: 14 }),
    key: 'archive',
    label: t('desktop.archive.archive'),
  },
  {
    icon: () => h(DesktopIcon, { name: 'delete', size: 14 }),
    key: 'delete',
    label: t('common.delete'),
  },
])
const menuThemeOverrides = {
  fontSizeSmall: '13px',
  optionIconPrefixWidthSmall: '28px',
  optionSuffixWidthSmall: '12px',
}

function handleMenuAction(action: string | number): void {
  if (action === 'skills') {
    void router.push(desktopRouteLocations.skills(props.space.id))
    return
  }
  if (action === 'pin') {
    emit('pin')
    return
  }
  if (action === 'new-task' || action === 'open-directory' || action === 'edit' || action === 'archive' || action === 'delete')
    emit('menu', action)
}

// 右键空间行弹出与“更多”相同的菜单；位置单独保存，关闭时才会在原位消失。
const contextMenuOpen = shallowRef(false)
const contextMenuPosition = shallowRef({ x: 0, y: 0 })
function openContextMenu(event: MouseEvent): void {
  contextMenuPosition.value = { x: event.clientX, y: event.clientY }
  contextMenuOpen.value = true
}
function handleContextMenuAction(action: string | number): void {
  contextMenuOpen.value = false
  handleMenuAction(action)
}

const dragId = useId()
const element = useTemplateRef<HTMLElement>('row')
const handle = useTemplateRef<HTMLElement>('handle')
useTaskHistoryDrag({
  id: () => dragId,
  element,
  handle,
  type: 'pinned-space',
  data: () => ({ title: props.space.name }),
  disabled: () => !props.reorderable,
  reorderable: () => !!props.reorderable,
  reorderTarget: () => !!props.reorderTarget,
  start: () => emit('dragStart'),
  end: () => emit('dragEnd'),
  over: position => emit('dragOver', position),
  drop: position => emit('drop', position),
})

// 把无空间任务拖到空间行上松手即移入该空间；置顶区的空间行已用于排序，不接收。
const moveDropId = `move-to:${props.space.id}`
const { isDropTarget: isMoveTarget } = useDroppable({
  id: moveDropId,
  element,
  // dnd-kit 的选项按 MaybeRefOrGetter 解包，函数会被当成 getter 调用，所以要再包一层返回过滤函数。
  accept: () => (source: { type?: unknown, data?: Record<string, unknown> }) => source.type === 'workbench-task' && typeof source.data?.moveTaskId === 'string',
  disabled: () => !!props.reorderTarget,
})
useDragDropMonitor({
  onDragEnd(event) {
    const taskId = event.operation.source?.data?.moveTaskId
    if (!event.canceled && event.operation.target?.id === moveDropId && typeof taskId === 'string')
      emit('moveTask', taskId)
  },
})
</script>

<template>
  <div
    ref="row"
    class="desktop-task-space-row"
    :data-task-space-drop="reorderTarget ? undefined : space.id"
    :class="{
      'is-dragging': dragging,
      'is-drop-after': dropPosition === 'after',
      'is-drop-before': dropPosition === 'before',
      'is-move-target': isMoveTarget,
      'is-reorderable': reorderable,
    }"
    @contextmenu.prevent="openContextMenu"
  >
    <NDropdown
      trigger="manual"
      placement="bottom-start"
      size="small"
      :show="contextMenuOpen"
      :x="contextMenuPosition.x"
      :y="contextMenuPosition.y"
      :options="menuOptions"
      :theme-overrides="menuThemeOverrides"
      @clickoutside="contextMenuOpen = false"
      @select="handleContextMenuAction"
    />
    <button
      ref="handle"
      class="desktop-task-space-row__name"
      type="button"
      :aria-expanded="expanded"
      @click="emit('toggle')"
    >
      <DesktopTaskUnreadIndicator v-if="!expanded && unreadLabel" :label="unreadLabel" />
      <DesktopIcon
        class="desktop-task-space-row__chevron"
        :component="expanded ? ChevronDown16Regular : ChevronRight16Regular"
      />
      <DesktopSpaceIcon
        class="desktop-task-space-row__folder"
        :icon="space.icon"
        :icon-color="space.iconColor"
      />
      <DesktopOverflowingLabel :paused="dragging" :text="space.name" />
    </button>
    <div class="desktop-task-space-row__actions">
      <NDropdown
        trigger="click"
        placement="bottom-start"
        size="small"
        :options="menuOptions"
        :theme-overrides="menuThemeOverrides"
        @select="handleMenuAction"
      >
        <button
          class="desktop-task-space-row__action"
          type="button"
          :aria-label="t('desktop.tasks.moreActions')"
        >
          <DesktopIcon :component="MoreHorizontal20Regular" />
        </button>
      </NDropdown>
      <button
        class="desktop-task-space-row__action"
        type="button"
        :aria-label="t('desktop.tasks.newTask')"
        @click="emit('menu', 'new-task')"
      >
        <DesktopIcon :component="Add16Regular" :size="16" />
      </button>
    </div>
    <span
      v-if="showActivity"
      class="desktop-task-space-row__activity"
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
.desktop-task-space-row {
  position: relative;
  display: flex;
  height: var(--buddy-task-sidebar-row-height);
  min-width: 0;
  align-items: center;
  border-radius: var(--buddy-task-sidebar-state-radius);
  transition: background-color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);

  &:hover {
    background: var(--buddy-nav-hover);
  }

  &.is-reorderable {
    cursor: grab;
  }

  &.is-dragging {
    opacity: 0.48;
  }

  &.is-move-target,
  &[data-task-space-drop][data-content-drop-active] {
    background: var(--buddy-nav-hover);
    outline: 1px solid var(--buddy-accent-solid);
    outline-offset: -1px;
  }

  &.is-drop-before::before,
  &.is-drop-after::after {
    position: absolute;
    z-index: 1;
    right: 0;
    left: 0;
    height: 2px;
    background: var(--buddy-accent-solid);
    content: '';
    pointer-events: none;
  }

  &.is-drop-before::before {
    top: 0;
  }

  &.is-drop-after::after {
    bottom: 0;
  }
}

button {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.desktop-task-space-row__name {
  position: relative;
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 0.25rem;
  color: var(--buddy-text-primary);
  font-size: var(--buddy-sidebar-space-font-size);
  font-weight: var(--buddy-sidebar-space-font-weight);
  line-height: 20px;
  padding: 0 0.375rem;
  text-align: left;

  .desktop-overflow-label {
    flex: 1;
  }

  &:focus-visible {
    border-radius: var(--buddy-task-sidebar-state-radius);
    outline: 1px solid var(--buddy-focus-ring);
    outline-offset: -1px;
  }
}

.desktop-task-space-row__chevron,
.desktop-task-space-row__folder {
  flex: none;
}

.desktop-task-space-row__chevron {
  font-size: 14px;
}

.desktop-task-space-row__folder {
  font-size: 16px;
  margin-right: 0.0625rem;
}

.desktop-task-space-row__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--buddy-task-sidebar-action-gap);
  opacity: 0;
  padding-right: var(--buddy-task-sidebar-action-inset);
  pointer-events: none;
}

.desktop-task-space-row:hover .desktop-task-space-row__actions,
.desktop-task-space-row:has(:focus-visible) .desktop-task-space-row__actions {
  opacity: 1;
  pointer-events: auto;
}

.desktop-task-space-row__activity {
  position: absolute;
  top: 50%;
  right: var(--buddy-task-sidebar-action-inset);
  display: grid;
  width: var(--buddy-task-sidebar-action-size);
  height: var(--buddy-task-sidebar-action-size);
  place-items: center;
  transform: translateY(-50%);
  color: var(--buddy-text-muted);
  pointer-events: none;

  &.is-awaiting-answer,
  &.is-awaiting-approval {
    color: var(--buddy-status-warning-text);
  }
}

.desktop-task-space-row:hover .desktop-task-space-row__activity,
.desktop-task-space-row:has(:focus-visible) .desktop-task-space-row__activity {
  opacity: 0;
}

.desktop-task-space-row__action {
  display: grid;
  width: var(--buddy-task-sidebar-action-size);
  height: var(--buddy-task-sidebar-action-size);
  flex: none;
  place-items: center;
  padding: 0;
  border-radius: var(--buddy-icon-button-radius);
  color: var(--buddy-text-secondary);
  line-height: 1;
  transition:
    background-color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing),
    color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);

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

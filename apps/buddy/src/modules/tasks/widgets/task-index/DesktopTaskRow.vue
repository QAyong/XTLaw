<script setup lang="ts">
import type { LocalTaskMark, LocalTaskMarkState } from '@buddy-shared/conversation/taskMarkApi'
import type { DropdownOption } from 'naive-ui'
import type { TaskSidebarActivity } from '../../contracts'

import type { BuddyLocale } from '@/i18n/buddyI18n'
import type { DesktopTaskPinnedDropPosition } from '@/modules/tasks/widgets/task-index/taskPinnedItems'
import type { ContentDragMove, PinnedInsertion, TaskSpaceDrop } from '@/platform/desktop/contentWindowDrop'
import { Archive20Regular, MoreHorizontal20Regular } from '@vicons/fluent'
import { NDropdown, NTooltip } from 'naive-ui'
import { computed, h, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { useTaskWindowActions } from '@/modules/tasks/taskWindowActions'
import DesktopOverflowingLabel from '@/modules/tasks/widgets/task-index/DesktopOverflowingLabel.vue'
import { contentWindows } from '@/platform/desktop/contentWindows'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { DetachWindowIcon, ReturnToMainWindowIcon } from '@/shared/ui/icon/windowTransferIcons'
import DesktopRingSpinner from '@/shared/ui/loading/DesktopRingSpinner.vue'
import { useTaskTitleDrag } from '@/workbench/browser/useTaskTitleDrag'
import DesktopTaskActivityIcon from './DesktopTaskActivityIcon.vue'
import DesktopTaskMarkSwatch from './DesktopTaskMarkSwatch.vue'
import { formatTaskRelativeTime } from './taskRelativeTime'
import { useTaskHistoryDrag } from './useTaskHistoryDrag'
import { useTaskMenuActions } from './useTaskMenuActions'

const props = withDefaults(defineProps<{
  taskId: string
  active: boolean
  loading?: boolean
  archiveBusy?: boolean
  marks: readonly LocalTaskMark[]
  markState?: LocalTaskMarkState
  marksBusy: boolean
  activity: TaskSidebarActivity
  moveToSpaceAvailable?: boolean
  dragging?: boolean
  dropPosition?: DesktopTaskPinnedDropPosition
  language: BuddyLocale
  now: number
  occurredAt: string
  pinMode?: 'pin' | 'unpin'
  spaceTask?: boolean
  reorderable?: boolean
  reorderTarget?: boolean
  pinnedInsertion?: PinnedInsertion
  taskSpaceDrop?: TaskSpaceDrop
  title: string
}>(), {
  moveToSpaceAvailable: undefined,
})

const emit = defineEmits<{
  delete: []
  archive: []
  assignMark: [markId: string]
  clearMarks: []
  setRead: [read: boolean]
  manageMarks: []
  moveToSpace: []
  dragEnd: []
  dragOver: [position: DesktopTaskPinnedDropPosition | null]
  dragStart: []
  drop: [position: DesktopTaskPinnedDropPosition]
  open: []
  pin: []
  rename: []
}>()

const { t } = useBuddyI18n(() => props.language)
const taskWindows = useTaskWindowActions()
const resource = computed(() => ({ scheme: 'task', id: props.taskId, data: {} }))
const location = computed(() => taskWindows?.locate(resource.value))
const detached = computed(() => location.value?.windowId)
const moveWindow = computed<ContentDragMove | undefined>(() => {
  const task = resource.value
  return taskWindows ? (target, zone) => taskWindows.move({ resource: task }, target, zone) : undefined
})
const relativeTimeLabel = computed(() => (
  formatTaskRelativeTime(props.occurredAt, props.now, props.language)
))
const moveToSpaceByDrag = computed(() => props.moveToSpaceAvailable && !props.reorderable)
const { pointerDown, dragStart, startPointer, native: nativeHistoryDrag } = useTaskTitleDrag(
  () => moveWindow.value,
  () => props.title,
  () => {
    const source = location.value?.source
    return source && 'viewId' in source ? source.viewId : ''
  },
  findTaskPreviewElement,
  {
    get pinnedInsertion() { return props.pinnedInsertion },
    get subtitle() { return relativeTimeLabel.value },
    taskSpaceDrop: hit => moveToSpaceByDrag.value ? props.taskSpaceDrop?.(hit) ?? null : null,
  },
)
// Leave the dnd-kit space drop available when the desktop does not capture the pointer.
const useNativeHistoryDrag = computed(() => !moveToSpaceByDrag.value && nativeHistoryDrag.value)

function findTaskPreviewElement() {
  const source = location.value?.source
  if (!source || !('viewId' in source))
    return null
  const selector = `.workbench__view[data-view-id="${CSS.escape(source.viewId)}"][data-resource-id="${CSS.escape(props.taskId)}"]`
  const inMain = document.querySelector<HTMLElement>(selector)
  if (inMain)
    return inMain
  for (const entry of contentWindows.windows.value) {
    const found = entry.root.querySelector<HTMLElement>(selector)
    if (found)
      return found
  }
  return null
}
const opening = shallowRef(false)
watch(() => props.loading, (loading, _, cleanup) => {
  opening.value = false
  if (loading) {
    const timer = setTimeout(() => opening.value = true, 200)
    cleanup(() => clearTimeout(timer))
  }
}, { immediate: true })
const activityLabel = computed(() => props.activity === 'awaiting_answer'
  ? t('activity.awaitingAnswer')
  : props.activity === 'awaiting_approval'
    ? t('activity.approval')
    : t('run.status.running'))
const pinLabel = computed(() => props.pinMode === 'pin'
  ? t('desktop.tasks.pin')
  : t('desktop.tasks.unpin'))
const marker = computed(() => props.marks.find(mark => mark.id === props.markState?.markId)
  ?? (props.markState?.unread ? { name: t('desktop.marks.unread'), description: t('desktop.marks.unreadDescription'), color: 'var(--buddy-accent-solid)' } : null))
const { actions: taskActions, select: selectTaskAction } = useTaskMenuActions({
  task: () => props,
  language: () => props.language,
  assignMark: (_, markId) => emit('assignMark', markId),
  clearMarks: () => emit('clearMarks'),
  setRead: (_, read) => emit('setRead', read),
  manageMarks: () => emit('manageMarks'),
  moveToSpaceAvailable: () => props.moveToSpaceAvailable,
  moveToSpace: () => emit('moveToSpace'),
})
const actions = computed<DropdownOption[]>(() => [
  ...taskActions.value,
  {
    icon: () => h(DesktopIcon, { name: props.pinMode === 'pin' ? 'windowPin' : 'pinOff' }),
    key: 'pin',
    label: pinLabel.value,
    show: props.pinMode !== undefined,
  },
  ...(taskWindows
    ? [{
        key: 'move-window',
        label: t(detached.value ? 'desktop.tasks.returnToMain' : 'desktop.tasks.moveToWindow'),
        icon: () => h(DesktopIcon, { 'aria-hidden': true, 'component': detached.value ? ReturnToMainWindowIcon : DetachWindowIcon }),
      }]
    : []),
  { icon: () => h(DesktopIcon, { name: 'edit' }), key: 'rename', label: t('desktop.tasks.renameTask') },
  { icon: () => h(DesktopIcon, { component: Archive20Regular }), key: 'archive', label: t('desktop.archive.archive'), disabled: props.archiveBusy },
  { type: 'divider', key: 'delete-divider' },
  { icon: () => h(DesktopIcon, { name: 'delete', class: 'text-danger' }), key: 'delete', label: () => h('span', { class: 'text-danger' }, t('desktop.archive.permanentDelete')) },
])

function handleAction(action: string | number) {
  if (action === 'move-window') {
    void moveWindow.value?.(detached.value ? 'main' : null, {})
    return
  }
  selectTaskAction(action)
  if (action === 'rename')
    emit('rename')
  if (action === 'pin')
    emit('pin')
  if (action === 'delete')
    emit('delete')
  if (action === 'archive')
    emit('archive')
}

// 右键行弹出与“更多”相同的菜单，位置跟随鼠标。
// 位置单独保存：关闭时保留最后的坐标，菜单才会在原位消失，而不是飞到左上角。
const contextMenuOpen = shallowRef(false)
const contextMenuPosition = shallowRef({ x: 0, y: 0 })
function openContextMenu(event: MouseEvent) {
  contextMenuPosition.value = { x: event.clientX, y: event.clientY }
  contextMenuOpen.value = true
}
function closeContextMenu() {
  contextMenuOpen.value = false
}
function handleContextAction(action: string | number) {
  handleAction(action)
  closeContextMenu()
}

const dragId = useId()
const element = useTemplateRef<HTMLElement>('row')
const handle = useTemplateRef<HTMLElement>('handle')
useTaskHistoryDrag({
  id: () => dragId,
  element,
  handle,
  type: 'workbench-task',
  data: () => ({
    title: props.title,
    resource: resource.value,
    // 置顶区的任务拖拽用于排序，不参与“拖入空间”。
    moveTaskId: moveToSpaceByDrag.value ? props.taskId : null,
    startPointer: moveToSpaceByDrag.value ? undefined : startPointer,
  }),
  keyboardOnly: () => useNativeHistoryDrag.value,
  reorderable: () => !!props.reorderable,
  reorderTarget: () => !!props.reorderTarget,
  start: () => emit('dragStart'),
  end: () => emit('dragEnd'),
  over: position => emit('dragOver', position),
  drop: position => emit('drop', position),
})
</script>

<template>
  <div
    ref="row"
    class="desktop-task-row"
    :data-task-id="taskId"
    :class="{
      'is-active': active,
      'is-dragging': dragging,
      'is-drop-after': dropPosition === 'after',
      'is-drop-before': dropPosition === 'before',
      'is-space-task': spaceTask,
      'is-reorderable': reorderable,
    }"
    @contextmenu.prevent="openContextMenu"
  >
    <NDropdown
      class="buddy-spaced-submenus"
      trigger="manual"
      placement="bottom-start"
      :show="contextMenuOpen"
      :x="contextMenuPosition.x"
      :y="contextMenuPosition.y"
      :options="actions"
      @clickoutside="closeContextMenu"
      @select="handleContextAction"
    />
    <div
      class="desktop-task-row__surface"
      :class="{ 'is-active': active, 'is-space': spaceTask }"
    >
      <span class="desktop-task-row__mark" :data-mark-id="markState?.markId ?? (markState?.unread ? 'system:unread' : undefined)">
        <NTooltip v-if="marker" placement="right">
          <template #trigger>
            <span role="img" :aria-label="marker.name"><DesktopTaskMarkSwatch :color="marker.color" compact /></span>
          </template>
          <div class="desktop-task-row__mark-tooltip">
            <strong>{{ marker.name }}</strong>
            <p v-if="marker.description">{{ marker.description }}</p>
          </div>
        </NTooltip>
        <DesktopTaskMarkSwatch v-else compact />
      </span>
      <button
        ref="handle"
        :draggable="useNativeHistoryDrag"
        class="desktop-task-sidebar__task"
        :class="{ 'is-active': active }"
        type="button"
        :aria-busy="loading || undefined"
        @pointerdown.capture="pointerDown"
        @dragstart="useNativeHistoryDrag ? dragStart($event) : $event.preventDefault()"
        @click="emit('open')"
      >
        <span v-if="opening" class="desktop-task-row__opening" aria-hidden="true"><DesktopRingSpinner /></span>
        <DesktopOverflowingLabel :paused="dragging" :text="title" />
      </button>
      <div class="desktop-task-row__trailing">
        <time
          v-if="activity === 'idle'"
          class="desktop-task-row__relative-time"
          :datetime="occurredAt"
        >{{ relativeTimeLabel }}</time>
        <span
          v-else
          class="desktop-task-row__activity"
          :class="{
            'is-awaiting-answer': activity === 'awaiting_answer',
            'is-awaiting-approval': activity === 'awaiting_approval',
            'is-running': activity === 'running',
          }"
          role="status"
          :aria-label="activityLabel"
        >
          <DesktopTaskActivityIcon :activity="activity" />
        </span>
        <div class="desktop-task-row__actions">
          <NDropdown class="buddy-spaced-submenus" trigger="click" placement="bottom-start" :options="actions" @select="handleAction">
            <button
              class="desktop-task-sidebar__more"
              type="button"
              :aria-label="t('desktop.tasks.moreActions')"
            >
              <DesktopIcon :component="MoreHorizontal20Regular" />
            </button>
          </NDropdown>
          <button
            class="desktop-task-sidebar__more desktop-task-sidebar__archive"
            type="button"
            :aria-label="t('desktop.archive.archive')"
            :aria-busy="archiveBusy || undefined"
            :disabled="archiveBusy"
            @click="emit('archive')"
          >
            <DesktopRingSpinner v-if="archiveBusy" />
            <DesktopIcon v-else :component="Archive20Regular" :size="16" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.desktop-task-row {
  position: relative;
  height: var(--buddy-task-sidebar-row-size, 2.5rem);
  min-width: 0;
  padding-right: var(--buddy-task-sidebar-scrollbar-gutter, 0);
  padding-bottom: calc(var(--buddy-task-sidebar-row-size, 2.5rem) - var(--buddy-task-sidebar-row-height, 2.25rem));
  padding-left: var(--buddy-task-sidebar-scrollbar-gutter, 0);

  &.is-space-task {
    padding-left: 1.75rem;
  }

  &.is-reorderable {
    cursor: grab;
  }

  &.is-dragging {
    opacity: 0.48;
  }

  &.is-drop-before::before,
  &.is-drop-after::after {
    position: absolute;
    z-index: 1;
    right: var(--buddy-task-sidebar-scrollbar-gutter, 0);
    left: var(--buddy-task-sidebar-scrollbar-gutter, 0);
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

.desktop-task-row__surface {
  position: relative;
  display: flex;
  height: 100%;
  min-width: 0;
  align-items: center;
  padding-left: 6px;
  border-radius: var(--buddy-task-sidebar-state-radius, 8px);
  color: var(--buddy-text-primary);
  transition: background-color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);

  &:hover,
  &:focus-within {
    background: var(--buddy-state-hover);
  }

  &.is-active {
    background: var(--buddy-nav-selected);
  }

  &.is-active:hover {
    background: var(--buddy-nav-pressed);
  }

}

button {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.desktop-task-row__mark {
  display: grid;
  width: 3px;
  flex: none;
  place-items: center;
  line-height: 0;
}

.desktop-task-row__mark-tooltip {
  max-width: 260px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;

  p { margin: 4px 0 0; font-size: 12px; }
}

.desktop-task-sidebar__task {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  color: var(--buddy-text-primary);
  font-size: var(--buddy-task-sidebar-item-font-size, var(--buddy-sidebar-item-font-size));
  font-weight: var(--buddy-sidebar-item-font-weight);
  line-height: 20px;
  padding: 0 0.5rem 0 4px;
  text-align: left;

  .desktop-overflow-label {
    flex: 1;
  }

  &.is-active {
    color: var(--buddy-nav-foreground);
  }

  &:focus-visible {
    border-radius: 6px;
    outline: 2px solid var(--buddy-focus-ring);
    outline-offset: -2px;
  }
}

.desktop-task-sidebar__more {
  display: grid;
  width: var(--buddy-task-sidebar-action-size, 1.75rem);
  height: var(--buddy-task-sidebar-action-size, 1.75rem);
  flex: none;
  place-items: center;
  padding: 0;
  border-radius: var(--buddy-icon-button-radius);
  color: var(--buddy-text-muted);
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

.desktop-task-row__trailing {
  display: grid;
  width: calc(2 * var(--buddy-task-sidebar-action-size, 1.75rem) + var(--buddy-task-sidebar-action-gap, 0.125rem) + var(--buddy-task-sidebar-action-inset, 0.25rem));
  flex: none;
  align-items: center;
  padding-right: var(--buddy-task-sidebar-action-inset, 0.25rem);
}

.desktop-task-row__relative-time,
.desktop-task-row__activity,
.desktop-task-row__actions {
  grid-area: 1 / 1;
  justify-self: end;
}

.desktop-task-sidebar__archive {
  color: var(--buddy-text-muted);

  &:hover {
    color: var(--buddy-text-strong);
  }

  &:disabled {
    cursor: progress;
    opacity: 0.65;
  }
}

.desktop-task-row__opening {
  display: flex;
  flex: none;
  align-items: center;
  margin-right: 6px;
}

.desktop-task-row__activity {
  display: grid;
  width: var(--buddy-task-sidebar-action-size, 1.75rem);
  height: var(--buddy-task-sidebar-action-size, 1.75rem);
  place-items: center;
  pointer-events: none;

  .n-icon {
    font-size: 16px;
  }

  &.is-running {
    color: var(--buddy-text-muted);
  }

  &.is-awaiting-answer,
  &.is-awaiting-approval {
    color: var(--buddy-status-warning-text);
  }
}

.desktop-task-row__relative-time {
  max-width: 100%;
  overflow: hidden;
  color: var(--buddy-text-muted);
  font-size: 0.75rem;
  line-height: 1;
  pointer-events: none;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.desktop-task-row__actions {
  display: flex;
  align-items: center;
  gap: var(--buddy-task-sidebar-action-gap, 0.125rem);
  opacity: 0;
  pointer-events: none;
}

.desktop-task-row:hover .desktop-task-row__relative-time,
.desktop-task-row:has(:focus-visible) .desktop-task-row__relative-time,
.desktop-task-row:hover .desktop-task-row__activity,
.desktop-task-row:has(:focus-visible) .desktop-task-row__activity {
  opacity: 0;
}

.desktop-task-row:hover .desktop-task-row__actions,
.desktop-task-row:has(:focus-visible) .desktop-task-row__actions {
  opacity: 1;
  pointer-events: auto;
}
</style>

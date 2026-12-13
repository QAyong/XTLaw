<script setup lang="ts">
import type { WorkbenchView } from '../common/workbench'
import type { ContentDragMove } from '@/platform/desktop/contentWindowDrop'
import { useDraggable } from '@dnd-kit/vue'
import { computed, inject, useTemplateRef } from 'vue'
import { useTaskTitleDrag } from './useTaskTitleDrag'
import { workbenchKey } from './workbenchContext'

const props = defineProps<{
  view: WorkbenchView
  detached?: boolean
  moveWindow?: ContentDragMove
}>()
const workbench = inject(workbenchKey, null)
const element = useTemplateRef<HTMLElement>('element')
const previewElement = () => element.value?.closest<HTMLElement>('.workbench__view') ?? null
const { pointerDown, dragStart, startPointer, native: useNativeDrag } = useTaskTitleDrag(() => props.moveWindow, () => props.view.title, () => props.view.id, previewElement, {
  reuseWindow() {
    const id = element.value?.closest<HTMLElement>('[data-content-window-id]')?.dataset.contentWindowId
    return !!id && workbench?.controller.windowRoot(id)?.kind === 'pane'
  },
})

const draggableElement = computed(() => props.detached || useNativeDrag.value ? null : element.value)
const { isDragging } = useDraggable({
  disabled: () => Boolean(props.detached || useNativeDrag.value),
  id: () => props.view.id,
  type: 'workbench-task',
  element: draggableElement,
  data: () => ({ startPointer, resource: props.view.resource, title: props.view.title }),
})
</script>

<template>
  <strong
    ref="element"
    :draggable="useNativeDrag"
    class="workbench-pane-title"
    :class="{ 'is-dragging': isDragging }"
    @pointerdown.capture="pointerDown"
    @dragstart="dragStart"
  ><span class="min-w-0 truncate pointer-events-none">{{ view.title }}</span></strong>
</template>

<style scoped>
.workbench-pane-title {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  align-items: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}

.workbench-pane-title:active,
.workbench-pane-title.is-dragging {
  cursor: grabbing;
}
</style>

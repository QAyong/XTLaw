<script setup lang="ts">
import type { ChangeFilePresentation } from './changeContextPresentation'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { onMounted, useTemplateRef } from 'vue'
import DesktopChangeFileBlock from './DesktopChangeFileBlock.vue'
import { useChangeFileViewport } from './useChangeFileViewport'

defineProps<{
  files: readonly ChangeFilePresentation[]
  collapsedFiles: ReadonlySet<string>
  language: BuddyLocale
  wrap: boolean
  sideBySide: boolean
}>()
defineEmits<{ toggle: [fileId: string] }>()
const scrollTop = defineModel<number>('scrollTop', { required: true })
const root = useTemplateRef<HTMLElement>('root')
onMounted(() => {
  if (root.value)
    root.value.scrollTop = scrollTop.value
})
const observe = useChangeFileViewport(root)

function reveal(id: string) {
  const element = [...root.value?.querySelectorAll<HTMLElement>('[data-change-id]') ?? []].find(item => item.dataset.changeId === id)
  element?.scrollIntoView({ block: 'start' })
}
defineExpose({ reveal })
</script>

<template>
  <div ref="root" class="context-change-list" @scroll.passive="scrollTop = root?.scrollTop ?? 0">
    <DesktopChangeFileBlock v-for="file in files" :key="file.id" :file="file" :language="language" :collapsed="collapsedFiles.has(file.id)" :observe="observe" :wrap="wrap" :side-by-side="sideBySide" @toggle="$emit('toggle', file.id)" />
  </div>
</template>

<style scoped>
.context-change-list {
  display: flex;
  width: 100%;
  height: 100%;
  flex-direction: column;
  gap: 12px;
  overflow: auto;
  padding: 12px;
  scroll-padding-block: 12px;
}
</style>

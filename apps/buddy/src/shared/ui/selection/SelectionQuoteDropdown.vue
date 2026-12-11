<script setup lang="ts">
import type { DropdownOption } from 'naive-ui'
import { NDropdown } from 'naive-ui'

defineProps<{
  show: boolean
  position: { x: number, y: number }
  options: DropdownOption[]
  label: string
  compact?: boolean
  to?: HTMLElement
  marker?: { 'data-content-popup': string }
}>()
const emit = defineEmits<{
  'select': [key: string | number]
  'clickoutside': [event: MouseEvent]
  'update:show': [show: boolean]
}>()
</script>

<template>
  <NDropdown
    trigger="manual" placement="bottom-start" size="small"
    :to="to" :show="show" :x="position.x" :y="position.y" :options="options"
    :menu-props="() => ({ ...marker, 'class': compact ? 'buddy-selection-menu buddy-selection-menu--compact' : 'buddy-selection-menu', 'role': 'menu', 'aria-label': label })"
    :node-props="() => ({ role: 'menuitem' })"
    @select="emit('select', $event)" @clickoutside="emit('clickoutside', $event)" @update:show="emit('update:show', $event)"
  />
</template>

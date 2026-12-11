<script setup lang="ts">
import { MoreHorizontal20Regular } from '@vicons/fluent'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
</script>

<template>
  <button aria-haspopup="menu" class="workbench-pane-actions" type="button" data-testid="pane-layout-menu">
    <DesktopIcon :component="MoreHorizontal20Regular" />
  </button>
</template>

<style scoped>
.workbench-pane-actions { display: grid; place-items: center; width: 2rem; height: 2rem; border: 0; border-radius: var(--buddy-icon-button-radius); color: var(--buddy-text-primary); background: transparent; cursor: pointer; }
.workbench-pane-actions:hover { background: var(--buddy-state-hover); }
.workbench-pane-actions:focus-visible { outline: 2px solid var(--buddy-focus-ring); outline-offset: -2px; }
</style>

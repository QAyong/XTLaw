<script setup lang="ts">
import type { WorkbenchView } from '../common/workbench'
import { computed, inject, useTemplateRef } from 'vue'
import WorkbenchUiScope from '@/shared/ui/contributions/WorkbenchUiScope.vue'
import { useWorkbench } from './workbenchContext'
import WorkbenchViewBoundary from './WorkbenchViewBoundary.vue'
import { workbenchWindowTargetKey } from './workbenchWindowTarget'

defineSlots<{ default: (props: { view: WorkbenchView, visible: boolean }) => unknown }>()
const { controller, revision, labels, viewTarget, viewVisible } = useWorkbench()
const windowTarget = inject(workbenchWindowTargetKey, () => null)
const parking = useTemplateRef<HTMLElement>('parking')
const views = computed(() => {
  void revision.value
  return controller.renderedViews
})
</script>

<template>
  <div ref="parking" hidden />
  <template v-if="parking">
    <Teleport v-for="view in views" :key="view.id" defer :to="viewTarget(view.id) ?? parking">
      <section :id="`workbench-view-${view.id}`" class="workbench__view" role="region" :aria-label="view.title" :data-view-id="view.id" :data-resource-id="view.resource.id" :data-resource-branch-id="view.resource.scheme === 'task' ? view.resource.data.branchId : undefined">
        <WorkbenchUiScope :instance-id="view.mountInstanceId ?? controller.navigation.find(view.id)?.paneId ?? controller.owner(view.id)?.id">
          <WorkbenchViewBoundary @error="controller.navigation.fail(view.id)">
            <slot v-if="controller.registry.views.has(view.type)" :view="view" :visible="!!windowTarget(view.id) || viewVisible(view.id)" />
            <div v-else class="workbench__missing">
              <p>{{ labels.missing }}</p><code>{{ view.type }}</code>
            </div>
          </WorkbenchViewBoundary>
        </WorkbenchUiScope>
      </section>
    </Teleport>
  </template>
</template>

<style scoped>
.workbench__view { display: flex; flex: 1; flex-direction: column; width: 100%; height: 100%; min-height: 0; min-width: 0; overflow: hidden; }
.workbench__missing { margin: auto; padding: 24px; color: var(--buddy-text-secondary); text-align: center; }
</style>

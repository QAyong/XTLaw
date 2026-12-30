<script setup lang="ts">
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { ArrowUndo20Regular } from '@vicons/fluent'
import { NAlert, NButton, NEmpty } from 'naive-ui'
import { computed, shallowRef } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { resolveLocalChatErrorMessage } from '@/shared/lib/localChatError'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import DesktopSpaceIcon from '../space/DesktopSpaceIcon.vue'

const props = defineProps<{
  spaces: readonly LocalSpace[]
  language: BuddyLocale
  restoreSpace: (spaceId: string) => Promise<boolean>
}>()
const { t } = useBuddyI18n(() => props.language)
const busyId = shallowRef<string | null>(null)
const error = shallowRef<string | null>(null)
const dateFormat = computed(() => new Intl.DateTimeFormat(props.language, { dateStyle: 'medium', timeStyle: 'short' }))

const archivedSpaces = computed(() => props.spaces
  .filter(space => space.archivedAt && space.revokedAt === null)
  .map((space) => {
    const directory = space.primaryDirectory?.root ?? space.workspaceDirectory?.root ?? null
    return {
      space,
      directory,
      date: dateFormat.value.format(new Date(space.archivedAt!)),
    }
  })
  .sort((left, right) => (right.space.archivedAt ?? '').localeCompare(left.space.archivedAt ?? '') || left.space.name.localeCompare(right.space.name, props.language)))

async function restore(space: LocalSpace) {
  if (busyId.value)
    return
  busyId.value = space.id
  error.value = null
  try {
    if (!await props.restoreSpace(space.id))
      error.value = t('desktop.command.failed')
  }
  catch (cause) {
    error.value = resolveLocalChatErrorMessage(cause, props.language)
  }
  finally {
    busyId.value = null
  }
}
</script>

<template>
  <section class="desktop-space-archive-panel min-w-0 flex flex-col gap-4 [container-type:inline-size]" :aria-busy="busyId !== null" data-testid="space-archive-panel">
    <NAlert v-if="error" type="error" :show-icon="false" closable @close="error = null">
      {{ error }}
    </NAlert>
    <NEmpty v-if="!archivedSpaces.length" class="py-12" :description="t('desktop.archive.emptySpaces')" />
    <ul v-else class="m-0 flex list-none flex-col gap-2 p-0">
      <li v-for="{ space, date, directory } in archivedSpaces" :key="space.id" :data-archived-space-id="space.id" class="desktop-space-archive-panel__row min-w-0 border border-border rounded-control border-solid bg-surface px-4 py-3">
        <div class="min-w-0 flex flex-col gap-1">
          <div class="min-w-0 flex items-center gap-2">
            <DesktopSpaceIcon :icon="space.icon" :icon-color="space.iconColor" :size="16" class="shrink-0" />
            <span class="min-w-0 break-words text-sm font-medium leading-6 text-fg">{{ space.name }}</span>
          </div>
          <p v-if="directory" class="m-0 truncate text-xs leading-relaxed text-muted" :title="directory">
            {{ directory }}
          </p>
          <time class="text-xs leading-relaxed text-muted" :datetime="space.archivedAt ?? undefined">{{ date }}</time>
        </div>
        <div class="flex items-center justify-end">
          <NButton size="small" quaternary :disabled="busyId !== null" :loading="busyId === space.id" :aria-label="t('desktop.tasks.restoreSpace')" @click="restore(space)">
            <template #icon>
              <DesktopIcon :component="ArrowUndo20Regular" :size="16" />
            </template>
            {{ t('desktop.tasks.restoreSpace') }}
          </NButton>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped lang="scss">
.desktop-space-archive-panel__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.75rem;

  @container (max-width: 320px) {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.25rem;
  }
}
</style>

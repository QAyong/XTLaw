<script setup lang="ts">
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { getActiveSpaceDirectories, isSpaceWorkspaceDirectoryId } from '@buddy-shared/spaces/spaceApi'
import { NModal, NScrollbar } from 'naive-ui'
import { computed, useId } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopSpaceIcon from '../space/DesktopSpaceIcon.vue'

const props = defineProps<{
  spaces: readonly LocalSpace[]
  language: BuddyLocale
  overlayTarget?: HTMLElement
}>()
const emit = defineEmits<{ select: [spaceId: string, directoryId: string] }>()
const show = defineModel<boolean>('show', { required: true })
const { t } = useBuddyI18n(() => props.language)

const pickerId = useId()
const groups = computed(() => props.spaces.flatMap((space) => {
  const directories = getActiveSpaceDirectories(space)
  if (!directories.length)
    return []
  const sections = Object.groupBy(directories, ({ id }) => {
    if (isSpaceWorkspaceDirectoryId(id))
      return 'workspace'
    return id === space.primaryDirectory?.id ? 'primary' : 'additional'
  })
  return [{ id: `${pickerId}-${space.id}`, space, sections }]
}))

function segments(root: string) {
  return root.split(root.startsWith('/') ? /(?<=\/)/ : /(?<=[\\/])/)
}

function select(spaceId: string, directoryId: string) {
  emit('select', spaceId, directoryId)
  show.value = false
}
</script>

<template>
  <NModal
    v-model:show="show"
    :to="overlayTarget"
    preset="card"
    :aria-labelledby="pickerId"
    :style="{ width: 'min(540px, calc(100vw - 2rem))' }"
    :content-style="{ padding: '0 8px 20px 20px' }"
  >
    <template #header>
      <span :id="pickerId">{{ t('desktop.tasks.selectSpaceDirectory') }}</span>
    </template>
    <NScrollbar
      class="desktop-file-space-picker max-h-[min(560px,_72vh)]"
      container-class="overscroll-contain"
      content-class="grid grid-cols-1 gap-3 pr-3"
      data-testid="file-space-picker"
    >
      <fieldset v-for="{ id, space, sections } in groups" :key="space.id">
        <legend :id="id">
          <DesktopSpaceIcon :icon="space.icon" :icon-color="space.iconColor" :size="20" />
          {{ space.name }}
        </legend>
        <div v-for="(directories, kind) in sections" :key="kind" class="desktop-file-space-picker__section">
          <span v-if="kind !== 'workspace'" :id="`${id}-${kind}`" :class="{ 'is-primary': kind === 'primary' }">
            {{ t(kind === 'primary' ? 'desktop.context.directoryPrimary' : 'desktop.context.directoryAdditional') }}
          </span>
          <div>
            <button
              v-for="directory in directories"
              :key="directory.id"
              class="desktop-file-space-picker__space"
              type="button"
              :aria-labelledby="[id, kind === 'workspace' ? null : `${id}-${kind}`, `${id}-path-${directory.id}`].filter(Boolean).join(' ')"
              @click="select(space.id, directory.id)"
            >
              <span :id="`${id}-path-${directory.id}`" class="desktop-file-space-picker__directory">
                <template v-if="kind === 'workspace'">{{ t('desktop.context.defaultFolder') }}</template>
                <span v-for="(segment, index) in segments(directory.root)" v-else :key="index">{{ segment }}</span>
              </span>
            </button>
          </div>
        </div>
      </fieldset>
      <div v-if="!groups.length" class="desktop-file-space-picker__empty">
        {{ t('desktop.context.noFileDirectories') }}
      </div>
    </NScrollbar>
  </NModal>
</template>

<style scoped>
fieldset {
  min-width: 0;
  margin: 0;
  padding: 3px 8px 7px;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: var(--buddy-composer-control-radius);
}

legend {
  display: flex;
  align-items: center;
  gap: 7px;
  max-width: 100%;
  padding: 0 8px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.desktop-file-space-picker__section {
  display: grid;
  grid-template-columns: clamp(62px, 22%, 76px) minmax(0, 1fr);
  color: var(--buddy-text-secondary);
}

.desktop-file-space-picker__section + .desktop-file-space-picker__section {
  border-top: 1px solid var(--buddy-border-subtle);
}

.desktop-file-space-picker__section > span {
  padding: 10px 0 0 2px;
  font-size: 13px;
  line-height: 22px;
}

.desktop-file-space-picker__section > div:only-child {
  grid-column: 1 / -1;
}

.is-primary {
  color: var(--buddy-accent-text);
}

.desktop-file-space-picker__space {
  display: block;
  width: 100%;
  border: 0;
  border-radius: var(--buddy-icon-button-radius);
  background: transparent;
  padding: 0.625rem 0.75rem;
  color: var(--buddy-text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.desktop-file-space-picker__space:hover {
  background: var(--buddy-state-hover);
}

.desktop-file-space-picker__space:focus-visible {
  outline: 2px solid var(--buddy-focus-ring);
  outline-offset: -2px;
}

.desktop-file-space-picker__directory {
  display: block;
  color: var(--buddy-text-secondary);
  font: 14px/22px monospace;
  white-space: pre-wrap;
}

.desktop-file-space-picker__directory > span {
  display: inline-block;
  max-width: 100%;
  vertical-align: top;
  overflow-wrap: anywhere;
}

.desktop-file-space-picker__directory > span:last-child {
  color: var(--buddy-text-strong);
  font-weight: 600;
}

.desktop-file-space-picker__empty {
  padding: 1rem 0.75rem;
  color: var(--buddy-text-secondary);
}
</style>

<script setup lang="ts">
import type { LocalModelSnapshot } from '@buddy-shared/providers/providerApi'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { ArrowSync20Regular, FolderOpen20Regular } from '@vicons/fluent'
import { NButton, NSwitch } from 'naive-ui'
import { computed, useId } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'

const props = defineProps<{
  autoSync: boolean | undefined
  language: BuddyLocale
  refreshing: boolean
  saving: boolean
  snapshot: LocalModelSnapshot | null
}>()
const emit = defineEmits<{
  'openDirectory': []
  'refresh': []
  'update:autoSync': [enabled: boolean]
}>()
const { t } = useBuddyI18n(() => props.language)
const labelId = useId()
const hintId = useId()
const summary = computed(() => {
  const snapshot = props.snapshot
  if (!snapshot)
    return null
  const format = new Intl.NumberFormat(props.language)
  return t('desktop.providers.snapshotSummary', {
    models: format.format(snapshot.modelCount),
    providers: format.format(snapshot.providerCount),
  })
})
const syncing = computed(() => props.refreshing || !!props.snapshot?.refreshing)
const switchDisabled = computed(() => props.saving || props.autoSync === undefined)
const updatedAt = computed(() => formatDate(props.snapshot?.updatedAt))
const checkedAt = computed(() => formatDate(
  props.snapshot?.lastAttemptAt ?? props.snapshot?.checkedAt,
))

function formatDate(value: string | null | undefined) {
  if (!value)
    return t('desktop.providers.snapshotUnknownTime')
  return new Intl.DateTimeFormat(props.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}
</script>

<template>
  <section class="desktop-model-snapshot-section" data-settings-target="models.snapshot">
    <h2 class="desktop-model-snapshot-section__title">
      {{ t('desktop.providers.modelSnapshot') }}
    </h2>
    <div class="desktop-model-snapshot-status">
      <div class="desktop-model-snapshot-status__main">
        <div class="desktop-model-snapshot-status__copy">
          <span v-if="summary">
            <a class="desktop-model-snapshot-status__source" href="https://models.dev" target="_blank" rel="noopener noreferrer">Models.dev</a>
            ·
            {{ summary }}
          </span>
          <span v-else>{{ t('desktop.providers.snapshotUnavailable') }}</span>
          <span v-if="syncing" role="status">
            {{ t('desktop.providers.snapshotSyncing') }}
          </span>
          <span v-if="snapshot">
            {{ t('desktop.providers.snapshotUpdatedAt', { updatedAt }) }}
          </span>
          <span v-if="snapshot?.checkedAt || snapshot?.lastAttemptAt">
            {{ t('desktop.providers.snapshotCheckedAt', { checkedAt }) }}
          </span>
          <span v-if="snapshot?.errorCount" class="desktop-model-snapshot-status__warning" role="status">
            {{ t('desktop.providers.snapshotRefreshPartial') }}
          </span>
        </div>
        <div class="desktop-model-snapshot-status__actions">
          <NButton size="small" @click="emit('openDirectory')">
            <template #icon>
              <DesktopIcon :component="FolderOpen20Regular" />
            </template>
            {{ t('desktop.providers.openModelSnapshotDirectory') }}
          </NButton>
          <NButton size="small" :loading="refreshing" @click="emit('refresh')">
            <template #icon>
              <DesktopIcon :component="ArrowSync20Regular" />
            </template>
            {{ t('desktop.providers.refreshModelSnapshot') }}
          </NButton>
        </div>
      </div>
      <div class="desktop-model-snapshot-status__auto-sync">
        <div class="desktop-model-snapshot-status__auto-sync-copy">
          <span :id="labelId" class="desktop-model-snapshot-status__auto-sync-label">
            {{ t('desktop.providers.snapshotAutoSync') }}
          </span>
          <span :id="hintId" class="desktop-model-snapshot-status__auto-sync-hint">
            {{ t('desktop.providers.snapshotAutoSyncHint') }}
          </span>
        </div>
        <NSwitch
          :aria-labelledby="labelId"
          :aria-describedby="hintId"
          :round="false"
          :value="autoSync"
          :loading="saving"
          :disabled="switchDisabled"
          :aria-disabled="switchDisabled"
          @update:value="emit('update:autoSync', $event)"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.desktop-model-snapshot-section {
  display: grid;
  min-width: 0;
  gap: 0.8rem;
}

.desktop-model-snapshot-section__title {
  margin: 0;
  font-size: 0.92rem;
}

.desktop-model-snapshot-status {
  display: grid;
  gap: 0.75rem;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: 0.65rem;
  background: var(--buddy-surface-base);
  padding: 0.75rem 0.9rem;
}

.desktop-model-snapshot-status__main {
  display: flex;
  min-width: 0;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem 1rem;
}

.desktop-model-snapshot-status__copy {
  display: grid;
  flex: 1 1 16rem;
  min-width: 0;
  gap: 0.24rem;
}

.desktop-model-snapshot-status__copy > span,
.desktop-model-snapshot-status__auto-sync-hint {
  color: var(--buddy-text-secondary);
  font-size: 0.68rem;
  line-height: 1.45;
}

.desktop-model-snapshot-status__copy > .desktop-model-snapshot-status__warning {
  color: var(--buddy-status-warning-text);
}

.desktop-model-snapshot-status__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 0.5rem;
}

.desktop-model-snapshot-status__source {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 0.16em;
}

.desktop-model-snapshot-status__source:hover {
  color: var(--buddy-accent-text);
}

.desktop-model-snapshot-status__source:focus-visible {
  border-radius: var(--buddy-radius-micro);
  outline: 2px solid var(--buddy-focus-ring);
  outline-offset: 2px;
}

.desktop-model-snapshot-status__auto-sync {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  border-top: 1px solid var(--buddy-border-subtle);
  padding-top: 0.7rem;
}

.desktop-model-snapshot-status__auto-sync-copy {
  display: grid;
  min-width: 0;
  gap: 0.2rem;
}

.desktop-model-snapshot-status__auto-sync-label {
  font-size: 0.76rem;
}
</style>

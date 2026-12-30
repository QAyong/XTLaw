<script setup lang="ts">
import type { HistorySearchHit } from '@buddy-shared/conversation/historySearchApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { TaskIndex } from '../../contracts'

import type { BuddyLocale } from '@/i18n/buddyI18n'
import { TaskListSquareLtr20Regular } from '@vicons/fluent'
import { NButton, NInput, NModal, NSelect } from 'naive-ui'
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import DesktopSpaceIcon from '../space/DesktopSpaceIcon.vue'
import { useTaskHistorySearch } from './useTaskHistorySearch'

const props = defineProps<{
  search: TaskIndex['history']['search']
  language: BuddyLocale
  spaces: ReadonlyArray<LocalSpace>
  show: boolean
}>()
const emit = defineEmits<{
  'openTask': [hit: HistorySearchHit, query: string]
  'openSpace': [spaceId: string]
  'update:show': [show: boolean]
}>()

const { t } = useBuddyI18n(() => props.language)
const resultsElement = useTemplateRef<HTMLElement>('resultsElement')
const historySearch = useTaskHistorySearch({
  show: () => props.show,
  search: input => props.search(input),
})
const { query, spaceId, normalizedQuery, items, total, loading, failed, indexing, nextCursor } = historySearch
const activeSpaces = computed(() => props.spaces.filter(space => space.revokedAt === null))
function formatSpaceName(space: LocalSpace) {
  return space.archivedAt ? `${space.name} · ${t('desktop.archive.archived')}` : space.name
}
const spaceNames = computed(() => new Map(activeSpaces.value.map(space => [space.id, formatSpaceName(space)])))
const spaceFilter = computed({
  get: () => spaceId.value === undefined ? 'all' : spaceId.value === null ? 'unbound' : `space:${spaceId.value}`,
  set: (value: string) => {
    spaceId.value = value === 'all' ? undefined : value === 'unbound' ? null : value.slice(6)
  },
})
const spaceFilterOptions = computed(() => [
  { value: 'all', label: t('desktop.archive.allSpaces') },
  ...[...activeSpaces.value]
    .sort((a, b) => a.name.localeCompare(b.name, props.language))
    .map(space => ({ value: `space:${space.id}`, label: formatSpaceName(space) })),
  { value: 'unbound', label: t('desktop.archive.unbound') },
])
const matchingSpaces = computed(() => {
  if (!normalizedQuery.value || spaceId.value !== undefined)
    return []
  const query = normalizedQuery.value.toLocaleLowerCase()
  return activeSpaces.value.filter(space => (
    space.name.toLocaleLowerCase().includes(query)
    || space.primaryDirectory?.root.toLocaleLowerCase().includes(query)
    || space.additionalDirectories.some(directory => directory.root.toLocaleLowerCase().includes(query))
  ))
})
const hasResults = computed(() => items.value.length > 0 || matchingSpaces.value.length > 0)
const taskCount = computed(() => Math.max(total.value, items.value.length))
watch(() => props.show, (show) => {
  if (show) {
    query.value = ''
    spaceId.value = undefined
  }
}, { flush: 'sync' })

async function loadMore(event: MouseEvent) {
  const focused = document.activeElement === event.currentTarget
  await historySearch.loadMore()
  await nextTick()
  if (focused && !nextCursor.value && !failed.value) {
    const tasks = resultsElement.value?.querySelectorAll<HTMLElement>('.desktop-task-search-dialog__task')
    tasks?.[tasks.length - 1]?.focus({ preventScroll: true })
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function highlightParts(text: string): Array<{ text: string, matched: boolean }> {
  if (!text)
    return []
  const needle = normalizedQuery.value
  if (!needle)
    return [{ text, matched: false }]

  const parts: Array<{ text: string, matched: boolean }> = []
  const pattern = new RegExp(escapeRegExp(needle), 'giu')
  let cursor = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > cursor)
      parts.push({ text: text.slice(cursor, match.index), matched: false })
    parts.push({ text: match[0], matched: true })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length)
    parts.push({ text: text.slice(cursor), matched: false })
  return parts
}

function formatHitTitle(hit: HistorySearchHit) {
  return hit.title?.trim() || t('desktop.tasks.untitled')
}

function hitSnippet(hit: HistorySearchHit) {
  return hit.kind === 'message' ? hit.snippet.trim() : ''
}

function hitSpaceName(hit: HistorySearchHit) {
  return hit.spaceId === null
    ? t('desktop.archive.unbound')
    : spaceNames.value.get(hit.spaceId) ?? t('desktop.archive.unknownSpace')
}
</script>

<template>
  <NModal
    :show="show"
    preset="card"
    class="desktop-task-search-dialog"
    :style="{ width: 'min(44rem, calc(100vw - 2rem))' }"
    :title="t('desktop.search.title')"
    @update:show="emit('update:show', $event)"
  >
    <div class="desktop-task-search-dialog__toolbar">
      <NInput
        v-model:value="query"
        autofocus
        clearable
        :maxlength="200"
        size="large"
        :placeholder="t('desktop.search.placeholder')"
      >
        <template #prefix>
          <DesktopIcon name="toolSearch" :size="18" />
        </template>
      </NInput>
      <NSelect
        v-model:value="spaceFilter"
        class="desktop-task-search-dialog__space-filter"
        size="large"
        :options="spaceFilterOptions"
        :aria-label="t('desktop.archive.filterSpace')"
        :consistent-menu-width="false"
        data-testid="task-search-space-filter"
      />
    </div>

    <div v-if="!normalizedQuery" class="desktop-task-search-dialog__initial">
      <span aria-hidden="true">
        <DesktopIcon name="toolSearch" :size="18" />
      </span>
      <p>{{ t('desktop.search.description') }}</p>
    </div>

    <div v-else ref="resultsElement" class="desktop-task-search-dialog__results" :aria-busy="loading || undefined">
      <div v-if="indexing && !failed" class="desktop-task-search-dialog__status desktop-task-search-dialog__indexing" role="status">
        {{ t('desktop.search.indexing') }}
      </div>

      <template v-if="hasResults">
        <section v-if="items.length" class="desktop-task-search-dialog__section">
          <h3 class="desktop-task-search-dialog__section-title">
            {{ t('desktop.search.taskCount', { count: taskCount }) }}
          </h3>
          <button
            v-for="hit in items"
            :key="hit.conversationId"
            class="desktop-task-search-dialog__result desktop-task-search-dialog__task desktop-task-search-dialog__hit"
            type="button"
            @click="emit('openTask', hit, normalizedQuery)"
          >
            <DesktopIcon :component="TaskListSquareLtr20Regular" />
            <span class="desktop-task-search-dialog__hit-body">
              <strong>
                <template v-for="(part, index) in highlightParts(formatHitTitle(hit))" :key="index">
                  <mark v-if="part.matched">{{ part.text }}</mark><template v-else>{{ part.text }}</template>
                </template>
              </strong>
              <small v-if="hitSnippet(hit)" class="desktop-task-search-dialog__snippet">
                <template v-for="(part, index) in highlightParts(hitSnippet(hit))" :key="index">
                  <mark v-if="part.matched">{{ part.text }}</mark><template v-else>{{ part.text }}</template>
                </template>
              </small>
              <small class="desktop-task-search-dialog__meta">
                <span>{{ hitSpaceName(hit) }}</span>
                <span v-if="hit.matchCount" class="desktop-task-search-dialog__matches">{{ t('desktop.search.matches', { count: hit.matchCount }) }}</span>
              </small>
            </span>
          </button>
        </section>

        <section v-if="matchingSpaces.length" class="desktop-task-search-dialog__section">
          <h3 class="desktop-task-search-dialog__section-title">
            {{ t('desktop.search.spaceCount', { count: matchingSpaces.length }) }}
          </h3>
          <button
            v-for="space in matchingSpaces"
            :key="space.id"
            class="desktop-task-search-dialog__result"
            type="button"
            @click="emit('openSpace', space.id)"
          >
            <DesktopSpaceIcon :icon="space.icon" :icon-color="space.iconColor" />
            <span>
              <strong>{{ formatSpaceName(space) }}</strong>
              <small>{{ space.primaryDirectory?.root ?? t('desktop.tasks.spaceDirectoryEmpty') }}</small>
            </span>
          </button>
        </section>
      </template>

      <div v-if="loading" class="desktop-task-search-dialog__status" role="status">
        {{ t('common.loading') }}
      </div>
      <div v-if="failed" class="desktop-task-search-dialog__status" role="status">
        {{ t('desktop.search.failed') }}
      </div>
      <NButton v-if="nextCursor || failed" :loading="loading" :disabled="loading" @click="loadMore">
        {{ failed ? t('desktop.tasks.retryHistory') : t('desktop.search.moreResults') }}
      </NButton>
      <div v-if="!hasResults && !loading && !indexing && !failed" class="desktop-task-search-dialog__no-results">
        <DesktopIcon name="toolSearch" :size="18" />
        <p>{{ t('desktop.search.noResults') }}</p>
      </div>
    </div>
  </NModal>
</template>

<style scoped lang="scss">
.desktop-task-search-dialog__toolbar {
  display: flex;
  align-items: center;
  gap: 0.5rem;

  > .n-input {
    flex: 1;
    min-width: 0;
  }
}

.desktop-task-search-dialog__space-filter {
  width: min(12rem, 40%);
  flex: none;
}

.desktop-task-search-dialog__initial,
.desktop-task-search-dialog__results {
  height: min(22rem, calc(100vh - 13rem));
  min-height: 15rem;
  margin-top: 1rem;
}

.desktop-task-search-dialog__initial {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2rem;
  text-align: center;

  > span {
    display: grid;
    width: 3rem;
    height: 3rem;
    place-items: center;
    border-radius: 0.75rem;
    background: var(--buddy-surface-subtle);
    color: var(--buddy-text-secondary);
    font-size: 1.4rem;
  }

  > p {
    margin: 1rem 0 0;
    color: var(--buddy-text-secondary);
    font-size: 0.82rem;
  }
}

.desktop-task-search-dialog__results {
  display: grid;
  align-content: start;
  gap: 1rem;
  overflow-y: auto;
  padding-right: 0.2rem;
}

.desktop-task-search-dialog__status {
  padding: 0 0.75rem;
  color: var(--buddy-text-secondary);
}

.desktop-task-search-dialog__section {
  display: grid;
  gap: 0.25rem;
}

.desktop-task-search-dialog__section-title {
  margin: 0;
  color: var(--buddy-text-secondary);
  font-size: var(--buddy-sidebar-section-font-size);
  font-weight: var(--buddy-sidebar-section-font-weight);
  padding: 0.25rem 0.4rem;
}

.desktop-task-search-dialog__result {
  display: flex;
  width: 100%;
  min-width: 0;
  align-items: center;
  gap: 0.75rem;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--buddy-text-secondary);
  cursor: pointer;
  padding: 0.65rem 0.75rem;
  text-align: left;

  > .n-icon {
    flex: none;
    font-size: 1rem;
  }

  > span {
    display: grid;
    min-width: 0;
    gap: 0.15rem;
  }

  strong,
  small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  strong {
    color: var(--buddy-text-strong);
    font-size: 0.84rem;
    font-weight: 500;
  }

  small {
    color: var(--buddy-text-secondary);
    font-size: 0.72rem;
  }

  &.desktop-task-search-dialog__hit {
    align-items: flex-start;

    > .n-icon {
      margin-top: 0.15rem;
    }
  }

  .desktop-task-search-dialog__hit-body {
    gap: 0.25rem;
  }

  .desktop-task-search-dialog__snippet {
    display: -webkit-box;
    overflow: hidden;
    color: var(--buddy-text-primary);
    font-size: 0.78rem;
    line-height: 1.45;
    text-overflow: clip;
    white-space: normal;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }

  .desktop-task-search-dialog__meta {
    display: flex;
    min-width: 0;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;

    > span:first-child {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .desktop-task-search-dialog__matches {
    flex: none;
    white-space: nowrap;
  }

  mark {
    border-radius: 2px;
    background: var(--buddy-accent-surface);
    color: var(--buddy-accent-on-surface);
    font-weight: 600;
  }

  &:hover {
    background: var(--buddy-state-selected);
  }

  &:focus-visible {
    outline: 2px solid var(--buddy-focus-ring);
    outline-offset: -2px;
  }
}

.desktop-task-search-dialog__no-results {
  display: grid;
  height: 100%;
  place-items: center;
  align-content: center;
  gap: 0.75rem;
  color: var(--buddy-text-secondary);
  text-align: center;

  > .n-icon {
    font-size: 1.5rem;
  }

  > p {
    margin: 0;
    font-size: 0.82rem;
  }
}
</style>

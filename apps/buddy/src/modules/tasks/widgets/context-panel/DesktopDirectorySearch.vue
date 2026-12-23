<script setup lang="ts">
import type { DirectorySearchProps, SearchHit } from './useDirectorySearch'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { AddSquareMultiple16Regular, Broom16Regular, ChevronRight16Regular, DocumentMultiple16Regular, Filter16Regular, MoreHorizontal16Regular, Search16Regular, SubtractSquareMultiple16Regular } from '@vicons/fluent'
import { NSpin, NVirtualList } from 'naive-ui'
import { computed, onMounted, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import { FileIcon } from '@/shared/ui/file-icon'
import DesktopFileAction from '@/shared/ui/files/DesktopFileAction.vue'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { useDirectorySearch } from './useDirectorySearch'

const props = defineProps<DirectorySearchProps & { language: BuddyLocale }>()
const emit = defineEmits<{ open: [path: string, selection?: { line: number, column: number, length?: number }], keep: [path: string] }>()
const { t } = useBuddyI18n(() => props.language)
const { hits, result, loading, failed, refresh } = useDirectorySearch(props)
const s = props.search
const fieldId = useId()
const patterns = computed(() => [
  { key: 'include', label: t('desktop.files.include'), placeholder: t('desktop.files.includeHint') },
  { key: 'exclude', label: t('desktop.files.exclude'), placeholder: t('desktop.files.excludeHint') },
] as const)
let historyIndex = -1
let draft = ''
function remember(key: 'include' | 'exclude') {
  const value = s[key].trim()
  if (value)
    s.history[key] = [value, ...s.history[key].filter(pattern => pattern !== value)].slice(0, 20)
  historyIndex = -1
}
function recall(key: 'include' | 'exclude', event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return
  if (event.key === 'Enter')
    return remember(key)
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
    return
  const list = s.history[key]
  if (historyIndex === -1)
    draft = s[key]
  const delta = event.key === 'ArrowUp' ? 1 : -1
  historyIndex = Math.max(-1, Math.min(list.length - 1, historyIndex + delta))
  s[key] = list[historyIndex] ?? draft
  event.preventDefault()
}
const input = useTemplateRef<HTMLInputElement>('input')
const results = useTemplateRef<InstanceType<typeof NVirtualList>>('results')
const selected = shallowRef<SearchHit>()
const folded = shallowRef(new Set<string>())
const filtered = computed(() => !!s.include || !!s.exclude || !s.useIgnore)
const options = computed(() => [
  { key: 'caseSensitive', label: t('desktop.files.case'), text: 'Aa' },
  ...s.names ? [] : [{ key: 'wholeWord', label: t('desktop.files.wholeWord'), text: 'ab' } as const],
  { key: 'regexp', label: t('desktop.files.regexp'), text: '.*' },
] as const)
const groups = computed(() => Map.groupBy(hits.value, item => item.path))
const allFolded = computed(() => groups.value.size > 0 && folded.value.size === groups.value.size)
function makeSnippet(hit: SearchHit) {
  const text = hit.text ?? ''
  const offset = Math.max(0, Math.min(text.length, hit.offset ?? 0))
  const end = Math.max(offset, Math.min(text.length, offset + (hit.length ?? 0)))
  return {
    before: text.slice(0, offset).trimStart().slice(-12),
    match: text.slice(offset, end),
    after: text.slice(end),
  }
}
interface Row { key: string, path: string, hit?: SearchHit, group?: SearchHit[], snippet?: ReturnType<typeof makeSnippet> }
const rows = computed(() => {
  const list: Row[] = []
  for (const [path, matches] of groups.value) {
    if (!s.names) {
      list.push({ key: path, path, group: matches })
      if (folded.value.has(path))
        continue
    }
    for (const [index, hit] of matches.entries())
      list.push({ key: JSON.stringify([path, hit.line, hit.column, index]), path, hit, snippet: s.names ? undefined : makeSnippet(hit) })
  }
  return list
})
watch(hits, (list) => {
  selected.value = list[0]
  folded.value = new Set()
  results.value?.scrollTo({ top: 0 })
})
function toggle(path: string) {
  const next = new Set(folded.value)
  if (!next.delete(path))
    next.add(path)
  folded.value = next
}
function select(hit?: SearchHit) {
  if (!hit)
    return
  selected.value = hit
  const selection = hit.line !== undefined && hit.column !== undefined
    ? { line: hit.line, column: hit.column, ...(hit.length !== undefined ? { length: hit.length } : {}) }
    : undefined
  emit('open', hit.path, selection)
}
function keep(row: Row) {
  if (row.hit)
    emit('keep', row.hit.path)
}
function openSelected(event: KeyboardEvent) {
  if (event.isComposing)
    return
  event.preventDefault()
  const visible = rows.value.find(item => item.hit && item.hit === selected.value)
  select(visible?.hit ?? rows.value.find(item => item.hit)?.hit)
}
function navigate(delta: number) {
  const list = rows.value
  let i = list.findIndex(item => !!item.hit && item.hit === selected.value)
  if (i === -1 && delta < 0)
    i = 0
  for (let n = 0; n < list.length; n++) {
    i = (i + delta + list.length) % list.length
    if (list[i]?.hit) {
      selected.value = list[i].hit
      results.value?.scrollTo({ index: i })
      return
    }
  }
}
function focus() {
  input.value?.focus()
  input.value?.select()
}
function clear() {
  s.query = s.include = s.exclude = ''
  s.useIgnore = true
  focus()
}
onMounted(focus)
</script>

<template>
  <section class="directory-search flex flex-1 min-w-0 min-h-0 flex-col text-[12px]" :aria-label="t('desktop.context.searchDirectory')">
    <header class="flex items-center gap-[4px] px-[8px] min-h-[36px]">
      <DesktopFileAction :icon="Search16Regular" :active="!s.names" :label="t('desktop.files.content')" @click="s.names = false; focus()" />
      <DesktopFileAction :icon="DocumentMultiple16Regular" :active="s.names" :label="t('desktop.files.names')" @click="s.names = true; focus()" />
      <div class="flex-1" />
      <NSpin v-if="loading" :size="12" />
      <DesktopFileAction :icon="Broom16Regular" :label="t('desktop.files.clear')" :disabled="!s.query && !filtered" @click="clear" />
      <DesktopFileAction v-if="!s.names && groups.size" :icon="allFolded ? AddSquareMultiple16Regular : SubtractSquareMultiple16Regular" :label="t(allFolded ? 'desktop.files.unfold' : 'desktop.files.fold')" @click="folded = allFolded ? new Set() : new Set(groups.keys())" />
    </header>
    <div class="search-fields">
      <div class="search-field">
        <input ref="input" v-model="s.query" :placeholder="t(s.names ? 'desktop.files.names' : 'desktop.files.content')" :aria-label="t(s.names ? 'desktop.files.names' : 'desktop.files.content')" maxlength="256" spellcheck="false" @keydown.enter="openSelected" @keydown.down.prevent="navigate(1)" @keydown.up.prevent="navigate(-1)">
        <ContentWindowTooltip v-for="option in options" :key="option.key" trigger="hover" :delay="350" :keep-alive-on-hover="false" :style="{ pointerEvents: 'none' }">
          <template #trigger>
            <button type="button" class="search-option" :class="{ 'whole-word': option.key === 'wholeWord' }" :aria-label="option.label" :aria-pressed="s[option.key]" @click="s[option.key] = !s[option.key]">
              {{ option.text }}
            </button>
          </template>
          {{ option.label }}
        </ContentWindowTooltip>
      </div>
      <div class="flex items-center justify-end gap-1">
        <span v-if="hits.length" class="flex-1 min-w-0 truncate text-muted text-[11px]" role="status">{{ s.names ? hits.length : t('desktop.files.matches', { count: hits.length, files: groups.size }) }}</span>
        <DesktopFileAction class="h-[18px]!" :active="filtered || s.filters" :icon="MoreHorizontal16Regular" :label="t('desktop.files.details')" :aria-expanded="s.filters" @click="s.filters = !s.filters" />
      </div>
      <template v-if="s.filters">
        <div v-for="field in patterns" :key="field.key" class="search-pattern">
          <label :for="`${fieldId}-${field.key}`" class="block text-[11px] mb-[3px]">{{ field.label }}</label>
          <div class="search-field">
            <input :id="`${fieldId}-${field.key}`" v-model="s[field.key]" :placeholder="field.placeholder" spellcheck="false" maxlength="512" @keydown="recall(field.key, $event)" @input="historyIndex = -1" @blur="remember(field.key)">
            <DesktopFileAction v-if="field.key === 'exclude'" :icon="Filter16Regular" :label="t('desktop.files.ignore')" :active="s.useIgnore" @click="s.useIgnore = !s.useIgnore" />
          </div>
        </div>
      </template>
    </div>
    <button v-if="failed" type="button" class="bg-transparent border-0 text-muted text-left p-2 cursor-pointer" @click="refresh++">
      {{ t('desktop.files.failed') }}
    </button>
    <template v-else>
      <span v-if="!s.query && !s.names" class="px-[10px] py-1 text-muted text-[11px]">{{ t('desktop.files.contentHint') }}</span>
      <span v-else-if="result?.invalid" role="status" class="px-[10px] py-1 text-muted">{{ t('desktop.files.invalid') }}</span>
      <span v-else-if="result?.limited" role="status" class="px-[10px] py-1 text-muted">{{ t('desktop.files.limited') }}</span>
      <span v-if="result && !result.invalid && !result.limited && !hits.length" role="status" class="px-[10px] py-1 text-muted">{{ t('desktop.files.none') }}</span>
    </template>
    <NVirtualList v-if="rows.length" ref="results" class="flex-1 min-h-0" :items="rows" :item-size="26">
      <template #default="{ item }">
        <div class="match-row flex items-center hover:bg-hover" :class="{ 'bg-selected': item.hit && selected === item.hit }">
          <button type="button" class="flex flex-1 overflow-hidden items-center min-w-0 gap-[5px] border-0 bg-transparent text-fg text-left cursor-pointer px-[7px]" :aria-expanded="item.group ? !folded.has(item.path) : undefined" :data-result-path="item.hit ? item.path : undefined" @click="item.group ? toggle(item.path) : select(item.hit)" @dblclick="keep(item)">
            <template v-if="item.group || s.names">
              <DesktopIcon v-if="item.group" :component="ChevronRight16Regular" :size="13" class="flex-none" :class="{ 'rotate-90': !folded.has(item.path) }" />
              <FileIcon :name="item.path" />
              <span class="truncate">{{ item.path.split('/').at(-1) }}</span>
              <span class="truncate flex-1 text-muted text-[10px]">{{ item.path.split('/').slice(0, -1).join('/') }}</span>
              <span v-if="item.group" class="text-muted text-[11px]">{{ item.group.length }}</span>
            </template>
            <template v-else-if="item.hit && item.snippet">
              <span class="text-muted text-right min-w-[22px] text-[10px]">{{ item.hit.line }}</span>
              <span class="truncate font-mono"><span>{{ item.snippet.before }}</span><mark>{{ item.snippet.match }}</mark>{{ item.snippet.after }}</span>
            </template>
          </button>
        </div>
      </template>
    </NVirtualList>
  </section>
</template>

<style scoped lang="scss">
.directory-search { container-type: inline-size; overflow-y: auto; }
.search-fields { display: grid; gap: 5px; padding: 1px 8px 7px; grid-template-columns: minmax(0, 1fr); }
.search-field { display: flex; align-items: center; gap: 2px; padding: 1px 2px 1px 6px; border: 1px solid var(--buddy-border-subtle); border-radius: 5px; background: var(--buddy-surface-base); }
.search-pattern input:not(:focus)::placeholder { color: transparent; }
.search-field:focus-within { border-color: var(--buddy-focus-ring); }
.search-field input { min-width: 0; flex: 1; font: inherit; height: 23px; color: inherit; background: transparent; padding: 0; outline: none; border: 0; }
.search-option { font: 12px var(--buddy-font-mono, monospace); padding: 0; width: 22px; height: 22px; border: 0; color: inherit; background: transparent; cursor: pointer; border-radius: 4px; }
.search-option.whole-word { text-decoration: underline; text-underline-offset: 3px; }
.search-option:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
.search-option[aria-pressed=true] { color: var(--buddy-accent-solid); background: color-mix(in srgb, currentColor 12%, transparent); }
.match-row, .match-row > button:first-child { height: 26px; font: inherit; }
.match-row mark { background: color-mix(in srgb, var(--buddy-accent-solid) 25%, transparent); color: inherit; }
@container (max-width: 179px) {
  .search-field { flex-wrap: wrap; justify-content: end; }
  .search-field:has(.search-option) input { flex-basis: 100%; }
  .directory-search header { flex-wrap: wrap; }
}
</style>
